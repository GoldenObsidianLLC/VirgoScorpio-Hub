# VirgoScorpio Hub 0.6.2 — Recommended Release Scope

> **Decision status: Reconciled technical recommendation; named release-owner approval is pending.**
>
> **Candidate classification: `EXPANDED_DEVELOPER_PREVIEW_NOT_PRODUCTION_CERTIFIED`.**
>
> **Package version: `0.6.2` (unreleased, private package).**
>
> This document reconciles the current 0.6.2 source manifest, sample environment, package metadata, CI workflow, feature matrix, and mainline evidence. It defines a conservative self-hosted developer-preview boundary. It is not a production release authorization, provider certification, security attestation, service-level commitment, or waiver of any production gate.

## 1. Decision summary

Recommend retaining VirgoScorpio Hub 0.6.2 as an **isolated, self-hosted, non-production developer preview**. The candidate includes more implementation than the sample environment enables. Code, migrations, route handlers, provider adapters, configuration records, unit tests, and CI definitions must not be conflated with an enabled-by-default feature or a validated provider.

The preview may be used to evaluate the implemented foundations using synthetic or non-sensitive test data in an isolated environment. Do not represent it as a production-ready multi-tenant service, hosted service, PCI-certified payment system, full WordPress/WooCommerce/BuddyPress/Elementor replacement, independently security-certified platform, or provider-certified integration suite.

The package remains at **0.6.2**. This scope/documentation reconciliation is not a SemVer change and does not authorize a tag, publication, deployment, or production use.

## 2. Candidate and evidence baseline

### Historical latest merged maintainer increment at the original scope baseline — F1.57

Issue [#222](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/222) is closed by [PR #224](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/224), which merged F1.57 at runtime SHA f60d454e80273262c9020940575aae4328fb9149. The community group-create transaction takes a selected-site FOR KEY SHARE lock before creator authorization locks, matching membership removal's site-before-membership order, then locks/revalidates the creator's active account, all selected-site membership rows and associated role capabilities. Capability semantics and atomic group/owner membership persistence remain unchanged. Exact-main workflow #44638362224 validated the runtime merge; documentation-only PR #225 advanced main to 75aeb93ed3db1801f0a0860a33cade90045f4ee6, and exact-main workflow #44643356523 passed 7/7 again with 169/169 live database tests, 18 fresh/idempotent migrations, Node 22/24 matrices, browser 9/9, CodeQL, signed attestation and evidence consolidation. Readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE; production NO-GO. Independent reviews #14/#25 and human dependency/license review #23 remain open. See the [F1.57 implementation report](reports/2026-11-19-F1-57-COMMUNITY-GROUP-CREATE-AUTHORIZATION-RACE-REPORT.md).


The current exact-main readiness matrix, evidence hashes and artifact inventory are maintained in [authoritative release readiness](RELEASE_READINESS.md) and [release evidence](RELEASE-EVIDENCE.md). The scope recommendation below was originally documented against the F1.35 baseline; the historical F1.57 context is retained for scope lineage and must not be read as the current mainline pointer.

### Current source pointer — 30 November 2026 America/Chicago

Current GitHub main at this report snapshot is d2e0ba8fc1574c2da0008b779a4372d7b3d161ef (documentation-only PR #362); the latest runtime-bearing baseline is PR #363 at a44d80237b9c309b255bf332cfff372d6c649a1b. Exact-main [workflow #46558093021](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46558093021) passed 7/7 jobs. Canonical readiness [artifact #15443749750](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46558093021/artifacts/15443749750) reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED / NO-GO. Package 0.6.2 remains private/unreleased. This current pointer is subordinate to the canonical [release readiness](RELEASE_READINESS.md), [source-bound evidence](RELEASE-EVIDENCE.md), and [dated release-gate report](reports/2026-11-30-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Reconciliation-Report.md).

| Field | Current value |
|---|---|
| Repository | `GoldenObsidianLLC/VirgoScorpio-Hub` |
| Version | `0.6.2` |
| Package state | Unreleased candidate; `private: true` in package metadata |
| Historical scope-recommendation baseline | 233f8e9cf61f391cb46d269c2dd3f87ff75d1023 (F1.35 PR #157; workflow #655) |
| Historical runtime baseline for this scope recommendation | 233f8e9cf61f391cb46d269c2dd3f87ff75d1023 (F1.35 plugin registration/upsert and audit-atomicity lifecycle changes) |
| Historical latest runtime increment at scope-baseline refresh | F1.57 / PR #224; issue #222 CLOSED; runtime SHA f60d454e80273262c9020940575aae4328fb9149 | Group creation revalidates the active creator same-site membership and all role capability rows after selected-site-first locking in the final transaction write. Exact-main workflow #44643356523 passed 7/7 jobs on the subsequent docs-only main revision, including 169/169 live database tests, 18 fresh/idempotent migrations, Node 22/24, browser 9/9, CodeQL, signed SLSA attestation and evidence consolidation. No formal PR review submission; maintainer/automation evidence only. Independent reviews #14/#25 remain open. |
| Historical mainline / readiness context at the original scope refresh | Main source revision at that validation: 75aeb93ed3db1801f0a0860a33cade90045f4ee6 (docs-only PR #225; runtime unchanged); F1.57 runtime SHA f60d454e80273262c9020940575aae4328fb9149; exact-main workflow #44643356523; readiness artifact #14587571933 and its recorded hashes | Historical CI evidence: 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false, NOT_PRODUCTION_CERTIFIED. Use current RELEASE_READINESS.md and RELEASE-EVIDENCE.md for the latest status. |
| Manifest release state | `EXPANDED_DEVELOPER_PREVIEW_NOT_PRODUCTION_CERTIFIED` |
| Previous merged maintainer regression | F1.55 / issue #215 CLOSED, PR #216 MERGED, parent #124; merge SHA `db0b641880a5c842ffdcc2cf1dda6bedde58d033` | Friendship acceptance denied post-preflight addressee disablement or selected-site membership revocation, preserving the existing generic 404. Focused PostgreSQL 18 integration passed 26/26; candidate workflows #783/#784 and exact-main #785 passed. No formal PR review submissions or inline threads; maintainer/automation evidence only. |
| Semantic version change | None; remains 0.6.2 |
| Runtime minimum | Node.js `>=22.23.4` |
| Package manager | npm `11.19.1` |
| CI runtime matrix | Node.js 22.23.4 and 24.22.1 on Ubuntu 24.04 |
| CI services | PostgreSQL 18, Memgraph 3.13.1, Redis 7.4, Chromium |
| Vendored renderer | EnginEx 7.0.0, pinned submodule commit `d99e021f55664f006b5e65b4a58202f9c7bc4f4b` |
| Historical scope-baseline mainline workflow | [#655](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43733907591), main 233f8e9cf61f391cb46d269c2dd3f87ff75d1023; all seven jobs passed, including 100/100 live DB/graph integration, Node 22/24 612/612 Hub and 94/94 EnginEx tests, Playwright 9/9, collaboration 4/4, CodeQL, fresh migrations (18 applied / 18 idempotent second pass), signed lockfile/SBOM attestations and exact-source evidence finalization. Readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE, NOT_PRODUCTION_CERTIFIED. |
| Historical scope-baseline runtime code workflow | [#655](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43733907591), runtime code SHA above; all seven jobs passed, including F1.35 plugin lifecycle audit rollback/retry and concurrency regressions, 100/100 live PostgreSQL/Memgraph, Node 22/24 matrix, Playwright, collaboration Playwright, CodeQL, signed mainline attestation and evidence consolidation. |
| Merged maintainer evidence | PR #128 (F1.23), main 7b3fe3f857bd20bf5d56bcc31a2044a89ffcfbb3 | Exact PR-head workflows #566/#567 and docs-final #568/#569 passed; current-main #570 passed all seven jobs with 90/90 live PostgreSQL/Memgraph tests, Node 22/24 594/594, CodeQL, browser/accessibility 9/9, collaboration Playwright 3/3 and main-only attestation. No formal PR review submission was recorded. Maintainer/automation evidence only; no independent approval. |
| Merged maintainer test increment | PR #129 (F1.24), merged at 5929a53a1c551a2fe43bc38e61cb63dbecec52f5 | Exact-head #572/#573 and exact-main #574 passed 91/91 live PostgreSQL/Memgraph tests with zero failures/skips, including audit failure rollback and same-token retry; Node 22/24 594/594, CodeQL, browser/accessibility 9/9 and Playwright 3/3 passed. Test/docs/inventory only; no formal review submission. |
| Merged maintainer test increment | PR #130 (F1.25), main 9f8e612c883a78d322d2086b4b08d3438b0b9231 | Exact-head #575/#576 and final docs-head #577/#578 passed 92/92 live PostgreSQL/Memgraph each; Node 22/24 594/594, CodeQL, browser/accessibility 9/9 and collaboration Playwright 3/3 passed. No formal review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #131 (F1.26), main 0748f56e01421d13121ec08f7bc036579e5406835 | Exact PR-head workflows #580/#581 and exact-main #582 passed 92/92 live PostgreSQL/Memgraph tests each; Redis 7.4 stop/restore and subscriber re-subscription Playwright passed; Node 22/24 594/594, CodeQL, browser/accessibility 9/9, collaboration Playwright 4/4, fresh migrations and main attestation passed. No formal review submission; maintainer/automation evidence only. No runtime/API/schema/migration/dependency/provider/package-version change. |
| Merged maintainer test increment | PR #132 (F1.27), main `4a9ee181be5d9d46d94ed11a14de64b4dbbe9907` | Exact-main workflow #585 passed 93/93 live PostgreSQL/Memgraph tests with zero failures/skips, Node 22/24 each passed 595 Hub and 94 EnginEx tests, browser smoke 9/9, CodeQL, signed provenance/SBOM and evidence consolidation. F1.27 enforces author own-content scope on `submit-review`; no API/schema/migration/dependency/provider/package change. No formal review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #140 (F1.28), main e4712202d3d29c5517e335df658ce5f6d72a25cb | Direct membership add/remove and correlated audit writes became transactional; exact-main #603 passed 94/94 live PostgreSQL/Memgraph tests with zero skips, including forced audit failure rollback/retry and post-commit invalidation. No formal PR review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #142 (F1.29), main debd9890b94b55dd3b9496d80f49a9a7c00615fb | Site creation, initial owner membership and site.created audit event became atomic. Exact-main #609 passed 95/95 live PostgreSQL/Memgraph tests with zero skips, Node 22/24 607/607 Hub and 94/94 EnginEx tests, 18 fresh/idempotent migrations, CodeQL, browser smoke, signed mainline attestation and evidence consolidation. No formal PR review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #144 (F1.30), main 67e9440b9c543e69a46bba8cbb25a9d2329f3502 | Site design-system mutation, optimistic version update and correlated design_system.updated audit event now commit/roll back together. Exact-main #612 passed 96/96 live PostgreSQL/Memgraph tests with zero skips, Node 22/24 608/608 Hub and 94/94 EnginEx tests, 18 fresh/idempotent migrations, Playwright 9/9, CodeQL, signed mainline attestation and evidence consolidation. No formal PR review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #147 (F1.31), issue #146 CLOSED, main 63e4db46426c606b73fea6d03bc4ea6a54219f16 | Taxonomy create/update/delete and correlated audit became transactional. Exact-main workflow #622 passed 97/97 live PostgreSQL/Memgraph tests with zero skips; Node 22/24 608/608 Hub and 94/94 EnginEx, migrations, browser smoke, CodeQL, main attestation and evidence consolidation passed. No formal review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #149 (F1.32), issue #148 CLOSED, main 9230177d3155d9ff9134180a67ed69203d618c0f | Relationship create/delete and correlated audit now share the PostgreSQL transaction with the durable outbox. Exact-main workflow #630 passed 98/98 live PostgreSQL/Memgraph tests with zero skips; Node 22/24 608/608 Hub and 94/94 EnginEx, 18 fresh/idempotent migrations, Playwright 9/9, CodeQL, signed attestation and evidence consolidation passed. No formal review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #151 (F1.33), issue #150 CLOSED, main e982564c540b398a4809b072e11e15cbbe64f9cf | Site AI-policy upsert and correlated audit are atomic. Exact-main workflow #637 passed 99/99 live PostgreSQL/Memgraph tests with zero skips; Node 22/24 608/608 Hub and 94/94 EnginEx, 18 fresh/idempotent migrations, Playwright 9/9, CodeQL, signed mainline attestation and evidence consolidation passed. No formal review submission; maintainer/automation evidence only. |
| Merged maintainer test increment | PR #154 (F1.34), issue #152 CLOSED, main 9c868e0f949e2c7d18f768a12b8f4e86b6591306 | Editorial workflow transitions and correlated audit persistence are atomic across submit-review, approve, reject, publish, schedule, archive and unpublish. Exact-main workflow #643 passed 100/100 live PostgreSQL/Memgraph tests with zero skips; Node 22/24 each passed 612/612 Hub and 94/94 EnginEx, 18 fresh/idempotent migrations, Playwright 9/9, collaboration 4/4, CodeQL, signed mainline attestation and evidence consolidation. No formal review submission; maintainer/automation evidence only. |
| Historical pre-fix mainline runs | [#532](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43041957209) and [#533](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43044726474) completed signer verification but failed closed on Playwright apt/mirror DNS before browser and downstream DB/graph qualification; superseded by successful #538 after the setup fix. |
| Hosted-runner follow-up | [PR #121](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/121) is merged at `6f661a9cf76dfa5c377ed5c65995a7e1554d3f4d`; branch commit `fc2fb4241b8704223ce63e94650e79031b723762` passed push [#43065225829](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43065225829) and PR [#43065234386](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/43065234386), followed by exact-main #538. |
| Unmerged issue #23 candidate | Branch `security/dependency-supply-chain-review-2026-11-10`, code/lockfile SHA `17ba575114e1ee9576e49c7ae456a1af0280b6fc`; workflow [#524](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/42950578389) passed six non-attestation jobs. Main-only signing was skipped by branch policy; this is not a mainline attestation. |

| Release decision | NO-GO for production; named release-owner scope approval remains pending |

The local Windows development host has also exercised Node.js 26.12.1. That is useful local engineering evidence; it does not expand the declared Node support floor or establish a Windows production-support matrix.

### Local developer validation (9 November 2026)

On the Windows development host using Node.js 26.12.1, `npm run check` passed **563/566 tests, zero failures and three platform-specific skips**. The artifact/syntax check passed **230 required paths** and syntax-checked **236 JavaScript files**. The tenant inventory generator passed with **27 flow families, 78 declared route patterns, 19 implementation source files and 41 referenced test files**. Node 26.12.1 is a local validation environment only; the declared support floor remains Node.js >=22.23.4, and hosted acceptance is represented by the Node 22.23.4/24.22.1 run #472 above.


### Mainline CI evidence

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
| Runtime | Node.js application; pinned npm; EnginEx 7.0.0 renderer | Development environment | Node >=22.23.4; CI tests 22.23.4/24.22.1 on Ubuntu 24.04. No broad OS, HA, or production support commitment. |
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
| 1. Supported runtime, lockfile and repeatable install | Supported Node matrix, pinned npm, clean install, reviewed lockfile | Clean CI runners on Node 22.23.4 and 24.22.1; isolated npm cache; exact candidate SHA | Build and release engineering | #23, #26 |
| 2. Fresh and upgrade migrations | Migrations 0001–0018, supported upgrade fixture, idempotent second pass | Disposable PostgreSQL 18 database; synthetic fixtures; drop database after verification | Database/platform operations | #24, #26 |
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
