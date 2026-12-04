# Plugin Lifecycle Capability Revocation — 4 December 2026

**Status:** Merged in [PR #421](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/421), closing [issue #420](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/420) under parent [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124). Tested PR head `7b5152b25be90ed15ab7d864289f353a631979fa` merged to main as `2913b7a019502c6c771f181032be14049caca427` on 4 December 2026. This is maintainer implementation and automation evidence, not an independent assessment or production approval.

## Finding and implementation

The administrative plugin lifecycle route performed request-time `plugins:manage` authorization, then opened a PostgreSQL transaction and locked the site-scoped plugin row with `FOR UPDATE`. Without transaction-time revalidation, a capability revocation could race after preflight while the stale request continued to mutate the plugin and commit its audit event.

PR #421 reuses `assertSiteCapabilityInTransaction` at the beginning of the existing lifecycle transaction, before `getPlugin(..., { queryable: client, forUpdate: true })`. The fix covers `approve`, `security-review`, `activate`, and `disable`; authorization, state mutation and correlated audit persistence remain in one transaction. The established site-first lock order, state validation, two-administrator review rule, audit atomicity and HTTP response contracts are preserved. No new authorization helper or transaction abstraction was introduced.

Plugin `invoke` is deliberately excluded. It performs external runner/sandbox I/O, which must not hold PostgreSQL authorization or row locks. Its revocation/fencing semantics require a separately designed and reviewed boundary.

## Reproduction and regression

The pre-fix hosted PostgreSQL characterization in workflow [#47398346238](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47398346238) passed 272/272 tests across 47 serialized files with zero skips. It paused an authenticated `approve` request after request-time authorization, revoked `plugins:manage` under an independent role-row lock, then resumed before the revocation committed. The stale route returned HTTP 200, changed plugin state and wrote the correlated `plugin.approve` audit.

The post-fix two-site integration barrier proves the request waits on the role-row lock and, after revocation commits, returns the generic 403 response without a `plugin` payload. It asserts that registry metadata and the `plugin.approve` audit history are unchanged. Existing positive lifecycle, audit-failure rollback, and foreign-site non-disclosure controls remain in the fixture.

## Validation

- `node scripts/generate-tenant-isolation-route-inventory.js` regenerated the source-anchored security inventory: 28 families, 80 declared route patterns, 26 source files and 75 referenced test files.
- `node scripts/generate-tenant-isolation-route-inventory.js --check` passed.
- `node scripts/verify.js` passed: 241 required paths and 331 JavaScript files syntax-checked.
- `git diff --check` passed.
- Exact-head push workflow [#47416814809](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47416814809) and PR-context workflow [#47416963931](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47416963931) passed all required Node 22/24, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL and candidate evidence-consolidation jobs. The hosted plugin lifecycle regression passed 1/1 with zero skips.
- Feature-branch lockfile/SBOM attestation was skipped by branch policy and is not counted as a pass. Exact-main workflow [#47424374254](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47424374254) passed 7/7 jobs on the merge SHA, including signed lockfile/provenance, CycloneDX SBOM, live integration and canonical evidence consolidation (supply-chain #15888074307; readiness #15888019694; live integration #15890357684).

## Assurance and release boundary

No schema, migration, dependency, lockfile, public API, package-version or SemVer change. No tag, publication, deployment or production promotion is authorized. Tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains PARTIAL; parent #124 remains OPEN. Package `virgoscorpio-hub@0.6.2` remains private/unreleased. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**.

The generated inventory and route map remain maintainer navigation aids, not independent coverage proof. An independent assessor must fetch and record the exact main SHA, reproduce the relevant evidence independently, and report scope and residual risks.
