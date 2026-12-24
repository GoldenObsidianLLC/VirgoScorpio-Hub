# VirgoScorpio Hub 0.6.2 - Tenant-Isolation Route and Data-Access Inventory

> **MAINTAINER-GENERATED PREPARATION ONLY. NOT AN INDEPENDENT REVIEW, SECURITY OPINION, PASS, OR RELEASE EVIDENCE.**

Maintainer-prepared route, capability, data-access, and regression-test navigation inventory for independent tenant/site-isolation review issue #14.

## Status and provenance

- Status: MAINTAINER_PREPARED_NOT_INDEPENDENTLY_REVIEWED.
- Generated from the current working-tree implementation anchors and the catalog at docs/security/tenant-isolation-route-inventory.catalog.json.
- Implementation-source digest: 37f667f972c6fc45a9b1e47aada4599dbffada565ce74cfcf756207686e540b6 across 37 files.
- Referenced-test digest: fb67c6b99fb20504721d560abfa83a9dc975a6afc6ab25f29bfb82c16cfb05b3 across 84 files.
- Inventory size: 28 route/flow families, 81 declared route patterns, 37 source files, and 84 test files.
- Regenerate with npm run security:tenant-inventory; CI checks freshness with node scripts/generate-tenant-isolation-route-inventory.js --check.

Bounded tenant-isolation review — 8 December 2026 UTC: F1.105 is merged in PR #430 at main 0d106fa16f06d6d618060d21d451a0eb0a284c61; it discards queued realtime events when authorization is invalidated and applies synchronous subscription-liveness checks immediately before SSE/WebSocket delivery. F1.106 is merged in PR #433 at main 71c53ec7c196fc94622671564e3c56bde97f1032; it applies a shared 1 MiB output ceiling to container and remote plugin runners, with streamed-byte enforcement before buffering/JSON parsing and reader cancellation on overflow. These changes improve realtime revocation handling and bound remote runner response memory; neither establishes broad tenant-isolation assurance, container isolation, runtime egress restrictions or independent platform assurance. The current catalog is a maintainer-prepared navigation aid and remains MAINTAINER_PREPARED_NOT_INDEPENDENTLY_REVIEWED, not independent assurance. Tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL; parent #124 remains OPEN. Package 0.6.2 remains private/unreleased. Production remains NOT_PRODUCTION_CERTIFIED / NO-GO; no SemVer change, tag, publication, deployment or promotion is authorized. On 16 December 2026, the membership-checkout integration coverage was extended with a Site-B-only actor: Site B checkout is the positive control; a Site A plan request is denied with a generic 403, creates no Site A attempt, and does not dispatch another Stripe request. This is maintainer regression coverage only; the live PostgreSQL test must pass on the hosted integration runner, and it does not close issue #14.

The source digests identify the exact implementation and test file contents represented by this catalog. They are not a substitute for the independent reviewer recording the full Git commit SHA, clean checkout, runtime environment, and exact review scope.

## 1. How to interpret this inventory

- Route patterns and control descriptions are curated maintainer metadata, not automatically inferred proofs that every matching method follows the stated policy.
- The generator verifies each declared source anchor and test-file reference and refreshes line numbers. It does not prove all registered routes or reverse-proxy paths are cataloged.
- A test-file reference means that a relevant test file exists; it does not assert that every listed scenario is covered or passed on the reviewed revision.
- Data-access and side-effect lists are navigation hints. The independent reviewer must trace each request through SQL, transactions, object storage, provider callbacks, outbox, workers, graph, caches and realtime delivery.
- A public/anonymous endpoint still requires explicit site binding, publication/visibility checks, and non-disclosing behavior.

## 2. Shared request and authorization controls

### Authentication and developer-token boundary

Session authentication and active-session validation are backed by the identity store. The active-session helper can join a caller-owned transaction and takes a shared lock on the auth_sessions row, allowing protected writes to serialize against concurrent logout/revocation. Browser-cookie writes require same-origin and CSRF validation. Development tokens are disabled in production.

Source: apps/api/src/server.js (lines 566, 593); packages/auth/src/session-service.js (lines 128, 137)

Tests: test/auth-security.test.js, test/auth-cookies.test.js, test/api.test.js, test/session-service.test.js

### Site selector reconciliation

siteIdFor compares route, x-virgoscorpio-hub-site-id, query, and body selectors; rejects duplicated/conflicting/malformed selectors; resolves an explicit or membership-derived site; and verifies membership before route-specific capability checks.

Source: apps/api/src/server.js (lines 604, 609)

Tests: test/integration/tenant-isolation.integration.test.js

### Capability authorization

requireCapability delegates non-developer authorization to identity.authorizeSite. Some route families use path site IDs directly with this guard rather than siteIdFor; the route catalog calls out those differences for assessor verification.

Source: apps/api/src/server.js (lines 642, 647)

Tests: test/tenant-route-capabilities.test.js

### Own-content and collaboration authorization

Content read/edit scope and collaboration-document authorization include ownership, document type, site and active-session checks where applicable. F1.103 is merged in PR #412: WebSocket reconcileDocument reauthorizes the live hub subscription and narrower document/session/owner grant after asynchronous store access and before replay/snapshot disclosure. The hosted PostgreSQL session-expiry regression passed 1/1 with zero skips on exact PR head and exact main; expired sessions receive generic denial with no protected replay/snapshot payload.

Source: apps/api/src/server.js (lines 556, 655, 739, 744, 2487, 2518, 2665, 2697); packages/realtime/src/websocket-gateway.js (lines 270, 306)

Tests: test/content-type-routes.test.js, test/collaboration-api.test.js, test/realtime-websocket.test.js, test/integration/tenant-websocket-reconcile-session-expiry.integration.test.js

## 3. Route-family inventory

### 1. Health, readiness, metrics and static application surfaces

- Inventory ID: health-and-static
- Methods (family-level union): GET, HEAD
- Routes/flows: GET /health; GET /ready; GET /metrics; GET /platform; GET /admin; GET /assets/**
- Authentication: Mixed: health/readiness and selected static resources are public; metrics and admin surfaces have separate deployment/runtime controls.
- Tenant/site context: No ordinary tenant selector. These operational/static surfaces must not expose tenant records, secrets, or privileged diagnostics.
- Capabilities/controls: Operational access policy (deployment-specific)
- Data-access boundary: Process health and configured dependency state; Static assets
- Side effects: Read-only responses; no tenant writes are expected.
- Source: apps/api/src/server.js (lines 1235, 1242, 1285)
- Test references: test/api.test.js, test/api.test.js
- Coverage characterization: **targeted**. Health and readiness behavior has automated coverage; deployment-specific metrics/admin exposure and reverse-proxy policy require environment review.

### 2. Authentication, MFA, password recovery, federation and sessions

- Inventory ID: authentication-and-session
- Methods (family-level union): GET, POST, DELETE
- Routes/flows: /api/v1/auth/**
- Authentication: Public credential/callback flows plus authenticated session-management flows.
- Tenant/site context: Primarily account/session scoped. Invitation acceptance and identity-provider state must remain bound to the intended site/issuer and one-time state.
- Capabilities/controls: Account/session lifecycle policy, Site association for invitation acceptance
- Data-access boundary: users; auth_sessions; MFA challenges/secrets; invitations; OIDC/SAML state; email/outbox delivery records
- Side effects: Session creation/revocation; Cookie and CSRF state changes; One-time invitation and federation state consumption; Email/outbox delivery
- Source: apps/api/src/auth-routes.js (lines 91, 297, 367)
- Test references: test/auth-security.test.js, test/auth-cookies.test.js, test/api.test.js
- Coverage characterization: **targeted**. Unit and HTTP tests cover important token/session controls. Exhaustive cross-site invitation, SAML/OIDC provider, recovery-token and stale-session adversarial review remains external.

### 3. Site discovery and site creation

- Inventory ID: site-directory
- Methods (family-level union): GET, POST
- Routes/flows: /api/v1/sites
- Authentication: Authenticated session; developer-preview behavior is separately constrained.
- Tenant/site context: Collection-level identity operation. Listing is actor-scoped; creation delegates ownership/bootstrap policy to the identity service.
- Capabilities/controls: Site membership/ownership policy, Developer-token restriction for site creation
- Data-access boundary: sites; site_memberships; identity/audit records
- Side effects: Site and owner-membership creation
- Source: apps/api/src/server.js (lines 1751, 1755)
- Test references: test/api.test.js, test/auth-security.test.js
- Coverage characterization: **targeted**. F1.29 merged through PR #142 at main debd9890b94b55dd3b9496d80f49a9a7c00615fb. Site creation now commits the site row, initial site-owner membership and correlated site.created audit event atomically using shared transaction/audit helpers. The route passes requestId into the service and no longer inserts a duplicate route-level event. Exact-main workflow #609 passed 95/95 live PostgreSQL/Memgraph tests with zero skips, including audit-trigger rollback/retry. This is targeted maintainer/automation evidence; no formal PR review submission was recorded. Owner handoff, concurrent ownership changes, creation abuse and independent assessment remain open.

### 4. Site membership administration and invitations

- Inventory ID: site-membership-administration
- Methods (family-level union): GET, POST, DELETE
- Routes/flows: /api/v1/sites/{siteId}/members; /api/v1/sites/{siteId}/members/{userId}; /api/v1/sites/{siteId}/invitations
- Authentication: Authenticated session.
- Tenant/site context: Each path site ID is reconciled through the shared siteIdFor helper against the x-virgoscorpio-hub-site-id header, siteId query values, and JSON body siteId on writes. The resolver validates UUID shape and selector consistency with its generic membership precheck explicitly disabled for this route family; the established site:manage capability check remains the authorization gate and preserves the existing forbidden response contract. Conflicting or duplicated selectors fail with a site-context 400 before identity-store operations.
- Capabilities/controls: site:manage
- Data-access boundary: site_memberships; users; invitations; mail/outbox; audit events; authorization invalidation; transactional invitation-acceptance audit
- Side effects: Add/remove membership; Create invitation; Mail delivery intent; Audit and session/realtime authorization invalidation; Consume invitation and create membership in one PostgreSQL transaction; Site-scoped invitation-acceptance audit; Post-commit authorization invalidation
- Source: apps/api/src/site-membership-routes.js (lines 34, 62, 80); apps/api/src/server.js (lines 2727)
- Test references: test/site-membership-routes.test.js, test/integration/tenant-membership-administration-isolation.integration.test.js, test/auth-security.test.js, test/site-invitation-audit-atomicity.test.js, test/integration/site-invitation-audit-atomicity.integration.test.js
- Coverage characterization: **targeted-selector-reconciliation-two-site-membership-and-invitation-lifecycle-with-atomic-audit**. Unit tests assert site-selector resolution before capability authorization. Live A/B integration rejects path/header/query/body conflicts for membership and invitation operations, compares membership/invitation/mail-outbox/audit snapshots, and preserves foreign-user non-disclosure. F1.29 site creation/initial-owner membership/site.created and F1.43 invitation upsert/mail-outbox/site.invitation_created now use existing transaction callbacks so local writes and correlated metadata-only audit events commit or roll back together. F1.43 merged through PR #182 at main 82ace7f0413842a9d92156f6d4be3692e3913ce5; issue #181 is CLOSED. The one-time invitation token is excluded from audit details. Exact-main workflow #715 passed all seven jobs. PR #182 has no formal review submission or inline thread; maintainer/automation evidence only. Independent reviews #14/#25 and broader role combinations, last-owner concurrency, active-stream revocation and abuse cases remain separate review work.

### 5. Design system, reusable components, templates, taxonomy, relationships, menus and AI policy

- Inventory ID: site-content-configuration
- Methods (family-level union): GET, POST, PUT, PATCH, DELETE
- Routes/flows: /api/v1/sites/{siteId}/design-system; /api/v1/sites/{siteId}/reusable-components/**; /api/v1/sites/{siteId}/templates/**; /api/v1/sites/{siteId}/terms/**; /api/v1/sites/{siteId}/relationships/**; /api/v1/sites/{siteId}/menus/**; /api/v1/sites/{siteId}/ai-policy
- Authentication: Authenticated session.
- Tenant/site context: Path-addressed configuration operations reconcile the route site against x-virgoscorpio-hub-site-id and siteId query selectors before the route-specific capability check. Bounded JSON writes reconcile body siteId after parsing and before domain validation or persistence. The shared resolver validates selector shape and agreement with its generic membership precheck disabled so each route preserves its established capability/error contract.
- Capabilities/controls: content:read, content:edit, site:manage
- Data-access boundary: site_design_systems; reusable_components; site_templates; taxonomy_terms; content_relationships; navigation_menus; site_ai_policies; outbox; audit
- Side effects: Versioned metadata/configuration writes; Relationship/taxonomy domain events; Graph projection work; Audit events
- Source: apps/api/src/server.js (lines 1657, 1762, 1795, 1800, 1856, 1893, 1965, 2030, 2116)
- Test references: test/tenant-route-capabilities.test.js, test/integration/tenant-isolation.integration.test.js, test/integration/postgres.integration.test.js, test/outbox-contract.test.js, test/identity-audit-queryable.test.js, test/integration/tenant-membership-administration-isolation.integration.test.js, test/reusable-component-audit-atomicity.test.js, test/integration/reusable-component-audit-atomicity.integration.test.js
- Coverage characterization: **path-header-query-and-write-body-selector-reconciliation-transactional-mutation-audit-atomicity-and-two-site-identifier-boundaries-f1-30-to-f1-40-merged**. Live PostgreSQL tenant-isolation tests exercise header/query conflicts for each configuration family, body conflicts for design-system/reusable-components/templates/menus/AI-policy writes, path-addressed delete selector checks and tenant snapshot comparisons. F1.30 merged through PR #144 at main 67e9440b9c543e69a46bba8cbb25a9d2329f3502; exact-main workflow #612 passed 96/96 PostgreSQL/Memgraph tests with zero skips, Node 22/24 matrices, migrations 18/18 plus 18/18 idempotent re-entry, Playwright 9/9, CodeQL, signed mainline attestation and evidence consolidation. F1.31 merged through PR #147 at main 63e4db46426c606b73fea6d03bc4ea6a54219f16; exact-main workflow #622 passed 97/97 PostgreSQL/Memgraph tests with zero skips, Node 22/24 matrices, 18 fresh and 18 idempotent migrations, Playwright 9/9, CodeQL, signed mainline attestation and evidence consolidation. F1.32 relationship.created/deleted audit inserts use the existing transaction client before COMMIT, so an audit failure rolls back the relationship row and durable outbox event. The two-site regression covers create/delete rollback and safe retry, actor/request/site/outbox correlation, cross-site endpoint, invalid endpoint type/metadata, duplicate conflict and an unchanged Site A control. The initial exact-head PR run #625 hit three unrelated fixture HTTP 429 assertions after the new regression passed; RATE_LIMIT_MAX_REQUESTS=1000 is set only for that test server. Corrected exact-head PR workflow #627 passed Node 22/24, PostgreSQL/Memgraph 98/98 with zero skips, migrations, Playwright 9/9, CodeQL and evidence consolidation. Documentation-only head e4df53785c51f7ab4b81532421f278ed4cb4c658 passed exact-head push #628 and PR #629 with the same functional jobs and 98/98 live database tests. PR #149 merged on 15 November 2026 at main 9230177d3155d9ff9134180a67ed69203d618c0f. Exact-main workflow #630 passed all seven jobs: Node 22/24 each 608 Hub and 94 EnginEx; PostgreSQL/Memgraph 98/98 zero skips; 18 fresh/18 idempotent migrations; Playwright 9/9; CodeQL; signed mainline attestation; evidence consolidation. GitHub records no formal human review; this is maintainer/automation evidence. F1.33 is a maintainer candidate tracked by issue #150 on main 9230177d3155d9ff9134180a67ed69203d618c0f. The site AI-policy PUT upsert and correlated ai.policy_updated event now execute on the same withTransaction client; the existing pool-backed audit default is unchanged. The two-site regression injects a site/action-scoped audit failure, proves Site B policy rollback and no audit row, retries once and verifies policy plus actor/site/request/details correlation, checks Site A remains unchanged, and asserts selector, capability, quota, provider allowlist and external-content denials have no side effects. Trigger/function names are unique and cleaned in finally. Local npm run check passed 608 tests (605 pass, zero failures, three Windows-specific platform skips); artifact verifier passed 235 required paths / 246 JavaScript files; both npm audit modes found zero vulnerabilities; inventory generation and --check pass at 27 families / 78 routes / 21 source files / 43 test references. Local live PostgreSQL/Memgraph was NOT RUN because DATABASE_URL and VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION are absent. Corrected exact-current-head push workflow #633 (run 43664467084) and PR workflow #634 (run 43664470029) both passed all functional jobs on 3228f66fc9cdeb8fc69367bc1c8a457d722b9b15. Node.js 22.23.4 and 24.22.1 each passed 608/608 Hub and 94/94 EnginEx tests with zero skips; PostgreSQL/Memgraph passed 99/99 with zero skips, including the ai.policy_updated audit-trigger rollback/retry regression; 18/18 fresh migrations and 18/18 idempotent re-entry checks passed; Playwright 9/9; CodeQL; and candidate evidence consolidation passed. Branch-only dependency/SBOM attestation skipped as designed for non-mainline workflows. Initial runs #631/#632 failed because generated inventory outputs were stale after source/catalog changes; docs-only commit 3228f66 regenerated them and current-head validation is green. F1.40 reusable-component POST/PUT/DELETE audit atomicity is merged through PR #172; exact-main workflow #693 passed 111/111 live PostgreSQL/Memgraph tests with zero skips, including the two-site boundary and create/update/delete audit-failure rollback/retry regression. This is maintainer/automation evidence, not independent security acceptance; remaining presentation, cache invalidation and role combinations require assessor review.

### 6. Custom content-type registry and records

- Inventory ID: content-type-registry-and-records
- Methods (family-level union): GET, POST, PUT, PATCH, DELETE
- Routes/flows: /api/v1/content-types; /api/v1/content-types/{slug}/records; /api/v1/content-types/{slug}/records/{recordId}
- Authentication: Authenticated session.
- Tenant/site context: Site resolved by siteIdFor; shared content-read policy is supplied by the API composition layer. Record list/detail storage receives the selected site and actor ownership scope.
- Capabilities/controls: site:manage, content:create, content:read, content:read:own, content:edit, content:edit:own
- Data-access boundary: content_type_definitions; content records via content store; Git-managed configuration definitions
- Side effects: Advisory-lock-protected definition version updates; Record create/update/delete operations
- Source: apps/api/src/content-type-routes.js (lines 184, 258, 343); packages/db/src/postgres-store.js (lines 555, 568, 578); database/migrations/0001_initial.sql (lines 41)
- Test references: test/content-type-routes.test.js, test/content-owner-store.test.js, test/api.test.js, test/integration/tenant-content-object-isolation.integration.test.js, test/integration/tenant-content-type-read-authorization.integration.test.js
- Coverage characterization: **two-site-same-slug-registry-and-record-isolation-plus-f1-95-transaction-bound-read-authorization-merged**. Merged mainline A/B coverage creates same-slug admin definitions in two sites, creates the Site B definition and record through the API, proves registry/list/detail responses use only Site B definitions and records, hides a foreign Site A record ID as 404 without disclosure, and rejects conflicting query/body site selectors before mutation. Unit tests verify content:read:own list/detail owner filters at storage boundaries. F1.25 merged via PR #130 at main 9f8e612c883a78d322d2086b4b08d3438b0b9231; exact-head workflows #575/#576 and docs-final #577/#578 passed 92/92 live PostgreSQL/Memgraph tests each, proving Site B editor site:manage denial-before-persistence and same-site concurrent same-slug version progression to versions 2/3 while preserving Site A version 1. Node 22/24 594/594, CodeQL, browser/accessibility 9/9, collaboration Playwright 3/3 and dependency audits passed. No formal review submission; maintainer/automation evidence only. Independent review must still enumerate all methods, publication/role combinations, search/count behavior, and all mutation/side-effect paths. F1.95 / PR #389 merged 2 December 2026 and closed issue #388. Pre-fix hosted PostgreSQL barrier workflow #46865840134 reproduced five stale HTTP 200 scenarios during concurrent role-capability revocation across registry, record list and record detail under content:read and content:read:own. The fix reuses getContentReadScopeInTransaction and the established site-first lock order; definitive authorization, definition lookup and protected record SELECTs use the same PostgreSQL transaction/queryable. The native PostgreSQL owner-detail method accepts an optional queryable with its pool-backed default, and the explicit native-adapter marker preserves injected-store fallback behavior. Final exact-head workflow #46950497968 (attempt 3) passed the functional/security jobs and source-bound evidence consolidation; required GHAS CodeQL check #143705749961 passed. PR #389 merged at f11982dd2b76fe7836971a21d19b87d1d2399ca9. Exact-main workflow #1823 subsequently passed 253/253 hosted PostgreSQL/Memgraph integration tests with zero skips. Maintainer/automation evidence only; independent tenant review #14 and platform assessment #25 remain NOT PERFORMED.

### 7. Pages, drafts, revisions, restore and editorial workflow

- Inventory ID: pages-revisions-and-workflow
- Methods (family-level union): GET, POST, PUT, PATCH, DELETE
- Routes/flows: /api/v1/pages; /api/v1/pages/drafts; /api/v1/pages/{pageId}; /api/v1/pages/{pageId}/revisions; /api/v1/pages/{pageId}/restore/{version}; /api/v1/pages/{pageId}/{action}; /api/v1/content/{contentId}/{action}
- Authentication: Authenticated session.
- Tenant/site context: Site selected through siteIdFor. Page/object reads and writes pass site plus content ID to the content store. Workflow operations use route-specific capabilities and own-content exceptions only where explicitly supported.
- Capabilities/controls: content:read, content:read:own, content:edit, content:edit:own, content:submit, content:approve, content:publish, content:archive
- Data-access boundary: content records; content revisions; published snapshots; workflow state; outbox/audit
- Side effects: Content/revision writes; Restore and workflow transitions; Publication and outbox events
- Source: apps/api/src/server.js (lines 2468, 2482, 2605, 2632, 2661, 2680); packages/db/src/postgres-store.js (lines 157)
- Test references: test/integration/tenant-content-object-isolation.integration.test.js, test/api.test.js, test/content-owner-store.test.js, test/content-draft-audit.test.js, test/content-draft-audit-route.test.js, test/integration/content-draft-audit.integration.test.js, test/integration/content-restore-audit-atomicity.integration.test.js
- Coverage characterization: **targeted-two-site-plus-authenticated-revision-restore-audit-rollback-retry**. The A/B suite reuses foreign page IDs against selected read/revision/collaboration/restore/publish paths and snapshots relevant state. F1.44 runtime PR #184 passes the existing onDraftSaved callback from authenticated revision restore into store.saveDraft(), keeping the metadata-only content.draft_saved event on the content/revision/workflow/outbox transaction queryable. Test/documentation PR #186 adds the live authenticated restore-route PostgreSQL trigger-failure rollback/retry regression and a database URL safety guard; it passed 2/2 focused tests with zero skips against disposable PostgreSQL 18 after all 18 migrations applied. PR #186 merged at current main 68cfd2f0e05e5c43ccb617770124a39c9226db9c; exact-main workflow #721 passed 120/120 live PostgreSQL/Memgraph/Redis tests with zero skips, including the new regression. This is maintainer/automation evidence, not independent security approval. Other workflow actions, own-content exceptions, authorization combinations and concurrency still require independent coverage.

### 8. Durable collaboration operations and synchronization

- Inventory ID: collaboration-rest
- Methods (family-level union): GET, POST
- Routes/flows: /api/v1/pages/{pageId}/collaboration/operations; /api/v1/pages/{pageId}/collaboration/sync
- Authentication: Authenticated, active session.
- Tenant/site context: REST GET sync, REST POST operation append and WebSocket document.operation writes revalidate content:edit or content:edit:own inside a site-first PostgreSQL transaction. Each protected page read/lock and complete durable append share the transaction queryable. WebSocket subscription reauthorization and invalidation remain fast preflight controls; transaction-time scope is definitive for the append. Existing pool-backed store transactions remain the default for callers that omit a queryable. F1.103 runtime fix merged as PR #412 at dfda97f5f910d21fcd481654f398613638d5cb7a; docs/catalog reconciliation PR #413 merged at f1be983408456d4df82738ba09a9656ff31a8b0b: WebSocket reconciliation revalidates the live hub subscription and narrower document/session/owner grant after the awaited replay/snapshot read and before delivery. Final PR-head hosted PostgreSQL regression passed 1/1 with zero skips, including active-session delivery and denial without protected replay/snapshot after natural session expiry; exact-main workflow #47269599592 passed 7/7 jobs, including live PostgreSQL/Memgraph 272/272, F1.103 regression 1/1, Node 22/24, browser/accessibility, CodeQL, signed lockfile/SBOM attestations and evidence consolidation.
- Capabilities/controls: content:edit, content:edit:own
- Data-access boundary: content documents; collaboration operations/cursors; document publisher/realtime topics
- Side effects: Durable operation append; Sequence and cursor updates; Site/document-scoped publication
- Source: apps/api/src/server.js (lines 27, 556, 557, 655, 666, 685, 722, 731, 739, 742, 894, 1200, 2500, 2529, 2531, 2546, 2551, 2584, 2586); packages/community/src/workflows.js (lines 98, 121); packages/db/src/postgres-store.js (lines 209, 445, 555); packages/realtime/src/websocket-gateway.js (lines 270, 272, 306, 474, 494, 502, 713)
- Test references: test/collaboration-api.test.js, test/realtime-websocket.test.js, test/integration/tenant-content-object-isolation.integration.test.js, test/integration/tenant-collaboration-sync-read-authorization.integration.test.js, test/integration/tenant-collaboration-operation-write-authorization.integration.test.js, test/collaboration.test.js, test/integration/tenant-websocket-collaboration-operation-authorization.integration.test.js, test/integration/tenant-websocket-reconcile-session-expiry.integration.test.js
- Coverage characterization: **targeted-two-site-unit-and-f1-100-f1-101-f1-102-hosted-revocation-plus-f1-103-session-expiry-pre-fix-reproduced-postfix-exact-head-and-exact-main-validated**. F1.100 adds a deterministic PostgreSQL content:edit revocation barrier for GET collaboration sync, positive site-wide and content:edit:own controls, owner/foreign-owner enforcement, and proof that protected reads share the transaction queryable. F1.101 separately binds REST POST collaboration-operation append to transaction-time capability revalidation and a locked page read; its hosted regression covers site-wide and own-content positive controls, foreign-owner denial, duplicate idempotency, same-queryable page lock/append and post-commit publication. F1.102 separately reproduces a stale asynchronous WebSocket document reauthorization result after role capability revocation/invalidation, then transaction-binds active-session row locking, definitive edit-scope revalidation, locked page ownership/status and the durable WebSocket append. Post-fix hosted regression verifies denial without durable or publication effects, site-wide and own-content positive controls, foreign-owner denial, duplicate idempotency and shared queryable. WebSocket reconnect/replay, session revocation and cross-instance membership invalidation remain separate review concerns. F1.103 corrected pre-fix PostgreSQL characterization on clean mainline head 6c24131b57ac0007fe5ac4e7d512ed6073038beb (#47255316197) expired the actual persisted auth_sessions row while reconciliation was paused and reproduced protected replay; targeted test passed 1/1 and the hosted producer passed 272/272 across 47 files with zero skips. The earlier invalid-session fixture in #47237227447 is withdrawn. The merged post-fix gateway reauthorizes the live hub subscription and narrower document/session/owner grant after getCollaborationSync and before delivery. Exact PR-head push #47267468950 and PR-context #47267475131 passed the post-fix PostgreSQL regression 1/1 with zero skips and the hosted producer 272/272; active-session delivery succeeds and expired-session replay/snapshot is denied. Exact-main workflow #47269599592 passed 7/7 jobs on runtime merge SHA dfda97f5f910d21fcd481654f398613638d5cb7a, including Node 22/24 1,184/1,184 each, live PostgreSQL/Memgraph 272/272 across 47 files with zero skips, F1.103 regression 1/1, browser/accessibility 9/9, CodeQL, zero npm audit vulnerabilities, signed Sigstore lockfile/provenance and CycloneDX SBOM attestations, and canonical evidence consolidation (artifact #15810382434). Documentation merge PR #413 at f1be983408456d4df82738ba09a9656ff31a8b0b separately passed exact-main workflow #47272616534 7/7, including live PostgreSQL/Memgraph 272/272, F1.103 regression 1/1, signed attestations and canonical evidence consolidation.

### 9. AI generation, governance and task history

- Inventory ID: ai-generation-and-tasks
- Methods (family-level union): GET, POST, DELETE
- Routes/flows: /api/v1/ai/**
- Authentication: Authenticated session for generation/task history; task capabilities depend on configured stores and provider state.
- Tenant/site context: AI operations resolve optional/required site context through ensureSiteCapabilityForAI and apply the selected site's policy, quotas, classification and usage controls.
- Capabilities/controls: ai:use, site:manage (AI policy management), content:read, content:read:own
- Data-access boundary: site_ai_policies; AI task metadata and encrypted payloads; usage/quota reservations; provider adapters; Selected saved-page content used as confidential AI context
- Side effects: Task enqueue/claim/complete; Direct-request provider invocation and validated-result SSE delivery; Usage/audit records; Cancellation and bounded stream quota lease transitions
- Source: apps/api/src/server.js (lines 756, 1006, 2163, 2180, 2361, 2366, 2371); apps/api/src/ai-task-routes.js (lines 8, 9, 131); packages/db/src/ai-task-store.js (lines 83); apps/api/src/server.js (lines 756, 821, 2163); packages/community/src/workflows.js (lines 113)
- Test references: test/ai-task-routes.test.js, test/ai-task-queue.test.js, test/ai-queue-worker.test.js, test/api.test.js, test/integration/tenant-ai-task-read-authorization.integration.test.js, test/ai-context-api.test.js, test/ai-sse.test.js, test/integration/tenant-ai-page-context-read-authorization.integration.test.js
- Coverage characterization: **targeted-with-f1-96-task-read-f1-98-ai-generation-admission-and-f1-99-saved-page-context-revocation-regressions**. Tenant-bound task cursors, payload AAD, policy and provider guards have focused tests. The direct content-assist SSE route is opt-in/off by default, requires the same ai:use and site AI policy gates, uses per-process actor/site rate limits and global/site/principal distributed stream leases, and returns only validated suggestions; its lifecycle writer has byte/backpressure bounds and cancellation cleanup. Unit/API tests cover capability preflight, quota denial, disconnect cancellation, result validation and no raw provider fragments. Every selected-page/context/provider path, deployment proxy behavior and concurrent multi-request quota isolation require broader review. F1.96 / PR #393 merged 2 December 2026 and closed issue #390. The pre-fix hosted PostgreSQL barrier reproduced stale HTTP 200 metadata on both GET /api/v1/ai/tasks and GET /api/v1/ai/tasks/:id after a concurrent ai:use revocation committed. The added test/integration/tenant-ai-task-read-authorization.integration.test.js proves both reads wait for the revocation lock, return 403 and omit tasks/task metadata after revocation. Authorization and the native task metadata SELECT share the site-first transaction/queryable; actor/site predicates, metadata-only responses, cursor binding, pagination, pool-backed defaults and the injected-store fallback remain intact. Exact-main workflow #1823 passed 253/253 hosted PostgreSQL/Memgraph tests with zero skips across 42 serialized files. This remains maintainer/automation evidence, not independent assessment #14/#25. F1.98 / issue #399 was implemented in PR #400 and merged at `94e22da4f73752d6cdd6c71e24f211fd7424c596`; exact-main workflow #47152288804 passed 7/7, including signed lockfile/SBOM attestation. Its pre-fix hosted two-site PostgreSQL barrier reproduced AI generation continuing after concurrent `ai:use` revocation. The post-fix regression on the code-bearing candidate returned 403 with zero provider calls, native task inserts, daily quota reservations or AI-run audit writes; active-capability positive control succeeded. The native task store inserts through the same authorization/quota transaction queryable; injected adapters retain the post-commit fallback. F1.99 / issue #401 was reproduced before the fix in hosted PostgreSQL workflow #1858: a selected saved page could be read and sent to the provider after `content:read` was revoked while `ai:use` remained active. The fix merged in PR #402 at `26f56331482c5392feaf4c7f0aa434f32636f5a5`; exact-main workflow #47156137411 passed 7/7, including signed lockfile/SBOM attestation. The post-fix hosted PostgreSQL regression passed all four assertions with zero skips: revocation returns 403 with no selected-page read/provider call; site-wide read remains functional; owner-only access is constrained to the actor's page; foreign-page access remains generic 404 with no provider call. The full hosted PostgreSQL/Memgraph producer passed 257/257 across 43 serialized files with zero skips. Both changes are maintainer-led targeted regressions, not independent tenant/platform assessment. Broader selected-page/context/provider-path and concurrent multi-request quota-isolation review remains open.

### 10. Authenticated media listing and upload

- Inventory ID: authenticated-media
- Methods (family-level union): GET, POST
- Routes/flows: /api/v1/media; /api/v1/media/uploads
- Authentication: Authenticated session.
- Tenant/site context: The selected site is passed through siteIdFor and checked with media:manage at request time; authenticated uploads repeat the definitive capability check with the existing site-first transaction helper on the same queryable as media metadata and audit writes.
- Capabilities/controls: media:manage
- Data-access boundary: media metadata; local/S3 object storage
- Side effects: Local/S3 object is staged before the metadata transaction; Transaction-time media:manage revalidation occurs before media_assets metadata and the correlated audit event; Compensating local-file/S3-object cleanup runs when authorization, metadata or audit work fails
- Source: apps/api/src/server.js (lines 2402, 2412, 2415); packages/media/src/local-store.js (lines 72, 105); packages/media/src/s3-store.js (lines 92); packages/community/src/workflows.js (lines 129)
- Test references: test/api.test.js, test/security-boundaries.test.js, test/integration/tenant-library-media-isolation.integration.test.js, test/media-upload-audit-atomicity.test.js, test/helpers/tenant-read-authorization.js
- Coverage characterization: **pre-fix-and-postfix-hosted-reproduced-exact-pr-ci-passed-mainline-attestation-pending**. The pre-fix two-site hosted PostgreSQL characterization is complete: workflow #47301597100 used the real authenticated HTTP upload, paused after request-time media:manage authorization, revoked the role capability on an independent transaction and observed the old path return 201 with media metadata, correlated audit row and local object committed. The post-fix hosted candidate regression also passed on exact final PR-context workflow #47318378365: the real upload positive control committed its correlated audit event; concurrent media:manage revocation serialized on the role lock, returned the existing non-disclosing 403, and left no media metadata, upload audit row or local object. The full PostgreSQL/Memgraph integration suite passed 273/273 across 47 serialized files with zero skips. Exact current-head push #47318372397 and PR context #47318378365 also passed Node 22/24, browser/accessibility, CodeQL and evidence consolidation. The branch-policy lockfile/SBOM attestation job was skipped as expected; exact-main signed provenance/SBOM/readiness and human review remain post-merge gates. Focused local media/queryable tests pass 15/15. Remote provider IAM/cleanup, proxy behavior, media-specific public-byte access and independent review #14/#25 remain outside this maintainer increment.

### 11. Site-scoped library assets, versions, downloads and optimization

- Inventory ID: authenticated-library
- Methods (family-level union): GET, POST, PUT, PATCH, DELETE
- Routes/flows: /api/v1/sites/{siteId}/library/items; /api/v1/sites/{siteId}/library/items/{assetId}; /api/v1/sites/{siteId}/library/items/{assetId}/versions; /api/v1/sites/{siteId}/library/items/{assetId}/download; /api/v1/sites/{siteId}/library/items/{assetId}/optimize
- Authentication: Authenticated session.
- Tenant/site context: Route site is supplied to siteIdFor and library:manage is required before store operations.
- Capabilities/controls: library:manage
- Data-access boundary: library_assets; library_asset_versions; media_variants; local or cloud object storage; malware scan state
- Side effects: Upload/replace object bytes; Metadata/version writes; Optimization variants; Quarantine/publication flags; Audit
- Source: apps/api/src/library-routes.js (lines 45, 46); packages/library/src/file-store.js (lines 242, 312)
- Test references: test/library-routes.test.js, test/release-hardening.test.js, test/integration/tenant-library-media-isolation.integration.test.js, test/integration/public-library-variant-version-binding.integration.test.js, test/library-variant-route-version.test.js
- Coverage characterization: **targeted-two-site-and-unit**. A/B tests cover selected metadata/history/download/optimize/delete attempts and local bytes. Provider-specific storage, legacy assets, every variant type and live malware corpus remain open.

### 12. Public pages, search, product catalogs and membership-plan catalogs

- Inventory ID: public-content-search-and-catalog
- Methods (family-level union): GET
- Routes/flows: /public/{siteSlug}/pages/{slug}; /api/v1/public/{siteSlug}/search; /api/v1/public/{siteSlug}/products; /api/v1/public/{siteSlug}/membership-plans; /api/v1/public/sites/{siteId}/products/**; /api/v1/public/sites/{siteId}/membership-plans
- Authentication: Public/anonymous.
- Tenant/site context: Site derived from a slug or explicit public site identifier. Published/active state and site predicates are the authorization boundary; anonymous does not mean cross-site.
- Capabilities/controls: Public publication/visibility policy
- Data-access boundary: sites; published content snapshots; search index/query data; commerce_products; membership_plans
- Side effects: Read-only responses; caches/public query paths must preserve site and visibility scope.
- Source: apps/api/src/server.js (lines 1359, 1387, 1396, 1626, 1641)
- Test references: test/api.test.js, test/integration/tenant-commerce-isolation.integration.test.js, test/integration/tenant-public-catalog-isolation.integration.test.js, test/integration/tenant-public-query-loop-isolation.integration.test.js
- Coverage characterization: **targeted-public-catalog-search-query-loop**. Live PostgreSQL A/B coverage verifies public search, slug- and UUID-based product and membership catalogs, foreign-site product detail hiding, and rendered public-page query loops scoped to each site?s published posts. Query-loop output excludes foreign-site, draft, and soft-deleted posts. Shared-cache invalidation/revocation and independent adversarial review remain separate gates.

### 13. Public media, library assets and public variants

- Inventory ID: public-media-and-library-assets
- Methods (family-level union): GET
- Routes/flows: /media/{assetId}; /library/public/{assetId}; /library/public/{assetId}/variants/{variantKey}
- Authentication: Public/anonymous.
- Tenant/site context: No caller-selected site. Public byte routes resolve through store-level current visibility and lifecycle predicates; bytes are checked for stored length/hash and variants for MIME signature and parent category. S3 media URLs are API-mediated; direct public CDN URLs are disabled pending a verified invalidation contract.
- Capabilities/controls: Public asset publication flag and active/quarantine state
- Data-access boundary: media assets and object storage; library_assets; media_variants
- Side effects: Read-only byte delivery; successful responses use private, no-store and recheck database visibility on each request. Shared-cache/CDN overrides remain deployment-review items.
- Source: apps/api/src/server.js (lines 1350, 1368, 1377); packages/library/src/file-store.js (lines 206, 298)
- Test references: test/release-hardening.test.js, test/integration/tenant-library-media-isolation.integration.test.js, test/security-boundaries.test.js, test/integration/public-library-variant-version-binding.integration.test.js, test/library-variant-route-version.test.js
- Coverage characterization: **targeted-two-site-revocation-and-no-store**. The live two-site integration suite reads a public library asset and variant, revokes visibility through the authorized metadata route, and confirms the next origin request returns 404; it also verifies public media revocation and private, no-store success headers. S3 tests prove direct public CDN mode fails closed and objects are stored private/no-store. The tests do not validate reverse-proxy/CDN overrides, provider IAM/bucket policy, purging legacy direct-CDN URLs already issued before this change, or every asset/variant type; those remain deployment and independent-review work.

### 14. Commerce products, orders, checkout, idempotency and refunds

- Inventory ID: commerce-products-orders-checkout
- Methods (family-level union): GET, POST, PUT, PATCH, DELETE
- Routes/flows: /api/v1/sites/{siteId}/products/**; /api/v1/sites/{siteId}/commerce/orders/**; /api/v1/sites/{siteId}/commerce/checkout; /api/v1/sites/{siteId}/commerce/orders/{orderId}/refunds
- Authentication: Authenticated session; checkout additionally binds customer/order ownership and provider outcome.
- Tenant/site context: Site context is resolved for selected route operations; SQL and order/idempotency predicates must retain site, customer and object identity.
- Capabilities/controls: commerce:read, commerce:manage
- Data-access boundary: commerce_products; orders/order_items; inventory and stock reservations; checkout idempotency records; Stripe provider session/refund state
- Side effects: Order create/update; Stock reserve/commit/release; Stripe checkout/refund requests; Webhook/reconciliation state changes
- Source: apps/api/src/commerce-routes.js (lines 612, 616, 625, 645, 867)
- Test references: test/commerce-routes.test.js, test/checkout-idempotency.test.js, test/checkout-reconciliation.test.js, test/integration/tenant-commerce-isolation.integration.test.js, test/integration/tenant-checkout-idempotency-isolation.integration.test.js, test/integration/stripe-refund-audit-atomicity.integration.test.js
- Coverage characterization: **targeted-two-site**. A/B tests cover selected product/order access and idempotency-key reuse/foreign product IDs. Full concurrency, provider ambiguous outcomes, all refund transitions and live Stripe lifecycle are not certified. F1.41 merged through PR #176 at main eb6fe4c8672dadd98892a62062ecf718ce9393b6 from implementation commit c60c0448de676e06f7b22b399107a8e61674b8af. The site-scoped trigger-injection PostgreSQL regression proves provider-response refund binding/status, order transition and commerce.refund_requested audit share one transaction; audit failure rolls back local state and same-key retry reconciles the stable Stripe idempotency key exactly once. Local dedicated PostgreSQL fixture passed 4/4 with zero skips. Exact-head #702 and exact-main #703 passed; exact-main live PostgreSQL/Memgraph passed 115/115 with zero skips. Stripe is stubbed, so live Stripe lifecycle acceptance remains open. Issue #175 remains OPEN for maintainer close-out; PR #176 recorded zero formal reviews and zero inline review threads. Maintainer/automation evidence only, not independent review or production certification.

### 15. Membership plans, subscription checkout and public plan access

- Inventory ID: membership-plans-and-subscriptions
- Methods (family-level union): GET, POST, PUT, PATCH, DELETE
- Routes/flows: /api/v1/sites/{siteId}/memberships/**; /api/v1/sites/{siteId}/memberships/checkout-attempts/{attemptId}/reconciliation; /api/v1/public/sites/{siteId}/membership-plans; /api/v1/public/{siteSlug}/membership-plans
- Authentication: Mixed: site plan administration/checkout requires authenticated actor; public plan catalog is anonymous.
- Tenant/site context: Plan administration and checkout/reconciliation use site-scoped predicates and memberships:manage. The operator diagnostic/action always selects the attempt by both siteId and attemptId; provider account/mode is resolved from the server key and bound to the attempt. Provider subscription state must bind signed metadata to site, user and plan.
- Capabilities/controls: memberships:manage
- Data-access boundary: membership_plans; membership_checkout_attempts; membership_checkout_reconciliations; paid_memberships; audit_events; provider subscription metadata; billing webhook receipts
- Side effects: Provider checkout/session creation; Membership/subscription state reconciliation; Webhook receipt/idempotency updates; Operator reconciliation with stable idempotency and atomic audit/state transition
- Source: apps/api/src/commerce-routes.js (lines 1085, 1107, 1116); apps/api/src/server.js (lines 1404); packages/billing/src/membership-checkout-reconciliation-service.js (lines 155, 188, 254); packages/billing/src/membership-checkout-reconciliation.js (lines 75, 281, 372); packages/billing/src/membership-webhooks.js (lines 229, 348); database/migrations/0024_membership_checkout_provider_context.sql (lines 3, 15, 26); openapi.yaml (lines 1046)
- Test references: test/billing-webhook-tenant.test.js, test/commerce-routes.test.js, test/membership-checkout-reconciliation.test.js, test/membership-checkout-route.test.js, test/membership-checkout-webhooks.test.js, test/integration/membership-checkout-attempts.integration.test.js, test/integration/membership-checkout-reconciliation-audit-atomicity.integration.test.js
- Coverage characterization: **targeted-tenant-scoped-audited-provider-reconciliation-with-postgresql-rollback-and-retry**. Automated tests cover authenticated account/mode binding, bounded Checkout Session and recent-event pagination, stable Stripe idempotency evidence, exact purchase/tenant matching, ambiguity/conflict fail-closed outcomes, route capability and cross-site non-disclosure, operator idempotency, webhook/operator races, and audit-trigger rollback/retry in PostgreSQL. Stripe provider calls are stubbed; no live Stripe lifecycle, production account rotation, or independent tenant/security assessment is claimed. Historical attempts without persisted account/mode context remain fail-closed. Issue #495 remains open until exact-head CI and maintainer review are complete; independent reviews #14/#25 and production release gates remain separate. A dedicated PostgreSQL regression also proves a Site-B-only actor can complete a Site B checkout but receives a non-disclosing 403 for a Site A plan, with no Site A attempt persisted and no additional Stripe dispatch.

### 16. Community profiles, groups, feed and friendships

- Inventory ID: community-profiles-groups-feed
- Methods (family-level union): GET, POST, PUT, DELETE
- Routes/flows: /api/v1/sites/{siteId}/community/profile; /api/v1/sites/{siteId}/community/groups/**; /api/v1/sites/{siteId}/community/feed; /api/v1/sites/{siteId}/community/friends/**
- Authentication: Authenticated site member.
- Tenant/site context: Route site passed to siteIdFor and member/policy checks; resource and recipient lookups should include site ID.
- Capabilities/controls: Site membership, content:create, community:moderate (group member administration)
- Data-access boundary: social profiles; social groups and memberships; activities/feed; social friendships
- Side effects: Group membership changes; Friendship transitions; Feed/activity writes
- Source: apps/api/src/platform-routes.js (lines 266, 348, 539, 791)
- Test references: test/community-workflows.test.js, test/integration/tenant-community-object-isolation.integration.test.js, test/tenant-route-capabilities.test.js, test/integration/community-feed-privacy.integration.test.js
- Coverage characterization: **targeted-two-site-group-privacy-comment-parent-join-idempotency-state-and-side-effect-isolation**. F1.48 adds disposable PostgreSQL coverage for private/hidden group posts with default and caller-broadened visibility, public-group and non-group visibility controls, private-group comments, same-site and non-deleted parent requirements, caller-supplied scope mismatch denial, nested comment ancestry, and legacy comments whose stored scope widens or moves away from a private-group parent. Feed reads and comment writes reuse shared visibility predicates and validate every ancestor for site, deletion, exact group/visibility scope, actor visibility, and a top-level non-comment root; cyclic or malformed parent chains fail closed. Denied writes preserve activity, group, membership, audit-event and outbox snapshots. Existing tenant-community-object-isolation.integration.test.js also snapshots social_activities for cross-site/no-side-effect checks. Profile privacy and broader adversarial/provider/realtime coverage remain separate. F1.51 reproduces and fixes private-group join idempotency: an existing active member remains active with the stored role across repeated joins; existing pending private-group requests remain pending; banned members remain banned and receive the existing generic 403; first-time private-group joins remain pending; and public-group joins remain active. The shared two-site community snapshot includes groups, group memberships, conversations, members, messages, blocks, reports, friendships, activities, notifications, outbox events and moderation actions. Before/after assertions prove retries do not create duplicate notification/outbox or other community side effects and leave both sites at the original fixture state. The unmerged F1.52 candidate adds maintainer-authored live PostgreSQL coverage for friendship acceptance after requester lifecycle changes: an active same-site requester remains acceptable, but a requester disabled after creating a pending request receives the existing generic non-disclosing 404 when the addressee attempts acceptance. The test confirms requester identifiers/profile details are not disclosed and Site A/Site B community snapshots, including the still-pending friendship, remain unchanged after denial. This is maintainer-authored regression coverage, not an exhaustive friendship/group lifecycle review or independent adversarial assessment.

### 17. Community conversations, messages, blocks, reports, moderation and notifications

- Inventory ID: community-conversations-moderation-notifications
- Methods (family-level union): GET, POST, PUT, PATCH, DELETE
- Routes/flows: /api/v1/sites/{siteId}/community/conversations/**; /api/v1/sites/{siteId}/community/blocks/**; /api/v1/sites/{siteId}/community/reports/**; /api/v1/sites/{siteId}/community/notifications/**; /api/v1/sites/{siteId}/community/moderation/**
- Authentication: Authenticated site member; moderation actions require stronger capability.
- Tenant/site context: Workflow helper extracts path site, invokes siteIdFor and binds conversation, recipient, message and report lookup to the same site.
- Capabilities/controls: Site membership, community:moderate
- Data-access boundary: social conversations and members; messages; blocks/friendships; reports/moderation actions; notifications
- Side effects: Message creation/read markers; Report/moderation transitions; Notification fan-out/read state
- Source: packages/community/src/workflows.js (lines 21, 575); apps/api/src/platform-routes.js (lines 791)
- Test references: test/community-workflows.test.js, test/integration/community-workflows.integration.test.js, test/integration/tenant-community-object-isolation.integration.test.js
- Coverage characterization: **targeted-two-site-active-recipient-direct-message-and-friendship-no-side-effects**. Existing A/B cases cover selected conversation/message/block/report/moderation/notification access and side effects. F1.49 adds live PostgreSQL coverage for POST /community/conversations: a Site B-only actor using a Site A-only recipient ID receives the existing non-disclosing 404 before the conversation transaction begins; deep before/after snapshots for both sites cover conversations, members, messages, notifications and the complete shared community-state projection; a same-site Site B create/reuse positive control returns the existing conversation without duplicate rows or notification fan-out. Complete workflow state transitions, other recipient variants, event fan-out outside the direct-create transaction, and independent adversarial/provider/realtime review remain separate. F1.50 adds a live PostgreSQL A/B regression for POST /api/v1/sites/{siteId}/community/friends/{userId}. Site B retains membership rows for invited and disabled users; the route must reject both, and foreign-site recipients, with the existing non-disclosing 404 before any friendship is written. Deep Site A/Site B snapshots prove denied attempts do not modify friendships or other community state. An active same-site recipient remains a positive control and produces one pending friendship. F1.52 adds the requester-lifecycle acceptance case: after an active requester creates a pending friendship, disabling that requester before acceptance yields the existing generic non-disclosing 404 and leaves both site snapshots unchanged. F1.53 closes the friendship-create stale-preflight race. The existing preflight remains for early denial, while the final parameterized INSERT ... SELECT materializes and locks both participant user rows in UUID order, then every same-site membership row in user/role order, and requires both accounts to be active with at least one site membership. Membership existence is checked with EXISTS so multiple role rows cannot multiply the INSERT source rows or cause an ON CONFLICT cardinality error. Deterministic live PostgreSQL regressions revoke either participant's account or membership immediately before insertion, prove concurrent status/membership changes wait on the participant row locks and are observed after commit, retain the blocked-state upsert contract, and compare full Site A/Site B community snapshots. The friendship route implementation is in apps/api/src/platform-routes.js (friendRequest), while conversation workflows remain in packages/community/src/workflows.js. Wider friendship state-machine coverage and independent adversarial/provider/realtime review remain separate. F1.69 / PR #299 merged on 25 November 2026 at merge commit 9d60df85a3c160f54c27b822d72053fe3dd38d4f; issue #298 is CLOSED. Direct-conversation creation revalidates both active accounts and selected-site memberships after the pair advisory-lock wait, under deterministic site -> participant-user -> membership lock ordering, before block checks or conversation/member/notification side effects. Generic non-disclosing 404 behavior and the API/wire contract remain unchanged. Three hosted PostgreSQL race cases cover recipient membership removal, recipient account deactivation and actor membership removal; denied attempts create no conversation or notification and preserve both site snapshots. The final code-bearing candidate passed 195/195 hosted PostgreSQL/Memgraph tests, and exact-main post-merge workflow #1372 passed 7/7 on the F1.69 merge SHA. The shared test lock observer supports exact blocker-PID plus relation/tuple/transaction-ID lock evidence when pg_stat_activity query text is stale; default query-fragment mode remains intact. Fresh-session last-seen throttling avoids redundant writes while stale-session touches remain best-effort. PR #299 had no formal review submission or inline review thread recorded. This remains maintainer-authored regression hardening, not independent tenant-isolation assurance; reviews #14 and #25 remain separate.

### 18. Plugin registry, approvals, security review, activation and invocation

- Inventory ID: plugin-registry-and-lifecycle
- Methods (family-level union): GET, POST
- Routes/flows: /api/v1/plugins; /api/v1/plugins/register; /api/v1/plugins/{pluginId}/{action}
- Authentication: Authenticated session.
- Tenant/site context: Site resolved by siteIdFor; plugin lookup and all mutations bind both site ID and plugin ID.
- Capabilities/controls: plugins:read, plugins:manage
- Data-access boundary: plugin_installs; approval and security-review metadata; artifact/SBOM/provenance/signature metadata; plugin runner boundary
- Side effects: Registration/update; Capability approval; Security review state; Activation/disable/invocation
- Source: apps/api/src/server.js (lines 2744, 2773, 2823, 2827, 2838, 2845); packages/plugins/src/container-runner.js (lines 10); packages/plugins/src/remote-runner.js (lines 13, 51); packages/plugins/src/runner-limits.js (lines 4)
- Test references: test/security-boundaries.test.js, test/security-boundaries.test.js, test/integration/tenant-isolation.integration.test.js, test/integration/tenant-plugin-registry-isolation.integration.test.js, test/remote-runner-security.test.js
- Coverage characterization: **targeted-two-site-lifecycle-registration-and-invocation-admission-revocation**. Live PostgreSQL A/B coverage verifies site-scoped plugin listing, non-disclosing foreign plugin IDs across approve/security-review/activate/disable/invoke, and no mutation or invocation records after denied cross-site actions. Conflicting registration site selectors are rejected before writes. PR #418 / issue #417 transactionally revalidates plugins:manage before registration quota/registry/audit writes. PR #421 / issue #420 transactionally revalidates plugins:manage before lifecycle row locking for approve, security-review, activate and disable. F1.104 / PR #427 / issue #426 closes the invocation admission race: the route revalidates plugins:manage and reads the site-scoped plugin row FOR UPDATE in a short transaction, then commits before sandboxRunner.invoke. Exact-main workflow #47476797604 passed the two-site PostgreSQL barrier with a generic 403, zero runner calls and zero plugin_invocations writes after role revocation; an active reviewed plugin positive control invoked exactly once and persisted one outcome. The transaction commit is the admission boundary; already-admitted invocations are not retroactively cancelled. Hosted candidate and exact-main CI are maintainer automation evidence, not independent review. Actual isolated runner/container adversarial behavior, remote cancellation/fencing and independent review remain external release gates. F1.106 merged in PR #433 at main 71c53ec7c196fc94622671564e3c56bde97f1032: container and remote runners share MAX_OUTPUT_BYTES=1 MiB. The remote runner rejects an oversized Content-Length as an early hint, but enforces the actual streamed byte count before buffering or JSON parsing, including non-2xx responses, and cancels/releases the reader on overflow. Content-Length is not authoritative. This is a response-memory bound, not proof of container isolation, runtime egress restrictions or independent platform assurance.

### 19. Site firewall rules and shared policy cache

- Inventory ID: firewall-rules
- Methods (family-level union): GET, POST, DELETE
- Routes/flows: /api/v1/sites/{siteId}/security/firewall-rules; /api/v1/sites/{siteId}/security/firewall-rules/{ruleId}
- Authentication: Authenticated session.
- Tenant/site context: Path site is resolved through siteIdFor; site-specific rules are capability-guarded. GET deliberately includes global rules where site_id is NULL.
- Capabilities/controls: security:manage
- Data-access boundary: firewall_rules; shared firewall cache; site_security_events
- Side effects: Rule create/delete; Cache invalidation; Security event write
- Source: apps/api/src/platform-routes.js (lines 922)
- Test references: test/tenant-route-capabilities.test.js, test/integration/tenant-isolation.integration.test.js
- Coverage characterization: **targeted**. Capability denial is covered before tenant data access; the hosted two-site role-revocation regression verifies transaction-time revalidation before site/global firewall-rule details are returned. Independent security assessment and deployment firewall-cache review remain separate.

### 20. Cloud connection configuration and provider probes

- Inventory ID: cloud-connections
- Methods (family-level union): GET, POST
- Routes/flows: /api/v1/sites/{siteId}/cloud/connections; /api/v1/sites/{siteId}/cloud/connections/{connectionId}/{test|disable}
- Authentication: Authenticated session.
- Tenant/site context: Site selected by siteIdFor; connection reads, tests, updates and disable operations must bind site ID and connection ID.
- Capabilities/controls: cloud:manage
- Data-access boundary: cloud_connections; secret-manager credential references; object-storage provider adapters
- Side effects: Configuration writes; Read-only provider probe; Connection status/health timestamp update
- Source: apps/api/src/platform-routes.js (lines 1002)
- Test references: test/cloud-connection-audit-atomicity.test.js, test/integration/tenant-cloud-connection-isolation.integration.test.js, test/integration/tenant-isolation.integration.test.js, test/release-hardening.test.js, test/security-boundaries.test.js, test/tenant-route-capabilities.test.js
- Coverage characterization: **targeted**. Hosted PostgreSQL integration now includes the F1.97 two-site revocation barrier: after cloud:manage is revoked while the provider-test request is in flight, the protected provider metadata read waits for the site-first authorization lock and returns 403 without provider I/O, health metadata mutation, or a test audit event; an active-capability positive control performs one provider HEAD and records the successful result. This proves the tested route/query boundary on the hosted PostgreSQL fixture, not real vendor-account IAM or production credentials. Live S3/GCS/Azure service behavior, provider IAM least privilege, egress/SSRF and production secret-manager operation remain unverified.

### 21. Mega-menu configuration

- Inventory ID: mega-menus
- Methods (family-level union): GET, POST, PUT, DELETE
- Routes/flows: /api/v1/sites/{siteId}/mega-menus; /api/v1/sites/{siteId}/mega-menus/{slug}
- Authentication: Authenticated session.
- Tenant/site context: Path site is reconciled with optional header, query and JSON-body selectors through siteIdFor before route-specific authorization. GET requires content:read; create/update/delete require site:manage. Collection reads, versioned updates and deletes are scoped by site_id, with site/slug as the composite navigation key.
- Capabilities/controls: content:read, site:manage
- Data-access boundary: navigation_menus
- Side effects: Create/update/delete versioned navigation configuration; Metadata-only navigation.mega_menu_created, navigation.mega_menu_updated and navigation.mega_menu_deleted identity audit events
- Source: apps/api/src/platform-routes.js (lines 177, 194, 1261, 1317, 1350)
- Test references: test/tenant-route-capabilities.test.js, test/api.test.js, test/integration/tenant-mega-menu-isolation.integration.test.js, test/mega-menu-audit-atomicity.test.js, test/integration/mega-menu-audit-atomicity.integration.test.js
- Coverage characterization: **targeted-two-site-plus-transactional-audit-rollback**. Live PostgreSQL A/B route tests cover scoped listing, create, versioned update and delete with the same slug present in both sites. Foreign-site list/update/delete attempts and conflicting header/query/body selectors are rejected before mutation; snapshots prove both tenants remain unchanged after denial. The merged PR #92 regression races two updates with the same expected version and requires exactly one success, one version conflict, one version increment and a final row matching the winning request; the Site B same-slug row remains unchanged. F1.45 adds metadata-only identity audit events for create/update/delete on the same transaction queryable; unit tests prove callback ordering, fail-closed audit availability, stale-version behavior and rollback/retry for all three actions, while the live PostgreSQL route test injects audit_events trigger failures and proves database rollback plus exactly-one-event retry. Consumer rendering/cache invalidation, every presentation variant and independent adversarial review remain separate gates. F1.45 specifically validates the /mega-menus route family; the separate regular /menus route is tracked independently in the navigation-menus family.

### 22. Site navigation-menu configuration

- Inventory ID: navigation-menus
- Methods (family-level union): GET, POST, PUT, DELETE
- Routes/flows: /api/v1/sites/{siteId}/menus; /api/v1/sites/{siteId}/menus/{slug}
- Authentication: Authenticated session.
- Tenant/site context: The path site is reconciled with optional header, query and JSON-body selectors before route authorization. GET requires content:read; create/update/delete require site:manage. Every read and mutation is scoped by site_id; update uses the existing expected-version condition.
- Capabilities/controls: content:read, site:manage
- Data-access boundary: navigation_menus
- Side effects: Create/update/delete versioned site navigation-menu configuration; Metadata-only navigation.menu_created, navigation.menu_updated and navigation.menu_deleted identity audit events commit on the same transaction queryable as the menu mutation.
- Source: apps/api/src/server.js (lines 2030, 2047, 2083)
- Test references: test/tenant-route-capabilities.test.js, test/integration/navigation-menu-audit-atomicity.integration.test.js, test/integration/tenant-navigation-menu-isolation.integration.test.js
- Coverage characterization: **targeted-two-site-same-slug-crud-plus-audit-no-side-effects**. The route-capability suite verifies site:manage authorization before tenant data access. The F1.46 dedicated PostgreSQL integration injects audit_events trigger failures for create, update and delete, verifies the menu mutation and audit row roll back together, then verifies safe retry commits exactly one metadata-only correlated event; stale updates preserve 409 without audit and missing deletes preserve 404 without audit. The F1.47 two-site PostgreSQL regression uses identical slugs in Site A and Site B, an A-only actor, non-disclosing cross-site list/update/delete denials, menu and navigation-audit snapshots proving denied requests have no side effects, and positive Site A CRUD while preserving Site B state. Selector conflicts remain covered by tenant-isolation.integration.test.js. Cache/rendering behavior, broader role combinations and independent adversarial review remain separate gates.

### 23. Stripe billing webhook

- Inventory ID: stripe-webhook
- Methods (family-level union): POST
- Routes/flows: /api/v1/billing/stripe/webhook
- Authentication: Provider-signature authenticated; no browser/session principal.
- Tenant/site context: Tenant identity is bound through validated order/subscription metadata and database predicates, not a client-supplied site selector.
- Capabilities/controls: Valid timestamped Stripe signature, Event ID idempotency, Order or membership metadata binding
- Data-access boundary: billing_webhook_events; orders; stock reservations; paid_memberships
- Side effects: Payment/order transitions; Reservation commit/release; Subscription reconciliation
- Source: apps/api/src/server.js (lines 1404, 1410); packages/billing/src/membership-webhooks.js (lines 153, 643)
- Test references: test/billing-webhook-tenant.test.js, test/integration/stripe-membership-webhook-tenant-isolation.integration.test.js
- Coverage characterization: **targeted-two-site-postgresql-provider-binding-with-same-site-positive-control**. Signed subscription-webhook integration now runs the production API route, HMAC signature validation, real PostgreSQL tenant predicates and durable billing_webhook_events receipts. A Site-B-scoped signed event cannot resolve the same provider subscription stored only under Site A: it fails closed with HTTP 503, persists a failed receipt, performs no Stripe provider read, and leaves both sites' membership rows unchanged. A valid Site B event is the positive control: exactly one canonical provider-state GET through an injected test transport updates only the matching Site B row. Existing provider-double cases continue to cover signature, metadata conflicts, idempotency and no-side-effect behavior. The transport is stubbed; this is not live Stripe account/webhook delivery, production lifecycle acceptance, exhaustive route/data-flow coverage, independent tenant review or formal gate acceptance. Issue #14 remains OPEN / MISSING_EVIDENCE.

### 24. Presence HTTP, SSE, realtime events and WebSocket

- Inventory ID: presence-and-realtime
- Methods (family-level union): GET, POST
- Routes/flows: /api/v1/sites/{siteId}/presence; /api/v1/sites/{siteId}/presence/heartbeat; /api/v1/sites/{siteId}/realtime/events; /api/v1/sites/{siteId}/realtime/ws (upgrade)
- Authentication: Authenticated persistent session; WebSocket additionally enforces same-origin and reauthorizes commands.
- Tenant/site context: Presence HTTP, SSE and WebSocket upgrade routes reconcile the path site against x-virgoscorpio-hub-site-id and siteId query selectors before realtime capability authorization. Heartbeat JSON bodies also reconcile an optional siteId after bounded parsing and before presence operations. The generic membership precheck is disabled so the existing requireRealtimeCapability control remains the authorization gate. Per-command/document authorization, active-session and distributed Redis scope checks remain separate.
- Capabilities/controls: Realtime capability policy, content:edit/content:edit:own for document collaboration
- Data-access boundary: presence leases; SSE/WebSocket subscriptions; Redis channels/keys; connection quotas; document operations
- Side effects: Presence lease create/renew/release; Stream fan-out; Authorization invalidation; Quota lease acquire/release
- Source: apps/api/src/server.js (lines 1657, 1661, 1663, 3014); packages/realtime/src/redis-presence.js (lines 64, 65, 66, 68, 78, 81, 111, 113, 124, 128, 138, 141, 146, 183, 185, 201, 212, 216, 217); packages/realtime/src/websocket-gateway.js (lines 107, 306, 747); packages/realtime/src/event-hub.js (lines 16, 22, 71, 166); packages/realtime/src/sse-gateway.js (lines 52, 63, 163, 169); packages/realtime/src/subscription-state.js (lines 5)
- Test references: test/realtime-tenant-isolation.test.js, test/realtime-websocket.test.js, test/redis-realtime.test.js, test/integration/redis-presence.integration.test.js, test/e2e/collaboration-postgres-multinode.spec.js, test/integration/tenant-websocket-reconcile-session-expiry.integration.test.js, test/realtime.test.js
- Coverage characterization: **targeted-tenant-selector-and-cross-node-redis-pubsub-resubscription-hosted-validated**. Realtime tenant-isolation tests exercise conflicting header/query selectors for presence, SSE and WebSocket upgrades plus heartbeat body mismatch. Tests assert rejected upgrades create no subscriptions and rejected heartbeat mismatch leaves the existing presence lease unchanged. F1.26 merged in PR #131 at main 0748f56e01421d13121ec08f7bc036579e5406835. Exact PR-head #580/#581 and exact-main #582 all executed the real Redis 7.4 stop/restore scenario: both API bridges re-subscribed, a newly published site-scoped authorization invalidation reached the remote API node exactly once, only the revoked Site A socket closed before the test-only heartbeat, and Site B remained usable. Each hosted live DB/graph suite passed 92/92 with zero failures/skips; collaboration Playwright passed 4/4. The test proves a new event after reconnection, not replay/durable delivery of messages missed during outage. PostgreSQL remains authoritative and command/heartbeat reauthorization fallbacks remain required. PR #131 has no formal review submission; evidence is maintainer/automation only. Production Redis ACL/failover, independent deployment review and production distributed quota assessment remain open. F1.103 separately addresses natural auth-session expiry during WebSocket collaboration reconciliation. The corrected pre-fix PostgreSQL barrier on clean mainline test head 6c24131b57ac0007fe5ac4e7d512ed6073038beb (#47255316197) reproduced replay after expiry of the actual persisted session; the earlier invalid-session fixture #47237227447 is withdrawn. PR #412 merged at main dfda97f5f910d21fcd481654f398613638d5cb7a. Exact PR-head post-fix regression passed 1/1 with zero skips on push #47267468950 and PR-context #47267475131; exact-main workflow #47269599592 passed the hosted PostgreSQL/Memgraph suite and canonical evidence consolidation on runtime merge SHA dfda97f5f910d21fcd481654f398613638d5cb7a; docs merge PR #413 at f1be983408456d4df82738ba09a9656ff31a8b0b also passed exact-main workflow #47272616534 7/7 with signed attestations and consolidated evidence. F1.105 merged in PR #430 at main 0d106fa16f06d6d618060d21d451a0eb0a284c61: authorization invalidation discards pending async-queue events, and synchronous subscription-liveness checks guard SSE/WebSocket writes immediately before delivery, including already-dequeued events. Regression tests cover principal/session invalidation, denied reauthorization, natural session expiry, WebSocket join race and SSE dequeue-before-revocation. This is realtime delivery/queue lifecycle protection; slow-consumer queue bounds remain distinct and this does not establish broad tenant-isolation assurance.

### 25. PostgreSQL outbox, delivery and worker execution

- Inventory ID: postgres-outbox-and-workers
- Methods (family-level union): WORKER
- Routes/flows: Non-HTTP processing flow.
- Authentication: System worker; not an end-user HTTP route.
- Tenant/site context: Canonical event envelope carries schema version, site scope/classification, actor/resource identity and correlation; consumers validate subscription/scope before delivery.
- Capabilities/controls: Worker identity and registered consumer subscription, Site-private/public/internal envelope classification
- Data-access boundary: outbox_events; outbox_deliveries; worker leases; consumer subscriptions
- Side effects: At-least-once delivery; Retry/dead-letter/replay; Projection and notification consumers
- Source: packages/db/src/outbox-worker.js (lines 7); apps/worker/src/outbox-worker.js (lines 62)
- Test references: test/outbox-contract.test.js, test/outbox-delivery.test.js, test/graph-projection-worker.test.js, test/integration/postgres.integration.test.js
- Coverage characterization: **targeted-integration**. Envelope validation and retry/replay behavior have tests; hostile event injection, tenant teardown, all consumers and replay against a live multi-site dataset need independent review.

### 26. Memgraph projection and graph rebuild

- Inventory ID: graph-projection-and-rebuild
- Methods (family-level union): WORKER, CLI
- Routes/flows: Non-HTTP processing flow.
- Authentication: System worker/rebuild operator.
- Tenant/site context: The PostgreSQL outbox envelope is the canonical tenant and aggregate identity. Graph projection validates event/resource family and rejects payload site/resource identity mismatches before Memgraph writes. Rebuilds create the same validated v1 envelope from canonical snapshot rows; content business version remains distinct from aggregate projection version.
- Capabilities/controls: Worker/maintenance authorization and deployment controls
- Data-access boundary: Memgraph nodes and relationships; PostgreSQL source/outbox rows; projection version/tombstone state
- Side effects: Graph projection writes/deletes; Full or scoped rebuild
- Source: packages/graph/src/memgraph-store.js (lines 19, 26); packages/graph/src/rebuild-projection.js (lines 5, 7, 8, 193, 224, 255); packages/realtime/src/event-contract.js (lines 68, 256)
- Test references: test/memgraph-projector.test.js, test/graph.test.js, test/graph-rebuild.test.js, test/graph-projection-worker.test.js, test/integration/memgraph.integration.test.js
- Coverage characterization: **targeted-integration**. Unit tests reject event-type, resource-type, site-scope and aggregate-ID mismatches before Cypher writes; equivalent UUID casing normalizes to the validated envelope. Content, taxonomy and relationship families are exercised, and rebuild tests prove canonical PostgreSQL rows are converted to validated v1 envelopes while preserving content business-version versus projection-version semantics. Local live Memgraph integration was not run when service configuration is absent. Broader assessor work remains for forged/invalid producer envelopes, partition collisions, stale aggregate/replay behavior beyond selected cases, site deletion cleanup and independent tenant-boundary assurance.

### 27. Redis presence and cross-instance realtime relay

- Inventory ID: redis-realtime-relay
- Methods (family-level union): SERVICE
- Routes/flows: Non-HTTP processing flow.
- Authentication: Service-to-service adapter used by authenticated API streams.
- Tenant/site context: Channel/key naming and payload validation carry site scope; no user-provided raw channel or record data should be trusted.
- Capabilities/controls: Redis service credentials and adapter configuration
- Data-access boundary: Redis presence leases/indexes; Pub/Sub channels; site-scoped invalidation envelopes
- Side effects: Cross-instance notification/fan-out; Lease expiry and invalidation
- Source: packages/realtime/src/redis-realtime.js (lines 32, 33, 36, 39, 43, 57, 62, 63, 84, 104, 105, 115, 248, 249, 251, 252, 269, 274, 299, 310, 342, 343, 349, 364, 394, 397, 416, 430, 437, 452, 460, 480, 501, 513, 537, 541, 560); packages/realtime/src/redis-presence.js (lines 64, 65, 66, 68, 78, 81, 111, 113, 124, 128, 138, 141, 146, 183, 185, 201, 212, 216, 217)
- Test references: test/redis-realtime.test.js, test/realtime-tenant-isolation.test.js, test/integration/redis-presence.integration.test.js, test/e2e/collaboration-postgres-multinode.spec.js
- Coverage characterization: **targeted-cross-instance-pubsub-reconnect-and-resubscription-hosted-main-validated**. Unit and integration tests cover selected site-scoped channels, envelope validation, authorization invalidation and Redis outage fallback. F1.26 merged via PR #131 at main 0748f56e01421d13121ec08f7b320fd7621499f4. Exact PR-head workflows #580/#581 and exact-main workflow #582 executed the real Redis 7.4 stop/restore scenario: both API bridges re-subscribed, a new site-scoped authorization invalidation reached the remote API node exactly once, the revoked Site A socket closed, and Site B remained usable. Each hosted live PostgreSQL/Memgraph suite passed 92/92 with zero failures/skips; collaboration Playwright passed 4/4. The test proves delivery of a new event after reconnect, not replay or durable delivery of events lost during outage. PostgreSQL command/heartbeat reauthorization remains the fallback. Production Redis ACL, cluster/failover, network partition, durable invalidation and independent operational review remain open. PR #131 has no formal review submission; maintainer/automation evidence only.

### 28. Local library object reconciliation and storage adapters

- Inventory ID: library-object-reconciliation
- Methods (family-level union): CLI
- Routes/flows: CLI: npm run reconcile:library
- Authentication: Local operator/maintenance process; not a public HTTP route.
- Tenant/site context: Database references include local library assets, historical versions and media variants. The reconciler defaults to dry-run, rejects traversal and never follows symlinks.
- Capabilities/controls: Local filesystem and PostgreSQL operator permissions, Explicit --apply required for deletion
- Data-access boundary: library_assets; library_asset_versions; media_variants; local filesystem or configured object-storage adapter
- Side effects: Dry-run reports orphan candidates; --apply deletes only eligible unreferenced local files.
- Source: packages/library/src/reconcile-local-objects.js (lines 35); scripts/reconcile-library-objects.js (lines 18)
- Test references: test/release-hardening.test.js, test/integration/tenant-library-media-isolation.integration.test.js
- Coverage characterization: **targeted-local-filesystem**. Local dry-run/traversal behavior is tested. Remote object storage, provider-side orphans, retention, concurrent reference creation and restore lifecycle are not covered by this reconciler test.

## 4. Mandatory independent-review work

1. Independently enumerate the deployed HTTP routes, methods, middleware, reverse-proxy rewrites, public assets, worker entry points and operational/admin paths. Compare that enumeration with this curated catalog and add omitted surfaces to the review report.
2. For each route/method, record authentication/session source, actor memberships/roles, all site selectors, tenant derivation, route capability and ownership policy, object lookup, SQL predicates/joins, transactions, cache keys, object-storage keys, event envelopes, provider calls and response redaction.
3. Build synthetic site A/site B fixtures with A-only, B-only, multi-site actors with differing capabilities, and privileged actors. Exercise list/read/create/update/delete/history/export/download, same-ID and foreign-ID cases, malformed/conflicting selectors and positive controls.
4. For denied operations, compare database rows, versions, audit, outbox/delivery, graph, cache, notification/realtime state, stored bytes and provider calls before/after. Include async replay, worker retries, reconnect and authorization revocation.
5. Record each test/procedure as pass, fail, not run or not applicable with rationale. Preserve exact environment, sanitized artifacts, limitations and findings privately where exploit detail is sensitive.
6. Populate artifacts/evidence/tenant-isolation-review.json only after an independent reviewer has completed the exact-commit review and accepted all issue #14 criteria. This generated inventory must never be copied into the formal evidence path as a substitute.

## 5. Release disposition

**Issue #14 remains OPEN / NOT PERFORMED.** This inventory is maintainer-prepared navigation and coverage planning only. It does not close the independent tenant/site isolation review, the broader security assessment in issue #25, or any release gate. VirgoScorpio Hub remains **NO-GO / NOT_PRODUCTION_CERTIFIED**.

No reviewer approval, risk acceptance, production readiness, release, publication, or deployment is inferred by this document.
