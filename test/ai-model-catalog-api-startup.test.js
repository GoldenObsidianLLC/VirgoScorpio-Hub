'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiServer } = require('../apps/api/src/server');

async function withServer(fn, envExtra = {}, serverOptions = {}) {
  const server = createApiServer({
    env: { NODE_ENV: 'test', VIRGOSCORPIO_HUB_API_TOKEN: 'test-secret-token', AI_PROVIDER: 'mock', MAX_REQUEST_BYTES: '16384', RATE_LIMIT_MAX_REQUESTS: '100', ...envExtra },
    logger: { error() {} },
    ...serverOptions
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); await server.virgoScorpioHub.close(); }
}

test('API startup requires an exact catalog request-options match for compatible providers', async () => {
  const requestOptions = {
    includeResponseFormat: false,
    includeTemperature: false
  };
  const providerInfo = {
    provider: 'openai-compatible',
    model: 'MiniMax-M4',
    protocol: 'openai-chat-completions',
    mock: false,
    capabilities: {
      jsonSchema: 'endpoint-dependent',
      streaming: 'endpoint-dependent',
      tools: false,
      images: false,
      cancellation: true,
      usage: false
    },
    metadataCapabilities: { usage: false },
    requestOptions
  };
  const aiService = { providerInfo: () => providerInfo };
  const catalogEntry = {
    scope: 'api',
    profileId: 'api-default',
    provider: providerInfo.provider,
    model: providerInfo.model,
    protocol: providerInfo.protocol,
    verifiedAt: new Date().toISOString().slice(0, 10),
    sourceUrl: 'https://platform.minimax.io/docs/api-reference/text-openai-api',
    capabilities: providerInfo.capabilities,
    metadataCapabilities: providerInfo.metadataCapabilities,
    requestOptions
  };
  const startWithCatalog = catalog => withServer(async base => {
    const response = await fetch(base + '/health');
    assert.equal(response.status, 200);
  }, {
    AI_PROVIDER: 'openai-compatible',
    AI_MODEL_CATALOG_REQUIRED: 'true',
    AI_MODEL_CATALOG_JSON: JSON.stringify({ version: 1, entries: [catalog] })
  }, { aiService });

  const missingOptions = { ...catalogEntry };
  delete missingOptions.requestOptions;
  await assert.rejects(
    () => startWithCatalog(missingOptions),
    /requestOptions must exactly match the effective provider request options/
  );
  await assert.rejects(
    () => startWithCatalog({
      ...catalogEntry,
      requestOptions: { includeTemperature: false }
    }),
    /requestOptions must exactly match the effective provider request options/
  );

  await startWithCatalog(catalogEntry);
});
