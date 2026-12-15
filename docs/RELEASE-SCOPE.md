# VirgoScorpio Hub 0.6.2 — Recommended Release Scope

> **Decision status: Reconciled technical recommendation; named release-owner approval is pending.**
>
> **Candidate classification: `EXPANDED_DEVELOPER_PREVIEW_NOT_PRODUCTION_CERTIFIED`.**
>
> **Package version: `0.6.2` (unreleased, private package).**
>
> This document reconciles the current 0.6.2 source manifest, sample environment, package metadata, CI workflow, feature matrix, and mainline evidence. It defines a conservative self-hosted developer-preview boundary. It is not a production release authorization, provider certification, security attestation, service-level commitment, or waiver of any production gate.

## Runtime policy — 13 December 2026

The maintainer has selected a Node.js 26-only application architecture. The supported range is `>=26.0.0 <27.0.0`; `.nvmrc`, the Dev Container, and hosted CI pin Node.js `26.15.0`, with npm `11.19.1` and `engine-strict=true`. API, MCP, worker, and plugin-runner entrypoints fail fast outside the supported major. Vendored EnginEx retains its own independent engine declaration. PR #494 merged this runtime contract and durable membership Checkout attempts to main as `a754a33b862204557bb6e4885703e21a8f151a6f`. Post-merge exact-main workflow #49249867200 passed 7/7 jobs, including Node.js 26.15.0 unit/security/dependency checks, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration, signed lockfile/SBOM attestation, and evidence consolidation. Local Node.js 26.15.0 archive checksum verification, repository verification (246 required paths; 358 JavaScript files), and the full unit/security suite (1,349 passed, 0 failed, 3 platform skips) passed. Exact-source live integration passed 274/274 with zero failures/skips; 23/23 fresh migrations applied and 23/23 skipped on repeat. The canonical readiness artifact #16733627316 records 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE and `readyForProduction=false`; package 0.6.2 remains private/unreleased and production remains NO-GO.

## Current implementation and evidence update — 15 December 2026

Latest finalized evidence checkpoint PR [#501](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/501) merged at `c892c187f2440a077ea0f080c3970f8a2d7b8123`, correcting the PostgreSQL/Memgraph integration count to 275/275 and synchronizing seven Markdown files. PR #502 is a documentation-only follow-up; it does not change runtime, dependency, lockfile, schema, migration, or release evidence. PR #500 previously added the production-assurance handoff documents. PR [#498](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/498) merged at main SHA `28d2d198cd1ef4c345e97e0a585d58fb90542bbd`, completing the audited operator reconciliation workflow for ambiguous membership Checkout attempts. Exact-main workflow [#49351781242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242) passed **7/7 jobs**: 1,386/1,386 Hub tests, 94/94 EnginEx tests, 275/275 live PostgreSQL/Memgraph tests, 24/24 fresh and idempotent migrations, CodeQL, browser/accessibility, internal SAST, signed lockfile/SBOM attestations, and evidence consolidation. Full and production npm audits reported zero vulnerabilities; CycloneDX contains 200 components / 201 dependency records.

The implementation provides tenant-scoped, capability-checked operator diagnostics/actions, trusted Stripe account/mode binding, bounded Checkout Session/event discovery, immutable purchase-snapshot and provider-binding verification, shared webhook reconciliation, and atomic idempotent audit persistence. It refuses unsafe no-session decisions and does not create replacement sessions, directly activate memberships, expose a public polling endpoint, or call live Stripe in CI.

The source-bound dependency/license technical pre-review is documented at `docs/assessors/DEPENDENCY-AND-LICENSE-TECHNICAL-PRE-REVIEW-2026-12-15.md`; it does not constitute qualified human/legal sign-off and issue #23 remains OPEN / PARTIAL. The exact-main readiness artifact [#16790468641](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16790468641) remains `NOT_PRODUCTION_CERTIFIED`; the CI workflow explicitly reports CI evidence PASS and production certification NO. The subsequent documentation-only exact-main workflow [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463) passed 7/7 and its canonical readiness artifact #16922565402 retains the same 8/2/0/14/0 classification. The package remains `0.6.2`, private and unreleased. This implementation merge does not change the developer-preview boundary or authorize a release, publication, deployment, or production use. Independent tenant/site review #14, dependency/license review #23, platform security assessment #25, load/backup/restore qualification #24, and operations/release-owner approval #26 remain open.

### Current source pointer — 14 December 2026

Mainline source SHA: `28d2d198cd1ef4c345e97e0a585d58fb90542bbd` (PR #498). Exact-main CI run #49351781242 passed 7/7. Signed supply-chain attestation artifact: [#16791541496](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16791541496). Live integration artifact: [#16790983363](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16790983363). These are automated evidence records, not production certification.

## 1. Decision summary

Recommend retaining VirgoScorpio Hub 0.6.2 as an **isolated, self-hosted, non-production developer preview**. The candidate includes more implementation than the sample environment enables. Code, migrations, route handlers, provider adapters, configuration records, unit tests, and CI definitions must not be conflated with an enabled-by-default feature or a validated provider.

The preview may be used to evaluate the implemented foundations using synthetic or non-sensitive test data in an isolated environment. Do not represent it as a production-ready multi-tenant service, hosted service, PCI-certified payment system, full WordPress/WooCommerce/BuddyPress/Elementor replacement, independently security-certified platform, or provider-certified integration suite.

The package remains at **0.6.2**. This scope/documentation reconciliation is not a SemVer change and does not authorize a tag, publication, deployment, or production use.

## 2. Candidate and evidence baseline

### Historical latest merged maintainer increment at the original scope baseline — F1.57

Issue [#222](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/222) is closed by [PR #224](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/224), which merged F1.57 at runtime SHA f60d454e80273262c9020940575aae4328fb9149. The community group-create transaction takes a selected-site FOR KEY SHARE lock before creator authorization locks, matching membership removal's site-before-membership order, then locks/revalidates the creator's active account, all selected-site membership rows and associated role capabilities. Capability semantics and atomic group/owner membership persistence remain unchanged. Exact-main workflow #44638362224 validated the runtime merge; documentation-only PR #225 advanced main to 75aeb93ed3db1801f0a0860a33cade90045f4ee6, and exact-main workflow #44643356523 passed 7/7 again with 169/169 live database tests, 18 fresh/idempotent migrations, Node 22/24 matrices, browser 9/9, CodeQL, signed attestation and evidence consolidation. Readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE; production NO-GO. Independent reviews #14/#25 and human dependency/license review #23 remain open. See the [F1.57 implementation report](reports/2026-11-19-F1-57-COMMUNITY-GROUP-CREATE-AUTHORIZATION-RACE-REPORT.md).


The current exact-main readiness matrix, evidence hashes and artifact inventory are maintained in [authoritative release readiness](RELEASE_READINESS.md) and [release evidence](RELEASE-EVIDENCE.md). The scope recommendation below was originally documented against the F1.35 baseline; the historical F1.57 context is retained for scope lineage and must not be read as the current mainline pointer.

### Historical source pointer — 30 November 2026 (PR #362 snapshot)

Current GitHub main at that report snapshot was d2e0ba8fc1574c2da0008b779a4372d7b3d161ef after docs-only PR #362; the latest runtime-bearing baseline was PR #363. That snapshot is retained for its historical evidence lineage.

### Historical source pointer — 12 December 2026 America/Chicago (superseded by current mainline pointer)

The latest verified mainline snapshot is ab79f2480b02b475109a417af0f339304e58d97c after docs-only PR #476; latest runtime-bearing application SHA remains 50c928a896e90d5d7d932a9d526d1f26fe18a39a after PR #475 (KaTeX static-asset filesystem hardening). Exact-main [workflow #48925708729](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48925708729) passed 7/7 jobs, including Node 22/24, PostgreSQL/Memgraph, browser/accessibility, CodeQL, lockfile/SBOM attestation and evidence consolidation. The canonical readiness artifact finalized by that run records **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN** and `readyForProduction=false`. The formal PostgreSQL/Memgraph gate passed 273/273 with zero failures/skips and 22/22 fresh plus 22/22 idempotent migrations.

This remains a technical scope recommendation, not an adopted release-owner decision. The named-owner and explicit release-approval criteria in issue #13 remain unchecked. Package `0.6.2` remains private/unreleased. Independent tenant/platform reviews #14/#25, qualified dependency/license review #23, load/backup/restore qualification #24 and operational/release approval #26 remain separate open gates. Production remains **NOT_PRODUCTION_CERTIFIED / NO-GO**. The original source pointer and CI evidence below are retained as historical scope lineage, not current-main validation.

### Historical source pointer — 1 December 2026 America/Chicago (superseded by the current source pointer below)

Current GitHub main is 889860dcf89a881de5c5fe4a62a31dc2428b0950 after PR #367. Exact-main [workflow #46702680278](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46702680278) passed 7/7 jobs; source-bound readiness [artifact #15515329131](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46702680278/artifacts/15515329131) remains NOT_PRODUCTION_CERTIFIED / NO-GO (8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE). PR #367 is a bounded tenant-read authorization tranche; it does not alter release scope or authorize production promotion. Package 0.6.2 remains private/unreleased.

### Local developer validation (9 November 2026)

On the Windows development host using Node.js 26.12.1, `npm run check` passed **563/566 tests, zero failures and three platform-specific skips**. The artifact/syntax check passed **230 required paths** and syntax-checked **236 JavaScript files**. The tenant inventory generator passed with **27 flow families, 78 declared route patterns, 19 implementation source files and 41 referenced test files**. Node 26.12.1 is a local validation environment only; the declared support floor remains Node.js >=22.23.4, and hosted acceptance is represented by the Node 22.23.4/24.22.1 run #472 above.


### Historical mainline CI evidence — original scope baseline (source SHA `36220abf4ebcc629fa616961879f5a2ffe1f847d`)

Mainline run #472 passed the Node 22.23.4 and 24.22.1 unit/security/dependency jobs, dedicated PostgreSQL/Memgraph integration, browser editor/accessibility smoke, CodeQL, and evidence aggregation. The revision-bound producer/aggregator artifacts are tied to source SHA `36220abf4ebcc629fa616961879f5a2ffe1f847d`.

The dedicated PostgreSQL/Memgraph job recorded:

- 79/79 live integration tests passed, with zero failures, skips, cancellations, or TODOs.
- 18/18 migrations applied on a fresh disposable database and 18/18 skipped on the idempotent second pass; the disposable database was dropped.
- The supported v0008 upgrade fixture, Memgraph outage/replay, and canonical graph rebuild completed.
- The service-less integration sweep inside each Node matrix job recorded 33 skips and remains **PARTIAL**; those skips are not counted as live integration passes.

The CI aggregator reported producer CI PASS and materialized the formal PostgreSQL/Memgraph evidence for the exact main revision. The separate local `npm run release:readiness` snapshot still marks its local fresh-migration evidence check BLOCKED because the local retained evidence file does not satisfy the exact-source evidence contract. Do not conflate that local snapshot with the successful, run-bound hosted integration producer artifact.

The CI run also generated CycloneDX 1.5 SBOMs with 177 components and 178 dependency records in each Node matrix job. Both identify npm 11.19.1 and the same lockfile SHA-256 `f404ce5862bffa60daa2cb9cd471e6ac7893b048b2e877e623ddf43c1a15e7ce`; the aggregator confirmed matching normalized component inventories and dependency graphs. Human dependency/license review and provenance/attestation remain outstanding. The SBOM identifies two LGPL-3.0-or-later sharp/libvips components that require maintainer license/notice review.

These are candidate CI results, not production certification, independent security review, manual accessibility acceptance, or a release-owner decision.

## 3. Supported preview configuration

The following table separates sample defaults from available code and from validated claims. “Default” refers to the committed `.env.example`, not to every deployment. Operators must inspect their effective configuration and must not assume the example file is a production template.

| Area | Implemented capability | 0.6.2 sample/default posture | Permitted preview claim and boundary |
|---|---|---|---|
| Runtime | Node.js 26-only application; npm 11.19.1; EnginEx 7.0.0 renderer | Development environment; Node.js 26.15.0 pin | Node `>=26.0.0 <27.0.0`; `.nvmrc`, Dev Container and CI pin 26.15.0. Feature-branch policy; hosted 26.15.0 validation pending. No broad OS, HA, or production support commitment. |
| Transactional data | PostgreSQL source of truth; versioned migrations; transactional outbox | Local PostgreSQL development URL; PostgreSQL remains authoritative | PostgreSQL-backed preview and current CI integration are evidenced. No managed provider, production HA, failover SLA, RPO, or RTO claim. |
| Graph projection | Optional Memgraph relationship projection and replay/rebuild path | `MEMGRAPH_ENABLED=false` | Optional local/CI projection only. PostgreSQL remains authoritative; no production graph HA or service commitment. |
| Realtime/presence | Authorization-aware event gateway, Redis relay, bounded WebSocket/SSE, presence leases, collaborative draft foundations | `VIRGOSCORPIO_HUB_REALTIME_ENABLED=false`; in-memory presence default; sample Redis URL is a local endpoint | Opt-in developer-preview feature. F1.12–F1.18 qualify selected browser/multi-node correctness and authorization revalidation paths. They do not establish production SLOs, instantaneous revocation, Redis Cluster/failover, broad outage recovery, or load/soak capacity. |
| Identity/session | Local account/password, session, cookie/CSRF/origin controls; TOTP/MFA and OIDC/SAML integration foundations | OIDC fields empty; `SAML_ENABLED=false`; local sign-in path available | Local preview identity only. No certified OIDC/SAML provider, verified-email delivery, enterprise SSO interoperability, MFA recovery assurance, or production identity lifecycle claim. |
| Email/notifications | Mail worker and mailer abstraction | `VIRGOSCORPIO_HUB_MAIL_PROVIDER=disabled` | In-app notification foundations may be evaluated. Do not promise SMTP/provider delivery, account verification, password recovery email, or notification delivery. |
| Media/library storage | Local media and library stores; private/public asset controls; MIME signature checks; SHA-256; versioning; local object reconciliation | `MEDIA_DRIVER=local`; `LIBRARY_STORAGE_PROVIDER=local` | Local filesystem storage only for this preview. The reconciler is local-only and dry-run by default; deletion requires explicit apply and age checks. No remote object/CDN acceptance. |
| Cloud object storage | S3/S3-compatible (including R2/MinIO patterns), GCS, and Azure Blob adapters and read-only probe paths; secret-reference configuration | Remote credentials/connection details are not supplied by sample config | Adapter availability only. No live credential resolution, least-privilege CRUD/multipart, encryption, lifecycle, retention, crash/restart, restore, or tenant-isolation certification for any provider. `configured` is not synonymous with healthy or accepted. |
| Malware scanning | ClamAV `clamdscan` adapter; required-scan fail-closed behavior; non-production unscanned quarantine | `LIBRARY_MALWARE_SCANNER` unset | Live ClamAV daemon/corpus not validated. Non-production assets that are not scanned must remain quarantined/non-public. Do not accept untrusted uploads in a production deployment without a configured scanner and accepted scanner evidence; production upload policy fails closed when required scanner is absent/unavailable. Existing `not_scanned` assets are not thereby cleared. |
| Media optimization | Optional Sharp WebP derivatives; optional FFmpeg WebM derivatives; optional KaTeX with escaped fallback | Sharp is an optional dependency; FFmpeg is an external executable; KaTeX optional | Derivatives are optional best-effort preview features. No representative media corpus, metadata-preservation, load/resource, codec/browser, or performance certification. Original assets remain authoritative; optimization does not overwrite originals. |
| CMS/editor | Versioned page documents, drafts/revisions, review/publication/scheduling foundations, browser drag-and-drop editor, widgets and preview | Local preview app | Implemented/partial CMS and editor foundations. Not full Elementor/theme-builder parity; advanced theme/popup/form/query/marketplace workflows and broad manual accessibility acceptance remain out of scope. |
| Commerce | Product/order foundations, bounded cart, integer minor-unit calculations, finite-stock reservations, Stripe Checkout/webhook foundations, provider-aware expiry reconciliation, idempotent refund/subscription code paths | `STRIPE_SECRET_KEY` and webhook secret empty | Catalog/cart and backend lifecycle foundations may be evaluated with synthetic test data. Stripe-backed routes are unavailable until separately configured; no live payments or real Stripe account acceptance. No complete tax, shipping, coupons, refunds/returns, fulfilment, downloadable entitlements, invoicing, fraud, or subscription lifecycle/parity claim. |
| Memberships | Membership plans and one-time/recurring checkout/webhook foundations | Stripe credentials absent | Schema and workflow foundations only. No production billing portal, renewal/dunning/proration/grace/dispute or complete subscription lifecycle claim. |
| Community | Site-scoped profiles/groups/membership/activity; direct conversations/messages; read markers/notifications; blocking, reports, moderation hide/restore; serialized rate limits | Local application routes and synthetic test data | Partial site-scoped community foundation, not BuddyPress parity. Group conversations/privacy, forums, full abuse/appeal tooling, search/discovery, privacy export/deletion, and complete browser workflows remain incomplete. |
| Plugins | Manifest/capability approval, provenance helpers, pinned-image runner interface and constrained invocation foundations | `VIRGOSCORPIO_HUB_PLUGIN_EXECUTION_ENABLED=false`; runner URL/token and allowed images absent | Plugin execution disabled by default. No external plugin marketplace or production plugin execution claim. No signed-artifact/runner adversarial isolation acceptance. |
| AI | Mock/OpenAI Responses/OpenAI-compatible/Anthropic/Gemini adapter code, content proposal/SEO/translation and MCP foundations | `AI_PROVIDER=mock`; `AI_ALLOWED_PROVIDERS=mock`; `AI_ALLOW_EXTERNAL_CONTENT=false`; prompt logging disabled | Mock AI only by default. External-provider adapters are not an approved supported provider matrix. Use synthetic content; no confidential/customer data sent to external AI under this preview claim. AI output is untrusted and cannot self-authorize publication, billing, permissions, or plugin activation. |
| Application firewall | Application-layer IP/CIDR/path/user-agent rules and audit events | Deployment-specific configuration | Application-layer rules only, not a network firewall, managed WAF, bot-management/DDoS, reputation, or geolocation service. |
| Observability | Structured logging, metrics/trace foundations, local OTLP development fixture and deployment evidence contract | OTEL, HTTP logs, metrics disabled by default; no production backend/owner selected | Local/development observability only. No approved production collector/backend, retention, access, data residency, alerting, ownership, capacity, or recovery policy. |
| Browser/accessibility | Playwright Chromium editor/accessibility smoke in CI | Chromium smoke job | Smoke evidence only. No full WCAG conformance claim; no complete manual keyboard/focus/contrast/zoom/reflow/screen-reader acceptance, Firefox/WebKit/Safari/mobile matrix, or assistive-technology signoff. |
| Security/tenancy | Automated authorization/site-scoping regressions; tenant route/data-access inventory; CodeQL CI | CI/security checks enabled | Maintainer-authored tests and static analysis are engineering evidence only. No independent tenant-isolation assessment, penetration test, or independent security certification has been completed. |

## 4. Required safe preview posture

For a deployment represented as the 0.6.2 developer preview:

- Keep it isolated and non-production. Start from the sample development configuration, use strong unique secrets and never reuse example bootstrap credentials or tokens.
- Use synthetic/test data. Do not store real customer information, production secrets, personal data, or confidential content in the preview.
- Keep realtime disabled unless deliberately enabling it for isolated evaluation. Do not expose PostgreSQL, Memgraph, Redis, or plugin-runner ports to untrusted networks.
- Keep Memgraph disabled unless running a controlled local/test topology; PostgreSQL remains authoritative.
- Keep AI on mock, globally allow only mock, keep external content disabled, and keep prompt logging disabled.
- Keep email disabled, SAML disabled, OIDC credentials unset, and use local identity only.
- Keep media and library storage on local filesystem. Do not claim remote cloud storage support based solely on adapters or connectivity probes.
- Keep plugin execution disabled; do not configure an external runner or trusted images for this candidate.
- Leave Stripe credentials unset. Any separate Stripe engineering test must use a dedicated test-mode account, isolated synthetic records, and its own authorization; never use live payment credentials for the preview.
- Do not accept untrusted uploads unless a real scanner is configured and its acceptance procedure is complete. Unscanned non-production uploads must remain quarantined/non-public. Production upload policy must fail closed where scanning is required.
- Keep optional media optimization best-effort and resource bounded; never overwrite the original asset with a derivative.
- Use HTTPS, secure cookies, correct proxy trust, access controls, and deployment-specific secret handling if the preview is reachable beyond loopback. These controls do not convert the preview into a certified deployment.

These restrictions describe the preview claim, not a substitute for code-level controls, infrastructure isolation, or independent assessment. A deployment that cannot reliably enforce these boundaries must not be presented as a supported preview environment.

## 5. Capabilities explicitly excluded from the 0.6.2 preview claim

The following capabilities are present only as partial implementations, optional adapters, or future work and are not included in the supported preview claim:

1. Live OIDC/SAML provider certification, email delivery/provider lifecycle, enterprise SSO, and production MFA recovery.
2. Live ClamAV daemon/corpus testing, legacy-asset clearance, and production untrusted-upload acceptance.
3. Live S3/S3-compatible, R2/MinIO, GCS, or Azure Blob provider support, including credential model, least-privilege operations, lifecycle, restore, and CDN delivery.
4. Live Stripe processing, production charging, fully accepted refund/return, tax/shipping/coupon, entitlement/download and subscription lifecycle.
5. Full browser/OS/assistive-technology and manual accessibility conformance.
6. Full commerce parity and full community parity (including the incomplete capabilities documented in the manifest and feature matrix).
7. Third-party plugin execution/marketplace and independently validated signed-plugin runtime isolation.
8. External AI-provider use as an approved default or supported provider matrix.
9. Production-scale multi-node realtime, hard revocation SLA, Redis Cluster/failover, service-level guarantees, and distributed recovery commitments.
10. Production load/soak/resource-exhaustion, full PostgreSQL/graph/object-storage backup-restore, measured RPO/RTO, incident/recovery rehearsals, production observability and operations signoff.
11. Independent tenant-isolation review and independent application-security assessment.

These items remain production-certification gates in `RELEASE-MANIFEST.json`, `docs/RELEASE_READINESS.md`, and `docs/RELEASE-EVIDENCE.md`. Their exclusion from a developer-preview scope is **not a pass, waiver, risk acceptance, or evidence completion**.

## 6. Production scope is a separate decision

A production candidate requires a separate approved scope decision and deployment model. Before any production certification work is represented as in scope, the authorized release owner must select:

1. Single-tenant/multi-tenant topology, supported operating systems/runtime and database versions, intended availability, backups, recovery objectives, and named operational ownership.
2. OIDC/SAML identity provider(s), email provider, MFA/recovery requirements, and session/proxy model.
3. Scanner product/version, deployment topology, quarantine and false-positive process, and legacy rescan policy.
4. Specific object-storage provider(s), regions, credential/workload-identity model, encryption, retention, lifecycle, and delivery boundaries.
5. Stripe/test/production payment scope and exact refund, fulfilment, entitlement and subscription behavior.
6. Plugin runtime support, signing/trust/rotation policy, filesystem/network/secret/resource isolation and supported platform.
7. Browser/OS/assistive-technology matrix and accessibility conformance target.
8. Explicit commerce/community feature subset; incomplete capabilities must be excluded or disabled and removed from parity claims.
9. Production observability backend, data classification/residency, access, retention/deletion, delivery reliability, capacity and recovery controls.

Every selected provider and feature must be tested against dedicated non-production accounts/environments with evidence bound to the exact candidate revision. Unselected capabilities must remain disabled or unavailable and be excluded from release claims. A future scope approval does not itself satisfy the independent/provider/operations gates.

### 6.1 Evidence environment and accountable-role mapping

The rows below map the 14 ordered `productionGates` entries in `RELEASE-MANIFEST.json` to the evidence environment and proposed accountable role. These are role proposals, not assignments: **no named service/provider owners have been accepted yet**. Provider-specific test accounts and environments must be separately authorized and remain unprovisioned for this documentation task. No production credentials or customer data belong in these test environments.

| Manifest gate | Evidence/capability | Required isolated test environment | Proposed accountable role | GitHub tracking |
|---|---|---|---|---|
| 1. Supported runtime, lockfile and repeatable install | Node.js 26-only policy, Node.js 26.15.0 pin, npm 11.19.1, clean install, reviewed lockfile | Exact-head CI run #49195457995 passed on Node.js 26.15.0; maintainer lockfile review remains open | Build and release engineering | #23, #26 |
| 2. Fresh and upgrade migrations | Migrations 0001–0023, supported upgrade fixture, idempotent second pass | Exact-head hosted run #49195457995: 23/23 applied, 23/23 idempotent skips; disposable database dropped | Database/platform operations | #24, #26 |
| 3. Database, outbox and graph resilience | PostgreSQL concurrency/rollback/outbox replay; Memgraph projection outage/replay and rebuild | Ephemeral PostgreSQL 18, Memgraph 3.13.1 and Redis 7.4 services with isolated tenant fixtures | Data and realtime platform owner | #24 |
| 4. Tenant isolation and authorization | Independent route/data-access/identity/realtime/worker authorization assessment | Clean assessor-controlled environment with synthetic multi-tenant identities and data; exact reviewed SHA | Security owner plus independently contracted assessor | #14, #25 |
| 5. Identity federation, email and recovery | Live OIDC/SAML, email delivery, MFA recovery and session lifecycle | Dedicated non-production IdP tenants and email sandbox; synthetic accounts and recovery channels | Identity/SSO service owner | #15 (deferred for preview) |
| 6. Malware scanner and legacy asset quarantine | Scanner lifecycle, safe/malicious test corpus, unavailable/timeout/failure, legacy rescan | Isolated ClamAV daemon/version and controlled safe signature corpus; private upload/quarantine store | File security/media owner | #16 (deferred for preview) |
| 7. Local object reconciliation and crash recovery | Dry-run/apply safety, references, stale-object handling, interruption/restart | Disposable local filesystem and database snapshot populated with synthetic objects; dry-run before isolated apply | Storage operations owner | #24, #26 |
| 8. Remote object-storage providers | Provider-specific credential resolution, least-privilege CRUD/multipart, encryption, retention and lifecycle | Dedicated non-production buckets/containers and restricted workload identity for each selected provider/region | Cloud storage service owner | #17 (deferred for preview) |
| 9. Stripe payment lifecycle | Checkout, webhook replay, stock reservation, refund idempotency, subscription state reconciliation | Dedicated Stripe test-mode account, isolated webhook endpoint and synthetic catalog/orders; no live charges | Payments/billing service owner | #18 (deferred for preview) |
| 10. Commerce/community acceptance | Explicit product subset, privacy/abuse flows and browser/API acceptance before parity claims | Product-owner-approved scenario matrix with synthetic products, members and tenant data in isolated staging | Product owner with commerce and community feature owners | #20, #21 (deferred for preview) |
| 11. Plugin signing and runtime isolation | Signed artifact pipeline, provenance, pinned images, filesystem/network/secret/resource isolation and adversarial tests | Ephemeral isolated plugin runner with signed test fixtures, denied-by-default egress and no production secrets | Plugin security/runtime owner | #22 (deferred for preview) |
| 12. Browser, accessibility and resilience | Browser/assistive-technology matrix, manual accessibility, fuzz/load/soak, fault injection and restore | Disposable staging topology; declared browser/AT matrix; synthetic load data; isolated backup/restore target | QA/accessibility owner with SRE/DR owner | #19, #24 |
| 13. Supply chain, independent security and operations | Human SBOM/license/provenance review, independent security assessment, runbooks and owner approval | Offline SBOM/license review; assessor-controlled security environment; production-like but isolated operations rehearsal | Security/supply-chain owner and operations/release owner | #23, #25, #26; funding/authority constraint #32 |
| 14. Formal release-readiness decision | Exact-source `release:readiness` report, retained artifacts, strict assertion and recorded release decision | Clean checkout of the exact candidate SHA with current evidence artifacts; no stale/cross-commit records | Authorized product/release owner | #13, #26 |

An owner role does not equal an assigned person or an approval. Issue #13 remains open until the authorized release owner names accountable individuals, confirms their authority and environment ownership, and records acceptance/amendment with a date. Issues #15–#22 being not planned for the 0.6.2 preview does not remove their corresponding rows from a future production evidence plan. Issue #32 continues to prohibit spending or assessor engagement without transaction-specific authorization and approved funding. The matrix is planning metadata; it does not create external accounts, invoke providers, incur cost, or change feature flags.

## 7. Ownership and approval record

| Field | Value |
|---|---|
| Technical scope | Reconciled recommended 0.6.2 developer-preview scope |
| Scope source | `RELEASE-MANIFEST.json`, `package.json`, `.env.example`, `.github/workflows/ci.yml`, `docs/FEATURE-PARITY.md`, `docs/PLATFORM-FEATURES.md`, mainline run #472 |
| Source revision used for this reconciliation | `36220abf4ebcc629fa616961879f5a2ffe1f847d` |
| Product version / SemVer | `0.6.2`, unreleased, unchanged |
| Evidence/environment owner map | All 14 manifest production gates map to an isolated test environment and proposed accountable role in [Section 6.1](#61-evidence-environment-and-accountable-role-mapping); named assignments are pending. |
| Decision owner | **Pending named authorized product/release owner** |
| Approval status/date | **Pending; no approval is inferred from this document or CI** |
| GitHub decision record | [Issue #13](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/13) |
| Production decision | **NO-GO / NOT_PRODUCTION_CERTIFIED** |

The recommendation must be explicitly accepted or amended by the authorized release owner, with their identity, authority, decision, and date recorded in issue #13. Until then this is a technical scope proposal, not an adopted company/product decision.

## 8. Release decision

**VirgoScorpio Hub 0.6.2 remains an unreleased expanded developer preview and is NOT_PRODUCTION_CERTIFIED / NO-GO.**

Exact-main workflow #585 on 4a9ee181be5d9d46d94ed11a14de64b4dbbe9907 passed all seven jobs, including 93/93 live PostgreSQL/Memgraph tests, 18/18 fresh migrations plus 18/18 idempotent second-pass skips, Node 22/24, browser smoke, CodeQL, signed provenance/SBOM and evidence consolidation. This is engineering evidence, not production approval. The formal readiness snapshot remains 7 PASS, 2 PARTIAL, 1 BLOCKED and 14 MISSING_EVIDENCE with `readyForProduction: false`; its database/migration BLOCKED entry is generated before the exact-SHA DB producer runs and should be corrected by a post-aggregation readiness snapshot. Independent review, provider, accessibility, product parity, supply-chain, operational, observability, governance and release-owner gates remain separate requirements.

No SemVer increment, release tag, package publication, production deployment, assessor engagement, expenditure, or spending authority is authorized by this scope reconciliation.
