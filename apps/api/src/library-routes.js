'use strict';

const { optimizeImage, optimizeVideoToWebm } = require('../../../packages/media/src/optimizer');

async function assertLibraryCapability(ctx, queryable, siteId) {
  await ctx.assertSiteCapabilityInTransaction(
    queryable,
    ctx,
    siteId,
    ctx.actor.user.id,
    'library:manage',
  );
}

function libraryMutationAuthorization(ctx, siteId) {
  return queryable => assertLibraryCapability(ctx, queryable, siteId);
}

async function withLibraryReadAuthorization(ctx, siteId, read) {
  return ctx.withTransaction(ctx.localPool, async queryable => {
    await assertLibraryCapability(ctx, queryable, siteId);
    return read(queryable);
  });
}

/**
 * Handle the site-scoped library and media route family.
 *
 * The API composition layer authenticates the request and supplies site and
 * capability checks. This module owns the HTTP behavior for asset upload,
 * metadata/version operations, private downloads, and optional derivatives.
 * Storage consistency remains in the library store and its reconciliation
 * workflow; PostgreSQL and object storage are not treated as one transaction.
 */
async function handleLibraryRoute(ctx) {
  const {
    req, res, url, actor, siteIdFor, requireCapability, readJson, sendJson,
    fail, requestId, localPool, libraryStore, identity, maxBody,
    maxLibraryBody, maxOptimizerBytes
  } = ctx;
  const imageOptimizer = ctx.libraryOptimizer?.optimizeImage || optimizeImage;
  const videoOptimizer = ctx.libraryOptimizer?.optimizeVideoToWebm || optimizeVideoToWebm;
  const pathName = url.pathname;
  const method = req.method;
  const libraryCollection=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/library\/items$/i);
  const libraryItem=pathName.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/library\/items\/([0-9a-f-]{36})(?:\/(versions|optimize|download))?$/i);
  if ((libraryCollection&&['GET','POST'].includes(method))||(libraryItem&&['GET','PATCH','DELETE','POST','PUT'].includes(method))) {
    if(!libraryStore||!localPool) throw fail(503,'ERR_VIRGOSCORPIO_HUB_LIBRARY_DISABLED','File and document libraries require PostgreSQL and configured storage.');
    const siteId=libraryCollection?.[1]||libraryItem[1];
    // Authorize site membership and capability before consuming the request body so
    // that unauthorized callers cannot force large buffering or JSON parsing.
    await siteIdFor({ req, url, body: {}, actor, routeSiteId: siteId }); await requireCapability(actor,siteId,'library:manage');
    const readsBody=['POST','PATCH','PUT','DELETE'].includes(method)&&libraryItem?.[3]!=='download';
    const body=readsBody?await readJson(req,maxLibraryBody||maxBody):{};
    // Re-validate only when the body carries its own site selector, preserving the mismatch check.
    if (readsBody && body?.siteId != null && body.siteId !== '') {
      // The route site is already authorized; this pass only preserves selector consistency.
      await siteIdFor({ req, url, body, actor, routeSiteId: siteId, requireMembership: false });
    }
    if(libraryCollection){
      if(method==='GET'){
        const items=await withLibraryReadAuthorization(ctx,siteId,queryable=>libraryStore.list({siteId,category:url.searchParams.get('category')||'all',query:url.searchParams.get('q')||'',limit:url.searchParams.get('limit')||50,offset:url.searchParams.get('offset')||0,queryable}));
        return sendJson(res,200,{items,libraryKinds:['image','video','audio','document','file','font'],requestId});
      }
      const category=body.category;
      const onAssetUploaded = typeof identity?.audit === 'function'
        ? ({ queryable, result: uploaded }) => identity.audit({siteId,actorId:actor.user.id,action:'library.asset_uploaded',targetType:'library-asset',targetId:uploaded.id,requestId,details:{kind:uploaded.asset_kind,mimeType:uploaded.mime_type,byteSize:uploaded.byte_size,sha256:uploaded.sha256}}, { queryable })
        : undefined;
      const asset=await libraryStore.upload({siteId,actorId:actor.user.id,category,dataBase64:body.dataBase64,mimeType:body.mimeType,fileName:body.fileName,displayName:body.displayName,altText:body.altText||'',caption:body.caption||'',description:body.description||'',isPublic:body.isPublic===true,metadata:body.metadata||{},authorize:libraryMutationAuthorization(ctx,siteId),onAssetUploaded});
      return sendJson(res,201,{item:asset,url:asset.is_public?`/library/public/${asset.id}`:null,requestId});
    }
    const id=libraryItem[2], action=libraryItem[3];
    if(method==='GET'&&action==='download'){
      const asset=await withLibraryReadAuthorization(ctx,siteId,queryable=>libraryStore.get({siteId,id,queryable}));
      // Object storage/filesystem I/O happens only after the metadata transaction commits.
      const value=asset?await libraryStore.getBufferByAsset({asset}):null;
      if(!value)throw fail(404,'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND','Library asset not found.');const safeName=String(value.asset.original_name||'download').replace(/[\r\n\"\\]/g,'_').slice(0,240);res.writeHead(200,{'content-type':value.asset.mime_type,'content-length':value.data.length,'content-disposition':`attachment; filename="${safeName}"`,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"});res.end(value.data);return true;}
    if(method==='PUT'&&!action){const onVersionReplaced=typeof identity?.audit==='function'?({queryable,result:replaced})=>identity.audit({siteId,actorId:actor.user.id,action:'library.asset_version_replaced',targetType:'library-asset',targetId:id,requestId,details:{version:replaced.version,mimeType:replaced.mime_type,sha256:replaced.sha256}},{queryable}):undefined;const item=await libraryStore.replaceVersion({siteId,id,actorId:actor.user.id,expectedVersion:body.expectedVersion,dataBase64:body.dataBase64,mimeType:body.mimeType,fileName:body.fileName,authorize:libraryMutationAuthorization(ctx,siteId),onVersionReplaced});return sendJson(res,200,{item,requestId});}
    if(method==='GET'&&action==='versions'){const history=await withLibraryReadAuthorization(ctx,siteId,queryable=>libraryStore.history({siteId,id,queryable}));if(!history)throw fail(404,'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND','Library asset not found.');return sendJson(res,200,{versions:history,requestId});}
    if(method==='POST'&&action==='optimize'){
      const sourceAsset=await withLibraryReadAuthorization(ctx,siteId,queryable=>libraryStore.get({siteId,id,queryable}));
      const value=sourceAsset?await libraryStore.getBufferByAsset({asset:sourceAsset}):null;
      if(!value)throw fail(404,'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND','Library asset not found.');
      const expectedVersion = value.asset.version;
      const markForSourceVersion = async (status, details) => {
        const updated = await libraryStore.markOptimization({ siteId, id, status, details, expectedVersion, authorize: libraryMutationAuthorization(ctx, siteId) });
        if (!updated) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT', 'Asset version is stale.');
        return updated;
      };
      await markForSourceVersion('processing',{requestedAt:new Date().toISOString()});
      try {
        let result;
        if(value.asset.asset_kind==='image') result=await imageOptimizer(value.data);
        else if(value.asset.asset_kind==='video'&&value.asset.mime_type==='video/mp4') result=await videoOptimizer(value.data,{maxBytes:maxOptimizerBytes||100*1024*1024});
        else { await markForSourceVersion('skipped',{optimizationReason:'no-optimizer-for-this-media-type'});return sendJson(res,200,{optimization:{status:'skipped',reason:'no-optimizer-for-this-media-type'},requestId}); }
        if(!result.optimized){const status='skipped';await markForSourceVersion(status,{optimizationReason:result.reason,bytesSaved:result.bytesSaved||0});return sendJson(res,200,{optimization:{status,reason:result.reason,bytesSaved:result.bytesSaved||0},requestId});}
        const variant=await libraryStore.createVariant({siteId,id,variantKey:result.mimeType==='image/webp'?'webp-optimized':'webm-optimized',data:result.buffer,mimeType:result.mimeType,expectedVersion,authorize:libraryMutationAuthorization(ctx,siteId)});
        await markForSourceVersion('optimized',{optimizationReason:result.reason,bytesSaved:result.bytesSaved,variantId:variant.id});
        return sendJson(res,200,{optimization:{status:'optimized',variant,bytesSaved:result.bytesSaved},requestId});
      } catch(error){
        if(error.code!=='ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT') {
          const updated = await libraryStore.markOptimization({siteId,id,status:error.code==='ERR_VIRGOSCORPIO_HUB_OPTIMIZER_UNAVAILABLE'?'skipped':'failed',details:{optimizationReason:error.code||'optimizer-failed'},expectedVersion,authorize:libraryMutationAuthorization(ctx,siteId)});
          if (!updated) throw fail(409, 'ERR_VIRGOSCORPIO_HUB_VERSION_CONFLICT', 'Asset version is stale.');
        }
        if(error.statusCode)throw error;
        return sendJson(res,200,{optimization:{status:error.code==='ERR_VIRGOSCORPIO_HUB_OPTIMIZER_UNAVAILABLE'?'skipped':'failed',reason:error.code||'optimizer-failed'},requestId});
      }
    }
    if(method==='GET'){const detail=await withLibraryReadAuthorization(ctx,siteId,async queryable=>{const item=await libraryStore.get({siteId,id,queryable});if(!item)return null;const versions=await libraryStore.history({siteId,id,queryable});return {item,versions};});if(!detail)throw fail(404,'ERR_VIRGOSCORPIO_HUB_LIBRARY_NOT_FOUND','Library asset not found.');return sendJson(res,200,{...detail,requestId});}
    if(method==='PATCH'){const item=await libraryStore.updateMetadata({siteId,id,actorId:actor.user.id,expectedVersion:body.expectedVersion,patch:body.patch,authorize:libraryMutationAuthorization(ctx,siteId)});return sendJson(res,200,{item,requestId});}
    if(method==='DELETE'){const deleted=await libraryStore.delete({siteId,id,expectedVersion:body.expectedVersion,authorize:libraryMutationAuthorization(ctx,siteId)});return sendJson(res,200,{deleted:true,...deleted,requestId});}
  }
  return false;
}

module.exports = { handleLibraryRoute };
