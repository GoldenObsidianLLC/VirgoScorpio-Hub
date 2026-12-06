'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  AikidoClient,
  collectEvidence,
  fetchAutoFixHistory,
  fetchAutoFixTaskIssues,
  fetchPages,
  isRelevantIssue,
  parseArgs,
  restrictedEvidenceDirectory,
  safeIssueSummary,
  verifyRepository
} = require('../scripts/aikido-evidence-export');

const REPOSITORY = 'GoldenObsidianLLC/VirgoScorpio-Hub';

test('OAuth uses client credentials and protected bearer token for GET requests', async () => {
  const calls = [];
  const client = new AikidoClient({
    clientId: 'test-client',
    clientSecret: 'test-secret',
    minimumRequestIntervalMs: 0,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url).includes('/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'opaque-access-token', expires_in: 3600 }), {
          status: 200, headers: { 'content-type': 'application/json' }
        });
      }
      return new Response(JSON.stringify([{ id: 42 }]), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });

  const response = await client.get('/repositories/code', { page: 0 });
  assert.deepEqual(response.data, [{ id: 42 }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.authorization,
    'Basic ' + Buffer.from('test-client:test-secret').toString('base64'));
  assert.match(calls[0].options.body, /grant_type=client_credentials/);
  assert.equal(calls[1].options.headers.authorization, 'Bearer opaque-access-token');
});

test('401 refreshes OAuth once and transient retries reuse the refreshed token', async () => {
  let tokenRequests = 0;
  let apiRequests = 0;
  const client = new AikidoClient({
    clientId: 'test-client',
    clientSecret: 'test-secret',
    minimumRequestIntervalMs: 0,
    sleep: async () => {},
    fetchImpl: async url => {
      if (String(url).includes('/oauth/token')) {
        tokenRequests += 1;
        return new Response(JSON.stringify({ access_token: 'token-' + tokenRequests, expires_in: 3600 }), {
          status: 200, headers: { 'content-type': 'application/json' }
        });
      }
      apiRequests += 1;
      if (apiRequests === 1) return new Response('{}', { status: 401 });
      if (apiRequests === 2) return new Response('{}', { status: 503 });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });

  const result = await client.get('/issues/export');
  assert.deepEqual(result.data, { ok: true });
  assert.equal(tokenRequests, 2);
  assert.equal(apiRequests, 3);
});

test('OAuth token expiry uses the same injectable clock as request pacing', async () => {
  let now = 1000000;
  let tokenRequests = 0;
  let apiRequests = 0;
  const client = new AikidoClient({
    clientId: 'test-client',
    clientSecret: 'test-secret',
    now: () => now,
    minimumRequestIntervalMs: 0,
    fetchImpl: async url => {
      if (String(url).includes('/oauth/token')) {
        tokenRequests += 1;
        return new Response(JSON.stringify({
          access_token: 'clock-token-' + tokenRequests,
          expires_in: 120
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      apiRequests += 1;
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });

  await client.get('/repositories/code');
  assert.equal(tokenRequests, 1);
  now += 61000;
  await client.get('/issues/export');

  assert.equal(tokenRequests, 2);
  assert.equal(apiRequests, 2);
});

test('Public API requests are paced below Aikido default workspace rate limit', async () => {
  let now = 1000;
  const sleeps = [];
  const client = new AikidoClient({
    clientId: 'test-client',
    clientSecret: 'test-secret',
    now: () => now,
    sleep: async milliseconds => {
      sleeps.push(milliseconds);
      now += milliseconds;
    },
    fetchImpl: async url => {
      if (String(url).includes('/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'paced-token', expires_in: 3600 }), {
          status: 200, headers: { 'content-type': 'application/json' }
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
  });

  await client.get('/repositories/code');
  await client.get('/issues/export');
  assert.deepEqual(sleeps, [3100]);
  assert.equal(now, 4100);
});

test('AutoFix task issue links are collected from the task-specific read endpoint', async () => {
  const calls = [];
  const client = {
    get: async endpoint => {
      calls.push(endpoint);
      return {
        data: [{ id: 42, group_id: 9, type: 'sast', status: 'open' }],
        headers: new Headers()
      };
    }
  };

  const result = await fetchAutoFixTaskIssues(client, ['1001', '1002']);
  assert.deepEqual(calls, [
    '/autofix/history/1001/issues',
    '/autofix/history/1002/issues'
  ]);
  assert.deepEqual(result, {
    byTaskId: {
      1001: [{ id: 42, group_id: 9, type: 'sast', status: 'open' }],
      1002: [{ id: 42, group_id: 9, type: 'sast', status: 'open' }]
    },
    recordCount: 2
  });
  await assert.rejects(() => fetchAutoFixTaskIssues({
    get: async () => ({ data: { unexpected: true }, headers: new Headers() })
  }, ['1003']), /not a record array/);
});

test('repository selection requires exact GitHub identity and explicit confirmation', () => {
  const repositories = [{
    id: 17,
    name: 'VirgoScorpio-Hub',
    remote_url: 'https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub.git'
  }];
  assert.equal(verifyRepository(repositories, '17', REPOSITORY), repositories[0]);
  assert.throws(() => verifyRepository(repositories, '17', 'another/repository'), /Explicitly confirm/);
  assert.throws(() => verifyRepository(repositories, '18', REPOSITORY), /was not listed/);
  assert.throws(() => verifyRepository([{
    id: 19,
    name: 'VirgoScorpio-Hub',
    remote_url: 'https://github.com/another-owner/VirgoScorpio-Hub.git'
  }], '19', REPOSITORY), /does not exactly match/);
  assert.throws(() => verifyRepository([{
    id: 20,
    name: 'VirgoScorpio-Hub',
    remote_url: 'https://github.com.evil/GoldenObsidianLLC/VirgoScorpio-Hub.git'
  }], '20', REPOSITORY), /does not exactly match/);
  assert.throws(() => verifyRepository([{ id: 21, name: 'VirgoScorpio-Hub' }], '21', REPOSITORY), /identity cannot be verified/);
  assert.throws(() => verifyRepository([{ id: 24, remote_url: 'https://operator:secret@github.com/GoldenObsidianLLC/VirgoScorpio-Hub.git' }], '24', REPOSITORY), /does not exactly match/);
  assert.throws(() => verifyRepository([{ id: 25, remote_url: 'https://github.com:8443/GoldenObsidianLLC/VirgoScorpio-Hub.git' }], '25', REPOSITORY), /does not exactly match/);
  assert.throws(() => verifyRepository([{ id: 26, remote_url: 'https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub.git', clone_url: 'https://github.com/another-owner/VirgoScorpio-Hub.git' }], '26', REPOSITORY), /does not exactly match/);
  assert.equal(verifyRepository([{
    id: 22,
    full_name: REPOSITORY
  }], '22', REPOSITORY).full_name, REPOSITORY);
  assert.equal(verifyRepository([{
    id: 23,
    remote_url: 'git@github.com:GoldenObsidianLLC/VirgoScorpio-Hub.git'
  }], '23', REPOSITORY).id, 23);
});

test('AutoFix history follows X-Has-Next-Page and fails closed on ambiguous full pages', async () => {
  let page = 0;
  const client = {
    get: async (_endpoint, params) => {
      page = params.page;
      return {
        data: [{ id: page + 1 }],
        headers: new Headers({ 'x-has-next-page': page === 0 ? 'true' : 'false' })
      };
    }
  };
  const tasks = await fetchAutoFixHistory(client);
  assert.deepEqual(tasks, [{ id: 1 }, { id: 2 }]);

  const ambiguousClient = {
    get: async () => ({
      data: Array.from({ length: 20 }, (_, index) => ({ id: index + 1 })),
      headers: new Headers()
    })
  };
  await assert.rejects(() => fetchAutoFixHistory(ambiguousClient, { maxPages: 1 }), /omitted X-Has-Next-Page/);
});

test('paged repository enumeration stops only after a short page', async () => {
  const calls = [];
  const client = {
    get: async (_endpoint, params) => {
      calls.push(params.page);
      return { data: params.page === 0 ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }] };
    }
  };
  const result = await fetchPages(client, '/repositories/code', {}, 2);
  assert.deepEqual(result, [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(calls, [0, 1]);
});

test('SAST and secret issue types are included without depending on one vendor spelling', () => {
  assert.equal(isRelevantIssue({ type: 'sast' }), true);
  assert.equal(isRelevantIssue({ type: 'leaked_secret' }), true);
  assert.equal(isRelevantIssue({ type: 'secret_history' }), true);
  assert.equal(isRelevantIssue({ type: 'dependency' }), false);
  assert.equal(isRelevantIssue({ type: undefined }), false);
});

test('redacted summary excludes arbitrary evidence and secret-bearing fields', () => {
  const summary = safeIssueSummary({
    id: 5,
    group_id: 9,
    type: 'sast',
    severity: 'High',
    affected_file: 'packages/example.js',
    start_line: 12,
    evidence: 'source excerpt that must not be included',
    leaked_secret: 'must-not-be-included',
    description: 'may contain scanner code excerpts'
  });
  assert.deepEqual(summary, {
    id: 5,
    group_id: 9,
    type: 'sast',
    affected_file: 'packages/example.js',
    start_line: 12,
    severity: 'High'
  });
  assert.equal(JSON.stringify(summary).includes('must-not-be-included'), false);
});

test('redacted summaries reject nested vendor objects and bound string/array metadata', () => {
  const longPath = 'a'.repeat(600);
  const summary = safeIssueSummary({
    id: 7,
    rule: { name: 'rule-name', description: 'nested detail must not be copied' },
    severity_score: { raw: 'unexpected nested value' },
    affected_file: longPath,
    cwe_classes: ['CWE-79', { id: 'must-not-be-included' }, 'CWE-89'],
    first_detected_at: 1700000000
  });

  assert.deepEqual(summary, {
    id: 7,
    affected_file: longPath.slice(0, 512),
    cwe_classes: ['CWE-79', 'CWE-89'],
    first_detected_at: 1700000000
  });
  assert.equal(JSON.stringify(summary).includes('nested detail'), false);
  assert.equal(JSON.stringify(summary).includes('unexpected nested'), false);
  assert.equal(JSON.stringify(summary).includes('must-not-be-included'), false);
});

test('evidence output must be outside the repository and already exist', t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'aikido-export-test-'));
  const repo = path.join(parent, 'repo');
  const externalEvidence = path.join(parent, 'restricted-evidence');
  fs.mkdirSync(repo);
  fs.mkdirSync(externalEvidence);
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));

  assert.equal(restrictedEvidenceDirectory(repo, externalEvidence), fs.realpathSync(externalEvidence));
  fs.mkdirSync(path.join(repo, 'artifacts'));
  assert.throws(() => restrictedEvidenceDirectory(repo, path.join(repo, 'artifacts')), /outside the Git working tree/);
  assert.throws(() => restrictedEvidenceDirectory(repo, path.join(parent, 'does-not-exist')), /ENOENT/);
});

test('Retry-After seconds and HTTP dates are honored; excessive waits fail closed', async () => {
  async function runWithHeader(retryAfter, now) {
    const sleeps = [];
    let apiRequests = 0;
    const client = new AikidoClient({
      clientId: 'test-client',
      clientSecret: 'test-secret',
      now: () => now,
      minimumRequestIntervalMs: 0,
      sleep: async milliseconds => { sleeps.push(milliseconds); },
      fetchImpl: async url => {
        if (String(url).includes('/oauth/token')) {
          return new Response(JSON.stringify({ access_token: 'retry-token', expires_in: 3600 }), {
            status: 200, headers: { 'content-type': 'application/json' }
          });
        }
        apiRequests += 1;
        if (apiRequests === 1) return new Response('{}', { status: 429, headers: { 'retry-after': retryAfter } });
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
      }
    });
    await client.get('/issues/export');
    return { sleeps, apiRequests };
  }

  const now = Date.UTC(2026, 11, 5, 12, 0, 0);
  assert.deepEqual(await runWithHeader('2', now), { sleeps: [2000], apiRequests: 2 });
  assert.deepEqual(await runWithHeader(new Date(now + 5000).toUTCString(), now), {
    sleeps: [5000], apiRequests: 2
  });

  let apiRequests = 0;
  const client = new AikidoClient({
    clientId: 'test-client',
    clientSecret: 'test-secret',
    minimumRequestIntervalMs: 0,
    sleep: async () => {},
    fetchImpl: async url => {
      if (String(url).includes('/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'retry-token', expires_in: 3600 }), {
          status: 200, headers: { 'content-type': 'application/json' }
        });
      }
      apiRequests += 1;
      return new Response('{}', { status: 429, headers: { 'retry-after': '301' } });
    }
  });
  await assert.rejects(() => client.get('/issues/export'), /longer than five minutes/);
  assert.equal(apiRequests, 1);
});

test('collector writes all-status evidence, linked AutoFix records, and a verified redacted manifest externally', async t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'aikido-collector-e2e-'));
  const repoRoot = path.join(parent, 'repo');
  const evidencePath = path.join(parent, 'restricted-evidence');
  fs.mkdirSync(repoRoot);
  fs.mkdirSync(evidencePath);
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));

  const rawSecretFixture = 'SENSITIVE-RAW-ISSUE-FIXTURE';
  const issue = {
    id: 101,
    group_id: 201,
    type: 'sast',
    status: 'open',
    severity: 'High',
    affected_file: 'src/auth.js',
    start_line: 7,
    first_detected_at: 1700000000,
    evidence: rawSecretFixture
  };
  const task = {
    id: 301,
    type: 'sast',
    status: { nested: rawSecretFixture },
    autofix_target: { code_repo_id: 7, location: 'L'.repeat(600), title: 'Fix auth finding' },
    triggered_at: 1700000002,
    finished_at: { nested: rawSecretFixture },
    pull_request: { url: { nested: rawSecretFixture } }
  };
  const calls = [];
  const client = {
    get: async (endpoint, params = {}) => {
      calls.push({ endpoint, params });
      let data;
      if (endpoint === '/issues/export') {
        assert.deepEqual(params, {
          format: 'json',
          filter_status: 'all',
          filter_code_repo_id: '7'
        });
        data = [
          issue,
          { id: 102, group_id: 202, type: 'dependency', status: 'closed', affected_file: 'package-lock.json' }
        ];
      } else if (endpoint === '/issues/101') {
        data = { id: 101, source_excerpt: rawSecretFixture };
      } else if (endpoint === '/issues/groups/201') {
        data = { id: 201, details: rawSecretFixture };
      } else if (endpoint === '/autofix/history') {
        data = [task];
      } else if (endpoint === '/autofix/history/301/issues') {
        data = [{ id: 101, group_id: 201, type: 'sast', severity: 'High', evidence: rawSecretFixture }];
      } else if (endpoint === '/report/activityLog') {
        data = [{
          id: { nested: rawSecretFixture },
          timestamp: 'T'.repeat(600),
          action: params.action_filter,
          issue_id: { nested: rawSecretFixture },
          grouped_issue_id: 201,
          comment: rawSecretFixture
        }];
      } else {
        throw new Error('Unexpected mocked endpoint: ' + endpoint);
      }
      return { data, headers: new Headers({ 'x-has-next-page': 'false' }) };
    }
  };

  const result = await collectEvidence({
    client,
    repositories: [{
      id: 7,
      name: { nested: rawSecretFixture },
      full_name: REPOSITORY,
      remote_url: 'https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub.git'
    }],
    repositoryId: '7',
    repoRoot,
    evidencePath
  });

  assert.equal(result.issueCount, 2);
  assert.equal(result.relevantCount, 1);
  assert.equal(result.taskCount, 1);
  assert.equal(result.taskIssueCount, 1);
  assert.equal(path.relative(repoRoot, result.output).startsWith('..'), true);

  const rawIssues = JSON.parse(fs.readFileSync(path.join(result.output, 'issues-all-statuses.json'), 'utf8'));
  assert.equal(rawIssues.length, 2);
  assert.equal(rawIssues[0].evidence, rawSecretFixture);

  const summaryText = fs.readFileSync(path.join(result.output, 'summary-redacted.json'), 'utf8');
  assert.equal(summaryText.includes(rawSecretFixture), false);
  const summary = JSON.parse(summaryText);
  assert.equal(summary.repository.name, null);
  assert.equal(summary.counts.allStatusIssues, 2);
  assert.equal(summary.counts.sastAndSecretHistoryIssues, 1);
  assert.equal(summary.autoFixTasks[0].targetIssues[0].id, 101);
  assert.equal(summary.autoFixTasks[0].status, null);
  assert.equal(summary.autoFixTasks[0].location.length, 512);
  assert.equal(summary.autoFixTasks[0].finished_at, null);
  assert.equal(summary.autoFixTasks[0].pull_request_url, null);
  assert.equal(summary.activity.autofix_pr_created[0].id, null);
  assert.equal(summary.activity.autofix_pr_created[0].timestamp.length, 512);
  assert.equal(summary.activity.autofix_pr_created[0].issue_id, null);
  assert.equal(summary.activity.autofix_pr_created[0].grouped_issue_id, 201);

  const manifest = JSON.parse(fs.readFileSync(path.join(result.output, 'manifest.json'), 'utf8'));
  assert.equal(manifest.collectionMode, 'read-only');
  assert.equal(manifest.rawEvidenceMayContainSensitiveVendorData, true);
  assert.equal(manifest.files.some(file => file.file === 'summary-redacted.json'), true);
  assert.equal(manifest.files.some(file => file.file === 'manifest.json'), false);
  for (const file of manifest.files) {
    const bytes = fs.readFileSync(path.join(result.output, file.file));
    assert.equal(bytes.length, file.bytes);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256);
  }

  assert.equal(calls.some(call => call.endpoint === '/issues/groups/201'), true);
  assert.equal(calls.some(call => call.endpoint === '/autofix/history/301/issues'), true);
  assert.equal(calls.some(call => call.endpoint === '/report/activityLog'), true);
});

test('CLI requires an explicit repository ID and exact repository confirmation', () => {
  assert.throws(() => parseArgs([]), /--repo-id/);
  assert.deepEqual(parseArgs(['--help']), {
    list: false, repoId: null, confirmation: null, help: true
  });
  assert.deepEqual(parseArgs(['--list-repositories']), {
    list: true, repoId: null, confirmation: null, help: false
  });
  assert.deepEqual(parseArgs(['--repo-id', '17', '--confirm-repo', REPOSITORY]), {
    list: false, repoId: '17', confirmation: REPOSITORY, help: false
  });
  assert.throws(() => parseArgs(['--list-repositories', '--repo-id', '17']), /cannot be combined/);
});
