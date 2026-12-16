# Tenant membership checkout cross-site regression — 16 December 2026

## Status and provenance

- **Issue:** [#14 — tenant/site isolation and authorization review](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) remains OPEN / MISSING_EVIDENCE.
- **PR:** [#512](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/512), open; candidate commit `a976471b63021612135628b989827aac3114d231`.
- **Base main:** `3c836f9422e8194cece5aa5023f2469df1d5a2f9`.
- **Hosted PR workflow:** [#49791960519](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49791960519), in progress when this report was prepared.
- **Classification:** Maintainer-authored adversarial regression coverage. This is not an independent assessment, security opinion, formal gate pass, or production evidence.

## Gap addressed

The existing membership-checkout PostgreSQL concurrency test exercised the same idempotency key across two sites for a user who belonged to both sites. That verifies the site/user/plan/key namespace, but it did not directly prove that a Site-B-only actor is denied when submitting a valid Site A membership plan ID.

The test now creates a separate actor whose only membership is Site B and verifies:

1. The actor can complete a Site B checkout (positive control).
2. The same actor's request to check out a valid Site A plan returns the generic tenant-forbidden 403.
3. The denied response contains no attempt ID or checkout URL and does not disclose Site A plan details.
4. No Site A checkout-attempt row is persisted for that actor.
5. The denied request causes no additional Stripe request; provider calls are stubbed and counted by the test.

The fixture reuses the existing test setup, identity service, site-owner role, Stripe transport stub, and cleanup arrays. The route implementation, production behavior, schema, migrations, API contract, dependencies, and package version are unchanged.

## Validation

- Runtime: Node.js 26.15.0 (supported project major).
- `node scripts/verify.js`: passed; 246 required paths and 364 JavaScript files syntax-checked.
- `node --test --test-concurrency=1 test/*.test.js`: 1,394 tests; 1,391 passed, 0 failed, 3 skipped.
- Focused membership checkout / tenant capability tests: 64 total; 63 passed, 0 failed, 1 skipped.
- The focused integration test was skipped locally because `DATABASE_URL` is not configured and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION` is false. The hosted PostgreSQL integration job must execute the new scenario before merge.
- Tenant inventory generator and `--check`: passed; 28 families, 81 declared route patterns, 37 source files, 82 test files.
- `node --check test/integration/membership-checkout-attempts.integration.test.js`: passed.
- `git diff --check`: passed.

## Inventory and review boundary

The tenant route catalog and generated JSON/Markdown inventory were refreshed. The catalog now explicitly describes the Site-B-only positive/negative control and its no-side-effect assertions. The generated inventory remains marked `MAINTAINER_PREPARED_NOT_INDEPENDENTLY_REVIEWED`.

This increment improves one narrow authorization regression. It does not establish exhaustive route enumeration, data-flow coverage, asynchronous/realtime isolation, independent findings/retests, or acceptance of `artifacts/evidence/tenant-isolation-review.json`. Do not mark any issue #14 acceptance criterion complete on the basis of this PR.

## Release disposition

No runtime implementation, API/schema/migration, dependency, package version, tag, publication, deployment, or production promotion changed. Package 0.6.2 remains private/unreleased. Production remains NOT_PRODUCTION_CERTIFIED / NO-GO.