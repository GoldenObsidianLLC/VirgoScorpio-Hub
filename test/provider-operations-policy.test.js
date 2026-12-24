'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createAIProviderOperationsPolicy,
  parseAIProviderOperationsPolicyRequired
} = require('../packages/ai/src/provider-operations-policy');

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const providerInfo = {
  provider: 'openai-compatible',
  model: 'pinned-model',
  protocol: 'chat-completions',
  endpointBaseUrl: 'https://gateway.example/v1',
  mock: false
};
const binding = { profileId: 'gateway-primary', providerInfo };
const entry = {
  scope: 'worker',
  profileId: 'gateway-primary',
  provider: providerInfo.provider,
  model: providerInfo.model,
  protocol: providerInfo.protocol,
  endpointBaseUrl: providerInfo.endpointBaseUrl,
  serviceOwnerTeam: 'platform-ai',
  onCallTeam: 'platform-oncall',
  costOwnerTeam: 'finops-ai',
  dataOwnerTeam: 'data-governance',
  alertRoute: 'ai-provider-alerts',
  runbookUrl: 'https://ops.example/runbooks/ai-provider',
  incidentResponseUrl: 'https://ops.example/incidents/ai',
  rollbackUrl: 'https://ops.example/runbooks/ai-rollback',
  dashboardUrl: 'https://ops.example/dashboards/ai-provider',
  alertingEvidenceUrl: 'https://ops.example/evidence/ai-alert-test',
  verifiedAt: '2026-12-24'
};
function create(overrides = {}, options = {}) {
  return createAIProviderOperationsPolicy({
    rawJson: JSON.stringify({ version: 1, maxAgeDays: 30, entries: [{ ...entry, ...overrides }] }),
    scope: 'worker',
    providers: [binding],
    now: NOW,
    ...options
  });
}

test('operations policy binds service, on-call, cost and data owners to exact provider deployment identity', () => {
  const policy = create();
  assert.equal(policy.configured, true);
  assert.equal(policy.get('gateway-primary').serviceOwnerTeam, 'platform-ai');
  assert.equal(policy.get('gateway-primary').onCallTeam, 'platform-oncall');
  assert.equal(policy.get('gateway-primary').costOwnerTeam, 'finops-ai');
  assert.equal(policy.get('gateway-primary').dataOwnerTeam, 'data-governance');
  assert.equal(policy.get('gateway-primary').alertRoute, 'ai-provider-alerts');
  assert.equal(policy.get('gateway-primary').endpointBaseUrl, providerInfo.endpointBaseUrl);
});

test('missing operations evidence is optional by default and required mode fails closed for external providers', () => {
  assert.equal(createAIProviderOperationsPolicy({
    scope: 'worker', providers: [binding], now: NOW
  }).configured, false);
  assert.throws(() => createAIProviderOperationsPolicy({
    scope: 'worker', providers: [binding], required: true, now: NOW
  }), { code: 'ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OPERATIONS_POLICY_REQUIRED' });
});

test('provider identity drift, stale evidence, and unknown fields fail closed', () => {
  assert.throws(() => create({ model: 'different-model' }), /identity does not match/);
  assert.throws(() => create({ endpointBaseUrl: 'https://other.example/v1' }), /identity does not match/);
  assert.throws(() => create({ verifiedAt: '2026-11-01' }), /stale/);
  assert.throws(() => create({ undocumentedField: true }), /unsupported or missing/);
});

test('ownership, alert route and evidence URLs must be explicit and safe', () => {
  assert.throws(() => create({ serviceOwnerTeam: 'Justin' }), /team\/route identifier/);
  assert.throws(() => create({ onCallTeam: 'on call' }), /team\/route identifier/);
  assert.throws(() => create({ alertRoute: 'https://pager.example' }), /team\/route identifier/);
  assert.throws(() => create({ runbookUrl: 'http://ops.example/runbook' }), /HTTPS evidence URL/);
  assert.throws(() => create({ incidentResponseUrl: 'https://user:pass@ops.example/incident' }), /HTTPS evidence URL/);
  assert.throws(() => create({ dashboardUrl: 'https://ops.example/dashboard?token=secret' }), /HTTPS evidence URL/);
  assert.throws(() => create({ rollbackUrl: 'https://ops.example/rollback#private' }), /HTTPS evidence URL/);
});

test('API operations policy uses the fixed api-default profile ID', () => {
  const apiEntry = { ...entry, scope: 'api', profileId: 'api-default' };
  const apiBinding = { profileId: 'api-default', providerInfo };
  const policy = createAIProviderOperationsPolicy({
    rawJson: JSON.stringify({ version: 1, maxAgeDays: 30, entries: [apiEntry] }),
    scope: 'api',
    providers: [apiBinding],
    now: NOW
  });
  assert.equal(policy.get('api-default').profileId, 'api-default');
});

test('required flag accepts only explicit boolean values', () => {
  assert.equal(parseAIProviderOperationsPolicyRequired(undefined), false);
  assert.equal(parseAIProviderOperationsPolicyRequired('true'), true);
  assert.equal(parseAIProviderOperationsPolicyRequired(false), false);
  assert.throws(() => parseAIProviderOperationsPolicyRequired('yes'), /must be true or false/);
});

test('operations policy schema is versioned, strict and binds all required ownership/evidence fields', () => {
  const schema = require('../config/ai-provider-operations-policy.schema.json');
  assert.equal(schema.properties.version.const, 1);
  assert.equal(schema.properties.maxAgeDays.maximum, 365);
  assert.equal(schema.properties.entries.maxItems, 128);
  assert.equal(schema.$defs.entry.additionalProperties, false);
  for (const field of ['serviceOwnerTeam', 'onCallTeam', 'costOwnerTeam', 'dataOwnerTeam', 'alertRoute', 'runbookUrl', 'incidentResponseUrl', 'rollbackUrl', 'dashboardUrl', 'alertingEvidenceUrl']) {
    assert.ok(schema.$defs.entry.required.includes(field));
  }
});
