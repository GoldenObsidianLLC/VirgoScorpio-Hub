# semver ReDoS remediation — 16 December 2026

## Decision

**Remediation:** complete on main.
**Advisory:** GHSA-rfgr-cjwv-66j6 — moderate regular-expression denial of service in semver range parsing.
**Tracking:** issue #504 closed by merged PR #505. Parent dependency/SBOM/CodeQL gate #23 remains OPEN / PARTIAL.
**Exact main SHA:** 34759f72b00eebea9fbb086b1d082c55f7c88baa.

## Dependency path and change

The committed lockfile contained exactly one incoming edge to semver:

root optionalDependency sharp@0.35.5 -> semver@^7.8.5

The exact-main production audit included semver, so the package was treated as reachable and remediated rather than dismissed because it was transitive. PR [#505](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/505) changed only the node_modules/semver lock entry:

- Version: 7.8.5 -> 7.8.6.
- Existing sharp range remains ^7.8.5.
- No direct dependency, override, application source, API, schema, migration or package-version change.
- No unrelated lockfile churn.

The semver-7.8.6.tgz package was fetched from the npm registry (33,566 bytes). Its locally computed SHA-512 matched the registry metadata and committed lockfile:

sha512-9lpSSU4Mly3mrtruwLs1eLK6+gzbzqeBFwRNjIjE+9LuDpWdYctrQlQ3ej1Ilgi7gknpsTRnPoLP8DpCHqHIJw==

## Exact-main validation

Mainline workflow [#49762024937](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49762024937) completed with **7/7 jobs successful** on exact SHA 34759f72b00eebea9fbb086b1d082c55f7c88baa.

| Validation | Result |
|---|---:|
| Clean committed-lockfile install | PASS |
| Hub unit/security tests | 1,390 passed; 0 failed/skipped |
| EnginEx tests | 94 passed; 0 failed/skipped |
| Full npm audit | 0 vulnerabilities |
| Production npm audit | 0 vulnerabilities |
| CodeQL | PASS |
| Browser editor/accessibility smoke | PASS (not full WCAG acceptance) |
| Internal SAST diagnostics | PASS (non-blocking) |
| Live PostgreSQL/Memgraph integration | 275 passed; 0 failed/skipped |
| Fresh migrations | 24/24 applied |
| Idempotent migration re-entry | 24/24 skipped as already applied |
| Signed supply-chain attestations | PASS; exact subjects verified |
| Candidate CI evidence consolidation | PASS |

Live integration also passed Redis outage authorization fallback, Memgraph outage/outbox replay, canonical graph rebuild, WebSocket session-expiry denial and PostgreSQL-backed multi-node collaboration. The disposable database was dropped after migration validation.

## SBOM and provenance

- Lockfile SHA-256: 57f4f3490cef2872e9c75475cc799db71722349bb123f42c32fc03a874e85a14.
- CycloneDX SBOM SHA-256: 795e018c862b3e2ca439cfca971536beecf99f41c8d442e6d7e7f3d9d9510bb7.
- SBOM: 200 components / 201 dependency records; semver@7.8.6 is present.
- Verification summary SHA-256: 8f91de40fc211f365473f3b64b52e89c53ead1ff8583db57f302c11741a30398.
- The signed SLSA provenance and SBOM attestation verified both package-lock.json and virgoscorpio-hub.sbom.cdx.json for exact source SHA 34759f72b00eebea9fbb086b1d082c55f7c88baa.

Run-bound artifacts:

- [Canonical release-readiness artifact #16981239824](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49762024937/artifacts/16981239824)
- [Dependency/SBOM evidence #16981636087](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49762024937/artifacts/16981636087)
- [Live PostgreSQL/Memgraph evidence #16980454008](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49762024937/artifacts/16980454008)
- [Signed supply-chain attestations #16979709780](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49762024937/artifacts/16979709780)

## Release-gate effect and limits

The exact-main canonical readiness artifact remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, with readyForProduction=false and NOT_PRODUCTION_CERTIFIED.

The two PARTIAL checks remain qualified human dependency/lockfile review and service-less integration diagnostics (1 pass / 68 skips). The separate live PostgreSQL/Memgraph producer is PASS. The dependency-sbom-codeql production gate remains MISSING_EVIDENCE because automated audits, generated SBOM, signed attestations and CodeQL do not replace qualified human review of dependency maintenance, GPL/LGPL compatibility, notices, distribution obligations and exact-SHA disposition.

Do not create artifacts/evidence/dependency-sbom-codeql.json, mark issue #23 complete, or claim legal clearance from this remediation report or CI artifacts alone. This report records engineering remediation and automation evidence only.

Package 0.6.2 remains private/unreleased. No package-version bump, release tag, publication, deployment or production promotion occurred. Recommend 0.7.0 for the next public release because the Node.js 26-only runtime and required membership Idempotency-Key remain breaking contracts.
