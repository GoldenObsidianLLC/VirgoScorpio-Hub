# F1.104 — Plugin Invocation Admission Authorization (Merged Implementation Report)

**Date:** 4 December 2026 (America/Chicago)
**Parent:** [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
**Tracking issue:** [#426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426)
**Original development base:** `96758e251a4406a0c87dd259da7349e2b2e1859a`
**Merged main:** `fc571f59d96c4e5435015bf23e2419a6e358c614`
**State:** Merged in [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427) at main fc571f59d96c4e5435015bf23e2419a6e358c614 on 5 December 2026 UTC; tracking issue [#426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426) is CLOSED. The first exact-head attempt exposed an incomplete positive-control fixture (409 instead of 200); after correcting its approved signed OCI/SBOM/reviewer metadata, the exact-head candidate jobs passed. Exact-main workflow [#47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604) then passed 7/7 jobs, including live PostgreSQL/Memgraph, browser/accessibility, CodeQL, signed attestations and evidence consolidation.

## 1. Security invariant

A plugin invocation must not reach the external runner when the actor's site-scoped `plugins:manage` capability is revoked after request-time preflight authorization but before the invocation is admitted.

The existing invoke route performed the fast request-time capability check, loaded the plugin row outside the authorization transaction, and then dispatched runner work. Registration and lifecycle mutations already revalidated authorization transactionally. Invocation therefore had a gap between the preflight grant and the externally observable runner side effect.

## 2. Implementation boundary

The candidate retains the request-time `requireCapability` preflight. For `invoke`, it now:

1. Starts a short transaction using the existing `withTransaction` helper.
2. Revalidates `plugins:manage` with the shared `assertSiteCapabilityInTransaction` helper and the same authorization context/actor/site tuple.
3. Loads the plugin using `getPlugin(siteId, pluginId, { queryable: client, forUpdate: true })`, preserving the site predicate and serializing the invocation snapshot with lifecycle/re-registration changes.
4. Commits and releases the transaction/row lock before any call to the external sandbox runner.
5. Preserves the existing inactive-plugin checks, runner call, outcome logging and HTTP response handling.

**Admission semantics:** transaction commit is the invocation-admission point. A later revocation or disable does not retroactively cancel an invocation already admitted. No database lock is held across sandbox/network I/O. Remote cancellation/fencing, including guarantees for an invocation already dispatched, is out of scope and would require its own contract, design and tests.

## 3. Regression coverage added

The existing PostgreSQL two-site plugin registry integration test now injects a deterministic in-memory runner and appends a capability-revocation barrier case:

- Site-scoped active plugin fixture is prepared with the security-review metadata required by the invoke route.
- The request passes the request-time `authorizeSite` preflight and pauses at the existing interceptor.
- A concurrent transaction revokes the actor's `plugins:manage` capability and holds the role row.
- The request resumes and must block at the transaction-time authorization lock, then return 403 once revocation commits.
- Assertions require **zero runner invocations**, **zero `plugin_invocations` rows**, and no plugin lifecycle mutation.
- The shared helper restores the fixture's original permissions.
- The positive control invokes an active plugin once, receives the normalized runner result, and records exactly one invocation outcome.

The existing helper and site-first authorization/locking pattern are reused; no new authorization abstraction or schema is introduced.

## 4. Files changed in the candidate

- `apps/api/src/server.js` — add the short invocation admission transaction; keep runner I/O and invocation outcome writes after transaction completion.
- `test/integration/tenant-plugin-registry-isolation.integration.test.js` — add runner injection, role-revocation barrier assertions and positive dispatch control.
- `artifacts/security/tenant-isolation-route-inventory.json` — regenerated from the repository's existing source-anchored catalog after the API source changed.
- `docs/security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md` — regenerated line anchors/source digest; it remains maintainer-prepared navigation, not independent acceptance.
- The original candidate-phase release, architecture and roadmap documentation identified F1.104 as candidate-only; those records have since been reconciled to the merged PR #427 and exact-main acceptance.

The source change adds no database migration, dependency, lockfile, public API, protocol, package-version or SemVer change.

## 5. Local validation

Executed in the isolated worktree based on the exact main SHA shown above:

| Validation | Result |
|---|---:|
| `node --check apps/api/src/server.js` | PASS |
| `node --check test/integration/tenant-plugin-registry-isolation.integration.test.js` | PASS |
| `node scripts/generate-tenant-isolation-route-inventory.js` | PASS |
| `node scripts/generate-tenant-isolation-route-inventory.js --check` | PASS — 28 families |
| `git diff --check` | PASS |
| `node --test --test-concurrency=1 test/*.test.js` | PASS after fixture correction — 1,186 pass, 0 fail, 3 skipped (1,189 total) |

The local full-suite command runs the top-level `test/*.test.js` suite; the hosted integration job remains the authoritative PostgreSQL/Memgraph producer.

### Final hosted and post-merge acceptance

The first exact PR-head pair (#47465751177 / #47465755683) identified an incomplete positive-control fixture, not a production-route regression: the fixture omitted the approved signed OCI artifact, matching artifact digest, SBOM reference/digest and independent reviewer state required by the existing invocation guard. The corrected fixture was committed as 5139a38409b9edd53a5ea138e8e94363ce71ceb5.

Post-fix exact-head push [#47476261013](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476261013) and PR-context [#47476268308](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476268308) passed Node 22/24, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL and candidate evidence consolidation. The corrected PostgreSQL plugin regression passed with zero skips.

PR #427 merged as fc571f59d96c4e5435015bf23e2419a6e358c614. Exact-main workflow [#47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604) passed 7/7 jobs, including mainline signed lockfile/provenance and SBOM attestation. Node 22 and Node 24 each passed 1,189 Hub tests and 94 EnginEx tests; the hosted database/graph producer passed 273/273 with zero failures/skips; fresh/idempotent migrations passed 22/22 each; browser/accessibility, CodeQL and canonical evidence consolidation passed. Readiness artifact [#15914426242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914426242); supply-chain artifact [#15914189603](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914189603); live integration evidence [#15914665387](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604/artifacts/15914665387).

The Windows worktree had no local PostgreSQL DATABASE_URL, so the new revocation barrier was not claimed as locally executed. Its authoritative proof is the hosted PostgreSQL producer. The local npm run check wrapper was not run because the host execution policy rejected it; no permissions were bypassed.

## 6. Final acceptance disposition

All merge requirements were satisfied: the tested diff preserves transaction-before-runner-I/O ordering and existing response/audit semantics; the role-revocation barrier returns 403 with zero runner calls and zero invocation writes; the authorized positive control invokes once and records one outcome; exact-head push/PR-context jobs passed; and exact-main workflow #47476797604 passed 7/7 with signed supply-chain attestations and canonical evidence consolidation. This is maintainer-led implementation and automation evidence only, not independent assurance.

The exact-main workflow [#47476797604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47476797604) is the post-merge verification for F1.104; it supersedes the earlier baseline-only workflow reference in the original candidate-stage history.

## 7. Release impact

This is targeted maintainer-led authorization hardening, not an independent security assessment or production approval. No package version change or release action is included. Package 0.6.2 remains private/unreleased; the overall production release gate remains **NO-GO / NOT_PRODUCTION_CERTIFIED** until the separately enumerated evidence gates are satisfied.
