'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { SAML } = require('@node-saml/node-saml');
const samlRequire = createRequire(require.resolve('@node-saml/node-saml'));
const { SignedXml } = samlRequire('xml-crypto');
const { validateVerifiedSamlProfile } = require('../packages/auth/src/saml');
const { createPgSamlCacheProvider } = require('../packages/auth/src/pg-saml-cache');

const IDP_ISSUER = 'urn:virgoscorpio:test:idp';
const SP_ISSUER = 'https://sp.example.test/saml/metadata';
const ACS_URL = 'https://sp.example.test/api/v1/auth/saml/acs';
const BEARER_METHOD = 'urn:oasis:names:tc:SAML:2.0:cm:bearer';
const EXCLUSIVE_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const ENVELOPED_SIGNATURE = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const idpPublicKey = publicKey.export({ type: 'spki', format: 'pem' });

function instant(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

function signElement(xml, xpath) {
  const signer = new SignedXml({ privateKey });
  signer.signatureAlgorithm = RSA_SHA256;
  signer.canonicalizationAlgorithm = EXCLUSIVE_C14N;
  signer.addReference({
    xpath,
    transforms: [ENVELOPED_SIGNATURE, EXCLUSIVE_C14N],
    digestAlgorithm: SHA256
  });
  signer.computeSignature(xml, { location: { reference: xpath, action: 'append' } });
  return signer.getSignedXml();
}

function createSignedResponse({
  responseId = '_response-1',
  assertionId = '_assertion-1',
  requestId = '_request-1',
  issuer = IDP_ISSUER,
  audience = SP_ISSUER,
  recipient = ACS_URL,
  subjectRequestId = requestId,
  conditionsNotBefore = instant(-30_000),
  conditionsNotOnOrAfter = instant(240_000),
  subjectNotOnOrAfter = instant(240_000),
  tamperAfterSigning = false
} = {}) {
  let xml = [
    '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="', responseId,
    '" Version="2.0" IssueInstant="', instant(), '" Destination="', ACS_URL, '" InResponseTo="', requestId, '">',
    '<saml:Issuer>', issuer, '</saml:Issuer>',
    '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>',
    '<saml:Assertion ID="', assertionId, '" Version="2.0" IssueInstant="', instant(), '">',
    '<saml:Issuer>', issuer, '</saml:Issuer>',
    '<saml:Subject><saml:NameID>user@example.test</saml:NameID>',
    '<saml:SubjectConfirmation Method="', BEARER_METHOD, '">',
    '<saml:SubjectConfirmationData InResponseTo="', subjectRequestId, '" Recipient="', recipient, '" NotOnOrAfter="', subjectNotOnOrAfter, '"/>',
    '</saml:SubjectConfirmation></saml:Subject>',
    '<saml:Conditions NotBefore="', conditionsNotBefore, '" NotOnOrAfter="', conditionsNotOnOrAfter, '">',
    '<saml:AudienceRestriction><saml:Audience>', audience, '</saml:Audience></saml:AudienceRestriction>',
    '</saml:Conditions></saml:Assertion></samlp:Response>'
  ].join('');

  xml = signElement(xml, "//*[local-name(.)='Assertion']");
  xml = signElement(xml, "/*[local-name(.)='Response']");
  if (tamperAfterSigning) xml = xml.replace('user@example.test', 'tampered@example.test');
  return Buffer.from(xml).toString('base64');
}

function createCacheProvider(requestIds = ['_request-1']) {
  const requests = new Map(requestIds.map(id => [id, new Date().toISOString()]));
  const assertions = new Set();
  return {
    async getAsync(key) { return requests.get(key) || null; },
    async removeAsync(key) { requests.delete(key); return null; },
    async saveAsync(key, value) { requests.set(key, value); return value; },
    async saveIfAbsentAsync(key, value) {
      if (assertions.has(key)) return null;
      assertions.add(key);
      return { value, createdAt: Date.now() };
    }
  };
}

function createValidator(cacheProvider) {
  return new SAML({
    entryPoint: 'https://idp.example.test/sso',
    issuer: SP_ISSUER,
    callbackUrl: ACS_URL,
    idpCert: idpPublicKey,
    idpIssuer: IDP_ISSUER,
    audience: SP_ISSUER,
    validateInResponseTo: 'always',
    requestIdExpirationPeriodMs: 8 * 60 * 60 * 1000,
    cacheProvider,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: true,
    acceptedClockSkewMs: 5_000,
    maxAssertionAgeMs: 5 * 60 * 1000
  });
}

async function validateSignedResponse({ cacheProvider, response, config = { idpIssuer: IDP_ISSUER, callbackUrl: ACS_URL } }) {
  const result = await createValidator(cacheProvider).validatePostResponseAsync({ SAMLResponse: response });
  await validateVerifiedSamlProfile(result.profile, config, cacheProvider);
  return result.profile;
}

test('SAML accepts a locally signed response only after signature, issuer, recipient, audience and request binding validation', async () => {
  const cacheProvider = createCacheProvider();
  const profile = await validateSignedResponse({ cacheProvider, response: createSignedResponse() });
  assert.equal(profile.issuer, IDP_ISSUER);
  assert.equal(profile.nameID, 'user@example.test');
  assert.equal(profile.inResponseTo, '_request-1');
});

test('SAML rejects a response whose assertion signature no longer matches its contents', async () => {
  const cacheProvider = createCacheProvider();
  await assert.rejects(
    () => validateSignedResponse({ cacheProvider, response: createSignedResponse({ tamperAfterSigning: true }) }),
    /signature/i
  );
});

test('SAML rejects an assertion from an unexpected issuer after cryptographic validation', async () => {
  const cacheProvider = createCacheProvider();
  await assert.rejects(
    () => validateSignedResponse({ cacheProvider, response: createSignedResponse({ issuer: 'urn:attacker:untrusted-idp' }) }),
    { code: 'ERR_VIRGOSCORPIO_HUB_SAML_ISSUER_MISMATCH' }
  );
});

test('SAML rejects a bearer confirmation addressed to another assertion consumer URL', async () => {
  const cacheProvider = createCacheProvider();
  await assert.rejects(
    () => validateSignedResponse({ cacheProvider, response: createSignedResponse({ recipient: 'https://attacker.example.test/acs' }) }),
    { code: 'ERR_VIRGOSCORPIO_HUB_SAML_RECIPIENT_MISMATCH' }
  );
});

test('SAML rejects a bearer confirmation bound to a different request ID', async () => {
  const cacheProvider = createCacheProvider();
  await assert.rejects(
    () => validateSignedResponse({ cacheProvider, response: createSignedResponse({ subjectRequestId: '_other-request' }) }),
    /InResponseTo|request/i
  );
});

test('SAML rejects an assertion with an unexpected audience', async () => {
  const cacheProvider = createCacheProvider();
  await assert.rejects(
    () => validateSignedResponse({ cacheProvider, response: createSignedResponse({ audience: 'https://attacker.example.test/' }) }),
    /audience mismatch/i
  );
});

test('SAML rejects expired assertion Conditions', async () => {
  const cacheProvider = createCacheProvider();
  await assert.rejects(
    () => validateSignedResponse({
      cacheProvider,
      response: createSignedResponse({ conditionsNotBefore: instant(-120_000), conditionsNotOnOrAfter: instant(-60_000) })
    }),
    /expired|NotOnOrAfter|time/i
  );
});

test('SAML rejects expired bearer SubjectConfirmationData', async () => {
  const cacheProvider = createCacheProvider();
  await assert.rejects(
    () => validateSignedResponse({ cacheProvider, response: createSignedResponse({ subjectNotOnOrAfter: instant(-60_000) }) }),
    /expired|NotOnOrAfter|time|No valid subject confirmation/i
  );
});

test('SAML rejects a profile without a validated outstanding request identifier', async () => {
  const cacheProvider = createCacheProvider();
  const profile = {
    issuer: IDP_ISSUER,
    inResponseTo: '',
    getAssertion() {
      return {
        Assertion: {
          $: { ID: '_missing-request-id' },
          Subject: [{
            SubjectConfirmation: [{
              $: { Method: BEARER_METHOD },
              SubjectConfirmationData: [{ $: { Recipient: ACS_URL, InResponseTo: '' } }]
            }]
          }]
        }
      };
    }
  };
  await assert.rejects(
    () => validateVerifiedSamlProfile(profile, { idpIssuer: IDP_ISSUER, callbackUrl: ACS_URL }, cacheProvider),
    { code: 'ERR_VIRGOSCORPIO_HUB_SAML_REQUEST_BINDING_MISMATCH' }
  );
});

test('SAML rejects replay of the same signed assertion even with a fresh response request ID', async () => {
  const cacheProvider = createCacheProvider(['_request-1', '_request-2']);
  const assertionId = '_replayed-assertion';
  await validateSignedResponse({
    cacheProvider,
    response: createSignedResponse({ assertionId, responseId: '_response-1', requestId: '_request-1' })
  });
  await assert.rejects(
    () => validateSignedResponse({
      cacheProvider,
      response: createSignedResponse({ assertionId, responseId: '_response-2', requestId: '_request-2' })
    }),
    { code: 'ERR_VIRGOSCORPIO_HUB_SAML_ASSERTION_REPLAYED' }
  );
});

test('SAML fails closed when the atomic assertion replay store is unavailable', async () => {
  const cacheProvider = createCacheProvider();
  delete cacheProvider.saveIfAbsentAsync;
  const result = await createValidator(cacheProvider).validatePostResponseAsync({
    SAMLResponse: createSignedResponse()
  });
  await assert.rejects(
    () => validateVerifiedSamlProfile(result.profile, { idpIssuer: IDP_ISSUER, callbackUrl: ACS_URL }, cacheProvider),
    { code: 'ERR_VIRGOSCORPIO_HUB_SAML_REPLAY_STORE' }
  );
});

test('PostgreSQL SAML replay cache atomically inserts each assertion identifier once', async () => {
  const seen = new Set();
  const statements = [];
  const pool = {
    async query(sql, params) {
      statements.push(sql);
      if (seen.has(params[0])) return { rows: [], rowCount: 0 };
      seen.add(params[0]);
      return { rows: [{ cache_value: params[1], created_at: new Date() }], rowCount: 1 };
    }
  };
  const cache = createPgSamlCacheProvider({ pool, issuer: IDP_ISSUER, ttlMs: 8 * 60 * 60 * 1000 });
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    cache.saveIfAbsentAsync('assertion:_one-time-id', 'accepted')
  ));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(results.filter(result => result === null).length, 7);
  assert.equal(statements.length, 8);
  assert.ok(statements[0].includes('ON CONFLICT(cache_key) DO UPDATE'));
  assert.ok(statements[0].includes('WHERE auth_saml_request_cache.expires_at <= now()'));
});
