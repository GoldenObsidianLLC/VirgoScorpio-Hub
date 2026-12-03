# F1.99 — Saved-page AI context authorization design

**Status:** Candidate implementation validated by exact-head push and PR workflows #1859/#1860; PR #402 remains draft pending documentation-only final-head revalidation and human review.
**Issue:** [#401](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/401)
**Parent security tracker:** #124
**Baseline:** `main` at `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0`

## Problem

`POST /api/v1/ai/page-draft` accepts selected saved pages through `contextContentIds`. The pre-fix flow checked `content:read` or `content:read:own` via `identity.authorizeSite`, then fetched each page with a separate content-store call. The authorization decision and sensitive content read were not serialized against concurrent membership/role revocation.

A deterministic PostgreSQL characterization reproduced the race: after the successful `content:read` result, a second connection removed `content:read` and committed; the paused request then fetched the selected page, returned 200 and passed its confidential text to the provider. `ai:use` deliberately remained active. This is a different boundary from F1.98, which binds AI generation admission to `ai:use`.

## Security invariant

For native transaction-capable PostgreSQL storage, every selected saved-page read is authorized using the capability state locked in the same short transaction/queryable that performs the corresponding page read. A concurrent capability revocation therefore serializes either before authorization (the read is denied) or after the authorized read transaction commits. No selected page text is available to the model on a request whose read capability has already been revoked.

## Design

1. Keep the current request-level membership/site preflight for fast rejection and route compatibility. It is not the authorization decision for sensitive saved-page context.
2. When the native content store advertises `supportsTransactionQueryables === true` and a PostgreSQL pool is available, enter `withTransaction(localPool, ...)`.
3. Call the existing `getContentReadScopeInTransaction` helper inside that transaction. It uses the established site-first lock order and returns:
   - `ownOnly: false` for developer bypass or `content:read` (including `site:manage` / wildcard capability semantics already defined by the helper).
   - `ownOnly: true` for `content:read:own`.
   - a non-disclosing 403 when neither read capability is active.
4. Fetch each selected page through the same transaction queryable:
   - site-wide readers use `store.getById({siteId,id,queryable})`;
   - owner-only readers use `store.getByIdForOwner({siteId,id,actorId,queryable})`.
5. Preserve explicit site, owner and `content_type === 'page'` verification, the existing generic 404 behavior for missing or unreadable selected pages, bounded/normalized selected identifiers, and confidential data classification.
6. Build the assembled context after the transaction callback returns. Provider calls, network I/O and governed generation admission remain outside the page-read transaction; no database locks are held during provider activity.
7. For non-production injected stores that do not expose transaction-queryable support, retain the existing identity-service/store fallback so unit tests and adapters remain compatible. Production fails closed with 503 rather than silently using a split authorization/read sequence.

## Existing infrastructure reused

- `withTransaction` from `packages/db/src/transaction.js`.
- `getContentReadScopeInTransaction` from `packages/community/src/workflows.js`.
- Native PostgreSQL store methods `getById` and `getByIdForOwner`, which already accept a `queryable` argument and default to the pool.
- `supportsTransactionQueryables` capability marker already used by transactional content/task read paths.

No new lock order, schema, migration, dependency, lockfile, route contract or package-version change is required.

## Validation

- Pre-fix PostgreSQL characterization (workflow #1858): passed 1/1, zero skips; the entire hosted producer passed 254/254 across 43 serialized integration files, zero skips.
- After the fix, the characterization is inverted into acceptance coverage: revoke `content:read` after request preflight but before the transaction-bound context read; expect 403, zero store reads and zero provider calls.
- Positive control: active `content:read` reads through the transaction queryable and invokes the provider.
- Owner-only control: `content:read:own` reads only the actor's own page through the transaction queryable; a foreign page remains non-disclosing and does not reach the provider.
- Local focused AI/context suite: 63 passed, zero failed/skipped. Full serial unit suite: 1,177 passed, zero failed, 3 conditional skips (1,180 total). Artifact verification: 241 required paths and 327 JavaScript files syntax-checked. Tenant inventory check current (28 families).
- Exact-head push workflow [#1859 / run 47031448576](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47031448576) and PR workflow [#1860 / run 47031852965](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47031852965) both completed successfully on candidate SHA `7b5f21fcfc83a3a4dd9d5157f0b01df0917c8518`. The new hosted PostgreSQL test passed all four TAP assertions (parent plus revocation, site-wide positive, owner-only/foreign-page control), zero failures/skips. The full hosted live integration producer passed 257/257 across 43 serialized files with zero skips; Node 22/24, browser/accessibility, CodeQL and candidate evidence consolidation passed. Fresh/idempotent migrations passed 22/22 each. Real Redis outage/recovery, multi-node collaboration browser qualification, Memgraph outage/outbox recovery and canonical graph rebuild passed. Branch-event lockfile/SBOM attestation was skipped by non-mainline policy.
- Regenerate tenant-isolation inventory and synchronize the roadmap, security matrix and release evidence.

## Residual limitations

The fix is targeted maintainer-led authorization hardening. It does not constitute independent tenant-isolation assessment (#14), independent security assessment (#25), production certification, or release approval. The overall production NO-GO remains unchanged.
