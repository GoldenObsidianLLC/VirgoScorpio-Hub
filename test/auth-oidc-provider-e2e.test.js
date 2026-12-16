'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { createAuthRouteHandlers } = require('../apps/api/src/auth-routes');

const CLIENT_ID = 'virgoscorpio-hub-e2e-client';
const CLIENT_SECRET = 'local-test-client-secret';
const REDIRECT_URI = 'https://app.example.test/api/v1/auth/oidc/callback';
const AUTH_CODE = 'local-test-authorization-code';

function jsonResponse(res, statusCode, body) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(statusCode, {
    'content-type': 'application/json',
    'content-length': payload.length,
    'cache-control': 'no-store'
  });
  res.end(payload);
}

function createIdToken(privateKey, kid, claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signingInput = header + '.' + payload;
  const signature = sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url');
  return signingInput + '.' + signature;
}

function captureResponse() {
  return {
    statusCode: null,
    headers: {},
    writeHead(statusCode, headers = {}) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end() {}
  };
}

async function createFixture(t, options = {}) {
  const signingPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const alternatePair = options.invalidSignature
    ? generateKeyPairSync('rsa', { modulusLength: 2048 })
    : null;
  const keyId = 'local-oidc-signing-key';
  const publicJwk = {
    ...signingPair.publicKey.export({ format: 'jwk' }),
    kid: keyId,
    use: 'sig',
    alg: 'RS256'
  };
  let issuer;
  let savedState = null;
  let consumedStates = 0;
  let loginCalls = 0;
  let authorizationRequest = null;
  let tokenRequest = null;
  let providerError = null;

  const provider = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, issuer);
      if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
        return jsonResponse(res, 200, {
          issuer: options.discoveryIssuer || issuer,
          authorization_endpoint: issuer + '/authorize',
          token_endpoint: issuer + '/token',
          jwks_uri: issuer + '/jwks',
          id_token_signing_alg_values_supported: ['RS256']
        });
      }
      if (req.method === 'GET' && url.pathname === '/authorize') {
        authorizationRequest = Object.fromEntries(url.searchParams.entries());
        return jsonResponse(res, 200, { status: 'authorization-request-recorded' });
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        tokenRequest = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
        const challenge = authorizationRequest && authorizationRequest.code_challenge;
        const actualChallenge = createHash('sha256')
          .update(tokenRequest.code_verifier || '')
          .digest('base64url');
        if (
          tokenRequest.grant_type !== 'authorization_code' ||
          tokenRequest.code !== AUTH_CODE ||
          tokenRequest.client_id !== CLIENT_ID ||
          tokenRequest.client_secret !== CLIENT_SECRET ||
          tokenRequest.redirect_uri !== REDIRECT_URI ||
          !challenge ||
          !tokenRequest.code_verifier ||
          tokenRequest.code_verifier.length < 40 ||
          actualChallenge !== challenge ||
          authorizationRequest.code_challenge_method !== 'S256'
        ) {
          return jsonResponse(res, 400, { error: 'invalid_grant' });
        }

        const now = Math.floor(Date.now() / 1000);
        const claims = {
          iss: issuer,
          aud: CLIENT_ID,
          exp: now + 300,
          iat: now,
          nonce: savedState && savedState.nonce,
          sub: 'provider-subject-123',
          email: 'oidc-user@example.test',
          email_verified: true,
          name: 'OIDC E2E User',
          ...(options.claims || {})
        };
        const tokenKey = alternatePair ? alternatePair.privateKey : signingPair.privateKey;
        const tokenKid = options.unknownKid ? 'unknown-signing-key' : keyId;
        return jsonResponse(res, 200, {
          access_token: 'not-used-by-the-application',
          token_type: 'Bearer',
          expires_in: 300,
          id_token: createIdToken(tokenKey, tokenKid, claims)
        });
      }
      if (req.method === 'GET' && url.pathname === '/jwks') {
        return jsonResponse(res, 200, { keys: [publicJwk] });
      }
      return jsonResponse(res, 404, { error: 'not_found' });
    } catch (error) {
      providerError = error;
      return jsonResponse(res, 500, { error: 'provider_test_error' });
    }
  });

  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  issuer = 'http://127.0.0.1:' + provider.address().port;
  t.after(async () => {
    provider.closeAllConnections?.();
    await new Promise(resolve => provider.close(resolve));
  });

  const env = {
    NODE_ENV: 'test',
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: CLIENT_ID,
    OIDC_CLIENT_SECRET: CLIENT_SECRET,
    OIDC_REDIRECT_URI: REDIRECT_URI
  };
  const identity = {
    async createOidcState(request) {
      assert.equal(savedState, null);
      savedState = { ...request, consumed: false };
    },
    async consumeOidcState({ state }) {
      assert.ok(savedState);
      assert.equal(state, savedState.state);
      assert.equal(savedState.consumed, false, 'OIDC state must be single-use');
      savedState.consumed = true;
      consumedStates += 1;
      return {
        nonce: savedState.nonce,
        verifier: savedState.verifier,
        issuer: savedState.issuer
      };
    },
    async loginFederated(input) {
      loginCalls += 1;
      assert.equal(input.issuer, issuer);
      assert.equal(input.subject, 'provider-subject-123');
      assert.equal(input.email, 'oidc-user@example.test');
      assert.equal(input.userAgent, 'VirgoScorpio OIDC E2E');
      return {
        token: 'local-session-token',
        csrf: 'local-csrf-token',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        mfaRequired: false
      };
    }
  };

  const routes = createAuthRouteHandlers({
    identity,
    env,
    secureCookies: true,
    maxBody: 16_384,
    allowRequest: () => ({ allowed: true, remaining: 100 }),
    sendJson: () => {},
    fail: (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code }),
    readJson: async () => ({}),
    readForm: async () => ({}),
    sameSecret: () => true
  });

  return {
    issuer,
    routes,
    get savedState() { return savedState; },
    get consumedStates() { return consumedStates; },
    get loginCalls() { return loginCalls; },
    get authorizationRequest() { return authorizationRequest; },
    get tokenRequest() { return tokenRequest; },
    get providerError() { return providerError; }
  };
}

async function startBrowserFlow(fixture) {
  const response = captureResponse();
  const req = {
    method: 'GET',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { 'user-agent': 'VirgoScorpio OIDC E2E' }
  };
  const url = new URL('https://app.example.test/api/v1/auth/oidc/start');
  assert.equal(
    await fixture.routes.handlePublic({ req, res: response, url, requestId: 'oidc-e2e-start' }),
    true
  );
  assert.equal(response.statusCode, 302);
  assert.ok(response.headers.location);
  assert.equal(typeof response.headers['set-cookie'], 'string');

  const cookie = response.headers['set-cookie'].split(';', 1)[0];
  const authorizationUrl = new URL(response.headers.location);
  const authorizationResponse = await fetch(authorizationUrl);
  assert.equal(authorizationResponse.status, 200);
  return { cookie, authorizationUrl };
}

async function completeBrowserFlow(fixture, flow) {
  const response = captureResponse();
  const url = new URL('https://app.example.test/api/v1/auth/oidc/callback');
  url.searchParams.set('code', AUTH_CODE);
  url.searchParams.set('state', flow.authorizationUrl.searchParams.get('state'));
  const req = {
    method: 'GET',
    socket: { remoteAddress: '127.0.0.1' },
    headers: {
      cookie: flow.cookie,
      'user-agent': 'VirgoScorpio OIDC E2E'
    }
  };
  const handled = await fixture.routes.handlePublic({
    req,
    res: response,
    url,
    requestId: 'oidc-e2e-callback'
  });
  return { handled, response };
}

test('OIDC browser flow completes against a local RS256 provider with discovery, PKCE, nonce and browser binding', async t => {
  const fixture = await createFixture(t);
  const flow = await startBrowserFlow(fixture);
  const authorization = flow.authorizationUrl.searchParams;

  assert.equal(authorization.get('response_type'), 'code');
  assert.equal(authorization.get('client_id'), CLIENT_ID);
  assert.equal(authorization.get('redirect_uri'), REDIRECT_URI);
  assert.equal(authorization.get('scope'), 'openid email profile');
  assert.equal(authorization.get('state'), fixture.savedState.state);
  assert.equal(authorization.get('nonce'), fixture.savedState.nonce);
  assert.equal(authorization.get('code_challenge_method'), 'S256');
  assert.equal(fixture.authorizationRequest.state, fixture.savedState.state);

  const result = await completeBrowserFlow(fixture, flow);
  assert.equal(result.handled, true);
  assert.equal(result.response.statusCode, 303);
  assert.equal(result.response.headers.location, '/admin');
  assert.equal(fixture.consumedStates, 1);
  assert.equal(fixture.loginCalls, 1);
  assert.equal(fixture.providerError, null);
  assert.equal(fixture.tokenRequest.grant_type, 'authorization_code');
  assert.equal(fixture.tokenRequest.code_verifier, fixture.savedState.verifier);

  const cookies = result.response.headers['set-cookie'];
  assert.ok(Array.isArray(cookies));
  assert.ok(cookies.some(cookie => cookie.startsWith('vsh_session=local-session-token;')));
  assert.ok(cookies.some(cookie => cookie.startsWith('vsh_csrf=local-csrf-token;')));
  assert.ok(cookies.some(cookie => cookie.startsWith('vsh_oidc_state=;') && cookie.includes('Max-Age=0')));
});

const invalidTokenScenarios = [
  {
    name: 'issuer mismatch',
    options: { claims: { iss: 'https://attacker.example.test' } },
    code: 'ERR_VIRGOSCORPIO_HUB_OIDC_CLAIMS_INVALID'
  },
  {
    name: 'audience mismatch',
    options: { claims: { aud: 'another-client' } },
    code: 'ERR_VIRGOSCORPIO_HUB_OIDC_CLAIMS_INVALID'
  },
  {
    name: 'nonce mismatch',
    options: { claims: { nonce: 'attacker-controlled-nonce' } },
    code: 'ERR_VIRGOSCORPIO_HUB_OIDC_CLAIMS_INVALID'
  },
  {
    name: 'expired ID token',
    options: { claims: { exp: 1 } },
    code: 'ERR_VIRGOSCORPIO_HUB_OIDC_CLAIMS_INVALID'
  },
  {
    name: 'unverified email',
    options: { claims: { email_verified: false } },
    code: 'ERR_VIRGOSCORPIO_HUB_OIDC_CLAIMS_INVALID'
  },
  {
    name: 'signature from an untrusted key',
    options: { invalidSignature: true },
    code: 'ERR_VIRGOSCORPIO_HUB_OIDC_CLAIMS_INVALID'
  },
  {
    name: 'unknown signing key identifier',
    options: { unknownKid: true },
    code: 'ERR_VIRGOSCORPIO_HUB_OIDC_SIGNING_KEY_INVALID'
  }
];

for (const scenario of invalidTokenScenarios) {
  test('OIDC callback rejects ' + scenario.name + ' before creating a session', async t => {
    const fixture = await createFixture(t, scenario.options);
    const flow = await startBrowserFlow(fixture);
    await assert.rejects(
      completeBrowserFlow(fixture, flow),
      error => error.statusCode === 401 && error.code === scenario.code
    );
    assert.equal(fixture.consumedStates, 1);
    assert.equal(fixture.loginCalls, 0);
    assert.equal(fixture.providerError, null);
  });
}
