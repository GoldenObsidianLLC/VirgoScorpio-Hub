# VirgoScorpio Hub 0.6.2 — PR #527 post-merge and release-gate report

**Report date:** 17 December 2026 (America/Chicago)  
**Mainline merge:** `18df85f0b0647928169a03a92a8611f21574a95c`  
**PR:** [#527 — revalidate library capability at mutation boundaries](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/527)  
**Issue closed:** [#526](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/526)  
**Exact-main workflow:** [#2760 / run 50193511829](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829) — **7/7 jobs successful**  
**Canonical readiness artifact:** [#17181616333](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829/artifacts/17181616333)

## Executive decision

PR #527 is merged. Its exact-head CI passed, and the exact-main workflow on the merge commit completed successfully with all seven jobs passing. The mainline result confirms the authorization regression, hosted database behavior, signed dependency/SBOM attestation, and revision-bound evidence consolidation.

**Production remains NOT_PRODUCTION_CERTIFIED / NO-GO.** The canonical readiness snapshot is **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, with `readyForProduction=false`. Green CI is engineering evidence, not a production certification.

## Merged change

PR #527 revalidates the current `library:manage` capability inside the same PostgreSQL transaction as each protected library mutation. It covers upload, metadata publication, source-version replacement, deletion and optimization status/variant writes. Storage and optimizer I/O remain outside the authorization lock window; compensating cleanup is preserved and regression-tested.

The seven-file PR also refreshed the source-anchored tenant-isolation inventory and Markdown capability map. Issue #526 is closed as completed. No schema, migration, dependency, public API or package-version change was introduced.

## Exact-head and exact-main validation

### PR-head workflow #2759

The PR-head workflow passed all applicable jobs on `7f184589d45e1b58c5f2a0015bd173dc29f2b727`:

- Hub unit/security: **1,420/1,420**, zero failures/skips.
- EnginEx: **94/94**, zero failures/skips.
- Hosted PostgreSQL/Memgraph: passed; the library isolation suite was **23/23**, zero skips.
- All five capability-revocation mutation paths passed, along with existing read/cross-site isolation and positive controls.
- Storage compensation passed for denied upload, source-version replacement and optimized-variant publication; staged storage objects were removed and reservations released.
- Browser/accessibility smoke, CodeQL, internal SAST diagnostics and evidence consolidation passed.
- PR-event signed lockfile/SBOM attestation was skipped by workflow design; mainline attestation was validated separately after merge.

### Exact-main workflow #2760

Workflow run **50193511829**, attempt 1, completed **7/7 jobs successfully** on merge SHA `18df85f0b0647928169a03a92a8611f21574a95c`.

| Validation | Exact-main result |
|---|---:|
| Hub unit/security tests, Node 26.15.0 | **1,420/1,420**, zero skips |
| EnginEx tests | **94/94**, zero skips |
| Live PostgreSQL/Memgraph integration | **282/282**, zero failures/skips |
| Fresh migrations | **24/24 applied** |
| Idempotent migration pass | **24/24 skipped as already applied** |
| Browser/editor/accessibility smoke | **9 passed** |
| CodeQL | **PASS**; 371 JavaScript and 2 HTML files scanned |
| Internal SAST diagnostics | **CLEAN**, complete declared scope |
| Signed lockfile/SBOM attestation | **PASS** |
| Evidence consolidation | **PASS** |
| Full and production npm audit | **0 vulnerabilities** in both scopes |

Live database evidence also confirms the WebSocket session-expiry denial regression, PostgreSQL-backed multi-node collaboration, real Redis outage/authorization fallback, Memgraph outage/outbox recovery, canonical graph rebuild and disposable service/database cleanup.

### Internal SAST diagnostic scope

The exact-source SAST artifact (#17181615222) records scanner **0.6.6**, rules **2026-12-16.1**, Node **26.15.0**, Acorn **8.19.0** and Babel parser **7.29.17**:

- 817 files enumerated; 152 JavaScript/MJS files parsed.
- 1,819,591 source bytes and 458,318 AST nodes.
- Zero findings, parse errors, unsupported files or expression-limit hits.
- Complete declared scan coverage; three measured scans were CLEAN, median **444.87 ms**, peak RSS **235,044 KiB**.

This is a clean result for the scanner's declared JS/MJS syntactic scope. It is not proof of vulnerability absence, field precision/recall, semantic authorization coverage, general interprocedural taint coverage, or complete TypeScript/JSX source coverage. The scanner remains read-only, report-only and non-blocking; CodeQL remains enabled.

### Supply-chain evidence

The exact-main workflow passed signed lockfile/SBOM attestation. CycloneDX 1.5 records **200 non-root component records plus one root metadata component record**, representing **201 unique package identities and 201 dependency records**. Full and production npm audits each report zero vulnerabilities.

## Canonical release readiness

The exact-source readiness artifact #17181616333 is bound to merge SHA `18df85f0b0647928169a03a92a8611f21574a95c` and reports:

| Status | Count |
|---|---:|
| PASS | 8 |
| PARTIAL | 2 |
| BLOCKED | 0 |
| MISSING_EVIDENCE | 14 |
| NOT_RUN | 0 |

The two PARTIAL items are:
1. **Human dependency/lockfile review:** automated `npm ci`, audit, SBOM and signed attestations passed, but qualified human dependency/license review remains open under #23.
2. **Service-less integration diagnostics:** 1 of 70 passed and 69 were skipped because services were absent. These skips are not live integration passes; the separate hosted PostgreSQL/Memgraph producer passed 282/282.

The 14 missing-evidence items remain explicitly visible in the canonical gate report: identity-provider end-to-end; ClamAV/malicious-file corpus; live cloud-provider least-privilege operations; Stripe lifecycle; full WCAG acceptance; commerce parity; community parity; plugin/container isolation; qualified dependency/SBOM/CodeQL review; load/soak/fault-injection/backup/restore; operations/release approval; production observability; and the two independent-assurance records described below.

### Solo-maintainer governance

This is a solo-developer project. Internal maintainer review, deterministic tests, hosted CI and the maintainer's own approval are the accepted engineering process. **No independent PR reviewer or external security assessor is a merge prerequisite, and none will be solicited.**

Issues #14 (tenant/site review) and #25 (platform security assessment) remain **NOT PERFORMED**. Their corresponding evidence rows remain missing in the generated readiness artifact because no independent assessment was performed; that status must not be described as a completed review. These records do not gate ordinary maintainer PR merges. Other missing product, provider, operational and release evidence remains separately tracked.

## Release and SemVer boundary

- Package `0.6.2` remains private and unreleased.
- No version bump, tag, GitHub Release, publication, deployment or production promotion occurred.
- The previously documented recommendation remains **0.7.0** for the next public release because the Node.js 26-only runtime and required membership Checkout `Idempotency-Key` are breaking contracts.
- This report does not authorize production-data testing or external-provider execution.

## Next roadmap gate — issue #445

Continue the internal JavaScript/TypeScript SAST workstream with a bounded real-callsite review:

1. Map protected read/write route families to canonical tenant/capability authorization helpers.
2. Include the newly merged library mutation boundary as a representative source-to-sink/authentication callsite.
3. Inventory known-safe wrappers and concrete false-positive/false-negative examples.
4. Add a rule only if a deterministic AST-level contract can distinguish unsafe flows from reviewed safe patterns without broad heuristic matches.
5. Preserve explicit unsupported-language and interprocedural limitations, deterministic redacted evidence, resource bounds and positive/negative fixtures.

Do not promote the scanner to a required CI gate from synthetic metrics or a clean scan alone. Keep CodeQL, npm audit, SBOM and signed provenance checks active. Issue #445 remains open.

## Evidence references

- PR #527 exact-head workflow: [#2759 / run 50183572664](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50183572664).
- Exact-main workflow: [#2760 / run 50193511829](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829).
- Canonical readiness archive: [artifact #17181616333](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829/artifacts/17181616333).
- Internal SAST diagnostics: [artifact #17181615222](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829/artifacts/17181615222).
- Live PostgreSQL/Memgraph evidence: [artifact #17179534275](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829/artifacts/17179534275).
- Signed supply-chain evidence: [artifact #17181201953](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50193511829/artifacts/17181201953).
