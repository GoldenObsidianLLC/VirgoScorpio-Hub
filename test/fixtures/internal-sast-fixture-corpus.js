'use strict';

// Synthetic, labeled fixtures for the six currently enabled internal SAST rules.
// These cases measure deterministic rule behavior only; they are not a representative
// production prevalence sample or a claim of field precision/recall.
module.exports = Object.freeze([
  {
    id: 'eval-dynamic-global',
    filePath: 'src/eval-dynamic.js',
    source: 'function parse(input) { eval(input); }',
    expectedRuleIds: ['VSSEC-SAST-001']
  },
  {
    id: 'eval-dynamic-function-constructor',
    filePath: 'src/function-constructor.js',
    source: 'new Function(source);',
    expectedRuleIds: ['VSSEC-SAST-001']
  },
  {
    id: 'eval-immutable-global-alias',
    filePath: 'src/eval-global-alias.js',
    source: 'const evaluate = globalThis.eval; const evaluateAgain = evaluate; evaluateAgain(untrustedSource);',
    expectedRuleIds: ['VSSEC-SAST-001']
  },
  {
    id: 'eval-global-object-const-alias',
    filePath: 'src/eval-global-object-alias.js',
    source: 'const root = globalThis; const nestedRoot = root; const evaluate = nestedRoot.eval; evaluate(untrustedSource);',
    expectedRuleIds: ['VSSEC-SAST-001']
  },
  {
    id: 'eval-global-object-mutable-alias-negative',
    filePath: 'src/eval-global-object-mutable-alias.js',
    source: 'let root = globalThis; root.eval(untrustedSource);',
    expectedRuleIds: []
  },
  {
    id: 'eval-shadowed-alias-negative',
    filePath: 'src/eval-shadowed-alias.js',
    source: 'function handler(eval, input) { const evaluate = eval; evaluate(input); }',
    expectedRuleIds: []
  },
  {
    id: 'eval-unrelated-member-negative',
    filePath: 'src/member-eval.js',
    source: 'client.eval(script);',
    expectedRuleIds: []
  },
  {
    id: 'eval-shadowed-global-negative',
    filePath: 'src/shadowed-eval.js',
    source: 'function safe(eval, input) { eval(input); }',
    expectedRuleIds: []
  },
  {
    id: 'shell-inline-options',
    filePath: 'src/shell-inline.js',
    source: "const cp = require('node:child_process'); cp.spawn('git', [input], { shell: true });",
    expectedRuleIds: ['VSSEC-SAST-002']
  },
  {
    id: 'shell-frozen-const-alias',
    filePath: 'src/shell-frozen-alias.js',
    source: "const cp = require('node:child_process'); const options = Object.freeze({ shell: true }); cp.spawn('git', [input], options);",
    expectedRuleIds: ['VSSEC-SAST-002']
  },
  {
    id: 'shell-false-negative',
    filePath: 'src/shell-false.js',
    source: "const cp = require('node:child_process'); cp.spawn('git', [input], { shell: false });",
    expectedRuleIds: []
  },
  {
    id: 'shell-shadowed-object-negative',
    filePath: 'src/shell-shadowed-object.js',
    source: "const Object = { freeze(value) { return value; } }; const cp = require('node:child_process'); const options = Object.freeze({ shell: true }); cp.spawn('git', [input], options);",
    expectedRuleIds: []
  },
  {
    id: 'dom-innerhtml-dynamic',
    filePath: 'src/dom-innerhtml.js',
    source: 'element.innerHTML = userInput;',
    expectedRuleIds: ['VSSEC-SAST-003']
  },
  {
    id: 'dom-insert-adjacent-html',
    filePath: 'src/dom-insert-adjacent.js',
    source: "element.insertAdjacentHTML('beforeend', userInput);",
    expectedRuleIds: ['VSSEC-SAST-003']
  },
  {
    id: 'dom-text-content-negative',
    filePath: 'src/dom-text-content.js',
    source: 'element.textContent = userInput;',
    expectedRuleIds: []
  },
  {
    id: 'dom-static-markup-negative',
    filePath: 'src/dom-static.js',
    source: "element.innerHTML = '<p>constant</p>'; ",
    expectedRuleIds: []
  },
  {
    id: 'ssrf-request-body-fetch',
    filePath: 'apps/api/src/ssrf-fetch.js',
    source: 'async function handler(req) { await fetch(req.body.callbackUrl); }',
    expectedRuleIds: ['VSSEC-SAST-004']
  },
  {
    id: 'ssrf-node-http-hostname',
    filePath: 'apps/api/src/ssrf-http.mjs',
    source: "import { request as httpsRequest } from 'node:https'; function handler(req) { httpsRequest({ hostname: req.headers.host, path: '/health' }); }",
    expectedRuleIds: ['VSSEC-SAST-004']
  },
  {
    id: 'ssrf-static-url-negative',
    filePath: 'apps/api/src/ssrf-static.js',
    source: "async function handler() { await fetch('https://api.example.test/health'); }",
    expectedRuleIds: []
  },
  {
    id: 'ssrf-shadowed-fetch-negative',
    filePath: 'apps/api/src/ssrf-shadowed-fetch.js',
    source: 'async function handler(fetch, req) { await fetch(req.body.url); }',
    expectedRuleIds: []
  },
  {
    id: 'filesystem-request-query',
    filePath: 'apps/api/src/filesystem-query.js',
    source: "const fs = require('node:fs'); function handler(req) { fs.readFile(req.query.path); }",
    expectedRuleIds: ['VSSEC-SAST-005']
  },
  {
    id: 'filesystem-request-path-builder',
    filePath: 'apps/api/src/filesystem-path-builder.js',
    source: "const fs = require('node:fs'); const path = require('node:path'); function handler(req) { const file = path.resolve(storageRoot, req.params.file); fs.readFile(file); }",
    expectedRuleIds: ['VSSEC-SAST-005']
  },
  {
    id: 'filesystem-static-path-negative',
    filePath: 'apps/api/src/filesystem-static.js',
    source: "const fs = require('node:fs'); fs.readFile('/srv/assets/index.html');",
    expectedRuleIds: []
  },
  {
    id: 'filesystem-generated-storage-key-negative',
    filePath: 'apps/api/src/filesystem-storage-key.js',
    source: "const fs = require('node:fs'); const path = require('node:path'); const configured = path.resolve(process.cwd(), 'var', 'files'); async function stored(asset) { const file = path.resolve(configured, asset.storage_key); await fs.promises.readFile(file); }",
    expectedRuleIds: []
  },
  {
    id: 'library-mutation-missing-authorization',
    filePath: 'apps/api/src/library-routes.js',
    source: "async function assertLibraryCapability(ctx, queryable, siteId) { await ctx.assertSiteCapabilityInTransaction(queryable, ctx, siteId, ctx.actor.user.id, 'library:manage'); } function libraryMutationAuthorization(ctx, siteId) { return queryable => assertLibraryCapability(ctx, queryable, siteId); } async function handler(ctx) { const { libraryStore } = ctx; const siteId = 'site'; await libraryStore.upload({ siteId }); }",
    expectedRuleIds: ['VSSEC-SAST-006']
  },
  {
    id: 'library-mutation-wrong-capability',
    filePath: 'apps/api/src/library-routes.js',
    source: "async function assertLibraryCapability(ctx, queryable, siteId) { await ctx.assertSiteCapabilityInTransaction(queryable, ctx, siteId, ctx.actor.user.id, 'content:read'); } function libraryMutationAuthorization(ctx, siteId) { return queryable => assertLibraryCapability(ctx, queryable, siteId); } async function handler(ctx) { const { libraryStore } = ctx; const siteId = 'site'; await libraryStore.delete({ siteId, authorize: libraryMutationAuthorization(ctx, siteId) }); }",
    expectedRuleIds: ['VSSEC-SAST-006']
  },
  {
    id: 'library-mutation-reviewed-wrapper-negative',
    filePath: 'apps/api/src/library-routes.js',
    source: "async function assertLibraryCapability(ctx, queryable, siteId) { await ctx.assertSiteCapabilityInTransaction(queryable, ctx, siteId, ctx.actor.user.id, 'library:manage'); } function libraryMutationAuthorization(ctx, siteId) { return queryable => assertLibraryCapability(ctx, queryable, siteId); } async function handler(ctx) { const { libraryStore } = ctx; const siteId = 'site'; await libraryStore.upload({ siteId, authorize: libraryMutationAuthorization(ctx, siteId) }); }",
    expectedRuleIds: []
  },
  {
    id: 'library-mutation-read-and-unrelated-store-negative',
    filePath: 'apps/api/src/library-routes.js',
    source: "async function handler(ctx) { const { libraryStore } = ctx; const siteId = 'site'; await libraryStore.list({ siteId }); await otherStore.upload({ siteId }); }",
    expectedRuleIds: []
  }
]);
