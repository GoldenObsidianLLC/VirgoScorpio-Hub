'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TOKEN_URL = 'https://app.aikido.dev/api/oauth/token';
const API_URL = 'https://app.aikido.dev/api/public/v1';
const REPOSITORY = 'GoldenObsidianLLC/VirgoScorpio-Hub';
function isRelevantIssue(issue) {
  const type = String((issue && issue.type) || '').toLowerCase();
  return type.includes('sast') || type.includes('secret');
}
const ACTIVITY_ACTIONS = ['autofix_pr_created', 'closed', 'ignored', 're_open', 'unsnoozed'];
const MAX_PAGES = 1000;
const RETRIES = 3;
const DEFAULT_API_REQUEST_INTERVAL_MS = 3100;
const MAX_RETRY_AFTER_MS = 300000;

function rowsFrom(payload, label) {
  if (Array.isArray(payload)) return payload;
  for (const key of ['items', 'results', 'issues', 'repositories', 'data']) {
    if (Array.isArray(payload && payload[key])) return payload[key];
  }
  throw new Error('Aikido ' + label + ' response is not a record array.');
}

class AikidoClient {
  constructor(options = {}) {
    const clientId = options.clientId;
    const clientSecret = options.clientSecret;
    if (!clientId || !clientSecret) throw new Error('AIKIDO_CLIENT_ID and AIKIDO_CLIENT_SECRET are required.');
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.now = options.now || Date.now;
    this.minimumRequestIntervalMs = Number.isFinite(options.minimumRequestIntervalMs)
      ? Math.max(0, options.minimumRequestIntervalMs)
      : DEFAULT_API_REQUEST_INTERVAL_MS;
    this.lastApiRequestAt = null;
    if (typeof this.fetchImpl !== 'function') throw new Error('Fetch is unavailable.');
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.token = null;
    this.expiresAt = 0;
  }

  async accessToken(forceRefresh = false) {
    if (!forceRefresh && this.token && this.expiresAt > this.now() + 60000) return this.token;
    const basic = Buffer.from(this.clientId + ':' + this.clientSecret).toString('base64');
    let response;
    try {
      response = await this.fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: {
          authorization: 'Basic ' + basic,
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded'
        },
        body: 'grant_type=client_credentials',
        signal: AbortSignal.timeout(30000)
      });
    } catch {
      throw new Error('Aikido OAuth request failed; network details were suppressed.');
    }
    if (!response.ok) throw new Error('Aikido OAuth failed with HTTP ' + response.status + '.');
    let payload;
    try { payload = await response.json(); } catch { throw new Error('Aikido OAuth returned invalid JSON.'); }
    if (!payload || typeof payload.access_token !== 'string' || !payload.access_token) {
      throw new Error('Aikido OAuth response omitted access_token.');
    }
    const expires = Number(payload.expires_in);
    this.token = payload.access_token;
    this.expiresAt = this.now() + (Number.isFinite(expires) && expires > 0 ? expires : 300) * 1000;
    return this.token;
  }

  async waitForApiSlot() {
    if (this.lastApiRequestAt !== null && this.minimumRequestIntervalMs > 0) {
      const elapsed = this.now() - this.lastApiRequestAt;
      const remaining = this.minimumRequestIntervalMs - elapsed;
      if (remaining > 0) await this.sleep(remaining);
    }
    this.lastApiRequestAt = this.now();
  }

  async get(endpoint, params = {}) {
    if (typeof endpoint !== 'string' || endpoint[0] !== '/' || endpoint.startsWith('//')) {
      throw new Error('Invalid Aikido endpoint path.');
    }
    const url = new URL(API_URL + endpoint);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    let refreshed = false;
    let forceTokenRefresh = false;
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      const token = await this.accessToken(forceTokenRefresh);
      forceTokenRefresh = false;
      let response;
      await this.waitForApiSlot();
      try {
        response = await this.fetchImpl(url, {
          method: 'GET',
          headers: { authorization: 'Bearer ' + token, accept: 'application/json' },
          signal: AbortSignal.timeout(30000)
        });
      } catch {
        if (attempt === RETRIES) throw new Error('Aikido GET ' + endpoint + ' failed; network details were suppressed.');
        await this.sleep(Math.min(500 * (2 ** attempt), 8000));
        continue;
      }

      if (response.status === 401 && !refreshed) {
        this.token = null;
        this.expiresAt = 0;
        refreshed = true;
        forceTokenRefresh = true;
        continue;
      }
      if ([408, 429, 500, 502, 503, 504].includes(response.status) && attempt < RETRIES) {
        const retryAfterHeader = response.headers.get('retry-after');
        const retryAfterSeconds = Number(retryAfterHeader);
        const retryAfterDate = Date.parse(retryAfterHeader);
        const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? retryAfterSeconds * 1000
          : (Number.isFinite(retryAfterDate) ? Math.max(0, retryAfterDate - this.now()) : null);
        if (retryAfterMs !== null && retryAfterMs > MAX_RETRY_AFTER_MS) {
          throw new Error('Aikido requested a retry window longer than five minutes; stop and rerun the read-only export later.');
        }
        const pause = retryAfterMs !== null
          ? retryAfterMs
          : Math.min(500 * (2 ** attempt), 8000);
        await this.sleep(pause);
        continue;
      }
      if (!response.ok) throw new Error('Aikido GET ' + endpoint + ' failed with HTTP ' + response.status + '.');
      try { return { data: await response.json(), headers: response.headers }; }
      catch { throw new Error('Aikido GET ' + endpoint + ' returned invalid JSON.'); }
    }
    throw new Error('Aikido GET ' + endpoint + ' exceeded its retry limit.');
  }
}

async function fetchPages(client, endpoint, params, pageSize) {
  const output = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await client.get(endpoint, Object.assign({}, params, { page, per_page: pageSize }));
    const current = rowsFrom(response.data, endpoint);
    output.push(...current);
    if (current.length < pageSize) return output;
  }
  throw new Error('Aikido ' + endpoint + ' exceeded the pagination safety limit.');
}

async function fetchAutoFixHistory(client) {
  const output = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await client.get('/autofix/history', { page, per_page: 20 });
    const current = rowsFrom(response.data, '/autofix/history');
    output.push(...current);
    const next = response.headers.get('x-has-next-page');
    if (String(next).toLowerCase() === 'true') continue;
    if (String(next).toLowerCase() === 'false' || current.length < 20) return output;
    throw new Error('AutoFix history omitted X-Has-Next-Page on a full page; refusing a possibly incomplete export.');
  }
  throw new Error('AutoFix history exceeded the pagination safety limit.');
}

async function fetchAutoFixTaskIssues(client, taskIds) {
  const byTaskId = {};
  let recordCount = 0;

  for (const taskId of taskIds) {
    const endpoint = '/autofix/history/' + encodeURIComponent(taskId) + '/issues';
    const response = await client.get(endpoint);
    const targetedIssues = rowsFrom(response.data, endpoint);
    byTaskId[taskId] = targetedIssues;
    recordCount += targetedIssues.length;
  }

  return { byTaskId, recordCount };
}

function repositoryId(item) {
  return String((item && (item.id ?? item.code_repo_id)) ?? '');
}

function isCanonicalRepositoryRemote(value) {
  let candidate = String(value || '').trim();
  if (/^git@github\.com:/i.test(candidate)) {
    candidate = 'https://github.com/' + candidate.replace(/^git@github\.com:/i, '');
  } else if (/^ssh:\/\/git@github\.com\//i.test(candidate)) {
    candidate = candidate.replace(/^ssh:\/\/git@github\.com\//i, 'https://github.com/');
  }
  try {
    const url = new URL(candidate);
    if (url.hostname.toLowerCase() !== 'github.com' || url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) return false;
    const repositoryPath = decodeURIComponent(url.pathname).replace(/\/+$/,'').replace(/\.git$/i,'').toLowerCase();
    return repositoryPath === '/' + REPOSITORY.toLowerCase();
  } catch {
    return false;
  }
}

function verifyRepository(items, id, confirmation = REPOSITORY) {
  if (confirmation !== REPOSITORY) throw new Error('Explicitly confirm ' + REPOSITORY + '.');
  if (!/^[1-9]\d*$/.test(String(id))) throw new Error('--repo-id must be a positive numeric ID.');
  const selected = items.find(item => repositoryId(item) === String(id));
  if (!selected) throw new Error('The selected Aikido repository ID was not listed.');
  const canonicalFullName = String(selected.full_name || '').toLowerCase() === REPOSITORY.toLowerCase();
  const remotes = [selected.remote_url, selected.clone_url, selected.git_url, selected.repository_url, selected.ssh_url]
    .filter(value => typeof value === 'string' && value.trim());
  const remoteMatches = remotes.length > 0 && remotes.every(isCanonicalRepositoryRemote);
  if (remotes.length > 0 && !remoteMatches) {
    throw new Error('The selected Aikido repository remote does not exactly match the requested GitHub owner/repository.');
  }
  if (!remoteMatches && !canonicalFullName) {
    throw new Error('Aikido did not provide a canonical full_name or matching GitHub remote; repository identity cannot be verified.');
  }
  return selected;
}

function safeIssueSummary(issue) {
  const allowed = [
    'id', 'group_id', 'type', 'status', 'severity', 'severity_score', 'rule', 'rule_id',
    'code_repo_id', 'code_repo_name', 'code_repo_branch_name', 'affected_file',
    'start_line', 'end_line', 'cwe_classes', 'programming_language',
    'first_detected_at', 'actionable_at', 'closed_at', 'ignored_at', 'snooze_until'
  ];
  const result = {};
  for (const key of allowed) {
    const value = issue && issue[key];
    if (value === undefined || value === null) continue;

    // Allow only bounded scalar metadata; nested vendor objects could carry
    // descriptions, source excerpts, or secret-bearing content.
    if (typeof value === 'string') {
      result[key] = value.slice(0, 512);
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      result[key] = value;
    } else if (typeof value === 'boolean') {
      result[key] = value;
    } else if (key === 'cwe_classes' && Array.isArray(value)) {
      result[key] = value
        .filter(item => typeof item === 'string')
        .slice(0, 20)
        .map(item => item.slice(0, 128));
    }
  }
  return result;
}

function restrictedEvidenceDirectory(repoRoot, configuredPath) {
  if (!configuredPath) throw new Error('AIKIDO_EVIDENCE_DIR must point to an existing ACL-restricted directory outside the repository.');
  const repository = fs.realpathSync(repoRoot);
  const evidence = fs.realpathSync(configuredPath);
  if (!fs.statSync(evidence).isDirectory()) throw new Error('AIKIDO_EVIDENCE_DIR must be a directory.');
  const relative = path.relative(repository, evidence);
  const isInside = relative === '' ||
    (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
  if (isInside) throw new Error('AIKIDO_EVIDENCE_DIR must be outside the Git working tree.');
  fs.accessSync(evidence, fs.constants.W_OK);
  return evidence;
}

function newCollectionDirectory(root) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = path.join(root, 'virgoscorpio-hub-aikido-' + stamp + '-' + crypto.randomUUID().slice(0, 8));
  fs.mkdirSync(output, { mode: 0o700 });
  return output;
}

function writeEvidenceJson(directory, relativeName, value, hashes) {
  const target = path.resolve(directory, relativeName);
  const relative = path.relative(directory, target);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
    throw new Error('Evidence path escaped its collection directory.');
  }
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
  hashes.push({
    file: relative.split(path.sep).join('/'),
    bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex')
  });
}

async function fetchActivity(client, repository, action, start) {
  const output = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await client.get('/report/activityLog', {
      repository_id: repository,
      start,
      page,
      per_page: 50,
      action_filter: action
    });
    const current = rowsFrom(response.data, '/report/activityLog (' + action + ')');
    output.push(...current);
    if (current.length < 50) return output;
  }
  throw new Error('Aikido activity log exceeded the pagination safety limit for action ' + action + '.');
}

function timestampSeconds(value) {
  const number = Number(value);
  if (Number.isFinite(number) && number > 0) return Math.floor(number);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

async function collectEvidence({ client, repositories, repositoryId: id, repoRoot, evidencePath }) {
  const root = restrictedEvidenceDirectory(repoRoot, evidencePath);
  const output = newCollectionDirectory(root);
  const hashes = [];
  const requests = [];
  const selected = verifyRepository(repositories, id);
  writeEvidenceJson(output, 'repositories.json', repositories, hashes);
  requests.push({ endpoint: 'GET /repositories/code', count: repositories.length });

  // Aikido returns the complete filtered issue export when `page` is omitted.
  // Do not send an arbitrary `per_page` without enabling paged export.
  const issueResponse = await client.get('/issues/export', {
    format: 'json',
    filter_status: 'all',
    filter_code_repo_id: id
  });
  const issues = rowsFrom(issueResponse.data, '/issues/export');
  writeEvidenceJson(output, 'issues-all-statuses.json', issues, hashes);
  requests.push({ endpoint: 'GET /issues/export', count: issues.length, filter_status: 'all' });

  const relevant = issues.filter(isRelevantIssue);
  const rawIssueIds = relevant.map(issue => String(issue.id ?? ''));
  const rawGroupIds = relevant.map(issue => String(issue.group_id ?? ''));
  if (rawIssueIds.some(value => !/^[1-9]\d*$/.test(value)) ||
      rawGroupIds.some(value => !/^[1-9]\d*$/.test(value))) {
    throw new Error('A SAST/secret-history record has a missing or invalid issue/group ID; export stopped.');
  }
  const issueIds = [...new Set(rawIssueIds)];
  const groupIds = [...new Set(rawGroupIds)];

  for (const id of issueIds) {
    const detail = await client.get('/issues/' + encodeURIComponent(id));
    writeEvidenceJson(output, 'issue-details/' + id + '.json', detail.data, hashes);
  }
  for (const id of groupIds) {
    const detail = await client.get('/issues/groups/' + encodeURIComponent(id));
    writeEvidenceJson(output, 'issue-groups/' + id + '.json', detail.data, hashes);
  }
  requests.push({ endpoint: 'GET /issues/{issue_id}', count: issueIds.length });
  requests.push({ endpoint: 'GET /issues/groups/{group_id}', count: groupIds.length });

  const accountTasks = await fetchAutoFixHistory(client);
  const tasks = accountTasks.filter(task => String(task.autofix_target?.code_repo_id ?? '') === String(id));
  writeEvidenceJson(output, 'autofix-history.json', tasks, hashes);
  const rawTaskIds = tasks.map(task => String(task.id ?? ''));
  if (rawTaskIds.some(value => !/^[1-9]\d*$/.test(value))) {
    throw new Error('A repository AutoFix task has a missing or invalid ID; export stopped.');
  }
  const taskIds = [...new Set(rawTaskIds)];
  const taskIssueEvidence = await fetchAutoFixTaskIssues(client, taskIds);
  const taskIssuesById = taskIssueEvidence.byTaskId;
  const taskIssueCount = taskIssueEvidence.recordCount;
  for (const [taskId, targetedIssues] of Object.entries(taskIssuesById)) {
    writeEvidenceJson(output, 'autofix-task-issues/' + taskId + '.json', targetedIssues, hashes);
  }
  requests.push({ endpoint: 'GET /autofix/history', count: tasks.length, accountWideRecordsRead: accountTasks.length });
  requests.push({ endpoint: 'GET /autofix/history/{task_id}/issues', count: taskIds.length, targetedIssueRecords: taskIssueCount });

  const times = relevant.flatMap(issue => [timestampSeconds(issue.first_detected_at), timestampSeconds(issue.actionable_at)])
    .concat(tasks.map(task => timestampSeconds(task.triggered_at)))
    .filter(value => value !== null);
  const start = times.length ? Math.max(0, Math.min(...times) - 86400) : undefined;
  const activity = {};
  for (const action of ACTIVITY_ACTIONS) {
    activity[action] = await fetchActivity(client, id, action, start);
    writeEvidenceJson(output, 'activity/' + action + '.json', activity[action], hashes);
    requests.push({ endpoint: 'GET /report/activityLog', action, count: activity[action].length });
  }

  // Apply one scalar-only, length-bounded policy to every vendor-derived
  // value copied into the shareable summary. Raw vendor payloads remain in
  // the separate restricted evidence files.
  const safeSummaryValue = (value, maxLength = 512) => {
    if (typeof value === 'string') return value.slice(0, maxLength);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'boolean') return value;
    return null;
  };

  const summary = {
    schemaVersion: 1,
    collectedAtUtc: new Date().toISOString(),
    repository: { id: String(id), name: safeSummaryValue(selected.name) },
    counts: {
      allStatusIssues: issues.length,
      sastAndSecretHistoryIssues: relevant.length,
      issueDetails: issueIds.length,
      issueGroups: groupIds.length,
      autoFixTasks: tasks.length,
      autoFixTargetIssueRecords: taskIssueCount,
      activityEvents: Object.values(activity).reduce((total, entries) => total + entries.length, 0)
    },
    issues: relevant.map(safeIssueSummary),
    autoFixTasks: tasks.map(task => ({
      id: safeSummaryValue(task.id),
      type: safeSummaryValue(task.type),
      status: safeSummaryValue(task.status),
      code_repo_id: safeSummaryValue(task.autofix_target?.code_repo_id),
      location: safeSummaryValue(task.autofix_target?.location),
      triggered_at: safeSummaryValue(task.triggered_at),
      finished_at: safeSummaryValue(task.finished_at),
      pull_request_url: safeSummaryValue(task.pull_request?.url),
      targetIssues: (taskIssuesById[String(task.id)] || []).map(safeIssueSummary)
    })),
    activity: Object.fromEntries(Object.entries(activity).map(([action, entries]) => [
      action,
      entries.map(event => ({
        id: safeSummaryValue(event.id),
        timestamp: safeSummaryValue(event.timestamp),
        action: safeSummaryValue(event.action),
        issue_id: safeSummaryValue(event.issue_id),
        grouped_issue_id: safeSummaryValue(event.grouped_issue_id)
      }))
    ]))
  };
  writeEvidenceJson(output, 'summary-redacted.json', summary, hashes);
  writeEvidenceJson(output, 'manifest.json', {
    schemaVersion: 1,
    repository: REPOSITORY,
    repositoryId: String(id),
    collectionMode: 'read-only',
    collectionCompletedAtUtc: new Date().toISOString(),
    rawEvidenceMayContainSensitiveVendorData: true,
    summaryOmitsCodeAndSecretExcerpts: true,
    requests,
    files: hashes
  }, hashes);

  return { output, issueCount: issues.length, relevantCount: relevant.length, taskCount: tasks.length, taskIssueCount };
}

function parseArgs(args) {
  const options = { list: false, repoId: null, confirmation: null, help: false };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--list-repositories') options.list = true;
    else if (args[i] === '--repo-id') options.repoId = args[++i];
    else if (args[i] === '--confirm-repo') options.confirmation = args[++i];
    else if (args[i] === '--help' || args[i] === '-h') options.help = true;
    else throw new Error('Unknown argument: ' + args[i]);
  }
  if (options.list && (options.repoId || options.confirmation)) throw new Error('--list-repositories cannot be combined with repository selection.');
  if (!options.help && !options.list && (!options.repoId || options.confirmation !== REPOSITORY)) {
    throw new Error('Use --repo-id <id> --confirm-repo ' + REPOSITORY + '.');
  }
  return options;
}

function helpText() {
  return [
    'Read-only Aikido evidence collector. No scan or write endpoint is called.',
    'Set AIKIDO_CLIENT_ID, AIKIDO_CLIENT_SECRET and AIKIDO_EVIDENCE_DIR.',
    'The evidence directory must already exist, have a verified restricted ACL, and be outside this repository.',
    '',
    '  node scripts/aikido-evidence-export.js --list-repositories',
    '  node scripts/aikido-evidence-export.js --repo-id <id> --confirm-repo ' + REPOSITORY
  ].join('\n');
}

async function main(args = process.argv.slice(2), env = process.env) {
  const options = parseArgs(args);
  if (options.help) { process.stdout.write(helpText() + '\n'); return; }
  const repoRoot = path.resolve(__dirname, '..');
  const evidenceRoot = restrictedEvidenceDirectory(repoRoot, env.AIKIDO_EVIDENCE_DIR);
  const client = new AikidoClient({
    clientId: env.AIKIDO_CLIENT_ID,
    clientSecret: env.AIKIDO_CLIENT_SECRET
  });
  const repositories = await fetchPages(client, '/repositories/code', {
    include_inactive: true,
    include_config_issues_info: true
  }, 200);

  if (options.list) {
    const output = newCollectionDirectory(evidenceRoot);
    const hashes = [];
    writeEvidenceJson(output, 'repositories.json', repositories, hashes);
    writeEvidenceJson(output, 'repository-index.json', repositories.map(repo => ({
      id: repositoryId(repo),
      name: repo.name ?? null,
      full_name: repo.full_name ?? null,
      active: repo.active ?? null,
      remotes: [repo.remote_url, repo.clone_url, repo.git_url, repo.repository_url, repo.ssh_url].filter(Boolean)
    })), hashes);
    process.stdout.write('Read ' + repositories.length + ' repository records. Review ' + path.join(output, 'repository-index.json') + ' and select the exact repo ID.\n');
    return;
  }

  const selected = verifyRepository(repositories, options.repoId, options.confirmation);
  const result = await collectEvidence({
    client,
    repositories,
    repositoryId: String(options.repoId),
    repoRoot,
    evidencePath: evidenceRoot
  });
  process.stdout.write([
    'Aikido read-only evidence export completed.',
    'Repository: ' + (selected.name || 'VirgoScorpio-Hub') + ' (' + options.repoId + ')',
    'All-status issues: ' + result.issueCount,
    'SAST/secret-history issues: ' + result.relevantCount,
    'AutoFix tasks: ' + result.taskCount,
    'AutoFix-linked issue records: ' + result.taskIssueCount,
    'Restricted output: ' + result.output,
    'Review summary-redacted.json before sharing; raw evidence remains restricted.'
  ].join('\n') + '\n');
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message || 'Aikido export failed.');
    process.exitCode = 1;
  });
}

module.exports = {
  ACTIVITY_ACTIONS,
  AikidoClient,
  collectEvidence,
  fetchAutoFixHistory,
  fetchAutoFixTaskIssues,
  fetchPages,
  helpText,
  isRelevantIssue,
  parseArgs,
  restrictedEvidenceDirectory,
  safeIssueSummary,
  verifyRepository
};
