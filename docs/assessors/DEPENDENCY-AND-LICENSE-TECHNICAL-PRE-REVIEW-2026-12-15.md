# Dependency and license technical pre-review — 15 December 2026

**Formal gate:** issue [#23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23) — OPEN / PARTIAL.
**Review type:** automation-assisted technical preparation; not an independent review, legal advice, license clearance, or distribution approval.
**Package:** `virgoscorpio-hub@0.6.2` (private, unreleased).
**Runtime-bearing source reviewed:** `28d2d198cd1ef4c345e97e0a585d58fb90542bbd` (PR #498).
**Latest finalized exact-main evidence checkpoint at preparation:** `c892c187f2440a077ea0f080c3970f8a2d7b8123` (PR #501; documentation-only; no package, lockfile, dependency, submodule, or runtime changes). PR #502 is a documentation-only follow-up; its exact-head CI is the merge gate and it does not change runtime evidence subjects.
**Exact-source workflow:** [#49351781242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242), 7/7 jobs passed on the runtime-bearing SHA.
**Evidence artifacts:** dependency [#16791786302](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16791786302); installed tree [#16790697795](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16790697795); signed attestations [#16791541496](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16791541496); canonical readiness [#16790468641](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242/artifacts/16790468641).

## 1. Executive disposition

The machine evidence is internally consistent for the exact runtime-bearing source:

- Clean dependency installation and npm audit completed successfully.
- Full and production npm audits each report **0 vulnerabilities**.
- CycloneDX 1.5 reports **200 components / 201 dependency records**.
- The SBOM's **428/428** dependency edges match the lockfile graph.
- The installed tree matches all installed required paths; 23 absent paths are explicitly optional.
- Signed SLSA provenance and CycloneDX SBOM attestation verify the exact lockfile and SBOM subjects.
- CodeQL passed in the exact-main workflow.

The human/legal review is **not complete**. GPL-2.0-or-later is declared for the Hub root package and EnginEx. Fourteen optional Sharp/libvips platform components carry LGPL-3.0-or-later or compound Apache/LGPL/MIT expressions. The bundled libvips third-party notices/source correspondence and distribution obligations require a qualified review. No compatibility or compliance conclusion is made here.

Do not create `artifacts/evidence/dependency-sbom-codeql.json`, mark the gate PASS, or close issue #23 based on this pre-review. The formal artifact must record an accountable human reviewer, exact-SHA disposition, and any authorized risk acceptance.

## 2. Source and provenance identity

| Item | Verified value |
|---|---|
| Repository | `GoldenObsidianLLC/VirgoScorpio-Hub` |
| Runtime source revision | `28d2d198cd1ef4c345e97e0a585d58fb90542bbd` |
| Runtime package | `virgoscorpio-hub@0.6.2` |
| Node.js / npm | `v26.15.0` / `11.19.1` |
| Lockfile SHA-256 | `306070ef92e70b11d0e2bf43d2ce1b3f6ed60f41fd40fad1f50fe41961e281ca` |
| CycloneDX SBOM SHA-256 | `640264799356587508718794adf12a169ede4e72fbdba54620190b3badaa655d` |
| EnginEx gitlink | `d99e021f55664f006b5e65b4a58202f9c7bc4f4b` |
| Dependency artifact archive digest | `sha256:abca113c5062fbb97fb236e010494b75e82fcb78d4065751ff3c13b0206c80f4` |
| Installed-tree artifact archive digest | `sha256:7475ee0af9ec411f715600db14a1c156bb82061060be7e910e8f133b6906e95a` |
| Attestation artifact archive digest | `sha256:209d08b27bbe3cebeceb60ae88cf0a57b098ed6939469022d7214c7b78a9bbf2` |
| Canonical readiness artifact archive digest | `sha256:3e01ed11e371015dd24a4d7ccb317dbe47e4b33623d7ba6913812b8b78f44113` |

The signed verification summary binds `package-lock.json` and `virgoscorpio-hub.sbom.cdx.json` to the source revision above; it reports `sbomPredicateMatchesGeneratedFile=true`. The provenance workflow identity is `.github/workflows/ci.yml` on `refs/heads/main`. This is source-bound automation evidence, not human acceptance.

## 2A. Latest exact-main revalidation

The documentation-only PR #501 merge was revalidated on exact mainline source `c892c187f2440a077ea0f080c3970f8a2d7b8123`. This re-run confirms that the dependency graph and package lock remain unchanged while refreshing the source-bound SBOM/provenance:

- Exact-main workflow [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463) completed **7/7 jobs successfully**: Node 26.15.0 unit/security/dependency, PostgreSQL/Memgraph, browser/accessibility, CodeQL, internal SAST, signed supply-chain attestation, and evidence consolidation.
- Canonical finalized readiness [artifact #16922565402](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16922565402), archive digest `sha256:973ce204174c8e1228420dd0b11fed22829a0b410730788d58d0d3fbde363363`, is bound to `c892c187f2440a077ea0f080c3970f8a2d7b8123` and records **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**. It is finalized after exact-source producer validation; production remains NO-GO.
- Signed supply-chain [artifact #16921427550](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16921427550), archive digest `sha256:ee08c2f7b85f56c07e84b540d6098c8d3c56d2f1253c3ce0a175c61045e3e488`, verifies `package-lock.json` and the generated CycloneDX SBOM subjects for the same exact mainline source. The lockfile SHA-256 remains `306070ef92e70b11d0e2bf43d2ce1b3f6ed60f41fd40fad1f50fe41961e281ca`; the refreshed SBOM SHA-256 is `0ddc53025cf60e03783f9dd57e49c11fb829605c6915dd258e3aa7d7ce0e542a`.
- Live database producer [artifact #16920933146](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16920933146), archive digest `sha256:caf0bb9a4a7fe8a0f990692474acf9818ed4523a4480e5053a6ae04d5326a873`, records **275/275** live tests with zero failures/skips and **24/24** fresh plus **24/24** idempotent second-pass migrations.
- Installed-tree/dependency reconciliation [artifact #16920563312](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16920563312), archive digest `sha256:67515ac2dbac28647b8722278032e3efd107375228d5c27e61e82cfdf5028bee`, reports `CLEAN`/`MATCHED`, 210 lockfile paths / 208 identities, 200/200 production SBOM identities, 428/428 dependency edges, 186/186 installed paths matched, 23 optional omissions, zero required omissions/extras/mismatches, and zero full/production audit findings.
- CodeQL evidence [artifact #16920058671](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16920058671), archive digest `sha256:966036e60334b7483c99f4bfe06f6218e43eafd28744e5042d54c5a871225f18`, contains the exact run/attempt/source-bound producer manifest; the CodeQL job completed successfully.

The preliminary Node readiness snapshot retained inside the same finalized archive remains **7 PASS / 2 PARTIAL / 1 BLOCKED / 14 MISSING_EVIDENCE** because it was captured before the PostgreSQL/Memgraph producer completed. Do not mistake that preliminary snapshot for the canonical finalized report: the finalized `artifacts/release-readiness.json` and `.md` correctly promote the database gate to PASS and report **8 / 2 / 0 / 14 / 0**. This is an intentional evidence lifecycle distinction, not a new production pass.

## 3. Lockfile, install tree and SBOM reconciliation

### Lockfile

- npm lockfile format: v3.
- Package paths: **210**.
- Unique package identities: **208**.
- Direct package paths: **23**.
- Transitive package paths: **187**.
- Development package paths: **8**.
- Optional package paths: **108**.
- Integrity records: **208**.
- Third-party package entries flagged with install scripts: **0**.
- The root package has a repository-owned postinstall hook; see below.

### Installed tree

The exact-source installed-tree report is `MATCHED`:

- Expected install paths: **209**.
- Installed and matched paths: **186**.
- Explicit optional omissions: **23**.
- Missing required paths: **0**.
- Extra paths: **0**.
- Metadata mismatches: **0**.

The 23 omissions are reported as optional dependency/platform omissions, not missing required packages. This report is for the CI runner's platform; it does not prove every optional native binary is installed or exercised on every target platform.

### CycloneDX

- Format: CycloneDX 1.5.
- Components: **200**.
- Expected production identities: **200**.
- Matched production identities: **200**.
- Dependency edges: **428/428** matched.
- Missing/extra components, missing/extra edges, unresolved references, and unidentified license metadata: **0**.

### Advisories and CodeQL

- Full npm audit: **0** advisories (info/low/moderate/high/critical all zero).
- Production npm audit: **0** advisories.
- CodeQL: PASS on exact-main workflow #49351781242.
- No critical/high npm audit findings were reported in these artifacts.

A zero-advisory audit is bounded to the database and time of the run; it is not a guarantee against unknown vulnerabilities or a substitute for reviewing advisories, package maintenance, provenance, and deployment exposure.

## 4. Lifecycle and native/optional package review

The root package declares 16 runtime dependencies, 3 development dependencies, and 4 optional dependencies: `@azure/storage-blob`, `@google-cloud/storage`, `katex`, and `sharp`.

The root `postinstall` command invokes `scripts/materialize-katex-assets.js`. The script resolves the already-installed local `katex` package and copies its CSS/font assets into `apps/admin/assets/katex`; if KaTeX is absent or incomplete it exits with a safe fallback. It does not fetch remote code. The lockfile flags the root package's install script, while the dependency reconciliation reports zero third-party package install-script flags.

Sharp/libvips is the material license-review hotspot:

- Ten `@img/sharp-libvips-*@1.3.4` platform packages are marked `LGPL-3.0-or-later`.
- Four optional `@img/sharp-*@0.35.5` platform packages carry compound expressions: three `Apache-2.0 AND LGPL-3.0-or-later`, and one `Apache-2.0 AND LGPL-3.0-or-later AND MIT`.
- Platform-specific optional packages omitted from one CI installed tree remain represented in the lockfile/SBOM; their inclusion and delivery behavior must be checked for every supported deployment artifact.

## 5. License metadata inventory

The CycloneDX component metadata contains these license identifiers/expressions:

| SPDX identifier/expression | Component records |
|---|---:|
| MIT | 106 |
| Apache-2.0 | 69 |
| LGPL-3.0-or-later | 10 |
| Apache-2.0 AND LGPL-3.0-or-later | 3 |
| Apache-2.0 AND LGPL-3.0-or-later AND MIT | 1 |
| ISC | 6 |
| BSD-3-Clause | 2 |
| BlueOak-1.0.0 | 1 |
| 0BSD | 1 |
| GPL-2.0-or-later | 1 |

The root package separately declares `GPL-2.0-or-later`. The vendored EnginEx submodule at the pinned gitlink also declares `GPL-2.0-or-later`; its package metadata, LICENSE, NOTICE.md, COPYRIGHT and THIRD-PARTY-NOTICES.md were inspected at the pinned commit. The Hub root LICENSE, NOTICE.md, COPYRIGHT and THIRD-PARTY-NOTICES.md were also inspected.

The license counts are machine-extracted package metadata, not an interpretation of the actual license texts or a determination of compatibility. The EnginEx submodule has its own third-party-notice scope. The Hub's `THIRD-PARTY-NOTICES.md` does not yet enumerate every resolved transitive component's notices or bundled third-party library correspondence.

## 6. Required human/legal follow-up

1. A named maintainer must confirm the intended distribution model for the Hub and EnginEx (source, npm package, container image, hosted service, customer-delivered binaries, or combinations) and which artifacts actually ship.
2. A qualified reviewer must inspect the upstream license texts and notices for the exact versions in the lockfile, including all optional/native Sharp/libvips variants and any nested libraries described by the libvips distribution.
3. Review GPL-2.0-or-later implications for the Hub/EnginEx combination and the compatibility/distribution obligations for MIT, Apache-2.0, LGPL, BlueOak, BSD, ISC and 0BSD components. Obtain qualified legal advice for uncertain copyleft, notice, relinking, source-offer, modification, or bundling questions.
4. Confirm whether the delivered SBOM must enumerate bundled/nested libvips components and whether all applicable copyright/attribution/license notices are included in each deliverable.
5. Inspect the exact installed/bundled files for each supported target platform; do not infer platform behavior from a Linux-only runner.
6. Record advisory/source provenance and package-maintenance dispositions; create remediation issues for any actionable concern.
7. Complete the formal evidence artifact only after reviewer identity, qualifications, conflict/independence, date, exact SHA, conclusions, unresolved questions, and authorized risk acceptance (if any) are recorded.

## 7. Gate decision

**Technical automation:** PASS for the exact runtime-bearing SHA and artifacts cited above.
**Human dependency/lockfile review:** PARTIAL / not accepted.
**License/distribution compatibility:** NOT DETERMINED.
**Formal issue #23:** OPEN.
**Production readiness:** unchanged — `NOT_PRODUCTION_CERTIFIED / NO-GO`.

This report is a preparation aid. It must not be represented as a qualified legal opinion, independent assessment, formal maintainer sign-off, or authorization to publish or distribute package 0.6.2.