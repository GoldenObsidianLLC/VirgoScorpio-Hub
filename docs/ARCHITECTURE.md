# Architecture and Data Flow

> This is a high-level architectural map based on the current repository layout and its tested code paths. It is not a production deployment blueprint or a guarantee that all integrations are configured in a particular environment.

## Release scope and enablement

This document maps architectural code seams; it does not establish which feature flags, provider credentials, or services are enabled in a particular deployment. For the 0.6.2 developer-preview default posture and capability boundaries, use [the reconciled release-scope matrix](RELEASE-SCOPE.md), [the platform feature overview](PLATFORM-FEATURES.md), and [the feature coverage matrix](FEATURE-PARITY.md). Provider adapters and route handlers do not imply enabled-by-default behavior or live-provider acceptance. PostgreSQL remains the authoritative transactional store; Memgraph is an optional derived projection. The preview sample defaults to local storage and mock-only AI, with email, SAML, realtime, Memgraph and plugin execution disabled and OIDC/Stripe/ClamAV credentials absent.

## Architectural shape

```mermaid
flowchart TB
  USER[Browser / API client / integration] --> API[apps/api]
  ADMIN[Admin surface] --> API
  MCP[apps/mcp] --> SERVICES[Shared packages]
  API --> SERVICES
  WORKER[apps/worker] --> SERVICES
  RUNNER[apps/plugin-runner] --> PLUGINS[Plugin validation and execution boundaries]
  SERVICES --> PG[(PostgreSQL: transactional records / outbox)]
  SERVICES --> MG[(Memgraph: graph projection)]
  SERVICES --> PROVIDERS[Optional providers: AI / billing / email / cloud storage]
  SERVICES --> CONTROLS[Validation / authentication / rate limits / scanning / observability]
```

Arrows describe conceptual dependencies, not necessarily synchronous calls or a required deployment topology. The worker, MCP server, and plugin runner have distinct entry points and should be configured with only the permissions and resources they need.

## Durable password-reset request flow

Public reset requests pass the per-IP limiter and are durably inserted into password_reset_requests before the route returns its generic 202 response. A PostgreSQL transaction-scoped advisory lock serializes global pending-capacity and 120-second target-cooldown checks across API replicas. The shared mail worker claims due rows with the existing SKIP LOCKED pattern, applies bounded retry/backoff, and reclaims five-minute abandoned claims. Identity-token issuance, mail-outbox insertion and queue completion share one transaction. The identity_action_tokens table stores only SHA-256 token digests; the raw reset URL is retained in mail_outbox.payload while pending or retrying so the provider can deliver it, then cleared after successful delivery, expiry or terminal failure. Logs never contain reset URLs or target addresses. Completed/failed rows scrub target addresses after the cooldown and are pruned after 24 hours. The explicit developer-token shortcut is non-production only. This queue is a reliability boundary, not proof of provider delivery or production readiness.


### Security analysis

See the [F1.74 password-reset queue threat model](security/F1.74-PASSWORD-RESET-QUEUE-THREAT-MODEL.md) for assets, trust boundaries, attack scenarios, mitigations, and residual risk. It is an implementation design note, not independent security assurance; production assessments #14 and #25 remain separate gates.

## Applications

| Path | Responsibility to investigate |
|---|---|
| `apps/api/` | HTTP/API routes and composition of platform services. |
| `apps/admin/` | Administration interface and static assets. |
| `apps/mcp/` | MCP integration surface. |
| `apps/plugin-runner/` | Plugin-runner entry point; isolation guarantees must be evaluated for the actual runtime. |
| `apps/worker/` | Background tasks including outbox, scheduling, and mail-related workers. |

Use the source tree and tests as the source of truth; responsibilities can evolve between versions.

## Rendering boundary

The renderer boundary uses EnginEx 7.0.0 through `packages/render`. Its safe restricted grammar and generated renderer remain available; arbitrary JavaScript `<?njs ?>` templates and the `engine-legacy.js` compatibility adapter were removed. Calls to legacy opt-in APIs fail closed; templates must use restricted expressions and narrowly allow-listed helpers.

## API authentication seam

The API composition module keeps responsibility for request lifecycle, identity lookup, session authentication, and the security checks that must run before a route is invoked. Browser authentication route handling is grouped in `apps/api/src/auth-routes.js`: its public handler covers login, MFA verification, password recovery, bootstrap, invitation acceptance, and SAML/OIDC callbacks; its authenticated handler covers account/session and MFA management routes. It receives explicit dependencies (identity, SSO adapters, bounded body readers, rate limiting, response/error helpers) and returns whether it handled the route.

Cookie protocol details live in `apps/api/src/auth-cookies.js`. This module parses cookie headers, validates/serializes the small set of opaque browser auth tokens, and compares the CSRF double-submit pair in constant time. It does not authenticate a session: the API must still look up and validate the server-side token digest. The API server retains the ordering invariant: cookie authentication and same-origin/CSRF checks happen before authenticated auth handlers run. Keep these responsibilities separate when adding routes.

The authentication package composes identity and credential workflows in `packages/auth/src/service.js` while the session persistence/lifecycle seam lives in `packages/auth/src/session-service.js`. The session service receives an explicit pool, clock/TTL settings, token-digest and safe-user functions, and the authorization-invalidation callback. It owns token/CSRF digest persistence, session authentication and membership aggregation, idle/expiry checks, activity touches, CSRF verification, session listing, logout, and revocation. Password, MFA, invitation, federated identity, and site-membership workflows remain in the identity service because their database and authorization transactions cross these concerns. The identity service keeps the same public method surface; `createSession` remains an internal composition operation rather than a new public identity API.

## API route-family seams

The API composition module keeps ownership of request parsing, authentication, site resolution, authorization dispatch, observability, and centralized error handling. Route-family modules receive explicit request-scoped dependencies and return whether they handled the route; they do not independently authenticate a principal or infer a site outside the supplied site-policy function.

- `apps/api/src/auth-routes.js` owns public and authenticated browser-auth route handling; `apps/api/src/auth-cookies.js` owns cookie protocol parsing and serialization.
- `apps/api/src/site-membership-routes.js` owns site member listing/addition/removal and invitation creation. It receives the authenticated actor, the existing `site:manage` capability guard, bounded body reader, identity service, and response helpers; it never performs authentication, chooses a tenant, or writes invitation tokens to audit metadata. `test/site-membership-routes.test.js` covers dispatch, capability-before-persistence ordering, audit content, and invitation secret handling; `test/integration/tenant-membership-administration-isolation.integration.test.js` remains the live cross-site invariant suite.
- `apps/api/src/platform-routes.js` composes the remaining platform-facing route families, including community workflows, firewall, cloud connections, and navigation. It delegates the site-scoped library/media family to `apps/api/src/library-routes.js`.
- Site-managed mega-menu (`/mega-menus`, F1.45) and regular navigation-menu (`/menus`, F1.46) create/update/delete use the shared `withIdentityAuditTransaction()` / `withTransaction(localPool, work)` and `identity.audit(input, { queryable })` seams. Both emit metadata-only navigation audit events on the same transaction queryable as the menu row; audit absence fails closed before transaction acquisition and audit failure rolls back the change. Menu item/presentation content is excluded from audit metadata. The F1.46 API composition route imports the shared helper from `platform-routes.js` rather than introducing a duplicate transaction abstraction. Cloud credential resolution and read-only provider probes stay outside PostgreSQL transactions; health-check persistence preserves a concurrently disabled row.
- `test/mega-menu-audit-atomicity.test.js` and `test/integration/mega-menu-audit-atomicity.integration.test.js` cover the F1.45 mega-menu route transaction, fail-closed behavior, safe audit metadata, and rollback/retry alongside two-site isolation and expected-version concurrency. `test/integration/navigation-menu-audit-atomicity.integration.test.js` covers F1.46 regular `/menus` create/update/delete trigger-injected rollback/retry, missing-audit fail-closed behavior, stale-version 409 and missing-delete 404 no-event behavior. The F1.46 live PostgreSQL suite is pending exact-candidate CI; the local Windows/Docker host TCP path did not provide a usable PostgreSQL connection, so no local live-pass is claimed.
- `apps/api/src/commerce-routes.js` owns product, order, refund, checkout, and membership routes. Its interface accepts the authenticated actor, `siteIdFor`, `requireCapability`, bounded body reader, response/error helpers, PostgreSQL pool, environment, and identity audit dependency. Queries remain site-scoped, and existing transaction, inventory, idempotency, and Stripe flows remain in their established code paths. F1.41 keeps the Stripe refund request outside PostgreSQL, then persists the provider refund binding/status, any full-order transition, and the metadata-only `commerce.refund_requested` audit on the same checked-out transaction queryable before COMMIT. If that audit fails, the local transaction rolls back while the durable reservation remains retryable; retry reuses the refund-specific Stripe idempotency key to reconcile the provider result. The dedicated PostgreSQL failure-injection regression stubs Stripe, so it proves local transaction/recovery behavior rather than live provider acceptance.
- `apps/api/src/library-routes.js` owns site-scoped library/media HTTP handling: asset list/upload, metadata and optimistic-version operations, version history, private downloads, and optional media optimization. It receives the authenticated actor, site/capability guards, bounded body reader, response/error helpers, PostgreSQL availability, library store, identity audit dependency, and configured body/optimizer limits. It does not authenticate users or infer site scope. Private download headers, audit minimization, and route behavior are covered by `test/library-routes.test.js`; tenant object isolation remains covered by `test/integration/tenant-library-media-isolation.integration.test.js`.
- `apps/api/src/content-type-routes.js` owns Git/admin custom content-type registry resolution and site-scoped record list/create/detail handling. Git-managed definitions are cached for the API process lifetime and remain authoritative over conflicting admin definitions. Admin definition writes use the shared `withTransaction` helper and a site/slug advisory transaction lock to increment the version and atomically deactivate/replace the prior definition. The API composition layer still authenticates, resolves site scope and supplies `site:manage`, `content:create`, and the shared content-read scope callback also used by legacy page/revision reads. This module validates bounded bodies/field values, applies the supplied policy before registry or record reads, passes the actor ID to `listContent` for own-only filtering, and uses the store's `getByIdForOwner` query for own-only detail reads. `test/content-type-routes.test.js` covers definition precedence, transactional versioning/rollback, validation and side-effect order; `test/api.test.js` exercises the composition path.
- `apps/api/src/request-validation.js` provides bounded JSON-object validation with UTF-8 byte limits and fail-closed serialization handling. UUID validation reuses `packages/domain/src/identifiers.js` rather than introducing another route-local regular expression.

Keep authentication, site-scope checks, and capability checks in their established order. A route-family module must not widen its own authority or bypass the supplied policy functions. The extraction is an internal refactor; it does not change the HTTP route contract or introduce a database migration.

## API AI task route seam

The authenticated read-side AI task endpoints (`GET /api/v1/ai/status`, `GET /api/v1/ai/tasks`, and `GET /api/v1/ai/tasks/:id`) are composed by `apps/api/src/ai-task-routes.js`. Its small injected interface provides the task store, provider information, a site-capability callback, and central response/error helpers. The API server authenticates requests before dispatch, resolves the selected site, and enforces `ai:use`; this module does not authenticate principals or infer tenant scope. Pagination cursors bind the site, actor, status, task type, creation time, and task ID so cursors cannot be replayed across principals, sites, or filter sets.

AI provider generation, saved-page context assembly, site AI policy changes, and queue enqueue/worker composition remain in the API composition module. Extract those workflows separately only after their authorization, policy, cancellation, provider, and persistence contracts have a clear seam.

## Shared packages

The `packages/` tree separates platform concerns into modules such as AI provider adapters, authentication, billing, commerce, community workflows, persistence, domain schemas, graph projection, library/media storage, notifications, observability, plugins, rendering, security, and widgets. A package's presence is not proof of a deployed integration or an operational service-level objective.

## Contributor map: where to change code

Use this map to find representative source files and tests for a focused contribution. It is not an exhaustive inventory. Check the current code and test imports before making changes.

| Contributor interest | Starting point | Related tests |
|---|---|---|
| API composition and request lifecycle | [`apps/api/src/server.js`](../apps/api/src/server.js), [`platform-routes.js`](../apps/api/src/platform-routes.js) | [`test/api.test.js`](../test/api.test.js), [`test/tenant-route-capabilities.test.js`](../test/tenant-route-capabilities.test.js) |
| Commerce and membership HTTP routes | [`apps/api/src/commerce-routes.js`](../apps/api/src/commerce-routes.js), [`request-validation.js`](../apps/api/src/request-validation.js) | [`test/commerce-routes.test.js`](../test/commerce-routes.test.js), [`test/request-validation.test.js`](../test/request-validation.test.js), [`test/checkout-idempotency.test.js`](../test/checkout-idempotency.test.js), [`test/checkout-reconciliation.test.js`](../test/checkout-reconciliation.test.js), [`test/stripe-refunds.test.js`](../test/stripe-refunds.test.js), [`test/integration/stripe-refund-audit-atomicity.integration.test.js`](../test/integration/stripe-refund-audit-atomicity.integration.test.js) |
| Library and media HTTP routes | [`apps/api/src/library-routes.js`](../apps/api/src/library-routes.js), [`packages/library/src/file-store.js`](../packages/library/src/file-store.js) | [`test/library-routes.test.js`](../test/library-routes.test.js), [`test/integration/tenant-library-media-isolation.integration.test.js`](../test/integration/tenant-library-media-isolation.integration.test.js) |
| AI task status and history routes | [`apps/api/src/ai-task-routes.js`](../apps/api/src/ai-task-routes.js) | [`test/ai-task-routes.test.js`](../test/ai-task-routes.test.js), [`test/api.test.js`](../test/api.test.js) |
| Browser authentication routes and cookie protocol | [`apps/api/src/auth-routes.js`](../apps/api/src/auth-routes.js), [`apps/api/src/auth-cookies.js`](../apps/api/src/auth-cookies.js) | [`test/api.test.js`](../test/api.test.js), [`test/auth-cookies.test.js`](../test/auth-cookies.test.js) |
| Site membership administration and invitations | [`apps/api/src/site-membership-routes.js`](../apps/api/src/site-membership-routes.js) | [`test/site-membership-routes.test.js`](../test/site-membership-routes.test.js), [`test/integration/tenant-membership-administration-isolation.integration.test.js`](../test/integration/tenant-membership-administration-isolation.integration.test.js) |
| Custom content-type registry and records | [`apps/api/src/content-type-routes.js`](../apps/api/src/content-type-routes.js), [`packages/domain/src/content-types.js`](../packages/domain/src/content-types.js), [`packages/db/src/transaction.js`](../packages/db/src/transaction.js) | [`test/content-type-routes.test.js`](../test/content-type-routes.test.js), [`test/api.test.js`](../test/api.test.js), [`test/content-owner-store.test.js`](../test/content-owner-store.test.js) |
| Admin UI and editor | [`apps/admin/`](../apps/admin/) | [`test/e2e/editor.spec.js`](../test/e2e/editor.spec.js), [`test/e2e/accessibility.spec.js`](../test/e2e/accessibility.spec.js) |
| Authentication, identity and session persistence | [`packages/auth/src/service.js`](../packages/auth/src/service.js), [`packages/auth/src/session-service.js`](../packages/auth/src/session-service.js) | [`test/auth-security.test.js`](../test/auth-security.test.js), [`test/session-service.test.js`](../test/session-service.test.js), [`test/security-boundaries.test.js`](../test/security-boundaries.test.js) |
| Checkout and billing | [`apps/api/src/commerce-routes.js`](../apps/api/src/commerce-routes.js), [`packages/billing/src/`](../packages/billing/src/) | [`test/commerce-routes.test.js`](../test/commerce-routes.test.js), [`test/checkout-idempotency.test.js`](../test/checkout-idempotency.test.js), [`test/checkout-reconciliation.test.js`](../test/checkout-reconciliation.test.js), [`test/stripe-refunds.test.js`](../test/stripe-refunds.test.js), [`test/integration/stripe-refund-audit-atomicity.integration.test.js`](../test/integration/stripe-refund-audit-atomicity.integration.test.js) |
| Inventory and stock reservations | [`packages/commerce/src/`](../packages/commerce/src/) | [`test/stock-reservations.test.js`](../test/stock-reservations.test.js), [`test/integration/commerce-reservations.integration.test.js`](../test/integration/commerce-reservations.integration.test.js) |
| Community workflows | [`packages/community/src/`](../packages/community/src/) | [`test/community-workflows.test.js`](../test/community-workflows.test.js), [`test/integration/community-workflows.integration.test.js`](../test/integration/community-workflows.integration.test.js) |
| PostgreSQL and outbox | [`packages/db/src/`](../packages/db/src/), [`apps/worker/`](../apps/worker/) | [`test/integration/postgres.integration.test.js`](../test/integration/postgres.integration.test.js) |
| Memgraph projections | [`packages/graph/src/`](../packages/graph/src/) | [`test/graph.test.js`](../test/graph.test.js), [`test/integration/memgraph.integration.test.js`](../test/integration/memgraph.integration.test.js) |
| AI providers | [`packages/ai/src/`](../packages/ai/src/) | [`test/ai.test.js`](../test/ai.test.js), [`test/providers.test.js`](../test/providers.test.js) |
| Plugin validation and security | [`packages/plugins/src/`](../packages/plugins/src/) | [`test/domain-plugins-media.test.js`](../test/domain-plugins-media.test.js), [`test/security-boundaries.test.js`](../test/security-boundaries.test.js) |

### Plugin-runner response bounds

Both packages/plugins/src/container-runner.js and packages/plugins/src/remote-runner.js use the canonical MAX_OUTPUT_BYTES constant from [packages/plugins/src/runner-limits.js](../packages/plugins/src/runner-limits.js) (1 MiB). The remote adapter streams response bytes and checks the cumulative actual byte count before buffering or JSON parsing; Content-Length is an early-rejection hint only. The same ceiling applies to successful and non-2xx responses, and overflow cancels/releases the response reader with ERR_VIRGOSCORPIO_HUB_PLUGIN_OUTPUT_LIMIT. Focused coverage lives in [test/remote-runner-security.test.js](../test/remote-runner-security.test.js) and [test/container-runner-security.test.js](../test/container-runner-security.test.js).

This is a response-resource bound, not proof of container isolation, runtime egress restrictions, or independent platform assurance. It does not change F1.104's short authorization-admission transaction and does not retroactively cancel an invocation admitted before a later revocation.

### How to validate a change

Run a focused unit test first, then the repository checks:

```powershell
node --test test/auth-security.test.js
npm run check
```

Choose additional suites based on the affected area:

- Browser changes: run the Playwright end-to-end tests.
- Database changes: run live integration tests against isolated PostgreSQL and Memgraph test resources.
- Provider changes: distinguish mocked unit tests from separate live-provider verification.

The application entry points for MCP and the plugin runner are listed above in **Applications**. This table does not imply that every entry point has a dedicated test.

For setup and validation requirements, see [Contributing](../CONTRIBUTING.md), [Development setup](DEVELOPMENT.md), and [Testing and validation](TESTING.md).

The test links identify representative coverage, not full feature completeness or production certification.

## Mutation and audit consistency

For a mutation whose durable audit event is part of the same business invariant, write the state change, workflow/outbox rows and correlated audit event using the same PostgreSQL transaction queryable. Reuse the existing transaction boundary and call `identity.audit(input, { queryable })` before COMMIT; preserve the pool-backed default for callers that are not participating in that transaction. Do not commit the mutation and then issue a second, independent audit insert from the API route: a failure in that second write can return an error after state has already changed.

F1.28–F1.35 apply this pattern to membership, site creation, design-system, taxonomy, relationships, site AI-policy, editorial workflow and plugin registry lifecycle operations. F1.34 covers submit-review, approve, reject, publish, schedule, archive and unpublish in the content transition transaction. F1.35 adds plugin registration/upsert and approve, security-review, activate and disable, with the site-scoped plugin row locked FOR UPDATE during lifecycle validation. External plugin runner I/O must remain outside transaction scope. F1.104 / issue [#426](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/426) is merged in [PR #427](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/427) at main fc571f59d96c4e5435015bf23e2419a6e358c614. The invoke route revalidates plugins:manage and locks the site-scoped plugin row FOR UPDATE in a short admission transaction, then commits before runner I/O. The hosted PostgreSQL barrier proves revocation yields generic 403, zero runner calls and zero invocation writes, with one successful active-plugin positive control. The transaction commit is the admission boundary: an invocation admitted before a later revocation or disable is not retroactively cancelled; stronger remote cancellation/fencing requires separate design and evidence. Exact-main workflow #47476797604 passed 7/7, including the hosted integration suite and signed supply-chain attestation. Issue #426 is closed. This is maintainer implementation and automation evidence, not independent security review. F1.35 merged through PR #157 at main 233f8e9cf61f391cb46d269c2dd3f87ff75d1023; exact-main workflow #655 passed all seven jobs, including live PostgreSQL/Memgraph, CodeQL and signed mainline attestations. A later, separately scoped candidate in [PR #418 / issue #417](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/418) revalidates `plugins:manage` inside the existing plugin-registration transaction before the per-site quota lock, registry upsert and correlated audit write. It reuses `assertSiteCapabilityInTransaction` and preserves site-first lock ordering. The registration revalidation merged in PR #418 as `1db9d06c0342e0c5305755500fcefd918a881ace` after exact-head push #47411551315 and PR-context #47411565150 passed. The separate lifecycle revocation window was closed by PR #421 / issue #420, merged as `2913b7a019502c6c771f181032be14049caca427` from tested head `7b5152b25be90ed15ab7d864289f353a631979fa`; approve, security-review, activate and disable now revalidate `plugins:manage` inside the existing lifecycle transaction before locking the plugin row. Exact-head workflows #47416814809 and #47416963931 passed required jobs, including the hosted revocation regression with zero skips. These are maintainer implementation and automation evidence, not independent security review. Plugin runner I/O remains outside the authorization/admission transaction; F1.104 performs the capability revalidation and locked plugin snapshot in the short transaction, then commits before invoking the runner. No authorization or row lock spans external runner I/O.

F1.35 is merged through [PR #157](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/157) at main `233f8e9cf61f391cb46d269c2dd3f87ff75d1023`; issue #156 is CLOSED. Plugin registration/upsert and approve, security-review, activate and disable now use the same transaction/audit queryable seam. Lifecycle validation locks the site-scoped row with `SELECT ... FOR UPDATE`; external plugin invocation remains outside the transaction. Exact-head workflows #653/#654 and exact-main workflow #655 passed; mainline run #655 also passed signed lockfile/SBOM attestation and evidence consolidation. This is maintainer/automation evidence, not independent security review.

F1.36 (issue #159 / PR #160) applies this transaction/audit pattern to site-scoped firewall-rule create and delete operations. The rule mutation and corresponding firewall.rule_created / firewall.rule_deleted event use one transaction client; the firewall cache is invalidated only after commit. PR #160 merged at main 460eff191d84fe422ed4ac15260a8fd6d9100d77; issue #159 is CLOSED. Exact-head workflows #659/#660 and exact-main workflow #661 passed, including the live PostgreSQL firewall rollback/retry regression. This is maintainer implementation and automation evidence, not independent security review.

F1.60 (candidate PR #257; overlapping proposals #268/#271/#276 consolidated) extends the shared packages/security/src/firewall.js evaluator rather than introducing a parallel firewall abstraction. Rule creation uses fixed shared quotas and a PostgreSQL advisory transaction lock; refresh results are bounded, database-backed policy validity fails closed, and cache generations prevent invalidated in-flight queries from publishing stale rules. The API continues to own request authentication and site resolution: public slug routes re-evaluate after tenant resolution, and AI route helpers pass through the original HTTP request where available. The built-in control remains application-level policy, not a managed WAF. See the [F1.60 design](superpowers/specs/2026-11-21-f1-60-firewall-policy-cache-hardening-design.md), [implementation plan](superpowers/plans/2026-11-21-f1-60-firewall-policy-cache-hardening.md), [roadmap addendum](roadmap/2026-11-21-F1-60-FIREWALL-POLICY-CACHE-HARDENING.md), and [candidate report](reports/2026-11-21-F1-60-FIREWALL-POLICY-CACHE-HARDENING-CANDIDATE.md). The candidate is unmerged; local verification passed 728 tests (725 pass, 3 conditional skips), while exact-head hosted CI and independent approval remain pending.
Documentation-only PR #158 reconciled the F1.35 mainline status to exact-main SHA 52b47aebfc537b91f21399080d514a406b613e5a; exact-main workflow #658 passed that F1.35 tree. The F1.35 runtime code remains at merge SHA 233f8e9cf61f391cb46d269c2dd3f87ff75d1023.
F1.37 (issue #162 / PR #163) applies the existing transaction/audit queryable pattern to `POST /api/v1/pages/drafts`. The content row, collaboration checkpoint, revision, workflow, outbox and `content.draft_saved` audit now commit through the same `saveDraft` transaction client using optional `onDraftSaved`; audit failure rolls back the entire write set. Existing direct store callers and developer-token requests remain compatible, and `23505` route-conflict mapping is limited to content-row writes. PR #163 merged at main 212df05a2c2af5b222eb6a06a798f2ce5ba6cabc from implementation SHA 058d26605b4984ed7455b5ebd4f70e24e8b9b494. Exact-head workflow #666 and exact-main workflow #667 passed; mainline #667 passed 102/102 live PostgreSQL/Memgraph tests with zero skips, including trigger-injected rollback/retry, plus both Node matrices, Playwright 9/9, CodeQL, signed mainline attestations and evidence consolidation. This is maintainer/automation evidence, not independent security review. Issue #162 remains OPEN pending maintainer close-out.

F1.38 (issue [#165](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/165), parent #124; [PR #166](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/166)) is merged at main SHA `4e3efd859b0447ee215d26343314da25d0a867c2`. `createLibraryStore.upload` and `replaceVersion` accept optional `onAssetUploaded({ queryable, result })` and `onVersionReplaced({ queryable, result })` callbacks; the library routes use the exact checked-out client with `identity.audit(event, { queryable })` before COMMIT. Upload compensation covers PostgreSQL connection-acquisition failure after object write. Store/route unit tests cover callback order, rollback, original-error preservation and previous/new object behavior. Exact-head workflow #672 and exact-main workflow #673 passed; the live PostgreSQL/Memgraph suite passed 105/105 with zero skips, including trigger-injected rollback and retry for both actions. The local live runner was BLOCKED because no disposable database was configured; hosted live evidence is the acceptance result. Provider-specific cloud deletion behavior remains outside what PostgreSQL integration can prove. This is maintainer engineering and automation evidence, not independent security approval. See the [F1.38 merge and mainline report](reports/2026-11-16-F1-38-LIBRARY-ASSET-AUDIT-ATOMICITY-REPORT.md). Documentation-only PR #168 advanced main to 529bb43ca11ce06f67a4e8a7cfdb6401f0852c09; exact-main workflow [#676](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43796417545) passed all seven jobs and preserved readiness at 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE, production NO-GO.

F1.39 issue [#167](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/167) is CLOSED after [PR #169](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/169) merged at main SHA d4e1c1ce5e08b4594614448d64ad2738a84355b2 from implementation head 639f0513ddde6ed5b6cce9d5847ec5cda31d8c41. The legacy POST /api/v1/media/uploads route writes media.uploaded inside the local/S3 store-owned withTransaction boundary using the exact queryable passed to identity.audit(event, { queryable }) before COMMIT. Local file and S3 object cleanup is best-effort compensation because PostgreSQL and object storage do not share a distributed transaction; ambiguous provider/COMMIT outcomes still require reconciliation. Exact-main workflow #681 passed all seven jobs, including 106/106 live PostgreSQL/Memgraph tests, Node 22/24 641/641 Hub tests and signed mainline attestations. GitHub records no formal PR review submissions or inline threads; this is maintainer/automation evidence, not independent assessment. Documentation-only PR #170 subsequently advanced current main to `b77505ef34507c8ba84152b47b3ebffb8f1420e7`; exact-main workflow #685 validated that docs-synced source with all seven jobs successful. See the [F1.39 merged implementation report](reports/2026-11-16-F1-39-MEDIA-UPLOAD-AUDIT-ATOMICITY-REPORT.md).

F1.40 issue #171 is implemented and CLOSED through runtime PR #172, merged at runtime SHA fef8c9e19ceac14d965a3ed824250a7abbafc04f from implementation head 4e16213b5b087fa8fc7b4623c1a9732ed4f6ec65. Site-scoped reusable-component POST/PUT/DELETE reuse the existing withTransaction(localPool, work) boundary. Shared auditMutation writes metadata-only create/update/delete events through the same queryable and awaits them before COMMIT. Site predicates, selector/capability checks, validation, optimistic-version semantics and response contracts are preserved; audit SQLSTATE 23505 is not remapped as a component conflict. Exact-head #686/#687 and runtime exact-main #688 passed; current main subsequently advanced through docs-only PR #173 to ac6658e9aeeb5a7fe880450932cafe9a8e518ff9, and exact-main [workflow #693](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43954775588) passed all seven jobs. Live PostgreSQL/Memgraph passed 111/111 with zero skips, including two-site boundary and audit rollback/retry cases. PR #172 and PR #173 have zero formal reviews and zero inline review threads; maintainer/automation evidence, not independent assessment. See the F1.40 merged report.

F1.42 (issue [#178](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/178)) extends this pattern to cloud connection creation, disable and persisted health-check outcomes. The route-local `withCloudConnectionAudit` wrapper awaits the existing identity audit service on the exact transaction queryable before COMMIT. Provider credential resolution and read-only probes remain outside the transaction; the post-probe status/timestamp mutation and `cloud.connection_tested` event commit together. A database-side conditional update preserves `disabled` if a disable races with an in-flight probe. Audit details are allow-listed metadata and exclude configuration, credentials/references, endpoints, bucket/container identifiers and raw provider responses/errors. The provider probe itself cannot be rolled back by PostgreSQL.

No separate transaction helper is introduced. A new operation should first verify whether its store already owns a transaction and extend that boundary rather than create a nested transaction helper. Keep authorization, site predicates, optimistic concurrency, outbox ordering, error mapping and post-commit side effects explicit.

## Persistence and consistency

- **PostgreSQL** is used for relational and transactional workflows, including revision/publication and outbox-related paths.
- **Memgraph** receives graph projection data for relationship-oriented operations. Treat graph state as a projection unless a specific module documents a different source-of-truth contract.
- Outbox and reconciliation workflows are tested for selected retry, idempotency, and concurrency scenarios. A test pass does not replace production load, failure-recovery, and restore exercises.

## Long-lived real-time authorization and delivery

A real-time subscription is both an authorization lease and a bounded delivery queue. Every event-hub adapter used by the WebSocket or SSE gateway must return a subscription with a synchronous `isActive()` method that returns true only while that subscription is registered and authorized for delivery. It must become false immediately when `close()` or authorization invalidation completes. Unknown adapter state fails closed.

Authorization-driven closure (site, principal, session, capability denial or session expiry) discards all events still waiting in the subscription queue. The gateways also check isActive() immediately before sending an event, including after awaited reconciliation or transport backpressure, because an event may already have been handed to an iterator when a concurrent invalidation occurs.

Slow-consumer overflow remains a distinct bounded reconnect condition: the hub may retain its already-accepted bounded frame for iterator-level diagnostics, but inactive gateways never forward that frame after closure. Reconnect uses the canonical REST snapshot/replay path; it does not replay a revoked subscription queue. Do not hold database locks during WebSocket/SSE writes, reconciliation network I/O or provider calls.

The in-process queue policy does not certify distributed invalidation delivery. Production still requires the injected distributed hub, presence and quota adapters, cross-instance invalidation, failover/load tests and independent security review.
F1.105 is implemented on main through [PR #430](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/430). Exact-main workflow #47488947846 passed 7/7 jobs on `0d106fa16f06d6d618060d21d451a0eb0a284c61`. This maintainer-led queue/transport correction does not close independent tenant review #14 or platform security assessment #25.

## External service boundaries

External AI, Stripe, email, object storage, and malware-scanning interfaces may require environment configuration, credentials, SDKs, networking, and provider accounts. Unit tests commonly mock remote calls. A mock-backed test is evidence of local behavior, not proof that the real provider works in production.

Security-sensitive modules should fail closed when required configuration or controls are missing. Do not weaken those checks simply to make a test pass; configure explicit test fixtures or mock the boundary instead.

## F1.75 merged — community mutation authorization and lock ordering (PR #308)

Request-level site resolution and membership checks are preflight controls, not authorization that can be carried across an asynchronous boundary into a later mutation. F1.75 / PR #308 merged transaction-time revalidation of active authorization inside the PostgreSQL message transaction before domain locks or writes. Shared helpers in `packages/community/src/workflows.js` acquire the site row `FOR KEY SHARE`, then lock the active user, site-membership and role rows `FOR SHARE`. Message creation then validates/locks the conversation and conversation-member rows before inserting the message and notification rows. This behavior is in main at `4389d05864b0113e7198bbd86eed23d192ec224c`.

The site-member removal path in `packages/auth/src/service.js` takes the site row `FOR UPDATE` before deleting the membership. That conflicting site lock serializes revocation with the protected message transaction. Under PostgreSQL READ COMMITTED, after the waiting mutation obtains the site lock, its subsequent membership query observes a committed removal and fails closed before the message/notification write. Account and role rows are also protected by shared row locks while the mutation proceeds. The exact-main workflow #45962276960 passed the regression in the live PostgreSQL suite with zero skips.

F1.75 updates community moderation to use the same site-first helper for its `community:moderate` capability, retaining the existing `site:manage` and wildcard overrides. Reuse this helper rather than duplicating authorization SQL or changing lock order. The non-production developer bypass remains a separate explicit path and must not be used as a production authorization mechanism.

This scoped rule covers the protected community message and moderation mutations; it does not claim that every community workflow has been reviewed. New mutations should be traced from route preflight through transaction commit and receive targeted revocation-race tests where authorization can change across an asynchronous boundary. See the F1.75 membership-revocation threat model at `security/F1.75-COMMUNITY-MESSAGE-MEMBERSHIP-REVOCATION-THREAT-MODEL.md`.
## F1.77 merged — community block-write authorization and participant lock ordering (PR #313)

F1.77 extends the site-first, write-boundary authorization pattern to community block create/unblock. Block creation revalidates actor and target active account/site membership in the same PostgreSQL transaction as the social_blocks upsert; unblock revalidates actor membership before deleting. lockActiveSiteParticipants locks the site first, then users and memberships in deterministic UUID order. Direct-conversation creation reuses the helper while retaining its existing advisory pair lock and stronger FOR UPDATE row lock. Exact-main workflow #46050954042 passed the hosted PostgreSQL revocation and reciprocal-lock regressions with zero skips.

These merged increments protect the reviewed community message, report, block, read-marker and profile-write paths, but do not establish that every community workflow is complete. Issue #124 remains open for source-anchored review of the remaining tenant-scoped surfaces; use a hosted PostgreSQL barrier and two-site state snapshots before expanding the shared authorization abstraction.

## F1.78 merged — community read-marker authorization and transaction boundaries (PR #316)

F1.78 closes the confirmed preflight-to-read-marker race in community messaging and notifications. GET conversation messages revalidates active site membership before locking/revalidating the conversation-member row, then advances last_read_at and reads messages inside the same transaction. Conversation-read POST revalidates site and conversation membership and commits participant and related notification read markers atomically. Notification read-all and specific-read writes revalidate active site membership in their write transaction.

The implementation reuses withTransaction, assertActiveSiteMembership and the existing site-first lock order. Hosted PostgreSQL tests cover membership/account revocation, marker rollback, active-member controls and two-site isolation. Exact-main workflow #46066130972 passed the 203/203 live integration suite with zero skips. This is the F1.78 merge baseline; F1.79 exact-main evidence is recorded in the following section.

F1.75–F1.79 cover message creation/moderation, report submission/status, block create/unblock, conversation/message and notification read markers, and community profile writes. Parent issue #124 remains open for broader tenant workflow review; these maintainer-led fixes and CI runs are not independent production security assurance.

## F1.79 merged — community profile-write authorization and transaction boundary (PR #319)

F1.79 closes the community profile preflight-to-write membership race. The PUT /api/v1/sites/:siteId/community/profile handler retains request-time site authorization as preflight, then executes the social_profiles upsert inside withTransaction and calls the shared assertActiveSiteMembership helper on the transaction client before mutation. The helper follows the established site-first lock order, serializing the profile write with membership revocation. Existing profile GET behavior, tenant-denial 403, optimistic-version 409 and response shape are preserved. No duplicate authorization SQL, schema or migration was introduced. Hosted PostgreSQL barriers prove the pre-fix stale write and the fixed denied/no-side-effect behavior, with active-member and two-site controls.

## Trust boundaries to review

1. Browser/client input entering API routes.
2. Authentication/session identity and authorization checks.
3. Tenant or site scoping before database reads and writes.
4. Media/file uploads before public activation or storage.
5. Plugin metadata, artifacts, and execution environments.
6. Outbound calls to external providers and handling of ambiguous responses.
7. Background jobs consuming outbox, retry, or scheduled work.
8. Secrets, logs, SBOM/provenance, deployment configuration, and build artifacts.

See [Security](SECURITY.md) and [Release readiness](RELEASE_READINESS.md) for expected evidence and remaining review areas.
