'use strict';

const REVISION = 'c88b53594aa6b75ea3993f2dd614145fd5e0118f';
const DEFAULT_NOW = Date.parse('2026-11-07T12:00:00.000Z');

function validManifest(now = DEFAULT_NOW) {
  const minutesAgo = minutes => new Date(now - minutes * 60_000).toISOString();
  return {
    schemaVersion: 1,
    environment: 'production',
    deploymentId: 'virgoscorpio-hub-prod-region-a',
    sourceRevision: REVISION,
    decision: {
      status: 'approved',
      approvedAt: minutesAgo(120),
      approvedBy: 'team:platform-architecture',
      changeReference: 'change:asset-delivery-2026-117'
    },
    providers: {
      objectStorage: {
        provider: 'AWS S3', service: 'Production private media bucket',
        verificationReference: 'artifact:asset-origin-policy-2026-11-07'
      },
      edge: {
        provider: 'Cloudflare', service: 'Production public API edge',
        verificationReference: 'artifact:asset-edge-policy-2026-11-07'
      },
      reverseProxy: {
        provider: 'nginx', service: 'Production API reverse proxy',
        verificationReference: 'artifact:asset-proxy-policy-2026-11-07'
      }
    },
    origin: {
      anonymousObjectReadDenied: true,
      publicAccessBlocked: true,
      approvedReadIdentityReference: 'identity:virgoscorpio-hub-api-read',
      privateBucketEvidence: 'artifact:private-bucket-policy-2026-11-07'
    },
    delivery: {
      routes: ['/media/', '/library/public/'].map(prefix => ({
        prefix,
        cacheMode: 'bypass',
        originCacheControlHonored: true,
        sharedCacheStoresResponses: false,
        successCacheControl: 'private, no-store',
        maxSuccessTtlSeconds: 0,
        maxNegativeTtlSeconds: 0,
        directObjectRedirects: false
      }))
    },
    legacyUrls: {
      disposition: 'purged',
      verifiedAt: minutesAgo(165),
      evidenceReference: 'artifact:legacy-asset-purge-2026-11-07',
      purgedAt: minutesAgo(180)
    },
    probes: {
      originAnonymousReadDenial: { reference: 'run:origin-anonymous-denial-2026-11-07', executedAt: minutesAgo(160), statusCode: 403, cacheControl: 'private, no-store', cacheable: false },
      originSuccessNoStore: { reference: 'run:origin-no-store-2026-11-07', executedAt: minutesAgo(155), statusCode: 200, cacheControl: 'private, no-store', cacheable: false },
      edgeSuccessNoStore: { reference: 'run:edge-no-store-2026-11-07', executedAt: minutesAgo(150), statusCode: 200, cacheControl: 'private, no-store', cacheable: false },
      originRevocation: { reference: 'run:origin-revocation-2026-11-07', executedAt: minutesAgo(145), statusCode: 404, cacheControl: 'private, no-store', cacheable: false },
      edgeRevocation: { reference: 'run:edge-revocation-2026-11-07', executedAt: minutesAgo(140), statusCode: 404, cacheControl: 'private, no-store', cacheable: false }
    },
    owners: {
      serviceOwner: 'team:platform-engineering',
      securityOwner: 'team:platform-security'
    }
  };
}


module.exports = { validManifest, REVISION };
