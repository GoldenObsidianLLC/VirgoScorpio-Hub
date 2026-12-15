# VirgoScorpio Hub — Independent Tenant-Isolation Assessment Brief

## Current assessment handoff — 15 December 2026

**Gate:** issue #14 — OPEN / NOT PERFORMED. This document is a maintainer-prepared scope aid, not independent assurance, a pass, or authorization to engage an assessor.

- Latest finalized exact-main evidence checkpoint: `c892c187f2440a077ea0f080c3970f8a2d7b8123` (PR #501; documentation-only). PR #502 is a documentation-only follow-up; runtime evidence is unchanged.
- Latest runtime-bearing application source: `28d2d198cd1ef4c345e97e0a585d58fb90542bbd` (PR #498).
- Runtime-source exact-main workflow [#49351781242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242) passed 7/7 jobs on the runtime-bearing SHA, including CodeQL and PostgreSQL/Memgraph integration. Documentation-only mainline revalidation [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463) also passed 7/7.
- Live PostgreSQL/Memgraph producer evidence records 275/275 tests, 24/24 fresh migrations and 24/24 idempotent second-pass skips. This is maintainer/CI evidence, not an independent tenant-isolation assessment.
- The route inventory is a maintainer-prepared navigation aid. Re-generate it from the exact reviewed SHA, inspect every route/data/worker/realtime path, and do not infer exhaustive coverage from its family counts.
- Funding, assessor engagement and execution prerequisites remain governed by issue #32. No assessor appointment, engagement, spending or testing authorization is created by this brief.

The prior source snapshots below are historical context only. At engagement start, re-pin the clean exact SHA and confirm whether the runtime, route inventory, data model, threat model or deployment scope changed.

---

## Current source pointer — F1.97 / PR #396 merged (2 December 2026 America/Chicago)

GitHub main's latest runtime-bearing commit is 15c4badfcb8bdf7f8dc4486702fc50c043a59c00 after F1.97 / PR #396 merged and closed issue #395 under parent #124. Exact-main [workflow #1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588) passed all 7/7 jobs on that exact source: Node.js 22.23.4 and 24.22.1 each passed 1,180/1,180 Hub and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 253/253 live integration tests across 42 serialized files with zero failures/skips; 22/22 fresh and idempotent migrations; browser/accessibility smoke, CodeQL, signed lockfile/SBOM attestation and exact-source evidence consolidation. The F1.97 hosted cloud-connection revocation barrier and active-provider positive control passed.

Canonical readiness [artifact #15667082875](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588/artifacts/15667082875) remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO. The service-less integration diagnostic remains PARTIAL (1 pass / 61 conditional skips per supported Node runtime), distinct from hosted zero-skip database evidence.

The generated tenant-isolation inventory reflects merged main: 28 route/flow families (24 HTTP / 4 non-HTTP), 80 route patterns, 22 source files and 65 test references. Source-tree SHA-256 is f97686bf42abe456ba95ae5c612bcc17d816f17f2c2d2d1bfcd13d2dfdc06f31; test-tree SHA-256 is 50f1fd5860608ae47e3f1e0eac11a87c2e618075a2db0ee48906f244b35a652a. It includes the F1.97 cloud-connection unit and hosted revocation-barrier regression. This remains a maintainer-prepared navigation aid, not independent assurance or proof of exhaustive route discovery.

F1.95 / PR #389, F1.96 / PR #393 and F1.97 / PR #396 are merged; issues #388, #390 and #395 are closed. The F1.97 change binds cloud:manage revalidation and provider metadata selection to one short site-first transaction, then commits before credential resolution/provider I/O. Independent tenant/site review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED. Qualified dependency/license review #23 remains OPEN / PARTIAL. This packet is not an assessment, approval, waiver or authorization to contact or retain an assessor. Issue #32 remains the funding and engagement authority gate; no assessor outreach, engagement or spending is authorized.
**Purpose:** commission and guide the independent application-security review tracked by [GitHub issue #14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14).

## Previous review hand-off — PR #362 snapshot (30 November 2026 America/Chicago)

**Assessment status: NOT PERFORMED.** Issues #14 (independent tenant/site isolation review) and #25 (independent platform security assessment) remain OPEN / NOT PERFORMED. This packet remains maintainer-prepared navigation and evidence, not an assessment, approval, waiver or passing evidence.

| Field | Current source-bound value |
|---|---|
| Current GitHub main | d2e0ba8fc1574c2da0008b779a4372d7b3d161ef — PR #362 docs-only merge |
| Latest runtime-bearing source | a44d80237b9c309b255bf332cfff372d6c649a1b — PR #363 merge |
| Latest exact-main workflow | [#46558093021](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46558093021) — 7/7 jobs passed on d2e0 |
| Exact-main test results | Node 22/24 each 1,164/1,164 Hub and 94/94 EnginEx tests; PostgreSQL/Memgraph 220/220 with zero skips; 22/22 fresh/idempotent migrations; browser smoke 9/9 |
| Supply-chain/security | Both npm audit scopes zero vulnerabilities; CycloneDX 1.5 is 200 components / 201 dependency records; CodeQL scanned 319 JavaScript and 2 HTML files; signed lockfile/SBOM attestation passed |
| Canonical readiness | [Artifact #15443749750](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46558093021/artifacts/15443749750): 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO |
| Site-creation revocation serialization | PR #363 merged at a44d80237b9c309b255bf332cfff372d6c649a1b; code-bearing head ff25c2d7a140b0f8766088260a0e6ef4208bec45; runtime fix plus regression, not independent review |
| Inventory | 28 families, 80 route patterns, 22 source files, 61 test references; maintainer navigation only |
| Inventory digests | Source ba92ecd389962484525777e396bee74781bffa0c5ae474d1bddb1d6dfba4443d; tests 7671e43215aadf5218af3176c5fda2c9e7471e043737756e20a51cbe7b18bacd |

PR #362 is documentation-only and does not change the reviewed application source. The merged PRs and passing automation do not close #14/#25 or substitute for assessor-owned methods, findings, limitations and retest evidence. At engagement start, re-pin the exact clean reviewed checkout. Issue #32 remains OPEN; no outreach, paid or productive unpaid engagement or spending is authorized without the required company approvals.

## Historical review hand-off — PR #361 snapshot (superseded by PR #363)

**Assessment status: NOT PERFORMED.** GitHub issue [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) remains OPEN / NOT PERFORMED. The broader independent platform assessment [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25) is also OPEN / NOT PERFORMED. This is a maintainer-prepared assessor packet, not an assessment, approval, waiver or passing evidence.

| Field | Current source-bound value |
|---|---|
| Current GitHub main | `2b02a06416a4ac538639ab11aeeac99e27259337` — PR #361 merge (test/documentation/inventory only) |
| Latest exact-main workflow | [#46478449471](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46478449471) — 7/7 jobs passed, including both Node matrices, hosted PostgreSQL/Memgraph, browser smoke, CodeQL, signed lockfile/SBOM attestation and evidence consolidation |
| Exact-main application/integration results | Node 22/24 each 1,162/1,162 Hub and 94/94 EnginEx tests; PostgreSQL/Memgraph 219/219 with zero skips; 22/22 fresh/idempotent migrations; browser smoke 9/9 |
| Canonical readiness | Artifact [#15405988873](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46478449471/artifacts/15405988873): 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO |
| Runtime integration merge | PR #355 at `c06d99ae1fc1bc4584be98b650f0119c400f62ca` (F1.82–F1.91 tenant-scoped read/list authorization work) |
| Community membership preserve/rejoin regression | PR #361 merged at `2b02a06416a4ac538639ab11aeeac99e27259337`; code-bearing PR head `6279d5a203ec4852ab776cc21828716bb5e84c66`; test-only characterization, not independent review |
| Inventory | 28 route/flow families, 80 route patterns, 22 implementation source files and 61 referenced test files; maintainer navigation only |
| Inventory source-tree digest | `ba92ecd389962484525777e396bee74781bffa0c5ae474d1bddb1d6dfba4443d` |
| Inventory test-tree digest | `bc11c56a023aeb4f948c904175872c839f4740b7674504a29c349d47cd3611a4` |

The post-merge workflow #46478449471 validates current main at `2b02a06416a4ac538639ab11aeeac99e27259337`. PR #361 adds the community membership preserve/read-state regression, but the change is test/documentation/inventory only and does not close independent tenant review #14 or platform assessment #25. The 219/219 hosted PostgreSQL/Memgraph result includes the new community regression and is exact-source mainline evidence.

The inventory is generated from the current mainline source/test trees and remains a curated maintainer navigation aid. Its source-tree SHA-256 is `ba92ecd389962484525777e396bee74781bffa0c5ae474d1bddb1d6dfba4443d`; its test-tree SHA-256 is `bc11c56a023aeb4f948c904175872c839f4740b7674504a29c349d47cd3611a4`. The assessor must regenerate/verify it against the exact reviewed checkout. Inventory freshness, references, maintainer regressions and CI are not an independent route enumeration or proof that every behavior is safe.

This hand-off snapshot is not an approved assessment pin. At a future properly authorized engagement start, the project owner and independent reviewer must agree the target branch/source scope, independently fetch the repository, check out a clean current target, record the exact full SHA, environment and exclusions, then bind the report and evidence to the revision actually reviewed. Reconfirm main at that time; the 30 November snapshot may become stale.

**Funding and engagement boundary:** issue [#32](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/32) remains OPEN and records that the company has no approved reserve, budget or transaction-specific authority for an assessor, vendor or other spend. The proposed zero-reserve resolution is still a draft, not adopted. The issue request for no-cost market discovery and non-binding quote authorization is not recorded as approved. Accordingly, this packet does not authorize vendor/reviewer outreach, quote requests, a contract, an assessment, paid work or productive unpaid work. Any future engagement requires the proper company approvals, funded transaction-specific authorization, independence/conflict checks, approved scope, statement of work and rules of engagement. Do not treat this documentation update as permission to begin.

The 0.6.2 package remains private and unreleased. Automated CI success and signed build attestations do not replace reviewer independence, an assessor-owned method/findings report, retest evidence or an authorized release decision.

> **Status: ASSESSOR PACKET ONLY — NO REVIEW HAS BEEN PERFORMED.** This document is a hand-off aid. It is not a security assessment, a pass, a waiver or certification evidence. The reviewer must be independent of the implementation team and must record their own methods, results, findings and limitations.

## 1. Candidate and boundaries

> **Historical repository mainline check (18 November 2026 America/Chicago; superseded by the current review hand-off above):** `main` is `c07c10763f0660c3d0d60b755de0429211f75b14` after documentation-only PR #209. The latest exact-main runtime CI and readiness evidence remains bound to F1.52 source/merge SHA `ccd454c0fa8bc49a91526756819af451c1a390d2`: workflow #765 passed 7/7 jobs, including Node.js 22/24, 143/143 live PostgreSQL/Memgraph/Redis tests, 18/18 fresh and idempotent migrations, browser smoke 9/9, CodeQL, signed provenance/SBOM, and exact-source evidence consolidation. PR #209 head `4cac29ddf86c76725a548c615c51c4b3801cdbe6` passed all six applicable PR jobs in workflow #767; the mainline-only attestation job was skipped by design. No exact-main readiness run is claimed for the later documentation-only main SHA. F1.53 / issue #210 is an OPEN maintainer candidate, not merged and not an independent review pin. At engagement start, the authorized assessor and project owner must agree the reviewed SHA, checkout it cleanly and record that exact revision in the signed report.

> **Historical repository mainline check (18 November 2026 America/Chicago; superseded by the current review hand-off above):** `main` is `c07c10763f0660c3d0d60b755de0429211f75b14` after documentation-only PR #209. The latest exact-main runtime CI and readiness evidence remains bound to F1.52 source/merge SHA `ccd454c0fa8bc49a91526756819af451c1a390d2`: workflow #765 passed 7/7 jobs, including Node.js 22/24, 143/143 live PostgreSQL/Memgraph/Redis tests, 18/18 fresh and idempotent migrations, browser smoke 9/9, CodeQL, signed provenance/SBOM, and exact-source evidence consolidation. PR #209 head `4cac29ddf86c76725a548c615c51c4b3801cdbe6` passed all six applicable PR jobs in workflow #767; the mainline-only attestation job was skipped by design. No exact-main readiness run is claimed for the later documentation-only main SHA. F1.53 / issue #210 is an OPEN maintainer candidate, not merged and not an independent review pin. At engagement start, the authorized assessor and project owner must agree the reviewed SHA, checkout it cleanly and record that exact revision in the signed report.

| Field | Value |
|---|---|
| Repository | `GoldenObsidianLLC/VirgoScorpio-Hub` |
| Product version | `0.6.2` (private, unreleased developer-preview candidate) |
| Historical pre-packet application-source baseline (0.5.1) | `ab55892dc33b87d8be4165e13931cd6888f358a1` |
| Latest repository mainline head — F1.52 runtime plus docs-only PR #209 merged 18 November 2026 | `c07c10763f0660c3d0d60b755de0429211f75b14` (docs-only head; no runtime source change) |
| Exact-source runtime readiness baseline | `ccd454c0fa8bc49a91526756819af451c1a390d2` (F1.52; exact-main workflow #765; readiness bundle #14476181217) |
| Merged targeted tenant-isolation regressions | [PR #116](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/116) (custom-content-type A/B) and [PR #118](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/118) (cloud-connection A/B), both merged |
| Exact-mainline CI evidence | Exact-main [workflow #44407304492 / run #765](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/44407304492) passed 7/7 jobs on runtime SHA `ccd454c0fa8bc49a91526756819af451c1a390d2`, including Node 22/24, live PostgreSQL/Memgraph/Redis (143/143, zero skips), 18/18 fresh/idempotent migrations, browser smoke 9/9, CodeQL, signed provenance/SBOM and exact-source evidence consolidation. Documentation PR #209 head workflow #767 passed its six applicable PR checks; its mainline-only attestation was skipped by design. The docs-only merge SHA `c07c10763f0660c3d0d60b755de0429211f75b14` has no separate exact-main readiness claim in this packet. |
| Hosted-runner CI correction | [PR #121](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/121) merged at `6f661a9cf76dfa5c377ed5c65995a7e1554d3f4d`; exact-main workflow #538 passed all seven jobs on that commit, and current-main workflow #541 reconfirmed the fix. The original #532/#533 Ubuntu apt-mirror DNS failures remain historical pre-fix evidence. |
| Review target branch | `main` |
| Formal gate | `tenant-isolation-review` |
| Evidence destination after completion | `artifacts/evidence/tenant-isolation-review.json` |
| Coordination issue | [#14 â€” Independent tenant/site isolation and authorization review](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) |
| Technical plan | [docs/PRODUCTION-CERTIFICATION-PLAN.md](../PRODUCTION-CERTIFICATION-PLAN.md) |
| Scope proposal | [docs/RELEASE-SCOPE.md](../RELEASE-SCOPE.md) |

The ab55892, 253ef3a, 4ad1117, b68f5f9, 37f0bfff, 1c9b9c8, c6853c2, f247343 and a95b6dc SHAs are historical review baselines, not current assessment pins. F1.52 runtime PR #208 merged at source/mainline SHA `ccd454c0fa8bc49a91526756819af451c1a390d2`; exact-main workflow #765 passed all seven jobs on that revision, including signed lockfile/SBOM provenance and exact-source evidence consolidation; the live PostgreSQL/Memgraph/Redis suite passed 143/143 with zero skips. F1.52 is maintainer-authored regression coverage, not independent tenant-security acceptance. Documentation-only PR #209 then advanced repository `main` to `c07c10763f0660c3d0d60b755de0429211f75b14`; it did not change runtime source and no exact-main readiness claim is made for that docs-only SHA here. F1.53 issue #210 is an OPEN maintainer candidate on a separate branch and is not the assessment pin. Issue #14 remains OPEN / NOT PERFORMED. At any future authorized assessment start, check out the explicitly authorized current target, run `git rev-parse HEAD`, record the exact full SHA and clean checkout, include every change since the historical baseline, and bind the assessor report and evidence to the commit actually reviewed.

The reconciled 0.6.2 scope recommendation is documented in the [RELEASE-SCOPE.md](../RELEASE-SCOPE.md) against the F1.52 runtime mainline baseline `ccd454c0fa8bc49a91526756819af451c1a390d2`; repository main subsequently advanced to `c07c10763f0660c3d0d60b755de0429211f75b14` through docs-only PR #209. Named authorized product/release-owner approval remains pending in issue #13. That product decision is separate from this technical review. Do not infer scope approval or production readiness from this packet.

### In-scope security question

Can an authenticated actor, request, job, event, realtime connection, administrator workflow, or external callback access, disclose, mutate, or cause side effects against another tenant/site's data without an explicitly authorized cross-tenant capability?

Assess isolation end to end, including authorization at the point of use. Do not limit the work to checking the `siteId` selector or repeating the one existing community-feed integration test.

### Out of scope for this gate

This review does not replace the broader independent security assessment, live identity-provider tests, malware-scanner tests, cloud-provider tests, payment tests, browser accessibility review, load/recovery drills, or operations sign-off. Record security issues discovered outside tenancy/authorization scope and refer them to the owner, but do not claim those other gates have passed.

## 2. Independence and safe handling requirements

The reviewer should have demonstrable application-security experience with multi-tenant web applications, authorization, and asynchronous/realtime systems. Before access is granted, record:

- Reviewer name, organization, role, and relevant qualifications.
- A declaration that the reviewer did not implement the code or controls under review and is not approving their own work.
- Any financial, employment, advisory, or other conflicts that could affect independence.
- The review start/end dates, agreed scope, access method, and confidentiality/security-reporting channel.

Use a dedicated, isolated test environment and synthetic data. Never run adversarial tests against production, real customer data, or shared staging data. Do not place credentials, tokens, personal information, private customer data, or sensitive exploit steps in this public repository. Report actionable exploit details through the agreed access-controlled security channel; public issues should contain only sanitized impact, severity, remediation reference, and status.

## 3. Required review activities

### A. Establish the review baseline

1. Confirm the repository and full commit SHA.
2. Verify the working tree for the reviewed checkout is clean.
3. Record Node.js, OS, PostgreSQL, Memgraph, Redis, and other enabled service versions.
4. Inspect the release manifest and current feature/configuration flags. Distinguish implemented, enabled, disabled, mocked, and unvalidated paths.
5. Re-run relevant tests on the pinned source and retain sanitized logs. Mark skips and unavailable integrations explicitly; a green unit test or CI run is not independent review evidence.

Suggested baseline commands:

```sh
git rev-parse HEAD
git status --shor
node --version
npm ci
npm tes
```

For PostgreSQL integration coverage, use a disposable local database dedicated to this review (database name should clearly end in `_test`). The existing tenant integration test is gated by `DATABASE_URL` and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true`:

```sh
# Set DATABASE_URL to a disposable local review database only.
# Do not point this at production, shared staging, or a developer database.
VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true npm run test:integration
```

On Windows PowerShell, set the same environment variable with `$env:VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION = 'true'` before running the command. Record all tests skipped because a provider, service, or environment was unavailable.

### B. Build a complete attack-surface inventory

Create a route-to-capability/data-access inventory from the pinned source. Include, at minimum:

- HTTP methods, paths, route parameters, request selectors, and whether authentication is required.
- The actor/session source and tenant/site context derivation for each route.
- Required capabilities/roles and where they are checked.
- Object identifiers accepted from path, query, headers, body, events, or provider payloads.
- Data stores and side effects: PostgreSQL, library bytes/metadata, graph projection, caches, outbox, queues, realtime, external providers, and audit logs.
- Administrative, developer, membership/invitation, and ownership-transfer paths.
- Negative test coverage and any route family not exercised.

Do not assume that a helper's presence means every route uses it correctly. Trace request handling through lookup, authorization, mutation, and side effects.

### C. Challenge tenant context and identity

Use at least two tenants/sites (A and B), multiple actors with deliberately different memberships and capabilities, and unique synthetic marker data in each tenant. Include owner/admin and least-privilege roles where applicable.

Challenge:

- Missing, malformed, duplicate, conflicting, and mismatched path/header/query/body site selectors.
- Direct-object references using identifiers created in the other site, including guessable or deliberately reused identifiers where the data model permits.
- Missing, invalid, expired, rotated, revoked, stale, and mismatched sessions or identity context.
- Membership removal, role/capability changes, invitation acceptance/revocation, and administrator/developer paths.
- Any path that accepts a tenant ID, site ID, account ID, actor ID, or object ID from an untrusted field.
- Authorization time-of-check/time-of-use gaps and long-lived sessions/connections after privilege revocation.

Confirm that trusted tenant context is derived from the authenticated principal and authorized membershipâ€”not from caller-controlled selectors alone.

### D. Test data and operation boundaries

For Tenant A's resources, attempt operations as Tenant B and as unauthorized/least-privilege users. Cover read, list/search, create, update, delete, export, download, history/version access, and any other exposed object operation.

Cover the following resource families where implemented/enabled:

- Pages, content types, content records, taxonomies, menus, templates, revisions, and editor/publishing workflows.
- Media and library assets: metadata, bytes, variants, versions, optimization, public/private URLs, signed/temporary links, and reconciliation.
- Commerce: products, carts, orders, stock reservations, checkout state, refunds, subscriptions, entitlements, and associated metadata.
- Community/membership: profiles, groups, memberships, feeds, messages, moderation, invitations, and privacy settings.
- Site configuration, domains, cloud connections, firewall/security configuration, API tokens, roles, users, and administrative operations.

Do not mark absent or disabled capabilities as passed. Record whether a feature is not implemented, disabled by scope, or simply not tested.

### E. Trace asynchronous and cross-instance behavior

Follow tenant context through:

- Outbox creation, delivery, retry, replay, dead-letter handling, and worker execution.
- Scheduled/background jobs and delayed callbacks.
- PostgreSQL transactions and graph projection/rebuild/reconciliation.
- In-memory and Redis caches, presence, subscriptions, connection quotas, and cross-instance relays.
- Server-sent events, WebSocket subscriptions, collaborative document channels/operations, reconnect, and reauthorization.
- Storage/provider callbacks, payment webhooks, and asynchronous reconciliation.

Test that a user cannot subscribe to, replay, infer, or cause cross-site work; that tenant context cannot be lost or substituted between enqueue and execution; and that revoked access is rechecked where the lifecycle requires it.

### F. Verify denied requests have no cross-tenant side effects

For every meaningful denied operation, assert more than the HTTP status. Check that the denial does not:

- Return another tenant's object, fields, marker strings, counts, existence, or metadata.
- Insert, update, or delete another tenant's data.
- Emit an event, enqueue work, advance a workflow, update a graph projection, or poison a shared cache.
- Trigger an external provider action, create a signed URL, or disclose an asset location.
- Leak sensitive details in errors, logs, audit records, timing, or realtime messages.

Record expected versus actual database state, emitted events, queue/outbox changes, cache/graph effects, provider calls, and response bodies using synthetic data.

## 4. Minimum adversarial coverage matrix

The assessor should extend this matrix to every route family discovered. Add explicit coverage references (test ID, procedure ID, report section, or artifact) and mark each row **pass**, **fail**, **not run**, or **not applicable with rationale**.

| Area | Required adversarial cases | Expected security property |
|---|---|---|
| Tenant selection | Route A with B in header/query/body; malformed, duplicated, or conflicting selectors | Reject before data access; caller input cannot switch tenant context |
| Authentication/session | Missing, invalid, expired, revoked, rotated, mismatched session; membership removed mid-session | No access after required authentication/authorization check |
| Object authorization | A's IDs used by B for read/list/create/update/delete/export/download/history | Denied without disclosing object existence or changing A's data |
| Capability boundaries | Same tenant, but actor lacks read/write/admin capability; owner/admin routes | Least privilege enforced independently of site membership |
| Search/list/filter | Search terms, pagination, counts, aggregate and filter paths crossing sites | No cross-tenant rows, counts, facets, or inference |
| Library/media | Asset bytes, versions, variants, optimization, temporary/public URLs | Site-scoped metadata and byte access; no unauthorized URL issuance |
| Commerce | Order/cart/product/stock/reservation/refund/subscription/entitlement identifiers | No IDOR, cross-site state transition, or provider action |
| Community/membership | Profiles, groups, feed, messages, member list, invitations, moderation | Site boundary and configured privacy rules hold |
| Admin/developer | User, role, membership, cloud, domain, API-key, and site-management actions | Privileged paths require explicit authorized capability |
| Outbox/workers | Replay, retry, dead-letter, scheduled job, stale or forged site context | Tenant scope survives enqueue and execution |
| Graph/cache | Projection, rebuild, lookup, cache key and reconciliation collisions | Tenant-specific data remains partitioned; rebuild cannot merge tenants |
| Realtime/collaboration | SSE, WebSocket, presence, document subscription, reconnect, revocation | Authorization checked at subscribe/use and after relevant revocation |
| Provider callbacks | Invalid/replayed/mismatched webhook/callback and reconciliation | Signature/identity plus tenant binding; replay is safe and scoped |
| Denial side effects | Database, events, queues, graph/cache, audit, provider calls, error body | Denied cross-tenant requests have no unauthorized effects or disclosures |

## 5. Source map â€” starting points, not an exhaustive inventory

The following files are navigational starting points from the production certification plan. The assessor must discover additional modules and call sites rather than treating this table as complete.

| Area | Starting files | Key questions |
|---|---|---|
| API/authentication/tenant resolution | `apps/api/src/server.js` | Authentication/session resolution, tenant selector normalization, `siteIdFor`, `requireCapability`, route dispatch and realtime upgrade authorization |
| Platform route families | `apps/api/src/platform-routes.js` | Library, commerce, membership, community, firewall, cloud-connection handlers; per-operation scoping and authorization |
| Authentication/federation | `packages/auth/src/service.js`, `oidc.js`, `saml.js`, `totp.js` | Membership and role evaluation, subject mapping, session lifecycle, MFA and recovery |
| PostgreSQL/data access | `packages/db/src/postgres-store.js` | Site predicates, transaction boundaries, object lookup/update/delete, joins, aggregate/search paths |
| Outbox/workers | `packages/db/src/outbox-delivery.js`, `outbox-worker.js`, `apps/worker/src/outbox-worker.js` | Event tenant identity, replay, deduplication, delivery, retry and worker authorization |
| Graph projection | `packages/graph/src/memgraph-store.js`, `rebuild-projection.js` | Tenant keying, projection partitioning, rebuild and reconciliation semantics |
| Library/object access | `packages/library/src/file-store.js`, `reconcile-local-objects.js`, `packages/cloud/src/storage-adapters.js` | Metadata/byte separation, storage keys, download/public URL policy, callback and orphan handling |
| Realtime/collaboration | `packages/realtime/src/sse-gateway.js`, `websocket-gateway.js`, `event-hub.js`, `redis-presence.js`, `redis-realtime.js`; collaboration storage modules | Subscription authorization, channel/key partitioning, session expiry/revocation, replay and cross-instance relay |
| Existing tests | `test/integration/tenant-isolation.integration.test.js`, `test/realtime.test.js`, `test/realtime-websocket.test.js`, `test/redis-realtime.test.js` | Identify covered and uncovered scenarios; add independent adversarial cases |

### What the existing tenant-isolation test does and does not prove

`test/integration/tenant-isolation.integration.test.js` currently builds two sites and verifies that a site-B-only actor cannot read or write site A's community feed. It checks malformed, duplicate, and conflicting route/header/query/body site selectors, response redaction, no cross-site write for its write marker, and a valid own-site request.

That is useful targeted regression coverage. It is not a route inventory, does not cover all resource families or asynchronous/realtime paths, and is not an independent security review. The assessor must independently inspect the implementation and expand coverage.

## 6. Finding and remediation protocol

For every finding, record privately:

- Stable finding ID, affected component/route, and affected commit.
- Severity (Critical/High/Medium/Low/Informational) with impact and rationale; add CWE/OWASP mapping and CVSS vector where useful.
- Preconditions, affected tenant boundary, and concise safe reproduction reference. Store sensitive exploit steps only in the access-controlled channel.
- Confidentiality, integrity, and availability impact; affected data classes and whether cross-tenant side effects occurred.
- Remediation owner and linked issue/PR, target fix commit, compensating controls, and retest status.
- Residual risk and explicit risk acceptance details, if any; acceptance must come from an authorized owner, not the assessor or implementer acting alone.

Critical and High findings must be fixed and independently retested, or formally escalated for explicit risk acceptance before this gate can be considered. Do not suppress a finding because the current release proposal excludes a feature if the code remains reachable or enabled in the assessed deployment.

## 7. Required deliverables and gate acceptance

The review is complete only when the assessor supplies:

1. A signed report stating reviewer identity, qualifications, independence/conflicts, dates, exact commit, environment, scope, methodology, tools, limitations, and an executive conclusion.
2. A route-to-capability/data-access inventory with a coverage matrix and explicit untested/not-applicable items.
3. Adversarial two-tenant test results for the minimum matrix, including read/list/create/update/delete/export/download and asynchronous/realtime behavior where implemented.
4. Findings with severity, safe reproduction references, remediation owner/issue, fix commit, and independent retest outcome.
5. A sanitized machine-readable evidence file at `artifacts/evidence/tenant-isolation-review.json` that validates under `scripts/release-readiness.js` and references retained artifacts that actually exist.
6. Remediation and retest of Critical/High findings, or explicit risk acceptance by an authorized owner. Document residual risks and the assessor's recommendation.

Use [docs/templates/tenant-isolation-review.evidence.template.json](../templates/tenant-isolation-review.evidence.template.json) as a starting structure. It is deliberately stored outside `artifacts/evidence/` so that merely adding this template cannot satisfy or alter the formal release gate. Copy a completed, reviewed JSON file to the canonical evidence destination only after the assessment is finished.

The release-readiness validator requires:
- `status` exactly `passed` for a passing gate;
- a parseable ISO timestamp in `executedAt`;
- non-empty `command` and `environment` strings;
- a non-empty `artifacts` array whose relative paths exist in the repository; and
- if a `commit` is supplied, it must match the current Git HEAD when the readiness report is generated.

Do not set `status` to `passed` while findings, retests, coverage, independence, or report acceptance remain incomplete. If the assessment fails or is incomplete, use a non-passing status and keep the gate open. Never alter the release-readiness validator to make incomplete evidence pass.

## 8. Handoff checklis

- [ ] Qualified independent reviewer identified and accepted.
- [ ] Independence and conflict declaration recorded.
- [ ] Candidate commit and review environment reconfirmed.
- [ ] Access-controlled reporting channel established.
- [ ] Two-tenant synthetic test environment prepared.
- [ ] Route/capability/data-access inventory completed.
- [ ] Minimum adversarial matrix executed or every omission justified.
- [ ] Findings assigned and fixes independently retested.
- [ ] Signed report and sanitized retained artifacts stored.
- [ ] Evidence JSON accepted and gate re-evaluated on the exact clean candidate revision.

**Historical handoff snapshot â€” 10 November 2026:** no independent reviewer is assigned and no independent review result exists. Issue #14 remains OPEN / NOT PERFORMED. The current candidate is VirgoScorpio Hub 0.6.2 (private, unreleased developer preview), and production remains `NOT_PRODUCTION_CERTIFIED` / NO-GO. The current main and PR #116 review baselines are recorded in section 14 below.
## 9. Historical 0.6.2 maintainer inventory snapshot â€” 7 November 2026

The earlier 0.5.1 source map and 7 November 2026 inventory are historical records. At that snapshot, the generated [7 November Tenant-Isolation Route and Data-Access Inventory](../security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-07.md) and machine-readable [inventory JSON](../../artifacts/security/tenant-isolation-route-inventory.json) served as maintainer review-preparation aids. For current 0.6.2 scope, use the 14 November hand-off in section 14 and current generated map `../security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md`. The generator validates source anchors, refreshes line numbers, records implementation/test file digests, and fails CI when the generated files become stale.

The current inventory is a curated maintainer navigation aid. It is not an independent route enumeration, runtime security proof, reviewer report, pass, or the formal evidence record. It deliberately identifies direct path-site capability routes separately from siteIdFor-based routes and records asynchronous, public, provider-callback, storage and realtime boundaries. The reviewer must independently enumerate the deployed routes and handlers, trace each data/side-effect path, execute the issue #14 adversarial matrix, and record the exact full commit SHA and environment.

Mainline at inventory preparation: f601a8c124b9c2b266cb847dcb7b3b0daab30952. The application-source digest and test-source digest are in the generated JSON; the reviewer must still run git rev-parse HEAD on their own clean assessment checkout. The inventory's CI freshness test confirms only that the source anchors and referenced test files exist, not that all route behavior is safe or that the referenced tests passed.

**Gate disposition at the 7 November snapshot: OPEN / NOT PERFORMED.** No independent reviewer was assigned at that snapshot and no passing `artifacts/evidence/tenant-isolation-review.json` existed. The current 10 November review hand-off and gate disposition are maintained in section 14; issue #14 remains OPEN / NOT PERFORMED, and broader independent security issue #25 remains open. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.


## 10. Membership route selector-consistency follow-up - PR #88 merged, 7 November 2026

The PR #88 candidate based on mainline 496db8a4a1416502b48a58120986eb665b197846 aligns the site-membership module with the API shared siteIdFor resolver. Member listing, member addition, member removal and invitation creation now reconcile the path site with the optional x-virgoscorpio-hub-site-id header, siteId query selector and (for JSON writes) body siteId before the site:manage capability check. The resolver generic membership precheck is explicitly disabled for this route family so the existing site:manage check remains the authorization gate and preserves the established ERR_VIRGOSCORPIO_HUB_FORBIDDEN response contract. Conflicting or duplicated selectors still fail through the existing site-context 400 error contract before identity persistence.

Unit tests verify the resolver runs before capability authorization. The live two-site integration case exercises path/header, path/query and path/body conflicts for member listing, member creation and invitation creation, then compares site A and site B membership, invitation, mail-outbox and audit snapshots to prove no tenant side effects occurred. This is targeted regression coverage only. PR #88 hosted CI is pending; no independent reviewer has accepted issue #14 evidence, no evidence file was created, and issues #14 and #25 remain open. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.


## 11. Site configuration route selector-consistency follow-up - PR #89 merged, 7 November 2026

The PR #89 candidate based on mainline c5c31556acb052b9a257931867ef0166e866e822 adds a request-scoped helper that reconciles the path site ID with the x-virgoscorpio-hub-site-id header and siteId query selector before the existing route-specific capability guard for design-system, reusable-component, template, navigation-menu and AI-policy routes. Bounded JSON writes are checked for a body siteId after parsing and before domain validation or persistence. The helper disables its generic membership precheck and leaves each route capability authorization/error contract intact.

The PostgreSQL tenant-isolation integration suite exercises conflicting header/query values for each family, body mismatches on write routes, and header mismatches for deletes. It compares site configuration table snapshots before and after rejected calls. This is regression coverage only and not proof of complete route inventory or tenant isolation. Independent reviewer acceptance remains required for issue #14; broader independent security assessment #25 remains open. No formal security evidence file is created. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.


## 12. Realtime route selector-consistency follow-up - PR #90 merged, 7 November 2026

The merged PR #90 based on mainline f38c3b0b65be1a20959295528b0ed5e1417eac40 applies the shared request-context resolver to presence list/heartbeat/leave, SSE and WebSocket upgrades. It reconciles path site IDs with the x-virgoscorpio-hub-site-id header and siteId query selector before realtime capability authorization. Heartbeat requests also reconcile an optional JSON-body siteId after bounded parsing and before the presence lease is mutated. The generic membership precheck is disabled so requireRealtimeCapability remains the authorization control.

Targeted tests exercise header/query mismatch across presence/SSE/WebSocket and heartbeat body mismatch, assert rejected WebSocket upgrades create no subscriptions, and assert the existing presence lease is unchanged after a rejected heartbeat. This is regression coverage, not independent route/security assessment. Issues #14 and #25 remain open, no formal security evidence is created, and production remains NO-GO / NOT_PRODUCTION_CERTIFIED.


## 13. Mega-menu two-site isolation follow-up - PR #91 candidate, 7 November 2026

The PR #91 candidate based on mainline 58b6b9707f9d63a08f55b15b0f0ee2489bdf3ef5 adds a live PostgreSQL A/B route test for mega-menu collection/item operations. It seeds the same slug in two sites, verifies a Site A owner cannot list/update/delete the Site B record, checks path/header/query/body selector mismatches, and compares navigation_menus snapshots before and after rejected calls. Positive Site A controls exercise create, optimistic version update and delete while proving the Site B row remains unchanged.

This adds targeted route regression coverage only. Concurrent stale-update behavior, cache/consumer invalidation and other presentation variants remain separate review items. Issues #14 and #25 remain open, no formal security evidence is created, and production remains NO-GO / NOT_PRODUCTION_CERTIFIED.

## 14. Historical 0.6.2 independent-review hand-off — 14 November 2026 (superseded)

**Candidate:** VirgoScorpio Hub 0.6.2, private and unreleased developer preview. **Production status:** NO-GO / NOT_PRODUCTION_CERTIFIED.

**Exact current main:** `e4712202d3d29c5517e335df658ce5f6d72a25cb`, merged F1.28 PR #140. Exact-main [workflow #603](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43535587342) passed all seven jobs on this exact SHA: Node.js 22/24 each passed 600/600 Hub and 94/94 EnginEx tests; PostgreSQL/Memgraph passed 94/94 live tests with zero skips; migrations passed 19/19 fresh and 19/19 idempotent second-pass checks; browser/accessibility smoke, CodeQL, signed mainline provenance/SBOM, evidence consolidation and collaboration Playwright 4/4 passed. This is maintainer/automation evidence only. GitHub records no formal review submission on PR #140.

**Merged maintainer engineering increments:**

| Increment | Merged PR | Scope / exact main merge SHA |
|---|---|---|
| F1.21 | [#125](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/125) | Serialize competing last-owner removals; `e61baf5c1c25c8a936de6b79ba818b287d2e1cd7` |
| F1.22 | [#127](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/127) | Role/capability matrix, cross-site denial and SSE membership revocation; `3c5df47f7a397f76a5368ef7bc036579e5406835` |
| F1.23 | [#128](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/128) | Invitation acceptance lifecycle and owner-role boundary; `7b3fe3f857bd20bf5d56bcc31a2044a89ffcfbb3` |
| F1.24 | [#129](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/129) | Invitation-audit failure rollback/retry; `5929a53a1c551a2fe43bc38e61cb63dbecec52f5` |
| F1.25 | [#130](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/130) | Content-type registry concurrency and capability-denial-before-persistence; `9f8e612c883a78d322d2086b4b08d3438b0b9231` |
| F1.26 | [#131](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/131) | Redis Pub/Sub subscriber resubscription after reconnect; `0748f56e01421d13121ec08f7b320fd7621499f4` |
| F1.27 | [#132](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/132) | Editorial author ownership for review submission; `4a9ee181be5d9d46d94ed11a14de64b4dbbe9907` |
| F1.28 | [#140](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/140) | Atomic direct membership mutations and audit events; `e4712202d3d29c5517e335df658ce5f6d72a25cb` |

**Current maintainer-generated route/capability inventory:** [14 November route and data-access map](../security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md) and [machine-readable catalog output](../../artifacts/security/tenant-isolation-route-inventory.json). The F1.51-refreshed catalog contains 28 flow families, 80 declared route patterns, 21 implementation/source files and 57 referenced test files. Implementation-source SHA-256: `39e17e2496fd8b9ae6e40551f4a455a3f061cc1836eb8c4e15580dcfb6b1c7f4`; referenced-test SHA-256: `a8513e1d3c93f88eb48b31e8fef3cdfc9100ff5eb40766e90647cb6e27cdc24a`. The map is curated maintainer navigation/drift-detection metadata, not complete route discovery or independent security evidence; its coverage assertions do not replace the independent assessment.

**F1.29 unmerged candidate — 14 November 2026:** [issue #141](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/141), parent #124, is being implemented on branch `security/f1-29-site-creation-audit-atomicity-2026-11-14` from base `e4712202d3d29c5517e335df658ce5f6d72a25cb`. The change makes the site row, initial site-owner membership and `site.created` audit write one transaction. Candidate-local checks pass: 43/43 focused unit/API tests, 21/21 live PostgreSQL membership/invitation tests with zero skips, 607 full-suite tests (604 pass, 0 fail, 3 platform-specific skips), 19/19 fresh migrations, artifact/syntax verification, inventory freshness and zero high-severity npm audit findings. The candidate is pushed as [PR #142](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/142) at commit `7a0f170dc4b704ac7f45a7e2100ffbe70c98c325`; exact-head workflows #43558785306 and #43558883401 passed (Node 22/24: 607/607 Hub and 94/94 EnginEx tests; PostgreSQL/Memgraph: 95/95, zero skips; browser/accessibility, CodeQL and evidence consolidation passed). The mainline-only attestation job skipped as expected. No independent review has occurred. Treat this as a candidate to assess only after the PR is available; do not use it as mainline or independent-review evidence. The 14 November mainline baseline above remains F1.28 / SHA `e4712202d3d29c5517e335df658ce5f6d72a25cb` until an authorized merge occurs.

**Review mandate and status:** issue [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) remains OPEN / NOT PERFORMED; broader platform assessment [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25) remains OPEN / NOT PERFORMED. No qualified independent reviewer is assigned and no independent review result exists. Parent maintainer work [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124) remains OPEN. The independent reviewer must independently enumerate deployed routes/methods and background entry points, select and execute an adversarial two-tenant role/ownership matrix, trace database/outbox/graph/cache/realtime/object-storage/provider side effects, record severity-ranked findings, and independently retest fixes on the explicitly authorized exact SHA.

**Formal evidence boundary:** Do not populate `artifacts/evidence/tenant-isolation-review.json` or `artifacts/evidence/independent-security-review.json` from maintainer-authored tests, CI, or maps. The assessor owns methodology, route discovery, execution, findings, conclusions, and acceptance. Do not test production or customer data.

Other outstanding release gates remain #13 (authorized release-scope approval), #23 (human dependency/SBOM/license review), #24 (load/backup/restore), #26 (operations/rollback/release approval) and #32 (governance). Package 0.6.2 remains private/unreleased. No SemVer bump, tag, publication or deployment is authorized.

## 15. Historical 0.6.2 independent-review hand-off — 15 November 2026 (superseded)

**Exact current main:** `212df05a2c2af5b222eb6a06a798f2ce5ba6cabc`. F1.37 page-draft save/audit atomicity merged through [PR #163](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/163) from implementation commit `058d26605b4984ed7455b5ebd4f70e24e8b9b494`. Exact-main [workflow #667](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43774335902) passed all seven jobs: Node 22/24 each 626/626 Hub and 94/94 EnginEx; PostgreSQL/Memgraph 102/102 with zero skips including the content.draft_saved rollback/retry regression; 18 fresh plus 18 idempotent migration checks; Playwright 9/9; CodeQL; signed mainline attestations and exact-source evidence consolidation. This is maintainer/automation evidence only. GitHub records no formal review submission or inline review threads for PR #163.

**Merged maintainer increments after the 14 November hand-off:** F1.29 site creation (#142), F1.30 design system (#144), F1.31 taxonomy (#147), F1.32 relationships (#149), F1.33 site AI policy (#151), F1.34 editorial workflow (#154), F1.35 plugin registry (#157), F1.36 firewall rules (#160), and F1.37 page drafts (#163). The current generated route/capability map covers 27 flow families, 78 declared route patterns, 21 implementation/source files and 46 referenced test files. It remains curated maintainer navigation and drift-detection metadata, not complete route discovery or independent security evidence.

**Review mandate and status:** issue #14 remains OPEN / NOT PERFORMED; broader platform assessment #25 remains OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL; parent maintainer work #124 remains OPEN. Issue #162 remains OPEN after PR #163 merged, pending maintainer close-out. The independent reviewer must independently enumerate deployed routes and background entry points, execute adversarial two-tenant role/ownership tests, trace database/outbox/graph/cache/realtime/object-storage/provider side effects, record findings and independently retest fixes on the explicitly authorized exact SHA.

**Formal evidence boundary:** Do not populate `artifacts/evidence/tenant-isolation-review.json` or `artifacts/evidence/independent-security-review.json` from maintainer-authored tests, CI or maps. The assessor owns methodology, route discovery, execution, findings, conclusions and acceptance. No review gate is waived; production remains NO-GO / NOT_PRODUCTION_CERTIFIED.

## Historical hand-off update — 18 November 2026 (superseded by the current review hand-off above)

No independent reviewer is assigned and no independent review result exists. Issue #14 remains OPEN / NOT PERFORMED; platform security review #25 remains OPEN / NOT PERFORMED. F1.51 runtime PR #205 merged at main a95b6dc4acbb3adcb64cfec8d05ec0831d9adb9a. Exact-main workflow #44342489370 passed all seven jobs on that revision: Node 22/24, live PostgreSQL/Memgraph/Redis (143/143, zero skips), 18 fresh and 18 idempotent migrations, browser smoke 9/9, CodeQL, signed provenance/SBOM attestations and exact-source evidence consolidation. The canonical readiness artifact #14445280897 confirms CI evidence PASS while final release readiness remains NOT_PRODUCTION_CERTIFIED: 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE.

F1.51 adds maintainer-only regression coverage: the pre-fix disposable PostgreSQL reproduction showed an existing active private-group member downgraded to pending on join retry; the corrected test covers active, pending, banned, fresh-private and public join states and verifies notification/outbox snapshots. The focused suite passed 10/10 and exact-head live suite passed 143/143. These maintainer/automation checks are not independent assessment evidence and do not satisfy issues #14 or #25. Do not use maintainer results as a substitute for the authorized assessor source discovery, methodology, findings or retesting.

At any future authorized assessment start, re-pin the exact clean authorized main SHA and bind the report to the commit actually reviewed. Package 0.6.2 remains private/unreleased; production remains NOT_PRODUCTION_CERTIFIED / NO-GO. No spending or assessor engagement is authorized by this hand-off.
