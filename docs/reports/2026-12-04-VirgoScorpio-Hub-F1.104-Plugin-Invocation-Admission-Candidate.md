# F1.104 — Plugin Invocation Admission Authorization (Implementation Candidate)

**Date:** 4 December 2026 (America/Chicago)
**Parent:** [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)
**Tracking issue:** [#426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426)
**Candidate base:** `96758e251a4406a0c87dd259da7349e2b2e1859a`
**State:** Committed and pushed as [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427); first exact-head hosted checks passed Node 22/24, browser/accessibility and CodeQL but PostgreSQL integration failed at the positive control because the fixture omitted approved signed OCI/SBOM/reviewer metadata (409 instead of 200). The fixture correction is now committed locally; post-fix hosted CI and review remain pending. Not merged or CI-accepted.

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
- Release, architecture and roadmap documentation now identify F1.104 as a candidate only.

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

### Not yet validated

- No local PostgreSQL `DATABASE_URL` was configured in this Windows checkout, so the new two-site revocation barrier was not executed locally.
- Initial exact PR-head push/PR runs #47465751177 and #47465755683 completed. Node 22.23.4, Node 24.22.1, browser/accessibility and CodeQL passed. PostgreSQL/Memgraph integration failed at the authorized positive control: it returned 409 because the fixture had set `status='active'` and reviewer fields but omitted the approved signed OCI artifact, matching artifact digest, SBOM reference/digest, and independent reviewer metadata required by the existing route guard. Dependent evidence consolidation failed because the live integration producer did not complete and its required outage/rebuild artifacts were not produced. The fixture correction now supplies the full state and asserts it before invocation; rerun exact-head PostgreSQL/Memgraph, evidence consolidation and full workflow acceptance.
- The local npm-script wrapper check was not run: the host execution policy rejected the `npm run check` command. No command permission was bypassed.
- Formal human approval, required exact-head post-fix hosted checks, protected-branch approval and merge are pending. The only submitted review is `COMMENTED` with body `done`, not an approving review.

The mainline exact-main workflow [#47460108243](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47460108243) is **baseline evidence only**; it predates F1.104 and does not validate this candidate.

## 6. Review and acceptance requirements

Do not merge this candidate until the exact PR head demonstrates all of the following:

1. Node.js 22.23.4 and 24.22.1 jobs pass with no failed tests.
2. Hosted PostgreSQL/Memgraph integration passes with zero skips, including the new deterministic revocation barrier and active-runner control.
3. The rejected invocation returns 403, invokes the runner zero times and writes no invocation outcome; the positive control invokes exactly once and persists one outcome.
4. Browser/accessibility, CodeQL, and candidate evidence-consolidation checks pass.
5. Diff review confirms the authorization transaction commits before runner I/O and no existing status/error/audit semantics regress.
6. The exact merged main SHA receives the required post-merge workflow, supply-chain attestations and canonical release-readiness consolidation.

## 7. Release impact

This is targeted maintainer-led authorization hardening, not an independent security assessment or production approval. No package version change or release action is included. Package 0.6.2 remains private/unreleased; the overall production release gate remains **NO-GO / NOT_PRODUCTION_CERTIFIED** until the separately enumerated evidence gates are satisfied.
