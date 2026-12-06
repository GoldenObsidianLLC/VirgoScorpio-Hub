# VirgoScorpio Hub — Aikido Read-Only Evidence Collector Implementation

**Date:** 5 December 2026 UTC
**Baseline:** `caf1c34e3d44b3d4cf61d6aad819828d3165ded2`
**Workstream:** security evidence automation under parent issue #124
**Package:** `virgoscorpio-hub@0.6.2` (unchanged)

## Outcome

Implemented `scripts/aikido-evidence-export.js`, a dependency-free, read-only Node.js collector for the next authorized Aikido reconciliation step. Added focused Node tests and operational instructions to the Aikido runbook.

The tool supports a two-step repository selection process:

1. `--list-repositories` exports the connected repository index to an operator-provided restricted directory.
2. `--repo-id <id> --confirm-repo GoldenObsidianLLC/VirgoScorpio-Hub` collects evidence only after the operator verifies the numeric Aikido repository ID and exact GitHub identity.

The collector reads the complete all-status repository issue export, SAST/secret issue details and groups, repository-matched AutoFix history, each task's linked issue records, and selected activity-log events. It emits raw records, a conservative allowlisted summary with per-task issue IDs, request counts, and SHA-256 file digests.

## Security and reliability controls

- OAuth client ID/secret are accepted only through process environment; the secret is never a command-line argument or log value.
- The script uses OAuth client credentials and Bearer authorization, bounded request timeouts, 3.1-second Public API request spacing to stay below Aikido's default 20-calls/minute workspace limit, `Retry-After` handling, bounded retries, and one token refresh after HTTP 401.
- API pagination is bounded. The issue export omits `page` to request all filtered records; AutoFix history uses `X-Has-Next-Page` and fails closed if a full page omits that header. Each task's issue-link records are collected using the dedicated task-issues endpoint.
- Repository ID and repository identity are checked before detailed collection; the explicit confirmation string is mandatory.
- Raw vendor responses are written only outside the Git working tree to a pre-existing operator-restricted directory. The tool verifies path separation and write access; it does not claim to inspect or certify Windows ACLs.
- The redacted summary uses an allowlist of bounded scalar metadata; nested vendor objects are dropped and CWE string arrays are length/item-capped. Arbitrary issue descriptions, source excerpts, and secret values are omitted. Raw data may contain sensitive vendor evidence and must remain restricted.
- No domain scan or write endpoint is implemented. In particular, the collector does not call `POST /domains/scan`.

## Validation

- `node --check scripts/aikido-evidence-export.js`: PASS.
- `node --check test/aikido-evidence-export.test.js`: PASS.
- `node --test test/aikido-evidence-export.test.js`: **15/15 tests passed**, zero failures and skips.
- `node scripts/aikido-evidence-export.js --help`: PASS.
- `git diff --check`: PASS.

Tests cover OAuth client-credentials headers, Bearer use, 401 token refresh, injectable-clock token expiry, bounded/redacted summary metadata, Public API request pacing, numeric and HTTP-date `Retry-After` behavior (including fail-closed handling beyond five minutes), task-to-issue linkage endpoint mapping, exact repository identity and CLI confirmation, AutoFix pagination failure behavior, repository pagination, SAST/secret record classification, summary redaction, nested-object rejection, and out-of-repository evidence-path enforcement. A mocked end-to-end collection test verifies the all-status export query, issue/group enrichment, task-linked issues, activity records, raw-versus-redacted evidence separation, external output location, and SHA-256 manifest byte counts and digests.

The request shapes were checked against the current Aikido API reference: [all-status issue export](https://apidocs.aikido.dev/reference/exportissues), [AutoFix history](https://apidocs.aikido.dev/reference/listautofixhistory), [issues addressed by an AutoFix task](https://apidocs.aikido.dev/reference/listautofixtaskissues), and [Public API rate limits](https://apidocs.aikido.dev/reference/rate-limiting).

## Evidence boundary and follow-up

No Aikido credentials or authorized workspace session were available for this implementation. The collector was **not** run against Aikido; no vendor records were exported, no finding was declared resolved, and no domain scan was requested or started.

Next action is for the Aikido workspace administrator to provision least-privilege credentials directly to the authorized operator and verify the Windows ACL on the external evidence directory. Run the two-step procedure in `docs/security/AIKIDO-EVIDENCE-EXPORT-AND-RECONCILIATION-RUNBOOK.md`, then correlate every returned issue/group ID and AutoFix task to the 40 proposal PRs and exact source revisions. Keep #234, #235, and #277 open until the source/vendor correlation and exact-revision scan evidence are complete.

The canonical production release gate is unchanged: **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, `readyForProduction=false`, **NOT_PRODUCTION_CERTIFIED / NO-GO**. No runtime, dependency, schema, migration, lockfile, or package-version change is part of this workstream.
