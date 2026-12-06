# Aikido Evidence Export and Reconciliation Runbook

**Repository:** `GoldenObsidianLLC/VirgoScorpio-Hub`  
**Tracking:** [#234 SAST and secret-history](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/234), [#235 domain-scan freshness](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/235), [#277 AutoFix proposal reconciliation](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/277), parent [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)  
**Prepared:** 5 December 2026  
**Purpose:** Obtain the minimum complete Aikido evidence set needed to reconcile the 20 November aggregate report with repository source, the 40 generated proposal PRs, and current scanner dispositions.

This is a read-only evidence-gathering procedure except for the optional domain-scan request in §7. No API request has been made by this runbook's authoring work; Aikido workspace credentials and a connected Aikido tool are not available in the current execution context.

## 1. Security and authorization prerequisites

Aikido's documented API authentication for a workspace's own account is OAuth 2.0 Client Credentials. A workspace admin must create client credentials in Aikido's Integrations page. The API client secret is for server-to-server use and must not be pasted into ChatGPT, Slack, GitHub issues, source files, shell transcripts, or committed configuration. Obtain only the least privilege needed for the listed read endpoints; have the workspace admin confirm which API scopes are enabled for the client.

- Token endpoint: `POST https://app.aikido.dev/api/oauth/token`, with `grant_type=client_credentials` and HTTP Basic authentication using the client ID and client secret.
- API calls: `Authorization: Bearer <access-token>`.
- Official authorization instructions: [Aikido API authorization](https://apidocs.aikido.dev/reference/authorization) and [Get access token](https://apidocs.aikido.dev/reference/getaccesstoken).

Use an approved secret manager or short-lived process environment. Do not echo tokens or credentials. Do not save request headers in logs. If the token/client must be shared for another operator to perform the export, do not share the secret; have the workspace admin execute the export or grant credentials directly to the authorized operator.

Save raw responses in an access-controlled evidence directory outside the Git repository. Keep a SHA-256 manifest and the UTC collection time. Redact actual secret values and sensitive code excerpts before sharing findings or attaching data to GitHub; retain the full unredacted evidence only in the organization's approved restricted store.

## 2. Identify the exact connected code repository

First enumerate connected code repositories. Do not guess the Aikido repository name from the GitHub slug.

- Endpoint: `GET /api/public/v1/repositories/code`.
- Use pagination (`page`, `per_page`; documented range 10–200) and `include_inactive=true` so an inactive record is not silently missed. `filter_name` and `filter_branch` are optional search filters.
- Match the returned repository to GitHub `GoldenObsidianLLC/VirgoScorpio-Hub` by provider/remote identity and repository name. Record Aikido's numeric `id`, exact `name`, branch names/default branch if supplied, active state, and any scan/configuration error indicators.
- Official reference: [List code repositories](https://apidocs.aikido.dev/reference/listcoderepos).

If multiple entries could represent the same repository (for example, a fork, renamed repo, or duplicate import), do not combine them. Resolve the correct repo ID with the workspace owner before proceeding.

## 3. Export all findings, including closed and ignored history

Export JSON for the confirmed Aikido `code_repo_id`. Preserve every status. An open-only export is insufficient because closed/ignored/snoozed state and historical AutoFix PRs must be correlated.

- Endpoint: `GET /api/public/v1/issues/export`.
- Required filters: `format=json`, `filter_status=all`, and `filter_code_repo_id=<confirmed-id>`.
- Optional pagination: `page` (zero-based) and `per_page` (10–5000). Either request the full result with page omitted as documented, or page deterministically and retain each page. Record the query parameters and total record count.
- Keep all issue types in the first export. Then classify locally, especially `sast`, `leaked_secret`, `open_source`, and `license`. Do not discard the dependency/license records; their acceptance gate remains separately tracked under #23.
- Official reference: [Export all issues](https://apidocs.aikido.dev/reference/exportissues).

For each issue retain, where present:

| Field | Use |
|---|---|
| `id`, `group_id` | Aikido individual issue and issue-group identifiers. These are the primary vendor identifiers. |
| `type`, `rule`, `rule_id`, `severity`, `severity_score`, `status` | Classification and current state. |
| `code_repo_id`, `code_repo_name`, `code_repo_branch_name` | Verify repository and branch scope. |
| `affected_file`, `start_line`, `end_line`, `cwe_classes`, `programming_language` | Source-location and weakness correlation. |
| `first_detected_at`, `actionable_at`, `closed_at`, `ignored_at`, `snooze_until` | Lifecycle chronology. Convert epoch-second timestamps to UTC and retain the original integer values. |
| `ignored_by`, `exploitability`, remediation/SLA fields | Context for authorized disposition and prioritization. |

The published export schema does **not** document an explicit scanner `fingerprint` or source commit SHA field. Do not fabricate either from an issue title, rule, path, or timestamp. Use Aikido `id` and `group_id` as stable vendor identifiers. Capture a separate fingerprint or commit/revision only if the individual issue detail or Aikido UI actually exposes it.

Check the exported counts against the 20 November aggregate baseline: 12 open SAST findings (3 High, 5 Medium, 4 Low) and one Low secret-history finding. A count difference is a reconciliation task, not proof that a finding has been remediated. The aggregate report's 1970-01-01 last-occurrence value is anomalous; inspect its raw timestamp/null representation and relevant scan history instead of treating it as a valid event date.

## 4. Enrich each relevant finding and map AutoFix proposals

For each SAST and leaked-secret issue, retrieve individual and group detail:

- Individual issue: `GET /api/public/v1/issues/{issue_id}` — [Get issue detail](https://apidocs.aikido.dev/reference/getissuedetail).
- Issue group: `GET /api/public/v1/issues/groups/{issue_group_id}` — [Get issue group detail](https://apidocs.aikido.dev/reference/getissuegroupdetails).

Capture the detail response's evidence, remediation guidance, source references, and any additional identifiers actually returned. Redact secret material. A rule-level name or group ID is not proof that multiple source occurrences share the same root cause.

Then enumerate Aikido AutoFix history:

- Endpoint: `GET /api/public/v1/autofix/history`.
- Paginate from `page=0` with `per_page=20` (documented range 1–20). Continue while the response header `X-Has-Next-Page` indicates another page; fail closed if a full page omits the header.
- Preserve each task's `id`, `type`, `status`, `triggered_by`, `autofix_target.code_repo_id`, target `location` and `title`, `triggered_at`, `finished_at`, and `pull_request.url`.
- The list response already returns the AutoFix task schema; a separate `GET /api/public/v1/autofix/history/{autofix_task_id}` is not normally required. Use it only when a specific task's list record is incomplete or must be independently retrieved.
- Retrieve issues actually linked to each task using `GET /api/public/v1/autofix/history/{autofix_task_id}/issues`. Preserve every returned issue ID/group ID and the returned issue metadata; this is the evidence-backed link between proposal task and Aikido finding.
- Official references: [List AutoFix history](https://apidocs.aikido.dev/reference/listautofixhistory), [Get an AutoFix task](https://apidocs.aikido.dev/reference/getautofixhistorytask), and [Issues addressed by an AutoFix task](https://apidocs.aikido.dev/reference/listautofixtaskissues).

The AutoFix list is account-wide; filter tasks locally by the confirmed Aikido repository ID, then correlate each task's issue links and GitHub PR URL. Match each URL to the proposal inventory [#237–#276](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/277), including superseded proposal PRs and their merged successors. Do not infer issue linkage from a PR title alone.

Corroborate task creation and issue linkage with the activity log:

- Endpoint: `GET /api/public/v1/report/activityLog`.
- Filter by the confirmed `repository_id`, a bounded `start`/`end` time window covering the proposal activity, and `action_filter=autofix_pr_created`; paginate using `page` and `per_page`.
- Preserve `id`, `timestamp`, `action`, `issue_id`, `grouped_issue_id`, `source`, and `metadata` (especially location/repository values). Repeat with status-transition action filters such as `closed`, `ignored`, `re_open`, and `unsnoozed` when relevant; the endpoint accepts one `action_filter` value per request.
- Official reference: [List activity log](https://apidocs.aikido.dev/reference/listactivitylog).

Produce a correlation table with one row per Aikido AutoFix task and columns: task ID, Aikido issue ID, group ID, issue type/rule/severity, affected path/line, triggered/finished UTC timestamps, generated PR URL, proposal PR number, merged successor PR (if any), resulting source SHA, current vendor status, and evidence link. Leave unknown mappings explicitly `UNRESOLVED`.

## 5. Triage and remediation rules

1. Prioritize the three reported High SAST findings. Reproduce each source-to-sink path on the exact repository revision before proposing a code change.
2. Review Medium and Low findings after the High set; deduplicate only when issue details, common root cause, and source evidence support it.
3. Treat the Low leaked-secret history separately. Never publish the secret. Establish whether it is active or historical; if potentially active, rotate/revoke through the owning provider and verify dependent consumers. Do not rewrite Git history before the exposure scope and operational consequences are understood.
4. Assign exactly one documented disposition per issue: `confirmed`, `false positive`, `accepted risk`, `duplicate`, or `stale/not present`. False-positive and accepted-risk decisions require rationale and an authorized reviewer.
5. A merged GitHub PR only proves the code proposal merged. It does not close an Aikido issue. After a fix, rescan the exact remediation commit/revision and retain the run identity, time, repository/branch/revision, coverage, and post-fix finding state before declaring it resolved.
6. Keep dependency and license findings under #23 and independent assurance reviews #14/#25 separate from this SAST/secret-history disposition.

## 6. Evidence package and completion criteria

The restricted evidence package should contain:

- Repository enumeration export identifying the exact Aikido `code_repo_id`.
- Complete all-status issue export JSON, plus detail responses for relevant issues/groups.
- Every AutoFix history page with response pagination headers, and the linked-issue response for every repository-matched task. Capture an individual task-detail response only where the history record is incomplete or needs independent retrieval.
- Activity-log extracts covering AutoFix creation and subsequent issue lifecycle changes.
- A correlation matrix for all 40 proposal PRs and their current/merged successor implementations.
- A per-finding disposition register with reviewer, date, rationale, and source/revision evidence.
- Post-remediation exact-revision scan results and a SHA-256 manifest of the evidence files.

The package is complete only when all 12 SAST findings and the one secret-history finding from the aggregate baseline are individually accounted for, all 40 proposal tasks have an evidence-backed linked/unlinked disposition, all exceptions are approved, and fixes have exact-revision verification. No record should be marked resolved solely because its associated proposal PR merged or closed.

## 7. Domain scan freshness (#235)

- First enumerate active connected domains: `GET /api/public/v1/domains`, paginating with `page` and `per_page` (10–100). Match the exact authorized asset and record its Aikido `domain_id` and `domain_name`. This endpoint enumerates active connected domains; it is **not** a scan-history endpoint. Reference: [List domains](https://apidocs.aikido.dev/reference/listdomains).
- Corroborate scan-related activity through the Aikido UI and available activity/report records. Preserve the actual completed-run timestamp, timezone, run/result identity, asset scope and coverage. A connected-domain record alone does not prove a recent successful scan.
- A new scan is a mutating request: `POST /api/public/v1/domains/scan` with the confirmed `domain_id`. Do not issue it until the asset owner explicitly authorizes that exact domain and scope. A successful start response only says that a scan was started; capture its eventual completion/result separately. Reference: [Start scan for a domain](https://apidocs.aikido.dev/reference/startdomainscan).
- Do not interpret the 1970-01-01 aggregate timestamp as a vulnerability, a valid scan completion, or proof that the scanner is broken. Compare raw values, the Aikido UI, timezone conversion, and a verified completed run.

## 8. Current project boundary

As of this runbook's preparation, the repository holds the 20 November aggregate Aikido PDF and GitHub proposal/issue records, but not the per-finding export, AutoFix history, activity log, or domain scan history. No Aikido credential was supplied or connected, no API export or new domain scan was performed, and no Aikido finding is declared remediated by this runbook.

The proposal-to-source inventory is documented in [the 5 December AutoFix proposal audit](../reports/2026-12-05-VirgoScorpio-Hub-Aikido-Autofix-Proposal-Audit.md). Current scanner evidence remains blocked on authorized workspace access and exact finding records under #234/#235/#277.

## 9. Read-only evidence export CLI

The repository now includes `scripts/aikido-evidence-export.js`. It automates the read-only repository index, complete all-status issue export, SAST/secret issue and group details, paged AutoFix history, the issue records linked to each AutoFix task, and activity-log collection. It does not call the domain-scan endpoint or any other write endpoint.

Before running it:

1. Have the Aikido workspace administrator provision least-privilege OAuth client credentials directly to the authorized operator. Never put the client secret in source, Git, an issue, a command-line argument, transcript, or chat.
2. Create a directory outside the repository and apply/verify the organization's restricted Windows ACL. Set `AIKIDO_EVIDENCE_DIR` to that existing directory. The CLI checks that the directory exists, is writable, and resolves outside the Git working tree; it does not inspect or certify the Windows ACL.
3. Supply `AIKIDO_CLIENT_ID` and `AIKIDO_CLIENT_SECRET` through the approved secret manager or a short-lived process environment. Do not echo the environment or print request headers.

First list connected repositories and review the restricted repository index:

```powershell
node scripts/aikido-evidence-export.js --list-repositories
```

Verify the exact provider remote in `repository-index.json` with the workspace owner, then use only that record's numeric ID:

```powershell
node scripts/aikido-evidence-export.js --repo-id <Aikido-repository-id> --confirm-repo GoldenObsidianLLC/VirgoScorpio-Hub
```

The second command requires both the selected numeric ID and the exact repository confirmation string. It writes raw responses, issue and group details, per-task AutoFix issue links, a redacted summary that accepts only bounded scalar metadata, drops nested vendor objects, caps strings at 512 characters, and limits CWE arrays to 20 strings of 128 characters each, plus a SHA-256 file manifest to a uniquely named subdirectory under `AIKIDO_EVIDENCE_DIR`. Raw issue/detail/activity data may contain sensitive vendor evidence and must remain restricted. Review `summary-redacted.json` before sharing; do not attach raw exports to GitHub or commit them. The collector fails closed on malformed record arrays, missing issue/group/task identifiers, ambiguous AutoFix pagination, failed API responses, or output paths inside the repository.

### API and rate-limit behavior

The [Aikido issue-export endpoint](https://apidocs.aikido.dev/reference/exportissues) documents that omitting `page` returns the complete filtered export; the collector therefore omits both `page` and `per_page` rather than risk treating one page as the full issue inventory. AutoFix history is paginated with `X-Has-Next-Page`; task issue linkage uses the dedicated read-only [issues-addressed-by-task endpoint](https://apidocs.aikido.dev/reference/listautofixtaskissues). The history list already returns the task schema, so the collector does not make a redundant detail request for every task.

The [Aikido Public API rate limit](https://apidocs.aikido.dev/reference/rate-limiting) is 20 calls per minute per workspace by default (higher limits require Aikido approval). The collector spaces public API GETs by 3.1 seconds, honors `Retry-After`, and fails closed when a server-directed retry window exceeds five minutes. This pacing is shared only within this process; coordinate exports using the same workspace with other operators to avoid competing for the workspace quota.

Run the local focused tests before use:

```powershell
node --check scripts/aikido-evidence-export.js
node --test test/aikido-evidence-export.test.js
```

The script has not been run against Aikido: no credentials or authorized workspace connection were available when this change was prepared. No vendor records have been exported, no findings have been marked resolved, and no domain scan was initiated.

## 10. Current evidence boundary

As of 5 December 2026, the repository contains the 20 November aggregate Aikido PDF, the GitHub proposal/source audit, this runbook, and a tested read-only export helper. It does not yet contain the authorized per-finding export, AutoFix-to-issue linkage export, activity-log export, or completed domain scan history. The remaining work is to obtain authorized workspace credentials, execute the collector into the restricted evidence directory, correlate all 13 SAST/secret-history records and 40 proposal tasks using the task-specific issue references, then perform source-mapped triage and exact-revision rescan.
