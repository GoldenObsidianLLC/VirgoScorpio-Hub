# F1.101 — Collaboration Operation Write Authorization Revocation

**Status:** PR #406 targets main; exact-head push workflow passed; PR-context CI pending before merge
**Date:** 3 December 2026 (America/Chicago)  
**Parent:** [#124 — tenant-isolation security review](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)  
**Finding:** [#405 — bind collaboration operation writes to transactional edit authorization](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/405)  
**Dependency:** reuses F1.100 transaction helper now merged in main at `2f83a863799a408359ef9410be88dd4121fedac5` (PR #404)

## Executive summary

A source-anchored review found a distinct authorization/write TOCTOU gap in authenticated `POST /api/v1/pages/:pageId/collaboration/operations`. The route checked `content:edit` or `content:edit:own` before calling the native store's separate append transaction. That transaction locked the page and collaboration sequence but did not revalidate the actor's current capability.

A role capability could therefore be revoked after preflight while a collaboration operation was still committed and acknowledged successfully.

F1.101 is separate from F1.100: F1.100 protects the GET sync read in PR #404; F1.101 binds POST authorization, page ownership/status, and durable append to one transaction/queryable. Realtime publication remains after commit.

## Reproduction evidence (pre-fix)

- Branch: `security/f1-101-collab-operation-write-revocation-2026-12-03`
- Pre-fix characterization commit: `b14e6c6f3a44d5b12038da662853358d6683eab5`
- Hosted push workflow: [#47136437670](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47136437670)
- PostgreSQL barrier characterization: **1/1 passed, zero skips**
- Full hosted integration producer: **259/259 across 44 serialized files, zero skips**

The fixture paused the authenticated POST after successful `content:edit` preflight. A second connection removed the capability while holding the role row lock. The pre-fix route returned HTTP 200 and durably appended the operation before that revocation transaction committed. The role no longer contained `content:edit` after commit. This is a distinct POST write-path reproduction, not a restatement of F1.100.

## Candidate implementation

### Route and authorization

- Reuse F1.100's `getContentEditScopeInTransaction` and established site-first authorization lock order.
- Keep existing preflight and HTTP/error behavior for fast rejection and non-production injected-store compatibility.
- On transaction-queryable native stores, revalidate `content:edit` / `content:edit:own` within `withTransaction(localPool, ...)`.
- Lock and reread the page via `store.getById({ ..., queryable, forUpdate: true })`; verify page type, draft status and creator ownership under those locks.
- Pass the same queryable to `store.applyCollaborationOperation`, binding the definitive capability decision and entire durable append.
- Production fails closed with HTTP 503 if transaction-bound collaboration access is unavailable. Non-production injected adapters retain the established fallback.

### Store and transaction lifecycle

- Extend `applyCollaborationOperation` with optional `queryable`.
- When supplied, the store joins the caller's transaction and does not issue transaction-control commands or release the caller-owned client.
- When omitted, existing callers retain store-owned transactions through shared `withTransaction`; duplicate transaction lifecycle code is removed.
- Add explicit boolean `forUpdate` support to `getById`; reject it without a transaction queryable and use only a fixed SQL suffix.
- Preserve operation validation, sequence/replay, idempotency, actor attribution, document/revision/workflow/outbox persistence and response behavior.
- Commit before invoking the realtime/document publisher. No database lock is held across fanout.

### Shared regression infrastructure

The PostgreSQL capability-revocation barrier helper now supports a configured HTTP method and optional request body. The prior GET-specific export remains as an alias, preserving F1.100 test compatibility.

## Local verification

- Focused collaboration/API/store suite: **35 passed, 0 failed, 1 expected local PostgreSQL skip** (36 total).
- Full serial top-level suite: **1,180 passed, 0 failed, 3 platform-conditional skips** (1,183 total).
- Artifact verifier: **241 required paths / 329 JavaScript files syntax-checked**.
- Stripe webhook security suite: **14/14 passed**, zero skips, including isolated rerun of the transient 2 MiB-body network-reset case.
- Tenant inventory generator and freshness check: **28 families, 80 route patterns, 23 source files and 70 referenced test files**.
- Five changed runtime/test JavaScript files passed syntax checks; 136 relative Markdown links across seven current documentation files resolve; `git diff --check` passed.

The fresh full serial suite is green locally. The only PostgreSQL-specific post-fix skip is environmental: this workstation has no disposable DATABASE_URL. It is not counted as a PostgreSQL pass. Exact-head hosted PostgreSQL CI must execute the barrier test with zero skips.

## Rebase compatibility validation

The rebase exposed a stale F1.99 caller of the shared transaction-capability detector after F1.101 generalized its name for both collaboration reads and writes. The remaining saved-page AI context caller was updated to the shared `canUseTransactionalContentAccess` helper. All six `test/ai-context-api.test.js` cases pass, and the full serial suite now passes without regressions. This keeps the F1.99 transaction-bound read path operational alongside F1.100 and F1.101.

## Exact-head push validation

Pushed head 81e6b5f08a04c2fa74ae0cf8aed9225fa66135d0 passed [push workflow #47180570103](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47180570103). Node 22.23.4 and 24.22.1 each passed **1,183/1,183 unit/security tests with zero skips** and npm audit reported zero vulnerabilities. Hosted PostgreSQL/Memgraph integration passed **270/270 across 45 serialized files with zero skips**. The F1.101 revocation, site-wide/own-content positive controls, foreign-owner denial, idempotency and after-commit publisher suite passed **6/6 with zero skips**; the F1.100 GET sync regression passed **5/5**. Browser editor smoke passed **9/9**; CodeQL and candidate evidence consolidation passed.

The dependency/SBOM attestation step was skipped by non-mainline policy; signed exact-main attestation remains a post-merge gate. The PR-context workflow has not yet completed on the current head and remains the next merge gate.

## Post-fix acceptance controls

1. Revoked `content:edit` returns 403 after waiting for the conflicting role transaction.
2. The revoked request produces no operation, document/version update, collaboration sequence, revision, workflow/outbox/idempotency entry or publisher invocation.
3. Active site-wide `content:edit` can append.
4. `content:edit:own` can append only to the actor's own draft; another creator's page is denied.
5. Duplicate operation retries remain idempotent and do not publish twice.
6. Locked page read and full append receive the same transaction queryable.
7. Publisher sees committed operation state and runs after commit.
8. Existing collaboration API, sync, sequence-conflict/reload, realtime and WebSocket tests remain green.

## Explicit scope and assurance limits

F1.101 covers the REST POST operation-append path. F1.100 GET sync remains separate in PR #404. WebSocket/realtime membership revocation, reconnect/replay, active-session membership changes and cross-instance tenant isolation remain separate review concerns.

Maintainer implementation and CI are not independent assurance. Independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**.

No schema/migration, dependency, lockfile, public API, response-shape, protocol, package-version or SemVer change is intended. Package 0.6.2 remains private/unreleased. No merge, deployment, release, publication or tag is authorized.
