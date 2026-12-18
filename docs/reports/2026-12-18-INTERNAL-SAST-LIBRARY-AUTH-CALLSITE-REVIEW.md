# Internal SAST library mutation authorization callsite review — 17 December 2026

## Evidence anchor

- **Reviewed application source:** the library route/store implementation is from PR #527 merge SHA `18df85f0b0647928169a03a92a8611f21574a95c` and remains unchanged in the scanner-only PR #529 merge at current main `2f1aac3144ac756ef9afd0005a1a7e55af1f6df4`. Documentation-only PR #528 merged at `817c4028cd1efdffe7dd0829c893cb5193dc434a` between them.
- **Original application-change validation:** workflow [#2760 / run 50193511829](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829) passed 7/7 jobs after PR #527: Hub 1,420/1,420; EnginEx 94/94; live PostgreSQL/Memgraph 282/282 with zero skips; 24/24 fresh and 24/24 idempotent migrations; browser smoke 9/9; CodeQL; internal SAST; signed lockfile/SBOM attestation; evidence consolidation. The final exact-main result after the scanner increment is recorded below.
- **Reviewed source blobs:** `apps/api/src/platform-routes.js` `b79ea29e6cea0d8a7ff84ff521451bee62f65fb4`; `apps/api/src/library-routes.js` `6638c74ce72fa277a62ea3dbb0fd273281cef128`; `packages/library/src/file-store.js` `96f718578a2c9f61050138fab8c674b15fca1d4b`; `packages/community/src/workflows.js` `767a1440da91bc557c685a49e2913477f5632ff6`.
- **Merged implementation:** PR [#529](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/529) merged at `2f1aac3144ac756ef9afd0005a1a7e55af1f6df4`. The PR workflow [#2829 / run 50199729417](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50199729417) passed all applicable checks; exact-main workflow [#2830 / run 50200659273](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50200659273) passed **7/7 jobs**, including signed lockfile/SBOM attestation and evidence consolidation.
- **Hosted validation:** Hub unit/security **1,421/1,421**; live PostgreSQL/Memgraph **282/282** with zero skips; **24/24** fresh migrations and **24/24** idempotent second-pass skips; CodeQL, browser/accessibility smoke, SAST diagnostics, signed supply-chain attestation and evidence consolidation all passed.
- **Merged scanner diagnostics:** artifact [#17184555709](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50200659273/artifacts/17184555709), scanner 0.6.7 / rules 2026-12-17.1, CLEAN with complete coverage: 819 files enumerated, 152 JS/MJS parsed, 460,206 AST nodes, zero findings, parse errors, unsupported files or analysis-limit hits. Three measurements were stable at 474.38 / 481.72 / 576.02 ms (median 481.72 ms); peak RSS 206,720 KiB.
- **Synthetic corpus:** 24 labeled snippets across six rules; each rule has 2 TP, 0 FP, 0 FN and 22 TN. These are synthetic fixture metrics only, not production precision/recall or prevalence evidence.
- The PR-event attestation job was skipped by workflow design; exact-main workflow #2830 independently passed the signed attestation job.

## Route and trust-boundary map

The route is registered by `apps/api/src/platform-routes.js:11` and dispatched at line 222. The library module defines three important wrappers:

- `assertLibraryCapability(ctx, queryable, siteId)` at `library-routes.js:5-12` calls the injected `ctx.assertSiteCapabilityInTransaction` with the current `ctx.actor.user.id` and the literal `library:manage`.
- `libraryMutationAuthorization(ctx, siteId)` at lines 15-17 returns the callback that the store invokes with its transaction queryable.
- `withLibraryReadAuthorization(ctx, siteId, read)` at lines 19-24 opens the transaction, revalidates the capability, then performs the metadata read with that same queryable.

The route resolves the path site identifier and calls `siteIdFor` plus `requireCapability(actor, siteId, 'library:manage')` before reading the request body (`library-routes.js:42-57`). The body selector is then checked for consistency with the already-authorized route site.

### Protected reads

| Route behavior | Callsite | Authorization and I/O order |
|---|---|---|
| Collection listing | `library-routes.js:62` | `withLibraryReadAuthorization` wraps `libraryStore.list`. |
| Private download metadata | line 74 | `libraryStore.get` is read inside the authorization transaction; object bytes are fetched only after commit at line 76. |
| Version history | line 79 | `libraryStore.history` is read inside the authorization transaction. |
| Optimization source metadata | line 81 | `libraryStore.get` is read inside the authorization transaction; object bytes and optimizer work happen after commit. |
| Item detail and history | line 109 | Both `get` and `history` use the same authorized queryable. |

The direct object-storage read after the metadata transaction is intentional: authorization and tenant-scoped metadata selection happen first, then storage/optimizer I/O occurs outside the database lock window.

### Protected writes

| Store method | Route callsite | Transaction callback |
|---|---|---|
| `upload` | `library-routes.js:69` | `authorize: libraryMutationAuthorization(ctx, siteId)` |
| `replaceVersion` | line 78 | Same callback |
| `markOptimization` | line 86 and error-status update at line 102 | Same callback at both mutation callsites |
| `createVariant` | line 97 | Same callback |
| `updateMetadata` | line 110 | Same callback |
| `delete` | line 111 | Same callback |

The store contract is important: all six write methods accept `authorize = null`, so a direct caller can omit it. Each method invokes the callback only after `BEGIN` and before its protected metadata write: `file-store.js:158/175` (upload), `212/218` (metadata), `242/268` (replacement), `312/333` (variant), `361/366` (optimization status), and `377/381` (delete). Upload and replacement stage object bytes before the metadata transaction; authorization failure rolls back the database work, compensates the staged object, and releases the reservation. The callback must therefore be wired at the HTTP route callsite, not assumed from the optional store parameter.

## Canonical authorization implementation reviewed

`platform-routes.js:10` imports `assertSiteCapabilityInTransaction` from `packages/community/src/workflows.js` and passes it to `handleLibraryRoute` at line 222.

The current helper implementation at `workflows.js:48-65` calls `loadActiveSiteAuthorization`, which takes a site `FOR KEY SHARE` lock and shared locks on the active user, membership and role rows. `assertSiteCapabilityInTransaction` at lines 129-135 requires the requested capability, while the shared capability predicate also recognizes the existing `site:manage` and wildcard grants. This is the transaction-time revalidation used by the route callback. The internal scanner rule does not attempt to reimplement or statically prove this imported helper's SQL/locking semantics; those remain source review and integration-test responsibilities.

## Precision decision: a narrow rule is defensible

The direct route shape is stable and specific enough to support a deterministic, fail-closed syntactic rule without treating arbitrary method names as authorization sinks:

1. Restrict analysis to the exact `apps/api/src/library-routes.js` module.
2. Recognize only `libraryStore` calls to the six enumerated write methods.
3. Require the `libraryStore` binding to be the unique `const` destructured from `ctx`, then require a direct object-literal options argument with exactly one `authorize` property and no object spreads; its value must be exactly `libraryMutationAuthorization(ctx, siteId)`.
4. Validate the local wrapper chain: `libraryMutationAuthorization` must return `queryable => assertLibraryCapability(ctx, queryable, siteId)`; `assertLibraryCapability` must call `ctx.assertSiteCapabilityInTransaction(queryable, ctx, siteId, ctx.actor.user.id, 'library:manage')`.
5. Emit a finding when the callsite or either local wrapper deviates from that exact contract. A changed helper shape fails closed and requires a reviewed rule update.

This is implemented as **VSSEC-SAST-006 — Library mutation authorization callback**. Its current synthetic fixtures cover all six accepted mutation methods, missing callbacks, a non-equivalent callback, the wrong capability, duplicate authorization keys, spread overrides, unrelated store objects, read-only `libraryStore.list`, and a non-route module. A separate regression reads and analyzes the real `library-routes.js` source to ensure the current implementation has no rule-006 finding. These tests are labeled syntax-shape evidence, not a precision/recall study.

### Why this is not a general authorization rule

The rule deliberately does not attempt to infer authorization from generic route preflights, arbitrary helper names, callback return values, store method names outside this module, SQL semantics, cross-file call graphs, or all tenant/site authorization flows. It does not certify the imported `assertSiteCapabilityInTransaction` implementation, membership selector reconciliation, developer bypass policy, or any other route family. Aliased calls, spreads, indirect wrappers, alternate adapters and newly added store methods are outside its coverage. A clean scan must not be interpreted as proof of authorization correctness.

The existing library route tests cover preflight ordering and authorized read/write behavior (`test/library-routes.test.js`); the hosted PostgreSQL suite adds real revocation barriers for upload, metadata publication, version replacement, deletion, optimization status and optimized-variant publication (`test/integration/tenant-library-media-isolation.integration.test.js:660-806`). Those behavioral tests remain the primary evidence for transaction and race semantics; the SAST rule is a regression tripwire for the reviewed callback wiring.

## Disposition and remaining #445 work

- VSSEC-SAST-006 is merged with the exact module/method/helper contract above; keep it supplemental, read-only and report-only/non-blocking.
- Preserve CodeQL, dependency audits, SBOM and signed provenance checks unchanged.
- Keep issue #445 OPEN. This focused route review does not satisfy whole-repository source inventory, broad precision/recall, representative false-negative sampling across the other five rule families, TypeScript/TSX/JSX first-party inventory, historical Aikido per-finding reconciliation, outbound DNS/IP/network policy, repeated hosted performance-budget acceptance, or maintainer rollout acceptance.
- Do not treat this review as tenant-isolation certification or production readiness evidence. The canonical production decision remains NOT_PRODUCTION_CERTIFIED / NO-GO.

No application runtime, public API, database schema, migration, dependency, lockfile, package version, release, deployment or production behavior is changed by this scanner increment.
