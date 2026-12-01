# Library Read Authorization Review — 1 December 2026

## Status and scope

This is a bounded maintainer-led continuation of issue #124 on branch `security/f1-library-read-auth-2026-12-01`, based on main commit `dc2c5be1362a6c79d6068e39bb471cd5657e5637`. It is a candidate change, not yet merged, and is not an independent security assessment or a claim that issue #124 is complete.

The reviewed boundary is authenticated, site-scoped private-library reads: collection listing, item detail, version history, private download metadata/bytes, and the source read performed by the optimization route. Public-library delivery remains a separate boundary and is unchanged in this tranche.

## Finding and correction

Before this change, the library route performed request-time site/capability preflight and then invoked library-store metadata methods through the pool independently. A membership or role-capability revocation could therefore complete after preflight but before the protected metadata read.

The route now revalidates `library:manage` using the existing transaction-time `assertSiteCapabilityInTransaction` mechanism. The site-first authorization locks and the tenant-scoped metadata SELECT run on the same PostgreSQL client inside `withTransaction`. Library-store `list`, `get`, and `history` accept an optional `queryable` parameter, defaulting to the pool for backwards compatibility. Detail and version-history metadata reads share one queryable and one short transaction.

For private downloads and optimization, the authorized metadata row is returned from that transaction. Object-store/filesystem bytes are fetched only after the transaction commits, using `getBufferByAsset`. Existing length and SHA-256 verification is preserved. Database locks are not held across storage-provider or filesystem I/O. The existing `getBufferById` method remains as a backwards-compatible composition of metadata lookup followed by byte retrieval.

The route preflight remains in place to reject unauthorized requests before body parsing. The transaction-time authorization is the protection for the actual metadata read; the preflight is not treated as the final authorization decision.

## Regression coverage

- Direct store tests prove list, get, and history execute through the caller-supplied queryable rather than acquiring an independent pool connection.
- Byte-read tests prove the storage adapter is called from committed metadata and that length/hash validation still rejects corrupt content.
- Route tests assert list, detail/history, version-history, private-download, and optimization reads use the transaction queryable. Download tests assert that byte reads occur after transaction commit and that existing private/no-store response headers remain intact.
- The existing two-tenant PostgreSQL integration fixture now includes four concurrent role-capability revocation cases: collection list, item detail, version history, and private download. Each pauses after request-time authorization, races a role-capability update on another connection, verifies the read waits on the role row, commits revocation, and requires a 403 without protected response data. Positive controls are performed before revocation.
- The tenant route inventory was regenerated and its freshness check passes.

## Validation

Local checks on Node.js 26.12.1:
- Focused library route, variant, and quota suite: 38/38 passed.
- Direct library-store queryable and byte-integrity tests: 2/2 passed.
- Full serial Node suite: 1,165 passed / 1,168 total; zero failures; three platform-conditional skips.
- `scripts/verify.js`: passed 241 required artifact paths and syntax-checked 321 JavaScript files.
- Tenant inventory: 28 families, 80 declared route patterns, 22 source files, 61 referenced test files; inventory check passes.
- Modified JavaScript syntax checks and `git diff --check` pass.

The local workstation has no configured PostgreSQL/Memgraph integration database. The four new live concurrency cases have syntax-checked locally but are not claimed as local database passes. They require exact-head hosted PR CI before merge. Current-main workflow #46597602792 and readiness artifact #15462058473 validate the base commit `dc2c5be` only; they are not evidence for this unmerged candidate.

## Explicit non-claims and remaining work

- Issue #124 remains OPEN. This change does not claim exhaustive coverage of every library-store caller, background worker, storage adapter, public delivery route, or service-level read boundary.
- Public asset and variant URLs are not changed. Their visibility checks continue to use current database visibility on each request and the existing no-store behavior.
- This is maintainer-led source hardening, not independent assurance. Tenant/site review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; qualified dependency/license review #23 remains OPEN / PARTIAL.
- No schema or migration, dependency, lockfile, API contract, package version, or SemVer change is included.
- Package `virgoscorpio-hub@0.6.2` remains private/unreleased. No release tag, publication, deployment, production promotion, or certification is authorized. The current release disposition remains NOT_PRODUCTION_CERTIFIED / NO-GO.

The next merge decision is contingent on exact-head CI, including all four hosted PostgreSQL revocation races, Node 22/24 checks, CodeQL, browser/accessibility smoke, and evidence consolidation.
