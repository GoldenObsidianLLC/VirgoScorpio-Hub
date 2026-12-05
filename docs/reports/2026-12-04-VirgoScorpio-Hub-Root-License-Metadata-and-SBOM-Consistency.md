# Root Package SPDX Metadata and SBOM Consistency — 4 December 2026

**Status:** Merged in [PR #423](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/423) as main commit `408071374a758e2f501e7a4451245423edde4d80` on 4 December 2026 (America/Chicago). Exact-main workflow [#47454861679](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47454861679) passed **7/7 jobs** on this SHA, including signed lockfile/SLSA provenance, signed CycloneDX SBOM, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL and canonical evidence consolidation. This narrow metadata/evidence-integrity correction contributes to [dependency review issue #23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23); it does **not** complete or close that review.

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
- Exact-head push workflow [#47451386711](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47451386711) and PR-context workflow [#47451814463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47451814463) passed all applicable jobs: Node 22/24, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL and candidate evidence consolidation. Feature-branch signing attestation was skipped by branch policy; exact-main signing is verified below.
- Exact-main live integration artifact [#15904317669](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47454861679/artifacts/15904317669) passed 273/273 tests with zero skips; 22/22 migrations applied fresh and 22/22 were idempotently skipped on re-entry. Exact-main workflow #47454861679 passed 7/7 jobs.
- Exact-main supply-chain artifact [#15904107802](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47454861679/artifacts/15904107802) verifies SLSA provenance and CycloneDX SBOM attestations bound to source `408071374a758e2f501e7a4451245423edde4d80`. `verification-summary.json` confirms `package-lock.json` and `virgoscorpio-hub.sbom.cdx.json` subjects; SBOM predicate matches the generated file. Lockfile SHA-256: `2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72`; SBOM SHA-256: `9c006d82268cea3ba041f45bef43033bc4a45afafaefc3c2d483d9b81716853c`.
- The verified CycloneDX 1.5 root component declares `GPL-2.0-or-later`; SBOM contains 200 components and 201 dependency records. Both npm audit scopes reported zero vulnerabilities. This is automated inventory and attestation evidence, not qualified third-party license approval.
- Canonical readiness artifact [#15904497691](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47454861679/artifacts/15904497691) is bound to the exact merge SHA and reports 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`, NOT_PRODUCTION_CERTIFIED / production NO-GO.
- Exact-head push workflow [#47451386711](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47451386711) and PR-context workflow [#47451814463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47451814463) passed all required applicable jobs: Node 22/24, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL and candidate evidence consolidation. Feature-branch signing attestation was skipped by branch policy.
- Hosted npm CycloneDX 1.5 evidence was inspected from dependency artifact #15903185189: root component `GPL-2.0-or-later`, 200 components, 201 dependency records, and zero unidentified component licenses. Both npm audit scopes reported zero vulnerabilities. Node 24 SBOM SHA-256: `1bbb11d0d332213200a5443103d9a5c495f056b01f3c9a3289bee23ddd5dd7fd`; package-lock SHA-256: `2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72`.
- Exact-main post-merge workflow [#47454861679](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47454861679) is the current signed lockfile/provenance, CycloneDX SBOM and readiness/evidence gate on merge SHA `408071374a758e2f501e7a4451245423edde4d80`. Do not claim mainline signing or readiness until it completes.

- `node scripts/verify.js`: passed; 241 required paths and 332 JavaScript files syntax-checked.
- Focused SBOM and license metadata tests: 12/12 passed, zero skips.
- Full unit suite, `node --test --test-concurrency=1 test/*.test.js`: 1,186 passed, 0 failed, 3 skipped (1,189 tests total).
- `node --check scripts/generate-sbom.js`: passed.
- `git diff --check`: passed.

The local `npm run sbom` attempt was denied by the computer permission policy and was not treated as a pass. Hosted candidate CI did execute `npm run sbom`; its retained CycloneDX artifact was inspected. Exact-main attestation and SBOM were subsequently verified in workflow #47454861679.

## Remaining issue #23 acceptance work

Issue #23 remains **OPEN / PARTIAL**. This change addresses only root package SPDX metadata and root-component SBOM consistency. The outstanding acceptance items remain:

1. Obtain the four Aikido dependency finding records individually and reconcile each package, advisory/CVE, resolved version, transitive path, fix version, and lockfile impact against this exact candidate graph.
2. Complete a qualified review of GPL/LGPL distribution and compatibility, including the optional Sharp/libvips platform packages and bundled third-party libraries.
3. Complete the independent SBOM completeness and notice assessment.
4. Record a named qualified reviewer, review date, exact reviewed commit, retained evidence, risk decisions, and sign-off.

The previous Aikido report supplied only aggregate counts (3 Medium, 1 Low) without the individual records. Those findings cannot responsibly be mapped to packages or declared remediated from aggregate counts alone.

## Release boundary

No dependency version, runtime code path, schema, migration, API, submodule, package version, or SemVer change is included. No tag, publication, deployment, production data test, or production promotion is authorized. Package `virgoscorpio-hub@0.6.2` remains private and unreleased. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**.
