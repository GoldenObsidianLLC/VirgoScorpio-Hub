# Media Upload Authorization: Transaction-Bound Revalidation Candidate

**Status — 4 December 2026:** Issue [#415](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/415) is OPEN. Candidate implementation is unmerged on `security/media-upload-authorization-2026-12-04`; [PR #416](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/416) is open and ready for human review against main. Exact code-head push [#47316520192](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47316520192) and PR-context [#47316613874](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47316613874), plus final docs-synchronized head push [#47318372397](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47318372397) and PR-context [#47318378365](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47318378365), passed. The pre-fix hosted PostgreSQL characterization passed on test commit `75ca2ec1ac1e8891285adc3549aa079b25df00b2`: the live integration runner reported `ok 3 - pre-fix characterization: media upload commits with a stale request-time media:manage grant` in workflow [#47301597100](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47301597100). That workflow's PostgreSQL/Memgraph integration job passed; its Node 22/24 jobs initially failed because the newly added integration test made the generated tenant inventory stale. The inventory was regenerated on the characterization branch in commit `ebdc5c51bb800f1137a9e07ee348afbf7d999c71`; corrected workflow [#47302543742](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47302543742) then passed Node 22/24, PostgreSQL/Memgraph, browser/accessibility, CodeQL and candidate evidence consolidation. The non-mainline lockfile/SBOM attestation job was skipped by repository policy.

**Assurance boundary:** This is maintainer-led source review and candidate regression work. It is not independent tenant review #14, platform assessment #25, a security certification, or production approval.

## Source-backed finding and pre-fix characterization

The authenticated `POST /api/v1/media/uploads` route in `apps/api/src/server.js` checked `media:manage` at request preflight.

Both `packages/media/src/local-store.js` and `packages/media/src/s3-store.js` staged the external object first, then opened a PostgreSQL transaction to insert `media_assets` metadata and invoke the optional audit callback. The original path did not repeat the effective `media:manage` check in that transaction. A concurrent role-capability revocation after request preflight could therefore leave a pending upload authorized by stale state.

This race is now characterized on the pre-fix source by a hosted test, not inferred from source review alone. The test pauses the actual authenticated HTTP request after a successful request-time authorization, revokes the role capability on an independent PostgreSQL connection, resumes the request and confirms the pre-fix route still returns 201 and commits the media metadata, correlated audit row and local object. The pre-fix CI log confirms the exact characterization subtest passed. The same workflow's integration gate completed successfully; unrelated Node unit jobs in that first run were red only because generated inventory artifacts had not yet been refreshed after introducing the test.

## Candidate remediation

The candidate route constructs an optional `authorizeUpload` callback for an authenticated, non-developer actor. The callback reuses `assertSiteCapabilityInTransaction` with the selected site, actor and `media:manage` capability.

The local and S3 adapters accept the optional callback and invoke it inside their existing metadata transactions before inserting `media_assets`. The existing `onAssetUploaded` audit callback continues to use that same queryable. This follows the established site-first lock order; database locks are not held across object-store network I/O.

If authorization fails, metadata and audit work roll back. The existing local-file or S3-object compensation path removes the staged object while preserving the original authorization error. The callback remains optional, preserving existing store callers and injected adapter compatibility.

No new authorization abstraction, schema change, migration, dependency, lockfile update, public route, response shape or package-version change is intended.

## Regression coverage

- `test/media-upload-audit-atomicity.test.js`: local and S3 success callbacks use the transaction queryable; callback ordering is authorization, metadata, audit, commit; local and S3 authorization failures roll back and compensate their staged object.
- Candidate `test/integration/tenant-library-media-isolation.integration.test.js`: a positive active-capability upload must return 201 and commit exactly one correlated audit event; the revocation barrier must return the existing non-disclosing 403 and leave no metadata, audit record or local object.
- Pre-fix characterization branch: the shared authorization barrier helper and a hosted two-site PostgreSQL integration test confirmed the stale-grant behavior against the unmodified media route.
- Existing authorization and cleanup helpers are reused; no duplicate route-policy abstraction or synchronization helper was introduced.

## Verification recorded

- Focused local media-upload and queryable suites: **15/15 passed**, zero skips.
- Broader targeted API/security/capability/media command: **80 passed, 0 failed, 1 skipped**. The single skip was the hosted PostgreSQL tenant-library integration file because no local database integration service was configured; it is not counted as a pass.
- `node scripts/verify.js`: passed 241 required paths and syntax-checked 331 JavaScript files.
- Tenant inventory generated and freshness check passed on the candidate: 28 families, 80 route patterns, 26 source files, 75 referenced tests; candidate source-tree SHA-256 `89e829498c1d9b1fdeb62c8e07689d013c3e6d876ed45b72c2871c11fecbb614`.
- Generated inventory unit tests: **2/2 passed** after regenerating candidate artifacts.
- Changed JavaScript syntax checks and `git diff --check` passed.
- The pre-fix hosted PostgreSQL/Memgraph job passed, including the exact characterization subtest with zero skips. Workflow #47301597100's Node 22/24 jobs first failed the inventory freshness check after the new test was added; commit `ebdc5c51bb800f1137a9e07ee348afbf7d999c71` refreshed the generated JSON and route map. Corrected workflow #47302543742 passed all applicable jobs: Node 22/24, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL and candidate evidence consolidation; the non-mainline lockfile/SBOM attestation job was skipped by repository policy.
- PR #416 is open and ready for human review at final docs-synchronized head `e13861f58e0aa5a5e55a0a1db95253d1123dc00f`. Exact current-head push workflow #47318372397 and PR-context workflow #47318378365 both completed successfully. The post-fix hosted PostgreSQL/Memgraph integration passed on both exact branch-push workflow #47316520192 and PR-context workflow #47316613874: **273/273 across 47 serialized files, zero skips**. The live run reported `ok 3 - media uploads revalidate media:manage after storage and before metadata commit`, exercising the authorized positive control, role-revocation wait/403, and zero metadata/audit/local-object side effects. Node 22/24, browser/accessibility, CodeQL and candidate evidence consolidation passed on both workflows. The non-mainline lockfile/SBOM attestation job was skipped by repository policy; exact-main signed provenance/SBOM/readiness remains a post-merge gate. PR #416 is ready for human review but remains unmerged; no merge or production certification is claimed.

## Acceptance and release gates

Issue #415 records the completed pre-fix reproduction and post-fix active-capability/revocation controls, 403 denial, and zero metadata/audit/local-object side effects. Local/S3 adapter compensation and audit failure behavior are covered by the 15/15 focused unit suite. Exact push/PR CI passed Node 22/24, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL and evidence consolidation; mainline signed provenance/SBOM and exact-main readiness remain post-merge gates.

The tenant-isolation catalog and generated route map remain maintainer navigation aids only. Independent reviews #14 and #25 remain separate required release gates and are OPEN / NOT PERFORMED. Human dependency/license review #23 remains PARTIAL. Parent #124 remains OPEN.

Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**. Package 0.6.2 remains private/unreleased. Do not bump SemVer, tag, publish, deploy or promote production based on this candidate.
