# Root Package SPDX Metadata and SBOM Consistency — 4 December 2026

**Status:** Maintainer remediation candidate on branch `security/dependency-root-license-metadata-2026-12-04`, based on main `6b506842f288c0a384d95857723e59504d796738`. This is a narrow metadata and evidence-integrity correction under [dependency review issue #23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23); it does **not** complete or close that review.

## Finding

The repository's human-readable license materials consistently identify the intended license for original VirgoScorpio Hub project materials as GNU GPL version 2 or, at the user's option, any later version (`GPL-2.0-or-later`). The root npm package manifest, however, did not declare a `license` property. The root entry in `package-lock.json` and the root object in `RELEASE-MANIFEST.json` consequently lacked that package-level SPDX identifier.

That metadata gap makes the package identity less explicit to npm consumers and weakens consistency checks between package metadata and the CycloneDX root component. It does not establish anything about third-party compatibility, redistribution rights, or bundled native-library obligations.

## Changes in this candidate

- Declares `GPL-2.0-or-later` in the root `package.json`, root package-lock entry, and release manifest. The lockfile diff is limited to the root metadata field; dependency versions, integrity records, dependency edges, optional dependencies, and the EnginEx gitlink are unchanged.
- Adds a scoped root-package section to `THIRD-PARTY-NOTICES.md`. It distinguishes original project materials from separately licensed dependencies, native binaries, the EnginEx submodule, and bundled transitive libraries.
- Makes `scripts/normalize-sbom.js` fail closed when the CycloneDX root component's declared license does not match the package manifest. Existing behavior for component identity, hashes, dependency edges, and provenance is unchanged.
- Adds the root package license as a distinct field in the SBOM generation summary and log. It is not mixed into the third-party dependency license counts.
- Extends regression tests to cover package/lockfile/release/notice consistency, matching and mismatched CycloneDX root licenses, and the generation-log root-license line.

The identifier was selected to match the repository's existing LICENSE, NOTICE, and COPYRIGHT statements. This metadata correction is not a qualified legal or license-compatibility opinion.

## Validation performed on the candidate worktree

- `node scripts/verify.js`: passed; 241 required paths and 332 JavaScript files syntax-checked.
- Focused SBOM and license metadata tests: 12/12 passed, zero skips.
- Full unit suite, `node --test --test-concurrency=1 test/*.test.js`: 1,186 passed, 0 failed, 3 skipped (1,189 tests total).
- `node --check scripts/generate-sbom.js`: passed.
- `git diff --check`: passed.

The local `npm run sbom` attempt was denied by the computer's local command-permission policy and therefore did not execute. The actual npm-generated CycloneDX root metadata and lockfile/SBOM attestation must be verified in hosted candidate CI before merge. No claim is made that a fresh local SBOM was generated in this run.

## Remaining issue #23 acceptance work

Issue #23 remains **OPEN / PARTIAL**. This change addresses only root package SPDX metadata and root-component SBOM consistency. The outstanding acceptance items remain:

1. Obtain the four Aikido dependency finding records individually and reconcile each package, advisory/CVE, resolved version, transitive path, fix version, and lockfile impact against this exact candidate graph.
2. Complete a qualified review of GPL/LGPL distribution and compatibility, including the optional Sharp/libvips platform packages and bundled third-party libraries.
3. Complete the independent SBOM completeness and notice assessment.
4. Record a named qualified reviewer, review date, exact reviewed commit, retained evidence, risk decisions, and sign-off.

The previous Aikido report supplied only aggregate counts (3 Medium, 1 Low) without the individual records. Those findings cannot responsibly be mapped to packages or declared remediated from aggregate counts alone.

## Release boundary

No dependency version, runtime code path, schema, migration, API, submodule, package version, or SemVer change is included. No tag, publication, deployment, production data test, or production promotion is authorized. Package `virgoscorpio-hub@0.6.2` remains private and unreleased. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**.
