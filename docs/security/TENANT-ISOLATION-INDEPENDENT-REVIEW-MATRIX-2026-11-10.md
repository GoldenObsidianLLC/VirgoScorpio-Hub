# VirgoScorpio Hub 0.6.2 — Independent Tenant-Isolation Review Matrix

> **MAINTAINER-PREPARED REVIEW AID ONLY. NOT AN INDEPENDENT ASSESSMENT, SECURITY OPINION, PASS, WAIVER, OR RELEASE EVIDENCE.** An independent reviewer must own route discovery, methodology, test selection, execution, findings, conclusions, and retesting.

**Formal gate:** [Issue #14 — Independent tenant/site isolation and authorization review](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14)
**Candidate:** `0.6.2`, private/unreleased developer preview
- **Historical exact-main pointer (3 December 2026):** main was `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0` after documentation/inventory PR #398; the F1.97 / PR #396 and F1.98 / PR #400 notes in this historical snapshot are superseded by the current pointer below. F1.98 / PR #400 is ready for review and remains unmerged on a branch based on this main SHA. Code-bearing head `d4993746a4019b6e6e7b93f8b40e65cd69296a44` passed #1852/#1853; current docs/inventory-synchronized PR head `d1e8727295bb8094def31a5f506ed77cb94ab9de` passed #1854/#1855. At engagement start, the assessor must independently fetch main, verify a clean checkout and record the exact full SHA; this maintainer pointer is not a substitute for that check.
- **Latest exact-main pointer — 4 December 2026:** main is `62af7bef0036368c9808bbe9b6842c7943a5db9c` after PRs #416, #418, #421, #422, #423 and docs-only PR #424. Exact-main [workflow #47456603181](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47456603181) passed 7/7, including signed lockfile/SLSA provenance, CycloneDX SBOM, hosted PostgreSQL/Memgraph (273/273 zero skips), 22/22 fresh/idempotent migrations, browser/accessibility and CodeQL. Canonical readiness is 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`. The matrix remains MAINTAINER_PREPARED_NOT_INDEPENDENTLY_REVIEWED. Tenant review #14 and platform assessment #25 remain NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. An independent assessor must fetch and record the exact reviewed main SHA.
- **Historical unmerged candidate snapshot (3 December 2026):** F1.98 / [PR #400](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/400) is ready for review and remains unmerged. It addresses issue #399 by transaction-binding AI generation `ai:use` revalidation, policy/quota admission and native task creation, with provider I/O after commit. Hosted pre-fix workflow #1844 reproduced the issue. Code-bearing head `d4993746a4019b6e6e7b93f8b40e65cd69296a44` passed exact-head workflows #1852/#1853: Node 22/24, hosted PostgreSQL/Memgraph 255/255 with zero skips, CodeQL, browser smoke and candidate evidence consolidation; the revocation 403/zero-side-effect regression and active-capability positive control passed. The documentation/inventory-synchronized current PR head `d1e8727295bb8094def31a5f506ed77cb94ab9de` also passed exact-head push [#1854](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47019452734) and PR [#1855](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47019458330): Node 22/24, PostgreSQL/Memgraph, CodeQL, browser/accessibility and candidate evidence consolidation all passed. Branch-event lockfile/SBOM attestation was skipped by policy; signed exact-main evidence remains required after merge. No review approval is recorded; do not treat the candidate as merged or independently assessed.
- **Historical exact-main CI (3 December 2026):** [Workflow #1843 / run 47000681929](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47000681929) passed 7/7 jobs on main `a1b5c49c44d85256ad78bbf23f48cad28fe55ae0`: Node 22/24 each passed 1,180/1,180 Hub and 94/94 EnginEx; hosted PostgreSQL/Memgraph passed 253/253 with zero skips across 42 serialized files; 22/22 fresh/idempotent migrations; browser/accessibility smoke, CodeQL, signed lockfile/SBOM attestation and exact-source evidence consolidation. Maintainer/automation evidence only; not independent acceptance.
- **Historical canonical readiness (3 December 2026):** [Artifact #15669912813](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47000681929/artifacts/15669912813) records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`; NOT_PRODUCTION_CERTIFIED / NO-GO. The service-less diagnostic remains PARTIAL (1 pass / 61 conditional skips per Node runtime), separate from hosted 253/253 integration. Human dependency/license review #23 remains OPEN / PARTIAL.
- **Historical F1.98 candidate route inventory:** generated from the unmerged F1.98 PR #400 worktree, not exact merged main: 28 families (24 HTTP / 4 non-HTTP), 80 route patterns, 23 source files and 65 test references. Source-tree SHA-256 `02b56bbd3e56cb7b5cd6ad34d0490969da1eb09c192d0390bf5cb6f6981f6f97`; test-tree SHA-256 `c5a5aadf916b774a61a3298e166842b36115964030e002646d9672883528bc80`. It includes F1.98 candidate source/test anchors. Do not use this candidate snapshot as an exact-main review manifest; the independent assessor must fetch and record its own intended commit. Status remains MAINTAINER_PREPARED_NOT_INDEPENDENTLY_REVIEWED; `notAnIndependentAssessment=true`. The inventory is a curated aid, not complete discovery or evidence of passing every isolation scenario.
- **Funding boundary:** see §9. Issue #32 records no approved reserve or authority for paid assessors/vendors.
**Companion:** [Release blocker triage](../reports/RELEASE-BLOCKER-TRIAGE-2026-11-10.md)
**Formal evidence destination after independent completion:** `artifacts/evidence/tenant-isolation-review.json`

## 1. Purpose and evidence boundary

The generated [route/capability inventory](TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md) in this PR branch was regenerated from the F1.98 candidate worktree, not exact merged main. It declares 28 route/flow families (24 HTTP and 4 non-HTTP), 80 route patterns, 23 source files and 65 test references. Its JSON source is ../../artifacts/security/tenant-isolation-route-inventory.json; source-tree SHA-256 is `02b56bbd3e56cb7b5cd6ad34d0490969da1eb09c192d0390bf5cb6f6981f6f97` and test-tree SHA-256 is `c5a5aadf916b774a61a3298e166842b36115964030e002646d9672883528bc80`. The catalogue includes the F1.98 candidate source and acceptance-test anchors. This inventory remains maintainer-prepared navigation, not proof of complete route discovery, correct authorization or passing tests. The independent assessor must independently fetch main and regenerate a manifest for the reviewed SHA.

PR #116 merged a focused two-site same-slug custom-content-type registry/record regression. Workflow #517 passed the live test. This is targeted maintainer regression evidence only. It does not satisfy independent review issue #14 or broader independent security issue #25.

Historical 10 November PR #118 coverage: the cloud-connection regression merged at main SHA c7653bb433ae8b363925d13babf239e64b2b5125. Workflow #522 passed all six jobs on that historical merge. Targeted tenant maintainer regressions remain test evidence, not independent findings.

Historical pre-F1.82–F1.91 maintainer notes: PRs #120/#121/#122 corrected earlier supply-chain and hosted-runner issues. Their workflows/SHAs remain repository history but are superseded as current-main evidence by workflow #46306331214 on `0f5fe3394430f2f5c6d9c0a0b6b002302ed63733`. Targeted regressions remain maintainer/automation evidence only. Issue #14 remains OPEN / NOT PERFORMED; issue #25 remains open. Reviewers must independently discover coverage beyond this matrix and use the then-current authorized exact-main SHA.

## 2. Independence and safe execution

Before review, record reviewer name/organization/role/qualifications, independence and conflict declaration, agreed scope, dates, access method, environment, and reporting channel. Use synthetic data in a dedicated isolated environment. Never run adversarial cases against production, real customers, or shared staging. Keep credentials, tokens, exploit details, customer data, and sensitive provider configurations out of this repository.

The reviewer must check out the intended target, run `git rev-parse HEAD`, and record the exact full SHA and environment. A report or evidence record for another revision is not transferable. The reviewer must independently enumerate actual route registrations, methods, middleware, worker entry points, scheduled jobs, webhooks, provider callbacks, CLI tools, storage reads, and realtime entry points; then challenge or extend every row below.

## 3. Declared route and flow families

| # | Inventory ID | Maintainer-declared family | Declared route patterns | Declared capabilities / control | Maintainer coverage label |
|---:|---|---|---|---|---|
| 1 | `health-and-static` | Health, readiness, metrics and static application surfaces | `GET /health`<br>`GET /ready`<br>`GET /metrics`<br>`GET /platform`<br>`GET /admin`<br>`GET /assets/**` | Operational access policy (deployment-specific) | `targeted` |
| 2 | `authentication-and-session` | Authentication, MFA, password recovery, federation and sessions | `/api/v1/auth/**` | Account/session lifecycle policy<br>Site association for invitation acceptance | `targeted` |
| 3 | `site-directory` | Site discovery and site creation | `/api/v1/sites` | Site membership/ownership policy<br>Developer-token restriction for site creation | `targeted` |
| 4 | `site-membership-administration` | Site membership administration and invitations | `/api/v1/sites/{siteId}/members`<br>`/api/v1/sites/{siteId}/members/{userId}`<br>`/api/v1/sites/{siteId}/invitations` | site:manage | `targeted-selector-reconciliation-two-site-membership-and-invitation-lifecycle-with-atomic-audit` |
| 5 | `site-content-configuration` | Design system, reusable components, templates, taxonomy, relationships, menus and AI policy | `/api/v1/sites/{siteId}/design-system`<br>`/api/v1/sites/{siteId}/reusable-components/**`<br>`/api/v1/sites/{siteId}/templates/**`<br>`/api/v1/sites/{siteId}/terms/**`<br>`/api/v1/sites/{siteId}/relationships/**`<br>`/api/v1/sites/{siteId}/menus/**`<br>`/api/v1/sites/{siteId}/ai-policy` | content:read<br>content:edit<br>site:manage | `path-header-query-and-write-body-selector-reconciliation-transactional-mutation-audit-atomicity-and-two-site-identifier-boundaries-f1-30-to-f1-40-merged` |
| 6 | `content-type-registry-and-records` | Custom content-type registry and records | `/api/v1/content-types`<br>`/api/v1/content-types/{slug}/records`<br>`/api/v1/content-types/{slug}/records/{recordId}` | site:manage<br>content:create<br>content:read<br>content:read:own<br>content:edit<br>content:edit:own | `targeted-two-site-same-slug-registry-and-record-isolation-f1.25-concurrency-and-role-denial-merged-main` |
| 7 | `pages-revisions-and-workflow` | Pages, drafts, revisions, restore and editorial workflow | `/api/v1/pages`<br>`/api/v1/pages/drafts`<br>`/api/v1/pages/{pageId}`<br>`/api/v1/pages/{pageId}/revisions`<br>`/api/v1/pages/{pageId}/restore/{version}`<br>`/api/v1/pages/{pageId}/{action}`<br>`/api/v1/content/{contentId}/{action}` | content:read<br>content:read:own<br>content:edit<br>content:edit:own<br>content:submit<br>content:approve<br>content:publish<br>content:archive | `targeted-two-site-plus-authenticated-revision-restore-audit-rollback-retry` |
| 8 | `collaboration-rest` | Durable collaboration operations and synchronization | `/api/v1/pages/{pageId}/collaboration/operations`<br>`/api/v1/pages/{pageId}/collaboration/sync` | content:edit<br>content:edit:own | `targeted-two-site-and-unit` |
| 9 | `ai-generation-and-tasks` | AI generation, governance and task history | `/api/v1/ai/**` | ai:use<br>site:manage (AI policy management) | `targeted` |
| 10 | `authenticated-media` | Authenticated media listing and upload | `/api/v1/media`<br>`/api/v1/media/uploads` | media:manage | `targeted` |
| 11 | `authenticated-library` | Site-scoped library assets, versions, downloads and optimization | `/api/v1/sites/{siteId}/library/items`<br>`/api/v1/sites/{siteId}/library/items/{assetId}`<br>`/api/v1/sites/{siteId}/library/items/{assetId}/versions`<br>`/api/v1/sites/{siteId}/library/items/{assetId}/download`<br>`/api/v1/sites/{siteId}/library/items/{assetId}/optimize` | library:manage | `targeted-two-site-and-unit` |
| 12 | `public-content-search-and-catalog` | Public pages, search, product catalogs and membership-plan catalogs | `/public/{siteSlug}/pages/{slug}`<br>`/api/v1/public/{siteSlug}/search`<br>`/api/v1/public/{siteSlug}/products`<br>`/api/v1/public/{siteSlug}/membership-plans`<br>`/api/v1/public/sites/{siteId}/products/**`<br>`/api/v1/public/sites/{siteId}/membership-plans` | Public publication/visibility policy | `targeted-public-catalog-search-query-loop` |
| 13 | `public-media-and-library-assets` | Public media, library assets and public variants | `/media/{assetId}`<br>`/library/public/{assetId}`<br>`/library/public/{assetId}/variants/{variantKey}` | Public asset publication flag and active/quarantine state | `targeted-two-site-revocation-and-no-store` |
| 14 | `commerce-products-orders-checkout` | Commerce products, orders, checkout, idempotency and refunds | `/api/v1/sites/{siteId}/products/**`<br>`/api/v1/sites/{siteId}/commerce/orders/**`<br>`/api/v1/sites/{siteId}/commerce/checkout`<br>`/api/v1/sites/{siteId}/commerce/orders/{orderId}/refunds` | commerce:read<br>commerce:manage | `targeted-two-site` |
| 15 | `membership-plans-and-subscriptions` | Membership plans, subscription checkout and public plan access | `/api/v1/sites/{siteId}/memberships/**`<br>`/api/v1/public/sites/{siteId}/membership-plans`<br>`/api/v1/public/{siteSlug}/membership-plans` | memberships:manage | `targeted` |
| 16 | `community-profiles-groups-feed` | Community profiles, groups, feed and friendships | `/api/v1/sites/{siteId}/community/profile`<br>`/api/v1/sites/{siteId}/community/groups/**`<br>`/api/v1/sites/{siteId}/community/feed`<br>`/api/v1/sites/{siteId}/community/friends/**` | Site membership<br>content:create<br>community:moderate (group member administration) | `targeted-two-site-group-privacy-comment-parent-join-idempotency-state-and-side-effect-isolation` |
| 17 | `community-conversations-moderation-notifications` | Community conversations, messages, blocks, reports, moderation and notifications | `/api/v1/sites/{siteId}/community/conversations/**`<br>`/api/v1/sites/{siteId}/community/blocks/**`<br>`/api/v1/sites/{siteId}/community/reports/**`<br>`/api/v1/sites/{siteId}/community/notifications/**`<br>`/api/v1/sites/{siteId}/community/moderation/**` | Site membership<br>community:moderate | `targeted-two-site-active-recipient-direct-message-and-friendship-no-side-effects` |
| 18 | `plugin-registry-and-lifecycle` | Plugin registry, approvals, security review, activation and invocation | `/api/v1/plugins`<br>`/api/v1/plugins/register`<br>`/api/v1/plugins/{pluginId}/{action}` | plugins:read<br>plugins:manage | `targeted-two-site-lifecycle-plus-merged-registration-and-lifecycle-revocation` (PR #418 / issue #417 and PR #421 / issue #420 merged; maintainer evidence only) |
| 19 | `firewall-rules` | Site firewall rules and shared policy cache | `/api/v1/sites/{siteId}/security/firewall-rules`<br>`/api/v1/sites/{siteId}/security/firewall-rules/{ruleId}` | security:manage | `targeted` |
| 20 | `cloud-connections` | Cloud connection configuration and provider probes | `/api/v1/sites/{siteId}/cloud/connections`<br>`/api/v1/sites/{siteId}/cloud/connections/{connectionId}/{test\|disable}` | cloud:manage | `targeted` |
| 21 | `mega-menus` | Mega-menu configuration | `/api/v1/sites/{siteId}/mega-menus`<br>`/api/v1/sites/{siteId}/mega-menus/{slug}` | content:read<br>site:manage | `targeted-two-site-plus-transactional-audit-rollback` |
| 22 | `navigation-menus` | Site navigation-menu configuration | `/api/v1/sites/{siteId}/menus`<br>`/api/v1/sites/{siteId}/menus/{slug}` | content:read<br>site:manage | `targeted-two-site-same-slug-crud-plus-audit-no-side-effects` |
| 23 | `stripe-webhook` | Stripe billing webhook | `/api/v1/billing/stripe/webhook` | Valid timestamped Stripe signature<br>Event ID idempotency<br>Order or membership metadata binding | `targeted-provider-double` |
| 24 | `presence-and-realtime` | Presence HTTP, SSE, realtime events and WebSocket | `/api/v1/sites/{siteId}/presence`<br>`/api/v1/sites/{siteId}/presence/heartbeat`<br>`/api/v1/sites/{siteId}/realtime/events`<br>`/api/v1/sites/{siteId}/realtime/ws (upgrade)` | Realtime capability policy<br>content:edit/content:edit:own for document collaboration | `targeted-tenant-selector-and-cross-node-redis-pubsub-resubscription-hosted-validated` |
| 25 | `postgres-outbox-and-workers` | PostgreSQL outbox, delivery and worker execution | — (non-HTTP flow) | Worker identity and registered consumer subscription<br>Site-private/public/internal envelope classification | `targeted-integration` |
| 26 | `graph-projection-and-rebuild` | Memgraph projection and graph rebuild | — (non-HTTP flow) | Worker/maintenance authorization and deployment controls | `targeted-integration` |
| 27 | `redis-realtime-relay` | Redis presence and cross-instance realtime relay | — (non-HTTP flow) | Redis service credentials and adapter configuration | `targeted-cross-instance-pubsub-reconnect-and-resubscription-hosted-main-validated` |
| 28 | `library-object-reconciliation` | Local library object reconciliation and storage adapters | `CLI: npm run reconcile:library` | Local filesystem and PostgreSQL operator permissions<br>Explicit --apply required for deletion | `targeted-local-filesystem` |

This table is generated from the current maintainer inventory. Its coverage labels and test references are not independent findings, route discovery or a pass. The reviewer must independently enumerate registrations, methods, middleware, workers, scheduled jobs, webhooks, callbacks, CLIs, storage operations and realtime entry points, then validate and expand this map.

## 4. Cross-cutting adversarial dimensions

| Dimension | Minimum cases | Evidence oracle |
|---|---|---|
| Identity/session | Anonymous, invalid/expired/revoked session, Site B-only user, disabled user, stale session after membership removal | Established denial code; no identity or session data leak; unchanged membership/session state |
| Principal/capability | Owner, admin, manager, editor, member, author, unrelated user, delegated owner, role combinations | Effective capability at point of use; no privilege or owner transition after denial |
| Site selector | Path-only; path + header/query/body; conflicting, duplicate, malformed, missing, and alternate selectors | Error before tenant reads/writes, provider resolution, event creation or realtime subscription |
| Object identity | Foreign and nonexistent UUIDs, same slug/name in A and B, guessed IDs | Established non-disclosing 404/403; no foreign metadata, configuration or content leak |
| Operation class | List/search/count, detail, create/update, state transition, delete/revoke, export/download, async and realtime | Positive own-site control; before/after snapshots for both tenants and all dependent effects |
| Concurrency/lifecycle | Duplicate requests, stale versions, concurrent owner changes, callback replay, site deletion and restoration | Exactly one valid transition; no cross-tenant mutation or inconsistent effects |
| Storage/provider | Object bytes, versions, variants, secret reference, provider probes, callback and network egress | DB metadata and object hash; invocation count; no provider/secret resolution after denied request |
| Async/graph/cache | Outbox, workers, retry/replay, graph projection, shared cache, CDN and stale authorization | Event, graph, cache and consumer snapshots; invalidation and no stale disclosure |
| Realtime | Presence, SSE, WebSocket, collaboration join/write/replay and reconnect | Redis keys/channels, subscription state, sequence, close code and unaffected tenant control |

## 5. Denial invariants

For every denied cross-site request, check all applicable invariants—not only the HTTP response:

- No tenant row changed, including status, timestamp, version, counter, soft-delete flag, owner or membership.
- No outbox/event/delivery, audit, email, notification, task, webhook receipt, plugin invocation, payment, reservation, or collaboration operation was created.
- No secret reference was resolved, provider adapter initialized, network probe made, or external callback/runner invoked.
- No graph projection, cache invalidation, Redis key/channel/lease, realtime subscription, object bytes, variant, temporary URL, or public visibility changed.
- Error bodies, headers and logs disclose no foreign names, labels, content, credentials, provider config or secret reference beyond the established not-found/forbidden contract.
- Positive controls prove the legitimate Site B actor can still perform the authorized action within Site B.

## 6. Cloud-connection route family — current maintainer evidence and remaining gaps

The current inventory family `cloud-connections` declares `GET /api/v1/sites/{siteId}/cloud/connections` and `/api/v1/sites/{siteId}/cloud/connections/{connectionId}/{test|disable}`. It records authenticated-session access, path-site resolution through `siteIdFor`, and `cloud:manage` capability enforcement. The inventory links `apps/api/src/platform-routes.js` and these tests: `test/release-hardening.test.js`, `test/security-boundaries.test.js`, `test/tenant-route-capabilities.test.js` and `test/integration/tenant-isolation.integration.test.js`.

The inventory's maintainer coverage note records live PostgreSQL checks for Site A/B listing isolation, non-disclosing 404s for foreign-site test/disable identifiers, selector-mismatch rejection with unchanged row state, and Site B positive controls. Deliberately unresolved `vault://` references are used so the test does not call an external provider. These are targeted maintainer/automation results, not independent assessment.

**Still outside that targeted proof:** real secret-manager resolution, provider-generated credentials, production provider IAM and lifecycle, egress/SSRF enforcement, provider health side effects, network failures, cross-provider behavior, concurrent connection disable/test and independent route discovery. The reviewer must challenge and independently re-execute or redesign the cases in an authorized isolated environment. Do not contact a provider, resolve real secrets or test production as part of this packet.

## 7. F1.82–F1.91 tenant-scoped read/list additions to challenge

PR #355 consolidated the following runtime work into main at `c06d99ae1fc1bc4584be98b650f0119c400f62ca`. Exact-main runtime workflow #46302532491 passed its automated gates; current mainline workflow #46306331214 also passed after documentation/inventory-only advances. This evidence establishes what maintainers merged and exercised in CI; it does not establish independent review acceptance.

| PR | Feature increment | Assessor focus beyond the happy-path list/read |
|---:|---|---|
| #329 | Friendship listing | Participant and site scoping, blocked relationships, cursor/count consistency, revoked membership and privacy defaults. |
| #331 | Notification listing and unread count | Recipient identity, site binding, unread counts under concurrent read/mark-read, deleted/revoked actors and no cross-user fanout leakage. |
| #333 | Block listing | Actor-owned list, bilateral visibility policy, blocked-user enumeration and hidden relationship metadata. |
| #335 | Community profile GET | Self/other profile visibility, private fields, site membership, blocked/reported users and public-vs-member response shape. |
| #339 | Document-version metadata GET | Parent document authorization, version IDs from another site, metadata/body distinction, retention and download side effects. |
| #341 | Commerce order listing | Site/order/customer binding, admin-versus-customer access, pagination/count parity, refunds and payment state visibility. |
| #343 | Cloud connection listing | `cloud:manage`, site and connection composite scope, foreign identifiers, provider/secret resolution ordering and test/disable lifecycle. |
| #346 | Community feed listing | Feed visibility, membership/privacy/blocks/moderation filters, cursor stability, counts and cached/stale content. |
| #349 | Community group listing | Public/private/hidden groups, membership enumeration, deleted/suspended groups and cross-site slug/ID collisions. |
| #352 | Firewall rules | Site/global precedence, global-row visibility, rule management capability, revoked roles and shared-cache invalidation. |
| #354 | Paid membership listing | Site/plan/subscription/customer binding, entitlement transitions, private plans, cancellation and webhook/replay state. |
| #350 | Canonical 0.6.2 release documentation | Documentation-only; no new tenant runtime route. Verify release/status claims remain fail-closed rather than treating documentation as implementation evidence. |

For every family, test at least two synthetic tenants with overlapping slugs/IDs where meaningful; owner/admin/manager/editor/member and site-B-only principals; anonymous, expired/revoked and stale sessions; mismatched path/header/query/body selectors; list/search/count/detail and pagination; foreign and nonexistent identifiers; same-tenant positive controls; and permission revocation between preflight and protected query. Extend beyond list/read into create/update/delete, async jobs, events, notifications, graph/cache effects, storage bytes and realtime whenever the family has those effects. Record both tenants' database rows, outbox/events, audit rows, provider invocations, cache/graph/realtime state, response body/headers and logs before/after denial. The reviewer—not this maintainer table—owns the final coverage map and test selection.

## 8. Independent reviewer result worksheet

Record, at minimum:

- Exact full commit SHA, branch/tag, repository URL, date, runtime versions, deployment/configuration and test environment.
- Reviewer identity, qualifications, independence statement, conflict declaration, scope and approved test authorization.
- Independently discovered route/handler/worker/callback/CLI inventory, methods, capabilities, data reads, writes and external side effects.
- Per-case preconditions, actor/tenant role, request or action, expected outcome, actual result, logs/DB/object/event snapshots and reproducibility.
- Findings with severity, impact, exploit preconditions, affected versions, remediation, owner, retest result and residual risk.
- Explicit limitations, untested areas, assumptions, evidence hashes and final conclusion.

Only the independent reviewer/authorized gate owner can create or accept `artifacts/evidence/tenant-isolation-review.json`. Do not populate it from maintainer-authored tests, maps or summaries. Keep issue #14 and #25 open until their own independent acceptance criteria are satisfied. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**.


## 9. Funding and engagement boundary

Issue #32 is an explicit funding boundary: no approved reserve or authority exists for paid assessors/vendors. This matrix is not authority for a paid engagement, contract, purchase, expenditure or unpaid productive work. No assessor engagement is implied. Any paid engagement requires a separately funded transaction and required owner/governing-authority approval.
