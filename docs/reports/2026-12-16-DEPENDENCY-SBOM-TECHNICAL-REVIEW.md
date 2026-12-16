# Dependency and SBOM technical review — 16 December 2026

**Tracking:** issue #23 · gate `dependency-sbom-codeql`
**Candidate source:** `f15d9a5d69b78a51e01004d76749ee16a90f8e56`
**CI evidence:** workflow #49784387589, run attempt 1, all 7 jobs passed
**Dependency artifact:** #16992847836
**Supply-chain attestation artifact:** #16993441594
**Canonical readiness artifact:** #16991269428

## Executive disposition

The exact-main dependency and supply-chain automation is healthy:

- Fresh CI install and unit/security/dependency job passed on Node.js 26.15.0 / npm 11.19.1.
- Full and production npm audit reports both state `found 0 vulnerabilities`.
- CycloneDX 1.5 SBOM generated from the committed lockfile with 200 components and 201 dependency records.
- All 200 SBOM components contain an identified SPDX license ID or expression.
- Signed dependency-lockfile/SBOM attestation job passed for the exact candidate.
- CodeQL passed in the same exact-main workflow.

**Gate disposition remains OPEN / PARTIAL.** These results do not constitute a qualified human license/distribution review, full notice/source-obligation review, or signed acceptance of license compatibility. No formal `dependency-sbom-codeql.json` gate record is created by this report.

## Exact-source integrity

| Item | Result |
| --- | --- |
| Source SHA | `f15d9a5d69b78a51e01004d76749ee16a90f8e56` |
| Workflow | #49784387589 — 7/7 jobs successful |
| Node.js / npm | 26.15.0 / 11.19.1 |
| Lockfile | 106,680 bytes |
| Lockfile SHA-256 | `57f4f3490cef2872e9c75475cc799db71722349bb123f42c32fc03a874e85a14` |
| SBOM | CycloneDX 1.5; 200 components; 201 dependency records |
| SBOM SHA-256 | `968c8311795b18c6e277b19aa74d0ca2c28e95ab06fae3116c0004a346d47b61` |
| Full npm audit | 0 vulnerabilities |
| Production npm audit | 0 vulnerabilities |
| CodeQL | Passed |
| Lockfile/SBOM attestation | Passed |

The SBOM was generated with `npm sbom --sbom-format=cyclonedx --package-lock-only --omit=dev`. The production inventory intentionally omits development-only packages; it is not a complete inventory of development tooling.

## Dependency-tree shape

- The root manifest declares 16 required dependencies, 4 optional dependencies and 3 development dependencies.
- The production SBOM records 20 direct root dependency edges (required plus optional) and 200 non-root components.
- SBOM scope metadata classifies 93 components as required and 107 as optional.
- The lockfile contains 210 package records including the root record. Eight development-only package records are omitted from the production SBOM; the local `enginex-ai-native@7.0.0` file dependency is represented in the SBOM.
- The local EnginEx package declares `GPL-2.0-or-later`; the SBOM carries that license metadata. The lockfile's local `file:vendor/enginex` package record does not duplicate a registry license field, so the package manifest remains the source for that metadata.
- Optional packages include Azure and Google Cloud storage SDKs, KaTeX, Sharp and Sharp's platform-specific optional binaries. Optionality does not mean the package is absent from every install; resolution depends on platform and install configuration.

## License metadata inventory

All 200 SBOM components have an identified license ID or expression:

| SPDX identifier / expression | Components |
| --- | ---: |
| MIT | 106 |
| Apache-2.0 | 69 |
| LGPL-3.0-or-later | 10 |
| ISC | 6 |
| BSD-3-Clause | 2 |
| 0BSD | 1 |
| BlueOak-1.0.0 | 1 |
| GPL-2.0-or-later | 1 |
| Apache-2.0 AND LGPL-3.0-or-later | 3 |
| Apache-2.0 AND LGPL-3.0-or-later AND MIT | 1 |
| **Total** | **200** |

The LGPL-containing components are the `@img/sharp-libvips-*` platform packages and optional Sharp WebAssembly/Windows packages. The SBOM generation log enumerates the exact 14 components carrying LGPL terms or combined LGPL expressions. The root application and local EnginEx package both declare `GPL-2.0-or-later`.

**Required legal/licensing follow-up:** SPDX metadata is an inventory, not proof of license compatibility or compliance. In particular, the LGPL-3.0-or-later and combined Apache/LGPL expressions require a qualified review of the actual distribution model, native-library linkage, optional-platform packaging, source/notice obligations and selected GPL version. This report makes no legal conclusion or risk acceptance.

## Install-script and local-package review

- The lockfile marks only the root package as having an install script; no registry dependency package record is marked with `hasInstallScript`.
- The root `postinstall` command runs `scripts/materialize-katex-assets.js`.
- The script resolves the local KaTeX package, copies its stylesheet and only font filenames matching a fixed `KaTeX_*.woff`, `.woff2` or `.ttf` allowlist into the admin asset directory.
- If KaTeX is absent or its expected files are incomplete, the script exits without fetching external content and preserves the escaped-text fallback.
- The vendored EnginEx dependency is a local file/submodule dependency, not a registry tarball. Its package manifest declares its license and runtime metadata; its pinned submodule commit is recorded separately by source-tree evidence.

This is a static inspection of the current install hook and manifests, not a source-code audit of every transitive dependency or a reproducible-build certification.

## Findings and remaining work

1. **No current npm advisory:** full and production audits are clean for this exact candidate. The prior `semver@7.8.5` advisory is remediated by the lockfile pin to `7.8.6`; no suppression or risk acceptance is used.
2. **SBOM license metadata complete:** 200/200 components have an identified license ID/expression. Metadata presence does not verify bundled license texts, copyright notices, source offers or redistribution obligations.
3. **LGPL terms need qualified review:** 14 components carry LGPL-3.0-or-later terms, including combined expressions. Review must be tied to actual platform-specific packaging and distribution behavior.
4. **Development dependency scope:** the production SBOM omits development-only packages by design. Retain a separate dev-tooling inventory for maintainer/security review; do not describe this production SBOM as the complete development environment.
5. **Local vendor provenance:** EnginEx is sourced from the pinned local submodule. Preserve the gitlink SHA, license and provenance in release materials; do not treat the local file dependency as an npm-registry package.
6. **Formal acceptance remains open:** obtain and retain qualified dependency/license/distribution review, reconcile all package notices and selected license obligations, then create the formal gate evidence only when every acceptance criterion is supported.

## Limitations

- No legal opinion, license compatibility ruling, copyright/NOTICE completeness certification or distribution authorization is provided.
- No live provider credentials or cloud storage lifecycle tests were performed by this review.
- No production deployment, release, publication, tag or risk acceptance occurred.
- SBOM completeness is limited to the exact lockfile and the production `--omit=dev` generation scope described above.
- CI success and zero npm advisories do not satisfy the separate tenant, provider, operational or independent security gates.
