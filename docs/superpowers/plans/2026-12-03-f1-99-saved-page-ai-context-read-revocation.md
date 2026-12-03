# F1.99 — Saved-page AI context revocation implementation plan

**Issue:** [#401](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/401)
**Branch:** `security/f1-99-ai-context-read-revocation-2026-12-03`
**Base:** `main` at `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0`

## Checklist

- [x] Reproduce pre-fix authorization/read TOCTOU race with two PostgreSQL connections and a deterministic authorization barrier.
- [x] Preserve a pre-fix characterization run as evidence (workflow #1858; 1/1 target test, 254/254 complete hosted integration files, zero skips).
- [x] Reuse the established site-first transaction-scoped content-read authorization helper.
- [x] Bind native site-wide and owner-only page reads to the same PostgreSQL transaction queryable.
- [x] Fail closed for production saved-page AI context when transactional authorization/read support is unavailable.
- [x] Preserve non-production injected-store compatibility and existing site/owner/page checks.
- [x] Add post-fix revocation denial, active reader positive control, and owner-only same-owner/foreign-owner acceptance cases.
- [x] Run focused AI/context unit tests locally (63 passed, zero failed/skipped).
- [x] Run full serial unit suite locally (1,177 passed, zero failed, 3 conditional skips).
- [x] Run artifact verification (241 required paths; 327 JavaScript files syntax-checked).
- [x] Regenerate tenant-isolation inventory (28 families, 80 route patterns, 22 source files, 65 test files) and verify its generated state is current.
- [ ] Run exact-head hosted workflows on the implementation SHA; verify the new regression suite passes against hosted PostgreSQL with zero skips.
- [ ] Update issue #401 with exact final-head test evidence and synchronize security/release/roadmap docs.
- [ ] Request human review; merge only after all required approvals and branch protections are satisfied.

## Implementation notes

Changed runtime path: `apps/api/src/server.js` — selected saved-page context is now read through a transaction-scoped callback for native PostgreSQL content stores. Existing `getContentReadScopeInTransaction` enforces the current `content:read` / `content:read:own` state using the standard site-first locks. The transaction commits before context assembly and model/provider calls.

The native PostgreSQL content-store methods already accept a transaction queryable; no database adapter or schema change is needed.

Changed tests:
- `test/integration/tenant-ai-page-context-read-authorization.integration.test.js` — pre-fix characterization converted to the post-fix revocation/positive/owner-only acceptance matrix.
- Existing `test/ai-context-api.test.js` remains the lightweight injected-store compatibility and input/classification contract suite.

## Release and merge gates

No SemVer increment or package version change is justified for this targeted fix. No production release, tag, publication, deployment or promotion is authorized. Human review and protected-branch approval remain mandatory. Exact-main signed lockfile/SBOM attestation is a post-merge gate; feature-branch attestation skips must not be reported as mainline provenance.
