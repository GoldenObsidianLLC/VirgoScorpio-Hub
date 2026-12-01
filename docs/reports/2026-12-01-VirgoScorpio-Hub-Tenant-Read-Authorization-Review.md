# Tenant read-path authorization revalidation — 1 December 2026

> **Status: maintainer implementation candidate; issue #124 remains OPEN.** This report records a bounded source review and candidate changes on `security/f1-read-path-review-2026-12-01`. It is not an independent security assessment or release approval.

## Baseline

Candidate base: GitHub `main` at `61c3e2c3c7c695ceb1fc1ce7e77a598065fc81c6`, following maintenance-only PR #365. Exact-main workflow [#46579147207](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46579147207) completed successfully; all seven jobs passed.

## Finding

Several authenticated site-addressed GET routes performed request-time capability preflight and then queried tenant data separately. The preflight alone does not serialize that read with concurrent membership or role-capability revocation. The established stronger pattern already exists in the codebase: `withTransaction` plus `assertSiteCapabilityInTransaction`, preserving the site-first row-lock order and revalidating current membership and role capability in the same transaction as the read.

## Changes prepared

The candidate applies transaction-bound revalidation to:

| Route | Capability | Protected read |
| --- | --- | --- |
| `GET /sites/:siteId/design-system` | `content:read` | Design-system configuration |
| `GET /sites/:siteId/reusable-components` | `content:read` | Reusable components |
| `GET /sites/:siteId/templates` | `content:read` | Templates |
| `GET /sites/:siteId/terms` | `content:read` | Taxonomy terms |
| `GET /sites/:siteId/relationships` | `content:read` | Content relationships |
| `GET /sites/:siteId/menus` and `/mega-menus` | `content:read` | Navigation menus |
| `GET /sites/:siteId/products` and `/products/:id` | `commerce:read` | Product list and detail |
| `GET /sites/:siteId/memberships/plans` | `content:read` | Membership plans |
| `GET /sites/:siteId/ai-policy` | `site:manage` | Default-row upsert and policy read |

The AI policy route retains the previous get-or-create behavior but moves its upsert and SELECT into the same capability-checked transaction. Response shapes, filters, pagination, and not-found behavior are preserved. The implementation reuses existing helpers; it adds no new runtime authorization abstraction.

A reusable PostgreSQL race-test helper pauses after request-time authorization, starts an independent uncommitted role-capability revocation, resumes the read, verifies lock-wait evidence, commits the revocation, and requires a 403 with no protected response field. Ten route-family subtests include positive controls. The product-list unit fixture now asserts site and role locks precede the product SELECT. The generated tenant-isolation inventory was refreshed from its source catalog.

## Validation

- Node syntax checks passed for the modified route files, race-test helper, and integration fixture.
- Focused commerce, tenant-route capability, mega-menu atomicity, and generated-inventory tests passed **56/56**.
- The full local Node test suite passed **1,162/1,165**, with **0 failures** and **3 expected skips**. The runner included 133 top-level test files; the three skips are environment/platform-conditional.
- The workstation lacks the configured integration database, so the PostgreSQL race integration is conditionally skipped locally. Hosted exact-head PR CI remains required to establish live database race results.

## Boundaries and next work

Issue #124 remains OPEN; this is not exhaustive API coverage. The library collection/item/version-history/download routes delegate to `libraryStore` and need a separate store/query-boundary review. Do not merely wrap the route in a transaction if the store continues querying through its own pool. Follow `list`, `get`, `history`, and `getBufferById`; preserve tenant predicates, storage authorization, streaming behavior, and transaction ownership.

Independent tenant/site review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. Package `virgoscorpio-hub@0.6.2` remains private/unreleased. No schema, migration, dependency, lockfile, API contract, package version, or SemVer change is intended. No tag, publication, deployment, production promotion, or certification is authorized. The last accepted readiness classification remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN with `readyForProduction=false`.
