## Latest AI architecture checkpoint — 24 December 2026 (AI operations ownership evidence in progress)

- **Mainline:** PRs #576–#587 are merged; main is `7589d12c6c0618911590bc8875b9f74d2e063cc3`. Mainline includes provider-reported usage (migration 0030), worker and direct-API health eligibility, the deployment-owned model catalog, conservative provider-operation semantics, API/worker data-processing and region policy enforcement (PR #586), and deployment-owned pricing with auditable cost reconciliation (PR #587, migration 0031).
- **Current increment:** branch `feat/ai-production-operations-ownership-2026-12-24` adds a version-1 API/worker operations ownership evidence policy. It is not yet in main. The policy is optional by default; required mode fails startup when any external provider lacks a fresh exact-profile entry.
- **Operations ownership policy:** `AI_PROVIDER_OPERATIONS_POLICY_JSON` binds exact scope/profile/provider/model/protocol/endpoint identity to service-owner, on-call, cost-owner and data-owner team slugs, an alert route, runbook, incident-response, rollback and dashboard URLs, alert-delivery evidence, and a review date. `AI_PROVIDER_OPERATIONS_POLICY_REQUIRED=true` enforces complete fresh entries for all external providers in the current API/worker scope. Team slugs are identifiers, not personal names or email addresses.
- **Evidence limitation:** the operations policy validates declarations, URL safety, freshness and exact deployment binding only. It does not resolve team membership, verify rota staffing, test live notification delivery, open dashboards, or rehearse incident/rollback procedures. The referenced alert-delivery proof and existing `operations-release-approval` / `observability-production` release gates remain separate requirements.
- **Pricing and cost reconciliation (PR #587):** strict version-1 `AI_PROVIDER_PRICING_JSON` binds exact API/worker profile/provider/model/protocol identities to decimal-string input/output/cached-input rates per million tokens, currency, HTTPS source URL and verification date. Estimates require complete provider-reported input/output counts; cached input is a subset and reasoning/tool counters are not double-counted. Per-execution audit rows retain exact applied rates, source URL and verification date; daily totals aggregate by site/date/currency. Missing or mismatched usage/pricing remains unknown, never zero.
- **Budget boundary:** no hard monetary budget is claimed. Observed usage is recorded after provider execution, so a threshold based only on observed spend can overshoot while requests are in flight. Existing site request-count and input-character quotas remain admission controls until a verified worst-case reservation model, concurrency reservation and reconciliation/overshoot policy are implemented.
- **Health, model and data policy:** provider health remains explicit, bounded and default-deny for unknown; candidate filtering precedes the execution-start fence. Model, data-processing, pricing and operations policies bind to exact provider deployment identity. These are deployment evidence gates, not independent vendor certification or network inspection.
- **Validation:** `npm run check` passed **1,738 tests, 0 failures, 3 platform-specific skips**. Internal SAST 0.6.9 / rules 2026-12-18.2 is CLEAN/complete: 911 paths enumerated, 182 JS/MJS files parsed, 2,197,485 bytes and 540,368 AST nodes, zero findings or coverage gaps. This increment adds no database schema or migration.
- **Remaining provider-neutral architecture (#557):** safe per-task/aggregate monetary reservations; provider-operation idempotency only where exact endpoint semantics are proven; broader native protocol and non-billable health conformance; and actual deployment alert-delivery, staffing, incident/rollback, observability and operator approval evidence. Preserve tenant governance and one-dispatch/unknown-outcome semantics.
- **Streaming and operations:** public AI streaming remains disabled by default. Production requires Redis-backed distributed concurrency and actor/site request-rate admission. The Nginx fixture qualifies only its pinned reference image/config; exact deployed proxy, provider/model, data-processing terms, resource limits, monitoring and operator ownership remain rollout gates.
- **Release:** package `0.6.2` remains private/unreleased. No version bump, tag, publication, deployment, provider spend or production activation.

## Latest post-PR #540 exact-main checkpoint — 19 December 2026

- **Mainline:** documentation-only PR [#540](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/540) merged at `789230cee4cb124d2fd2f36249356c834ad1315c`. It synchronizes the release-gate report, roadmap, project status, implementation roadmap, SemVer policy and SAST documentation; no application runtime, scanner, dependency, lockfile, schema, migration or package-version change.
- **Exact-main CI:** push workflow [#50417908747](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50417908747), attempt 1, completed successfully with all 7 jobs passing, including unit/security/dependency checks, live PostgreSQL/Memgraph, browser smoke, CodeQL, internal SAST, signed lockfile/SBOM attestation and final evidence consolidation. The exact source SHA was `789230cee4cb124d2fd2f36249356c834ad1315c`; the source tree and pinned EnginEx submodule were clean.
- **Tests and database evidence:** Hub 1,427/1,427; EnginEx 94/94; hosted PostgreSQL/Memgraph integration 282/282 with zero failures/skips; fresh migrations 24/24 applied and second pass 24/24 idempotently skipped. Full and production npm audits reported zero vulnerabilities. CycloneDX SBOM contains 200 non-root components plus root metadata (201 unique package identities and 201 dependency records); signed provenance and SBOM attestation verification passed.
- **SAST:** artifact [#17280151936](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50417908747/artifacts/17280151936), scanner 0.6.9 / rules 2026-12-18.2, is CLEAN/complete on 823 enumerated paths / 152 JS/MJS files / 1,829,812 bytes / 460,802 AST nodes, with zero findings, parse errors, unsupported files or analysis-limit hits. Three measurements: 320.27 / 344.86 / 353.96 ms (min/median/max); peak RSS 239,628 KiB. The scanner remains read-only and report-only/non-blocking; this is diagnostic evidence, not field precision/recall, an approved SLO or production certification.
- **Canonical readiness:** archive [#17280177356](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50417908747/artifacts/17280177356) is bound to the exact merge SHA and finalized after producer and attestation validation. It remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`, `NOT_PRODUCTION_CERTIFIED`. The separate CI `production-certification` gate remains BLOCKED. CI green does not close independent, provider, legal, operational or release-owner evidence.
- **Roadmap decision:** continue evidence-led issue #445 SAST acceptance without speculative rules; preserve the 13 historical Aikido records as UNVERIFIED until authorized finding-level evidence or an explicit governance disposition exists; obtain approved deployment/provider inputs before implementing egress enforcement. Do not run live load/restore testing until target, workload, limits, monitoring, ownership and stop/rollback authority are approved.
- **Release:** package `0.6.2` remains private/unreleased; `0.7.0` remains the intended next stable version. No version bump, tag, publication, deployment or production promotion.

## Historical PR #539 checkpoint — 19 December 2026

- **Mainline:** PR #539 merged documentation-only at `ffd532e9c0b786c15b80e539bd1ee7ce9d9dc776`. Latest code-bearing scanner baseline is PR #538 at `67a29494d2e92b2db124a8a0f75936442548bf86`; no application-runtime, dependency, lockfile, schema or migration change was made by #539.
- **Exact-main evidence:** PR #539 merge SHA `ffd532e9c0b786c15b80e539bd1ee7ce9d9dc776`; workflow [#50415689730](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50415689730), attempt 2, passed 7/7. Hub 1,427/1,427; EnginEx 94/94; live PostgreSQL/Memgraph 282/282 with zero skips; 24/24 fresh/idempotent migrations; browser smoke, CodeQL, npm audit, signed lockfile/SBOM attestation and evidence consolidation passed.
- **SAST:** current exact-main artifact #17279527631 is CLEAN/complete: 822 paths, 152 JS/MJS, 1,829,812 bytes, 460,802 AST nodes, zero findings/errors/unsupported inputs/analysis-limit hits; three samples median 326.10 ms, peak RSS 229,540 KiB. Two prior same-SHA hosted attempts on #538's code-bearing SHA had medians 323.91 / 391.50 ms and peak RSS 234,884 / 220,364 KiB. This is not a performance SLO, field precision/recall or proof of absence.
- **Readiness:** exact-main archive [#17278393801](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50415689730/artifacts/17278393801) records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`, NOT_PRODUCTION_CERTIFIED / NO-GO. Service-less integration remains PARTIAL (1/70 passed, 69 skipped); hosted live integration is separately PASS.
- **PRs:** #534, #537, #538 and #539 merged. PR #539 post-merge workflow #50415689730, attempt 2, passed 7/7 after the initial attempt was cancelled.
- **Governance:** solo-maintainer process. No independent reviewer or external assessor is a merge prerequisite or will be solicited. Issues #14/#25 remain NOT PERFORMED; their formal evidence rows remain missing.
- **Open work:** #443/#445/#234 remain OPEN. The 13 historical Aikido records remain UNVERIFIED / INSUFFICIENT EVIDENCE; approved egress inputs, field precision/coverage and rollout acceptance remain outstanding.
- **Release:** package 0.6.2 remains private/unreleased; 0.7.0 remains the intended next stable version. No version bump, tag, publication, deployment or production promotion.

See [the full 19 December release-gate and roadmap report](reports/2026-12-19-VirgoScorpio-Hub-Release-Gate-and-Roadmap-Report.md).

---

## Historical finalized exact-main checkpoint — 18 December 2026 (PR #530 docs sync; PR #529 SAST increment)

- **Mainline:** PR [#529](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/529) merged at `2f1aac3144ac756ef9afd0005a1a7e55af1f6df4`; it adds VSSEC-SAST-006 for the exact library mutation callback contract. PR [#527](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/527) remains the latest application-runtime change at `18df85f0b0647928169a03a92a8611f21574a95c`; issue #526 is CLOSED. The library writes revalidate `library:manage` in the same PostgreSQL transaction as mutation; storage/optimizer I/O stays outside the authorization lock window.
- **Documentation synchronization:** PR [#530](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/530) merged at `82ad1a6d0dbbd8867de2cecb7370e9be1825116c`; exact-main workflow [#2849 / run 50202884440](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50202884440) passed 7/7 jobs, including signed attestation and evidence consolidation. The current review is based on this mainline SHA.
- **Exact-main CI:** workflow [#2830 / run 50200659273](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50200659273) passed **7/7 jobs**. Hub unit/security 1,421/1,421; live PostgreSQL/Memgraph 282/282 with zero skips; 24/24 fresh migrations and 24/24 idempotent second-pass skips; browser/accessibility smoke, CodeQL, internal SAST, signed lockfile/SBOM attestation and evidence consolidation passed.
- **Security/supply chain:** CodeQL passed. Internal SAST 0.6.7 / rules 2026-12-17.1 was CLEAN/complete: 819 files enumerated, 152 JS/MJS parsed, 1,827,491 bytes, 460,206 AST nodes, zero findings/errors/unsupported inputs/analysis-limit hits; three measurements median 481.72 ms, peak RSS 206,720 KiB. Full and production npm audit report zero vulnerabilities. CycloneDX 1.5 contains 201 unique package identities / 201 dependency records; signed attestations passed.
- **Canonical readiness:** artifact [#17184282633](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50200659273/artifacts/17184282633) reports **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, `readyForProduction=false`, `NOT_PRODUCTION_CERTIFIED`. PARTIAL: human dependency/lockfile review (#23) and service-less integration diagnostics; hosted live integration is separately PASS. No production-readiness gate was closed by this SAST increment.
- **Governance:** solo-maintainer process. Internal review, tests, hosted CI and maintainer approval govern ordinary merges. No independent reviewer or external assessor is a merge prerequisite or will be solicited. Issues #14/#25 remain NOT PERFORMED, not completed assurance.
- **SAST gate completed:** PR [#529](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/529) merged at `2f1aac3144ac756ef9afd0005a1a7e55af1f6df4`. Exact-main workflow [#2830 / run 50200659273](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50200659273) passed 7/7 jobs, including signed attestation and evidence consolidation. Hub 1,421/1,421; live PostgreSQL/Memgraph 282/282 with zero skips; 24/24 fresh/idempotent migrations. Internal SAST 0.6.7 / rules 2026-12-17.1 was CLEAN/complete: 819 files enumerated, 152 JS/MJS parsed, 460,206 AST nodes, zero findings/errors/unsupported/analysis-limit hits; three stable samples, median 481.72 ms, peak RSS 206,720 KiB. This is not precision/recall acceptance or proof of absence.
- **Issue #445 — source review advanced:** the 18 December remaining-rule-family review maps current callsites and known wrappers across VSSEC-SAST-001–005, records nine representative alias/helper-return probes, and inventories 150 first-party JS/MJS modules with no current TS/TSX/JSX source. Focused SAST tests pass 34/34; a local scanner pass is CLEAN/complete. No broader rule is justified by the current evidence. The review does not close the Aikido, approved egress-policy, repeated hosted-performance or rollout-acceptance gates; scanner remains report-only/non-blocking and CodeQL active.
- **Release:** package 0.6.2 remains private/unreleased. No SemVer bump, tag, publication, deployment or production promotion; 0.7.0 remains the recommended next public version for the breaking Node.js 26 and membership Checkout Idempotency-Key contracts.

See the [PR #527 post-merge and release-gate report](reports/2026-12-17-VirgoScorpio-Hub-PR-527-Post-Merge-and-Release-Gate-Report.md), the [PR #529 library authorization SAST callsite review](reports/2026-12-18-INTERNAL-SAST-LIBRARY-AUTH-CALLSITE-REVIEW.md), and the [remaining SAST rule-family callsite review](reports/2026-12-18-INTERNAL-SAST-REMAINING-RULE-FAMILY-CALLSITE-REVIEW.md).

---

## Latest finalized exact-main evidence checkpoint — 17 December 2026 (PR #524)

- **Exact-main revision:** dc6024a8300ef1acb8d8133e613293260468afe3; PR #524 merged successfully.
- **Mainline validation:** workflow #49946114270 passed 7/7 jobs. Hub unit/security 1,419/1,419; EnginEx 94/94; live PostgreSQL/Memgraph integration 276/276 with zero skips; 24/24 fresh migrations and 24/24 idempotent second-pass skips.
- **Security and browser validation:** CodeQL, browser/accessibility smoke, internal SAST, signed lockfile/SBOM attestations and candidate evidence consolidation passed. SAST 0.6.6 / rules 2026-12-16.1 enumerated 815 files, parsed 152 JS/MJS files and 456,998 AST nodes, and reported zero findings/errors/unsupported files/analysis-limit hits across three stable CLEAN measurements.
- **Supply chain:** CycloneDX SBOM contains 201 unique package identities; full and production dependency audits report zero advisories; lockfile/SBOM attestations passed.
- **Canonical readiness:** artifact #17068260513 records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN. readyForProduction=false; certification remains NOT_PRODUCTION_CERTIFIED / NO-GO.
- **Identity provider gate:** PR #524 hardens local SAML assertion validation and replay prevention, but SAML remains disabled by default. External IdP selection/test-tenant approval, real federation persistence, email/MFA recovery, tenant/role mapping and full session lifecycle remain untested. Formal identity-provider-e2e remains MISSING_EVIDENCE; issue #13 remains the provider-selection approval path and issue #15 remains closed as an engineering tracker.
- **Release governance:** package 0.6.2 remains private/unreleased. No SemVer increment, tag, GitHub Release, publication, deployment or production promotion is authorized before an approved release boundary and completion of the remaining gates.

## Previous exact-main evidence checkpoint — 16 December 2026 (PR #522)

Latest finalized evidence SHA: 84f65e5f13e5a5ca2acca509d6b876cf0e584dcc (PR #522 squash merge; exact-main workflow #49916892817 passed 7/7). Latest product-runtime-bearing SHA: 5b10322ceaace9857c01f86a1a80ceab73833543; PRs #510–#522 after that point changed CI/tooling, tests, evidence or documentation only.

Canonical readiness artifact #17053297930 records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false / NOT_PRODUCTION_CERTIFIED / NO-GO. Exact-main live PostgreSQL/Memgraph passed 276/276 with zero skips; 24/24 fresh and 24/24 idempotent migrations; Hub unit/security 1,407/1,407; EnginEx 94/94. Browser/accessibility smoke, CodeQL, internal SAST, signed lockfile/SBOM attestations and evidence consolidation passed.

Internal SAST 0.6.6 / rules 2026-12-16.1 (artifact #17054761980) is CLEAN/stable on its declared scope: 813 files enumerated, 152 JS/MJS parsed, 456,536 AST nodes, zero findings, parse errors, unsupported files or analysis-limit hits. This does not establish precision/recall, TypeScript/TSX/JSX inventory, historical Aikido reconciliation or independent acceptance; issue #445 remains OPEN.

PR #522 adds a local loopback-only OIDC provider fixture (8/8 focused tests), but identity persistence is mocked and no approved external IdP, SAML, email delivery, MFA recovery, provider tenant/role mapping or full session lifecycle was exercised. The formal identity-provider-e2e gate remains MISSING_EVIDENCE; issue #15 is closed and provider selection remains unapproved under issue #13.

## Historical exact-main evidence checkpoint — 16 December 2026 (PR #520; superseded by PR #522 checkpoint below)

Latest finalized evidence SHA: 977efb6256d89c0a02474d417870d671611c0a72 (PR #520 squash merge; exact-main workflow #49911756835 passed 7/7). Latest product-runtime-bearing SHA: 5b10322ceaace9857c01f86a1a80ceab73833543; PRs #510–#520 after that point changed CI/tooling, tests, evidence or documentation only.

Canonical readiness artifact #17052861623 records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false / NOT_PRODUCTION_CERTIFIED / NO-GO. Exact-main live PostgreSQL/Memgraph passed 276/276 with zero skips; 24/24 fresh and 24/24 idempotent migrations; Hub unit/security 1,399/1,399; EnginEx 94/94. Browser/accessibility smoke, CodeQL, internal SAST, signed lockfile/SBOM attestations and evidence consolidation passed.

Internal SAST 0.6.6 / rules 2026-12-16.1 (artifact #17052051092) is CLEAN/stable on its declared scope: 811 files enumerated, 152 JS/MJS parsed, 456,536 AST nodes, zero findings, parse errors, unsupported files or analysis-limit hits. This does not establish precision/recall, TypeScript/TSX/JSX inventory, historical Aikido reconciliation or independent acceptance; issue #445 remains OPEN.


## Latest finalized exact-main evidence checkpoint — 16 December 2026 (PR #516)

**Latest finalized evidence SHA:** `fc11efd3b2c67eea087117b0a5c4f57bd97213cd` (PR #516 squash merge; exact-main workflow #49909396888 passed 7/7). **Latest product-runtime-bearing SHA:** `5b10322ceaace9857c01f86a1a80ceab73833543`; subsequent PRs #510–#519 changed CI/tooling, tests, evidence and documentation only.

Canonical readiness artifact #17050622337 records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false` / `NOT_PRODUCTION_CERTIFIED` / NO-GO. Exact-main live PostgreSQL/Memgraph passed 276/276 with zero skips; 24/24 fresh and 24/24 idempotent migrations; Hub unit/security 1,397/1,397; EnginEx 94/94. Browser/accessibility smoke, CodeQL, internal SAST, signed lockfile/SBOM attestations and evidence consolidation passed.

Internal SAST 0.6.6 / rules 2026-12-16.1 is CLEAN/complete on its declared JS/MJS scope: 811 files enumerated, 152 JS/MJS parsed, 456,536 AST nodes, zero findings/errors/unsupported files/expression-limit hits. This does not complete precision/recall, TypeScript/TSX/JSX inventory, historical Aikido reconciliation or independent acceptance; issue #445 remains OPEN.

## Historical exact-main evidence checkpoint — 16 December 2026 (PR #513; superseded by PR #516 checkpoint below)

**Latest finalized evidence SHA:** 281e3d69c4e3200b32ef93f21396a082a1c0c18c (PR #513 squash merge; exact-main workflow #49882285550 passed 7/7). **Latest application-source predecessor:** 5b10322ceaace9857c01f86a1a80ceab73833543; subsequent PRs #510–#513 changed evidence/docs/tests only.

Canonical readiness artifact #17039796182 records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false / NOT_PRODUCTION_CERTIFIED / NO-GO. Exact-main PostgreSQL/Memgraph, browser/accessibility, CodeQL, internal SAST, signed lockfile/SBOM attestations and evidence consolidation passed in workflow #49882285550.

## Historical exact-main evidence checkpoint — 15 December 2026 (superseded by the 16 December checkpoint above)

**Latest finalized evidence SHA:** `c892c187f2440a077ea0f080c3970f8a2d7b8123` (PR #501 squash merge; exact-main workflow #49627346463 passed 7/7). **Latest runtime-bearing SHA:** `28d2d198cd1ef4c345e97e0a585d58fb90542bbd` (PR #498). PR #502 is a documentation-only follow-up; it changes no runtime/dependency/lockfile/schema/migration evidence.  
**Latest runtime-bearing SHA:** `28d2d198cd1ef4c345e97e0a585d58fb90542bbd` (PR #498 squash merge).

Documentation-only PR [#501](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/501) merged at `c892c187f2440a077ea0f080c3970f8a2d7b8123`, correcting the live PostgreSQL/Memgraph integration count to 275/275 and synchronizing seven Markdown files. It changes no application code, dependency, lockfile, runtime, schema, migration, release version or release classification. Prior documentation-only PR [#500](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/500) added the production-assurance handoff index and briefs.  

PR [#498](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/498) completes audited operator reconciliation for ambiguous membership Checkout attempts tracked by [#495](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/495). The implementation binds trusted Stripe account/mode context, performs bounded server-side discovery, reuses webhook reconciliation invariants, verifies immutable purchase snapshots, refuses unsafe no-session conclusions when provider bindings exist, and atomically persists operator state, idempotency, and audit evidence. It adds no public polling endpoint, replacement Checkout behavior, or direct activation path. [PR #497](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/497) also merged the governance/roadmap synchronization; issue #496 is closed.

The Hub runtime remains Node.js `>=26.0.0 <27.0.0`, pinned to `26.15.0`; npm is pinned to `11.19.1` with `engine-strict=true`. Vendored EnginEx retains its independent engine declaration.

## Exact-main validation

Post-merge workflow [#49351781242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242) passed **7/7 jobs** on the exact PR #498 merge SHA, including Node.js 26.15.0 unit/security/dependency checks, PostgreSQL/Memgraph integration, browser/accessibility, CodeQL, internal SAST diagnostics, signed lockfile/SBOM attestation, and evidence consolidation.

- Hub unit/security: **1,386/1,386** passed; vendored EnginEx: **94/94** passed.
- Live PostgreSQL/Memgraph integration: **275/275** passed with zero failures/skips. Fresh migrations: **24/24 applied**; idempotent second pass: **24/24 skipped as already applied**; disposable database dropped.
- Membership-specific live database checks verified same-key Checkout concurrency and reconciliation audit-failure rollback followed by exactly-once concurrent retry. Stripe provider responses were synthetic; no live Stripe request or lifecycle execution occurred.
- Redis outage authorization fallback, Memgraph outage/outbox recovery, canonical graph rebuild, WebSocket expiry denial, and PostgreSQL-backed multi-node collaboration passed.
- Full and production npm audits: **zero vulnerabilities**. CycloneDX SBOM: **200 components / 201 dependency records**. Signed SLSA provenance and CycloneDX SBOM attestations verified on exact main.
- Canonical readiness artifact [#16790468641](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16790468641) and consolidated CI evidence [#16792071181](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16792071181) remain **NOT_PRODUCTION_CERTIFIED / NO-GO** despite CI evidence passing.

The post-PR #501 documentation-only mainline workflow [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463) completed **7/7 jobs successfully**. Its finalized readiness artifact [#16922565402](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16922565402) records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE; the live database artifact [#16920933146](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16920933146) records 275/275 tests and 24/24 fresh/idempotent migrations. The runtime-bearing implementation remains PR #498.

## Governance and next engineering gate

Protected-main ruleset [27803491](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/rules/27803491) remains active with Node.js 26.15.0, PostgreSQL/Memgraph, browser/accessibility, CodeQL, evidence-consolidation, review-thread, up-to-date-base, and zero-bypass protections. PR #497 merged; issue #496 is closed. Issue #495 is completed by PR #498.

The next priority is independent completion of the production gates: #14 tenant/site isolation review, #23 qualified dependency/license review, #25 independent platform security assessment, #24 representative load/soak/fault-injection/backup-restore/RPO/RTO drills, and #26 operational/release-owner approval. Automated CI and maintainer review do not replace those gates.

## Release and production boundary

Package `0.6.2` remains private and unreleased. Node.js 26-only support and required membership `Idempotency-Key` are breaking contracts; recommend `0.7.0` for the next public release. No tag, publication, deployment, or promotion has occurred. Production remains **NOT_PRODUCTION_CERTIFIED / NO-GO**.

> Updated: 15 December 2026 UTC / 15 December 2026 America/Chicago

## Historical checkpoint — PR #494 (superseded by PR #498) — 14 December 2026

**Mainline SHA:** `a754a33b862204557bb6e4885703e21a8f151a6f` (PR #494 squash merge).

PR [#494](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/494) merged durable, tenant-scoped membership Checkout attempts and the Node.js 26-only application runtime policy. Membership Checkout now requires a bounded caller `Idempotency-Key`; same-key retries reconcile to one durable attempt and stable Stripe idempotency key. Ambiguous retries stop after a conservative 23-hour provider replay window and remain unresolved for audited operator reconciliation under [#495](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/495). No public polling endpoint or attempt-record TTL was added.

The supported Hub runtime is Node.js `>=26.0.0 <27.0.0`, pinned to `26.15.0`; npm is pinned to `11.19.1` and `engine-strict=true`. API, MCP, worker, and plugin-runner entrypoints enforce the shared policy. Vendored EnginEx retains its independent engine declaration and does not widen the Hub runtime contract.

## Exact-main validation

Post-merge workflow [#49249867200](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49249867200) passed **7/7 jobs** on the exact mainline SHA: Node.js 26.15.0 unit/security/dependency checks, PostgreSQL/Memgraph integration, browser/accessibility, CodeQL, internal SAST diagnostics, signed lockfile/SBOM attestation, and evidence consolidation.

- Local Node.js 26.15.0 official Windows x64 archive checksum verified; repository verifier passed (246 required paths; 358 JavaScript files); full unit/security suite passed (1,349 passed, 0 failed, 3 platform skips).
- Hosted mainline unit/security evidence: 1,355 Hub tests passed with zero failures/skips; 94/94 EnginEx tests passed.
- Exact-source PostgreSQL/Memgraph integration passed **274/274**, zero failures/skips. Fresh migrations: **23/23 applied**; idempotent second pass: **23/23 skipped**; disposable database dropped.
- Redis outage authorization fallback, Memgraph outage/outbox recovery, canonical graph rebuild, WebSocket session-expiry denial, and PostgreSQL-backed multi-node collaboration passed.
- Full and production npm audit: zero vulnerabilities. CycloneDX inventory: 201 package identities and 201 dependency records. Signed SLSA provenance and CycloneDX SBOM attestations verified on exact main.
- Canonical readiness artifact [#16733627316](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49249867200/artifacts/16733627316) records **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN** and `readyForProduction=false`. PARTIAL gates are human dependency/lockfile review and service-less integration diagnostics (1 pass / 67 skips); those skips are not counted as live integration validation.

## Protected-main governance and next step

Active ruleset [27803491](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/rules/27803491) now requires the exact Node.js 26.15.0 check context while retaining PostgreSQL/Memgraph, browser/accessibility, CodeQL, evidence consolidation, strict up-to-date-base enforcement, review-thread resolution, PR-only changes, deletion/force-push protection, and zero bypass actors. [PR #497](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/497) synchronizes governance and roadmap Markdown and is awaiting CI; issue #496 remains open until that PR merges.

The next billing engineering gate is [#495](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/495): audited operator reconciliation for ambiguous Checkout attempts beyond the provider replay window. Provider discovery must use trusted server-side account/mode context, bounded event/Checkout Session lookup, exact metadata and purchase-snapshot verification, and existing reconciliation invariants. No direct membership activation, blind replacement Checkout, or live Stripe calls are authorized.

## Release and production boundary

Package `0.6.2` remains private and unreleased. Node.js 26-only support and the required membership `Idempotency-Key` are breaking contracts; recommend `0.7.0` for the next public release. No release tag, publication, deployment, or promotion has occurred.

Independent production gates remain open: #14 tenant/site isolation review, #23 qualified dependency/license review, #25 independent platform security assessment, #24 load/soak/fault-injection/backup-restore, and #26 operations/release-owner approval. Stripe lifecycle evidence remains separately missing; issue #18 is closed as not planned and any test-mode run requires separately approved scope and a dedicated test account. Production remains **NOT_PRODUCTION_CERTIFIED / NO-GO**.

> Updated: 14 December 2026 UTC / 14 December 2026 America/Chicago

> **Historical verified snapshot (superseded by current checkpoint above):** Main 4e2759e3064787da2ff8f6b857aa1dd951dc73ba; PR #485 exact-main workflow #48952447902. Retained for its source-bound readiness and SAST evidence.

> **Current release posture:** `NOT_PRODUCTION_CERTIFIED / NO-GO`. The exact-main CI result is not production certification, independent assurance, load/soak qualification, fault-injection evidence, or backup/restore qualification.

> Updated: 14 December 2026 UTC / 13 December 2026 America/Chicago
> Historical platform roadmap baseline (superseded by current checkpoint below): PR #463 merged at a31616ce5cdfd701c136865353a578e2c0afee6c; exact-main workflow [#47892567735](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47892567735) passed 7/7. Application source remains 542cc00dc03647000dcd3d08df4758cd9f0f33ac; supported Node 22/24 diagnostics are tied to source snapshot c3e2e27; Node 26 diagnostics use prior snapshot d56dcf5f7e2d01caa42e3645bceec460219ccd3b.
> Historical application source baseline: SHA `542cc00dc03647000dcd3d08df4758cd9f0f33ac` (PR #455 merge; exact-main workflow #47729313583).
> Follow-up source-map documentation [PR #457](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/457), roadmap-sync [PR #458](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/458), inventory update [PR #459](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/459), mainline sync [PR #460](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/460), supported-runtime diagnostics [PR #461](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/461), platform expansion roadmap [PR #463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/463), tenant-route inventory refresh [PR #470](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/470), and documentation/evidence sync [PR #466](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/466) are merged. Earlier exact-main workflows [#47765298248](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47765298248), [#47767344259](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47767344259), [#47871126320](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47871126320), [#47874625006](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47874625006), [#47885366170](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47885366170), and [#47892567735](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47892567735) passed 7/7 on their recorded revisions. PR #470 exact-head workflow #48416253895 passed the generated 28-family route-inventory check; PR #466 exact-head workflow #48620535487 succeeded with lockfile/SBOM attestation skipped. At the time of this historical checkpoint, no post-merge exact-main workflow had been verified for `570129e`; this is superseded by exact-main workflow #48904651372 on `75734575e9f62cfba493e896d501a3ba9e5b22ec`.
> Current release decision: NOT_PRODUCTION_CERTIFIED / NO-GO.

This is the canonical project-status page. It consolidates the verified engineering baseline, release-readiness decision, security-assurance posture, active gates, next roadmap step, and dated status history. Detailed release criteria and source-bound CI evidence remain in [Release Readiness](RELEASE_READINESS.md) and [Release Evidence](RELEASE-EVIDENCE.md).

## Executive status

| Area | Current position |
| --- | --- |
| Application baseline | Mainline docs-only SHA `5e9a7b9a217ef211c3ec173afa7bc068c6448d5f` after PR #493; latest runtime-bearing SHA `1b7f1cb0c6bd347703fe927d479bdb68ab9ecc95` after PR #492. Exact-main workflow #49013327403 passed 9/9, including signed lockfile/SBOM attestation and evidence consolidation. |
| Active feature branch | PR #494 implements durable membership Checkout attempts, Node.js 26-only runtime enforcement, and a database-clock 23-hour Stripe idempotency replay guard. Exact-head CI #49203028270 passed on `e4877ae`; live PostgreSQL/Memgraph passed 274/274 and full local unit/security tests passed 1,352/1,355 (3 platform skips). Readiness remains 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE; production remains NO-GO. Human review is outstanding; #495 tracks operator recovery beyond the provider window. |
| Latest SAST increment | PR #485 remains the latest merged SAST precision/coverage increment (scanner 0.6.5). Candidate branch fix/sast-immutable-shell-options-2026-12-16 adds bounded immutable shell-option alias resolution; focused SAST tests pass 32/32. |
| Package | virgoscorpio-hub@0.6.2; private and unreleased. |
| Internal SAST metadata | Mainline scanner 0.6.5 / rules 2026-12-12.1; candidate branch 0.6.6 / rules 2026-12-16.1. Internal identifiers only; application package remains 0.6.2. |
| Canonical readiness | 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`. PostgreSQL/Memgraph formal evidence gate PASS (273/273, zero skips; 22/22 fresh and idempotent migrations). |
| Production decision | NO-GO. CI success and maintainer evidence do not constitute production certification. |

## Stage 2 load-qualification checkpoint

- Predecessor [PR #467](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/467) merged at `92ea65bc9ca781f3e94f80e3e1a735abd5698ca4`; current mainline docs-only SHA is `30d1f82d5f031614842005687cdaeca821d5c906` after PR #491; latest runtime-bearing application SHA remains `64e847ef77757aa96883b72c2a8063c1eddb155f` after PR #490.
- The isolated Stage 2 branch hardens the observation-only runner with one global monotonic start coordinator, no-catch-up pacing, fail-closed scheduler errors, active-request aborts and explicit lifecycle accounting. It remains a single-path, unauthenticated GET utility.
- Focused load-qualification tests pass 15/15. The local repository suite reports 1,251 total: 1,247 passed, 1 failed because the SAST test cannot resolve declared, lockfile-pinned `acorn@8.19.0`, which is not installed in this worktree, and 3 skipped. `node scripts/verify.js` passed 243 required-path checks and syntax-checked 343 JavaScript files.
- Authenticated multi-route scenarios, target-side OTLP correlation, the terminal stop controller, immutable remote evidence and the approved staging contract remain outstanding. No staging load, soak, fault-injection or restore test has run. Issue #24 remains OPEN; production remains NOT_PRODUCTION_CERTIFIED / NO-GO.

## Historical mainline validation — 6 December 2026 snapshot (superseded by current mainline checkpoint above)

The application-source validation [workflow #47729313583](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583) passed 7/7 jobs on 542cc00dc03647000dcd3d08df4758cd9f0f33ac. Documentation snapshots after PRs #456–#458 passed workflows [#47743676262](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47743676262), [#47765298248](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47765298248), and [#47767344259](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47767344259), each 7/7 jobs.
Platform expansion roadmap PR #463 merged as a31616ce5cdfd701c136865353a578e2c0afee6c; exact-main workflow [#47892567735](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47892567735) passed 7/7. The proposal adds no runtime or schema change.

| Validation | Result |
| --- | ---: |
| VirgoScorpio Hub tests | Node 22.23.4: 1,264/1,264; Node 24.22.1: 1,264/1,264. |
| EnginEx tests | 94/94 on each runtime. |
| Hosted PostgreSQL/Memgraph | 273/273 passed; zero failures/skips. |
| Migrations | 22/22 fresh applications and 22/22 idempotent re-entries passed. |
| Resilience and graph projection | Memgraph outage/recovery and projection rebuild passed. |
| Security and browser | CodeQL, Chromium browser smoke, signed mainline lockfile/SLSA, and CycloneDX SBOM attestations passed. Browser smoke is not full manual WCAG certification. |
| Evidence consolidation | Passed; all seven workflow jobs succeeded. |

Both supported runtimes reported clean dependency evidence: 210 lockfile package paths / 208 identities; 200/200 production SBOM identities; 428/428 dependency edges; installed tree MATCHED (209 expected, 186 installed/matched, 23 permitted optional omissions); zero missing-required, extra, or metadata-mismatched paths; and zero full/production npm audit vulnerabilities.

Historical canonical [readiness artifact #16021392204](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47729313583/artifacts/16021392204) was bound to source SHA 542cc00dc03647000dcd3d08df4758cd9f0f33ac. Current canonical readiness is recorded by workflow #48931089042 above.

### Remaining release-gate evidence

The two PARTIAL classifications are (1) committed lockfile/dependency human review and (2) service-less integration diagnostics (1 pass / 66 conditional skips). Hosted PostgreSQL/Memgraph is a separate PASS; service-less skips are not live validation.

The 14 missing-evidence gates remain: independent tenant isolation/authorization; identity-provider delivery and MFA recovery; live ClamAV and malicious-file corpus; live cloud-provider credentials and least privilege; Stripe lifecycle; full browser/WCAG acceptance; commerce parity; community parity; plugin/container isolation; qualified combined dependency/SBOM/CodeQL review; load/backup/restore/recovery; independent security assessment; operations/release approval; and production OTLP/observability backend.

## Security-assurance posture

### Internal replacement initiative

Issue [#443](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/443) owns the phased replacement of remaining Aikido security-assurance dependencies and process reliance. Mainline has no Aikido package, lockfile entry, runtime import, application dependency, or API client. Vendor collector [PR #442](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/442) was closed without merge as superseded.

| Phase | Merged work | Current limitation |
| --- | --- | --- |
| Secret detection | [PR #444](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/444): dependency-free, read-only current-tree and bounded Git-history scanning; redacted JSON/SARIF; 15 focused synthetic tests. | Unsupported, binary, non-regular, and bounded-history inputs remain PARTIAL; zero supported matches do not prove absence of secrets or close historical vendor findings. |
| JavaScript source analysis | [PR #446](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/446): five-rule AST scanner; [PR #453](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/453): development-only @babel/parser 7.29.17 for JSX/TS/TSX using ESTree, with Acorn 8.19.0 retained for JS/CJS/MJS; [PR #455](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/455): explicit incomplete-analysis reporting. | Bounded syntactic analysis, not type checking, general taint analysis, proof of absence, or an alternative to CodeQL. The first-party app tree has no TS/TSX/JSX modules; Babel support is fixture-validated. |
| Dependency evidence | [PRs #447–#449](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/449): lockfile/SBOM edge and installed-tree reconciliation; [PR #451](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/451): non-blocking Node 22/24 evidence capture. | Machine parity is not qualified human license, distribution, or provenance approval; issue #23 remains open. |

### Current SAST behavior and limits

The five-rule scanner remains read-only and report-only/non-blocking. PR #455 made request-source expression traversal (128 nodes / depth 12) and HTTP-options alias/spread traversal (depth 8) explicit PARTIAL outcomes. PR #482 added bounded direct object-destructuring source tracing. PR #485 avoids spending the request-source expression budget when no recognized `req`/`request` parameter exists in the current/outer lexical scope and records up to 50 sorted repository-relative expression-limit paths. Scanner metadata is 0.6.5; rules catalog is 2026-12-12.1. Latest exact-main diagnostics artifact #16921406222 on Node 26.15.0 (workflow #49627346463, source `c892c187f2440a077ea0f080c3970f8a2d7b8123`) is CLEAN/complete: 795 files enumerated, 151 JavaScript files parsed, 1,799,935 bytes, zero findings and zero expression-limit hits; three measured samples are stable at 317.95/318.18/341.70 ms min/median/max. This single-run bounded observation is not proof of absence, precision/recall or rollout acceptance. The shared visitor, finding schema, redaction, and JSON/SARIF output remain reused.

The first bounded source-backed spot review is recorded in [INTERNAL-SAST-SOURCE-MAP.md](security/INTERNAL-SAST-SOURCE-MAP.md). It sampled process/container/archive, math/DOM, configured outbound HTTP, and static-asset filesystem flows. It found no direct request-to-shell or direct request-to-HTTP path in the sampled call sites, while identifying residual questions around resolved-IP/private-address egress restrictions for configured OIDC, remote-plugin, and custom-AI endpoints, and symlink-safe static-asset containment.

## Active issues and assurance gates

| Issue | Status / remaining responsibility |
| --- | --- |
| [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) | Independent tenant/site-isolation review — OPEN / NOT PERFORMED. |
| [#23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23) | Qualified dependency, license, distribution, SBOM, and provenance review — OPEN / PARTIAL. |
| [#24](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/24) | Load, backup, restore, and recovery assurance — OPEN. |
| [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25) | Independent platform security assessment — OPEN / NOT PERFORMED. |
| [#26](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/26) | Operations and release approval — OPEN. |
| [#234](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/234), [#235](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/235), [#277](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/277) | Historical vendor finding and asset reconciliation remains individually evidence-mapped; OPEN. |
| [#443](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/443) | Internal security-assurance replacement initiative — OPEN. |
| [#445](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/445) | Broader SAST precision/false-negative review, repeated hosted performance evidence, deployment egress inputs and maintainer rollout acceptance — OPEN. |
| [#486](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/486) | Durable membership Checkout attempts, Node.js 26-only runtime, and provider idempotency replay safety are in PR #494; awaiting human review. |
| [#495](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/495) | Audited operator reconciliation for ambiguous membership Checkout attempts beyond Stripe's provider idempotency window — OPEN; follow-up to #494. |
| [#18](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/18) | Stripe test-mode lifecycle gate remains MISSING_EVIDENCE; issue is CLOSED as not planned and must be explicitly reauthorized/re-scoped before test execution. |
| [#462](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/462) | CLOSED as discovery/sequence record only; platform Gate 0 architecture/provider decisions remain incomplete. |

## Next roadmap gate

The membership-checkout/runtime implementation is complete on PR #494. Final exact-head CI passed on `e4877ae0beff83949df2024d7ff7781503b1700d` in [workflow #49203028270](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49203028270). Candidate readiness artifact [#16713413523](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49203028270/artifacts/16713413523) records 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE with `readyForProduction=false`; the next step is human maintainer review and controlled merge—not production release.

1. **Complete human review of PR #494.** Review the durable attempt schema, tenant/provider binding, webhook ordering, PostgreSQL-clock 23-hour Stripe idempotency replay boundary, timeout behavior, Node.js 26-only compatibility change, and docs/manifest diff. Resolve findings and satisfy branch protection before merge. Automated Codex review could not complete because the repository review bot exhausted its usage limit; no independent human review has been recorded. Follow-up operator tooling is tracked in #495.
2. **Complete P0 independent assurance.** Issue #14 (tenant/site isolation) and #25 (platform security) remain OPEN / NOT PERFORMED. The 274/274 live integration pass and targeted tenant-binding tests are maintainer evidence, not an independent review. A qualified independent reviewer must identify the exact SHA, complete the route-to-capability/data-access inventory and adversarial two-tenant tests, document findings/retests, and retain the signed evidence.
3. **Complete dependency/license review #23.** Candidate CI reports zero npm audit vulnerabilities, CodeQL PASS, and a CycloneDX inventory with 200 components-array entries plus 1 root metadata component (201 total package identities), 201 dependency records, 200/200 production identities, and 428/428 edges reconciled. Fourteen optional Sharp/libvips components carry LGPL or compound license expressions; qualified human distribution/license review and signed lockfile/SBOM attestation remain open.
4. **Plan Stripe test-mode lifecycle acceptance.** The `stripe-live-lifecycle` gate remains MISSING_EVIDENCE. Issue #18 is CLOSED as not planned, so do not treat it as an active test authorization. If the owner authorizes this work, reopen/create a narrowly scoped issue and use a dedicated Stripe test-mode account to validate signatures, duplicate/out-of-order events, ambiguous outcomes, refunds and subscription lifecycle. No production credentials or charges.
5. **Complete resilience and operations gates.** Issue #24 still requires defined workload/SLO targets, load/soak/resource-exhaustion runs, full PostgreSQL/graph/object-storage backup/restore, RPO/RTO and rollback evidence. The hosted Redis/Memgraph fault-injection tests passed but do not satisfy load or restore acceptance. Issue #26 still requires named owners, rehearsed runbooks, monitoring/alerting, secret rotation, incident response and exact-SHA release approval.
6. **Continue SAST assurance under #445 in parallel.** Preserve the current five-rule source map, improve precision/false-negative coverage with real call-site evidence, and keep diagnostics report-only/non-blocking until performance and maintainer rollout criteria are approved. Do not optimize for rule count.
7. **Respect the release boundary and SemVer.** Package 0.6.2 remains private/unreleased. The Node.js 26-only runtime and required membership `Idempotency-Key` are breaking contracts; the changelog recommends 0.7.0 for the next public release. Do not tag, publish, deploy or promote while the independent and operational gates remain open.

Static-asset filesystem hardening is merged in PRs #475/#478. The descriptor-safe reader reduces symlink/path-replacement risk but does not claim complete ancestor-directory race immunity; deployed asset trees should remain read-only and protected by OS/container controls.

**Separate platform expansion track:** Issue [#462](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/462) is CLOSED as a discovery/sequence record only. The architecture Gate 0 and provider decisions remain incomplete; data/runtime stabilization remains the prerequisite. The confirmed Omni-modal scope includes responsive TV/desktop/tablet/phone experiences, audio/video, and spatial or multimodal input/output. See [Platform Expansion Roadmap](PLATFORM-EXPANSION-ROADMAP.md). It does not replace issue #445 or change the production NO-GO decision.

In parallel, obtain qualified human dependency/license/SBOM/provenance disposition under #23 and preserve independent review #14/#25 plus operational gates #24/#26 as separate requirements.

## Package and release policy

virgoscorpio-hub@0.6.2 remains private and unreleased. No SemVer increment, tag, GitHub Release, npm publication, production deployment, production-data test, or production promotion is authorized. Internal scanner metadata 0.6.5 and rules 2026-12-12.1 do not change the application package version.

## Historical milestones and prior status snapshots

The following dated status entries were moved from the root README so that historical context is retained in one status document. They are historical records; use the current sections above and the linked release-readiness/evidence documents for present decisions.
### Historical project status — 2 December 2026

F1.97 / [PR #396](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/396) merged to main at 15c4badfcb8bdf7f8dc4486702fc50c043a59c00, closing [issue #395](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/395) under parent #124. Exact-main [workflow #1838 / run 46994717588](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588) passed all 7/7 jobs on the merged SHA: Node.js 22.23.4 and 24.22.1 each passed 1,180/1,180 Hub and 94/94 EnginEx tests; hosted PostgreSQL/Memgraph passed 253/253 live integration tests across 42 serialized files with zero skips; 22/22 migrations applied fresh and 22/22 passed idempotent re-entry; browser/accessibility smoke, CodeQL, signed lockfile/SBOM attestation and exact-source evidence consolidation passed. Canonical [readiness artifact #15667082875](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46994717588/artifacts/15667082875) records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false; NOT_PRODUCTION_CERTIFIED; production remains NO-GO. F1.97 revalidates cloud:manage and reads provider metadata in one short site-first transaction, then releases locks before credential resolution/provider I/O; the hosted two-site revocation barrier and active-provider positive control passed. See the [F1.97 merged implementation report](reports/2026-12-02-VirgoScorpio-Hub-F1.97-Cloud-Connection-Test-Revocation.md) and [current release-gate report](reports/2026-12-02-VirgoScorpio-Hub-0.6.2-Release-Gate-and-PR-Sweep-Report.md). Independent tenant review #14 and platform assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL; resilience #24, operations #26, provider scope #13, governance #32 and scanner follow-ups #234/#235/#277 remain open. Package virgoscorpio-hub@0.6.2 remains private/unreleased. No SemVer increment, tag, publication, deployment or production promotion is authorized.**
### F1.74 password-reset hardening

Reset requests are durably enqueued before generic HTTP 202, with PostgreSQL-backed cooldown/capacity coordination, atomic token-digest/outbox/queue completion, bounded retries and stale recovery, expiry validation, terminal payload cleanup, queue telemetry and a separately supervised mail worker. See the [F1.74 implementation and security report](reports/2026-11-26-VirgoScorpio-Hub-0.6.2-Post-F1.74-Merge-Report.md) and [password-reset queue threat model](security/F1.74-PASSWORD-RESET-QUEUE-THREAT-MODEL.md).
### PR and scanner disposition

PR #274 was closed without merge as superseded by #306. The PR inventory for #237–#276 is 27 merged, 13 closed without merge and zero open. This is a PR disposition count, not a scanner-fingerprint closure claim: Aikido/SAST evidence mapping remains open under issues #234, #235 and #277. Independent tenant review #14, qualified dependency/license review #23 and platform security assessment #25 remain separate gates.
### Historical release-gate report (27 November 2026)

[27 November 2026 release-gate and development report](reports/2026-11-27-VirgoScorpio-Hub-0.6.2-Release-Gate-Report.md) records F1.79 / PR #319 merged at 2b4d5a5c096f704eb8a7c3066ba1e5c8dccb0542, exact-main workflow #46072736082, canonical artifact #15233427068 and the continuing 8 PASS / 2 PARTIAL / 14 MISSING_EVIDENCE production NO-GO.
### Migration-inventory correction — PR #307 merged

[PR #307](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/307) merged to `main` at `5eb906efdd3413cfd8851506f6863daa8afa0dfc`. The reusable four-digit contiguous inventory is shared by static readiness, the actual migration executor and fresh-migration evidence generation. The current exact-main report at `4389d05` confirms 22 contiguous migrations, 22/22 fresh applications and 22/22 idempotent skips. Historical pre-merge artifacts remain source-bound to their original revisions.
### F1.75 community authorization — PR #308 merged

[PR #308](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/308) merged at main commit `4389d05864b0113e7198bbd86eed23d192ec224c`. It revalidates active site membership inside the community-message transaction before message/notification writes and reuses the site-first helper for moderation. The final PR-context and push runs passed on head `18e9ff2`; exact-main workflow [#45962276960](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/45962276960) then passed 203/203 live PostgreSQL/Memgraph tests with zero skips, including the membership-revocation race. Scope remains limited to messaging and moderation; parent issue #124 and independent assessments #14/#25 remain open. See the [F1.75 threat model](security/F1.75-COMMUNITY-MESSAGE-MEMBERSHIP-REVOCATION-THREAT-MODEL.md) and [merged implementation report](reports/2026-11-27-VirgoScorpio-Hub-0.6.2-F1.75-Community-Message-Membership-Revocation.md).
### Community membership preserve-and-restore contract approved — issue #124 / PR #361

Removing site membership revokes access only while the membership is absent; it preserves non-left conversation membership, messages and message notifications. Re-adding the user restores access to that same history and persisted notifications. The expanded two-site regression verifies pre-removal `read_at` preservation, denial of notification-read mutation while membership is absent, unread state for absence-created notifications after rejoin, and unchanged Site B snapshots. Exact-head hosted workflow [#46467155403](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46467155403) passed on code-bearing commit `4832dbbcbecc390a8cfabbf9814cb14d064de115`: the community workflow file passed 2/2 with zero skips; PostgreSQL/Memgraph passed 219/219 across 39 serialized files with zero skips; Node 22 passed 1,162/1,162 with zero skips, Node 24's unit/security/dependency job passed, browser smoke passed 9/9, CodeQL passed, and candidate evidence consolidation passed. PR-event lockfile/SBOM attestation was skipped by design and must be regenerated on main after merge. Earlier workflows #46341158569/#46341164758 validate only the original regression version. See the [preserve-and-rejoin report](reports/2026-11-29-VirgoScorpio-Hub-Community-Membership-Preserve-Rejoin-Regression.md). Local PostgreSQL remains unavailable; hosted CI supplies the live database validation.
### F1.76 community report authorization — PR #311 merged

Report submission now revalidates active reporter membership and report-status writes revalidate current community:moderate capability inside their transactions. Issue #310 is closed. See the [F1.76 implementation report](reports/2026-11-27-VirgoScorpio-Hub-0.6.2-Community-Report-Authorization-Revocation.md).
### F1.77 community block-write authorization — PR #313 merged

Block creation and unblock now revalidate actor/target membership at the PostgreSQL write boundary using established site-first locks. Issue #312 is closed. See the [F1.77 implementation report](reports/2026-11-27-VirgoScorpio-Hub-0.6.2-Community-Block-Write-Authorization.md).

### F1.79 community profile-write authorization — PR #319 merged

Profile upserts now revalidate active site membership inside their PostgreSQL transaction using the shared site-first helper. Issue #318 is closed. See the [F1.79 implementation report](reports/2026-11-27-VirgoScorpio-Hub-0.6.2-Community-Profile-Write-Authorization.md).

### F1.78 community read-marker authorization — PR #316 merged

Conversation/message and notification read-marker writes now use transaction-time site authorization; paired conversation/notification markers commit atomically. Issue #315 is closed. See the [F1.78 implementation report](reports/2026-11-27-VirgoScorpio-Hub-0.6.2-Community-Read-Marker-Authorization-Revocation.md).

### Release boundary

VirgoScorpio Hub `0.6.2` remains private and unreleased. No SemVer increment, tag, GitHub Release, npm publication, production deployment or promotion is authorized. Canonical readiness remains NO-GO; successful CI is not production certification.

### Historical release-gate snapshot — 20 November 2026 (F1.58 latest merged at that snapshot; F1.59 then a candidate)

VirgoScorpio Hub 0.6.2 remains private, unreleased and not production-certified. F1.58 community-feed write authorization revalidation merged through [PR #228](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/228) at exact main SHA `619819230dac2e8d169ce71af7c6a41f0630cf27`, closing issue #227. Exact-main [workflow #44675989750](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/44675989750) passed all seven jobs on that SHA: Node 22.23.4 and 24.22.1 each passed 670/670 Hub and 94/94 EnginEx tests; PostgreSQL 18/Memgraph/Redis live integration passed 180/180 with zero skips; all 18 migrations applied fresh and passed idempotent re-entry; browser smoke passed 9/9; CodeQL, signed mainline lockfile/SBOM attestations and exact-source evidence consolidation passed. Source-bound readiness artifact #14601349640 is tied to the exact merge SHA; readiness remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, readyForProduction=false, NOT_PRODUCTION_CERTIFIED.
### F1.58 maintainer and assurance boundary

GitHub records zero formal review submissions on PR #228; the issue #227 review-before-merge criterion was not met. The implementation and automated checks are maintainer/automation evidence, not independent approval. Independent tenant-isolation review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED; dependency/license review #23 remains OPEN / PARTIAL. Production remains NO-GO. The default branch remains unprotected with no active rulesets. The repository is user-owned (not organization-owned); the owner account has no organization memberships, so team-specific required-reviewer rules are unavailable. The direct collaborator listing currently shows only the owner. A basic one-approval rule does not require organization migration, but it does require a trusted, distinct direct collaborator with write permission before enforcement. [Issue #230](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/230) tracks the protection policy; organization migration is optional only if team-scoped governance is later needed. See the [F1.58 implementation report](reports/2026-11-19-F1-58-COMMUNITY-FEED-WRITE-AUTHORIZATION-RACE-REPORT.md) and [full 0.6.2 release-gate report](reports/2026-11-20-VirgoScorpio-Hub-0.6.2-Release-Gate-Report.md).
### F1.59 merged runtime — graph projection envelope scope ([issue #231](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/231); parent #124)

The graph projector now requires the validated v1 PostgreSQL outbox envelope, rejects event/resource-family, tenant-site and aggregate-ID mismatches before any Memgraph write, and binds writes to normalized envelope identity. Full rebuilds construct the same v1 envelope from canonical PostgreSQL snapshot rows; content business version remains distinct from aggregate projection version. Regression coverage includes missing/mismatched envelopes, UUID case normalization, all projection families and a rebuild orchestration fixture. Full local `npm run check` passed **677 tests (674 passed, 0 failed, 3 conditional skips)**; the source-anchored tenant inventory is current. The two service-dependent live Memgraph integration tests were skipped locally because required services were not enabled; the hosted PostgreSQL/Memgraph workflows subsequently completed the service-backed validation successfully. Candidate branch `security/f1-59-outbox-projection-envelope-scope-2026-11-20`, implementation commit `bf36d356913053df069abd825e157dad400a67d2`; consolidated PR [#232](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/232) merged into main at `70e800ad33a6d376388576ce76a608f35c595b64`. Hosted push [#44798684028](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/44798684028) and PR [#44798692834](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/44798692834) checks passed on head `623a5597553ffb783d5a42f9280acd40a06227d3`, including Node 22/24, live PostgreSQL/Memgraph integration, browser/accessibility, CodeQL and evidence consolidation; mainline-only lockfile/SBOM attestation was skipped as designed for feature-branch events. The final pre-merge documentation-only PR head was `c46bf837db19d0feeff1d27cfe90aff33e47588c`; F1.59 runtime code remains unchanged from code head `623a5597553ffb783d5a42f9280acd40a06227d3`. Fresh branch push [#44804183335](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/44804183335) and PR [#44804193472](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/44804193472) each passed 7/7 jobs (mainline-only attestation skipped by design), including Node 22/24, live PostgreSQL/Memgraph (180/180), 18/18 fresh/idempotent migrations, graph outage/recovery and canonical rebuild, browser/accessibility, CodeQL and evidence consolidation. Those pre-merge candidate readiness artifacts recorded 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE. No schema, migration, HTTP/API, event schema, dependency, lockfile, package-version or SemVer change. Package 0.6.2 remains private/unreleased; production remains NO-GO / NOT_PRODUCTION_CERTIFIED. See the [F1.59 implementation report](reports/2026-11-20-F1-59-OUTBOX-PROJECTION-ENVELOPE-SCOPE-REPORT.md) and separate P2 [outbox consumer contract follow-up #233](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/233).

### Previous merged runtime — F1.58 ([PR #228 MERGED](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/228); issue #227 CLOSED)

The final POST /api/v1/sites/:siteId/community/feed write revalidates the active actor, selected-site membership and applicable group membership in the existing withTransaction transaction. It follows the site -> user -> selected-site memberships -> group -> group-memberships lock order, re-reads current group privacy under lock, and narrows an eligible member comment to group visibility if privacy tightens after preflight. Four deterministic post-preflight denials, one positive visibility-narrowing control and four real PostgreSQL lock-contention cases are covered; focused PostgreSQL 18 suites passed 58/58 with zero skips. No schema, migration, dependency, lockfile, endpoint, response-contract, package-version or SemVer change was introduced.

### Engineering continuity

F1.21–F1.59 bounded maintainer-hardening increments are merged. F1.58 is the immediately preceding runtime increment: community group-create authorization revalidation merged through [PR #224](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/224) at runtime SHA f60d454e80273262c9020940575aae4328fb9149, closing issue #222. Its implementation and 169/169 live integration evidence remain historical in the [F1.57 implementation report](reports/2026-11-19-F1-57-COMMUNITY-GROUP-CREATE-AUTHORIZATION-RACE-REPORT.md).

Independent tenant review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED; qualified dependency/license review #23 remains OPEN / PARTIAL. Provider integration, manual accessibility/product parity, plugin isolation, load/restore, observability, operations approval and governance gates remain missing. See [authoritative readiness](RELEASE_READINESS.md), [release evidence](RELEASE-EVIDENCE.md), and the current F1.59 implementation and 21 November mainline report.

Package version remains **0.6.2**. No SemVer increment, release tag, GitHub Release, npm publication, production-data use, or deployment is authorized.
