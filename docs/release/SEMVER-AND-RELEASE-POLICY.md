# Semantic versioning and release publication policy

**Applies to:** VirgoScorpio Hub root package and source releases  
**Current manifest:** `0.6.2` (`private: true`)  
**Next intended stable version:** `0.7.0`  
**Current disposition:** no production certification; no stable release or package publication

## Version classification

Use the root package version as the product SemVer source of truth. Keep `package.json`, the root `package-lock.json` package metadata, release manifest, changelog and generated release evidence consistent whenever a version is actually advanced.

| Change | Version action |
|---|---|
| Documentation, tests, CI, generated inventories, evidence-only or internal tooling changes that do not change shipped behavior | No product version bump. Record under `Unreleased`. |
| Backward-compatible bug fix to shipped behavior | Patch: `X.Y.(Z+1)`. |
| Backward-compatible capability or public API addition | Minor: `X.(Y+1).0`. |
| Breaking public API, required runtime, persisted-data, migration, or operational contract change | Before `1.0.0`: minor `0.(Y+1).0` (pre-1.0 contracts may change incompatibly). From `1.0.0` onward: major `(X+1).0.0`. |
| Candidate build before stable release | SemVer prerelease such as `X.Y.Z-alpha.N`, `beta.N`, or `rc.N`; never label a candidate stable. |

Do not bump a product version merely because a PR merged, tests were added, or a report was refreshed. A version describes the product contract, not the number of commits.

## Pre-1.0 compatibility policy

While the product remains at `0.y.z`, the public API and runtime contract are explicitly under initial development. A backward-incompatible change may therefore advance the minor version (`0.(Y+1).0`) rather than the patch version; this is consistent with SemVer's special treatment of `0.y.z`. Reserve `1.0.0` for the first declared stable public contract. After `1.0.0`, backward-incompatible public contract changes require a major increment.

## Current version decision

The root package remains `0.6.2` and `private: true`. The next intended stable version is `0.7.0`, not `0.6.3`, because the accumulated unreleased contract includes the Node.js 26-only runtime requirement and mandatory membership Checkout `Idempotency-Key` behavior. This is a pre-1.0 minor increment that intentionally carries breaking changes; it is not a SemVer major release. The recent PRs #512 and #513 are test/documentation-only tenant-isolation regressions and do not themselves advance SemVer.

Do not change the manifest to `0.7.0` until a release candidate is intentionally assembled and its complete package/lockfile/release-manifest metadata can be validated together. Do not publish the package while `private: true`; any future change to package visibility must be an explicit release decision after qualified license/distribution review.

## Tagging and publication

1. **Ordinary merges:** no version tag and no release publication for documentation-, test-, CI-, or evidence-only changes.
2. **Prerelease candidate:** after a deliberate candidate cut, update all version-bearing metadata, run the strict release-readiness check and exact-source CI, generate and verify SBOM/provenance, then create an immutable `vX.Y.Z-rc.N` tag and a clearly marked GitHub prerelease. Candidate publication is not production approval.
3. **Stable release:** create immutable `vX.Y.Z` only after strict readiness is true, all required evidence gates are accepted, dependency/license/distribution obligations are cleared, operational and release-owner approvals are recorded, and the exact tagged source has passing CI and attestations.
4. **Package registry:** publish only when the package is intentionally made publishable, license/NOTICE/source obligations are validated, registry access and provenance are configured, and the stable or approved prerelease publication is explicitly selected. Use a prerelease dist-tag such as `next`; never move `latest` to an RC.
5. **No retroactive retagging:** never move or overwrite an existing release tag. Correct a release by issuing a new SemVer version and documenting the supersession.

## Current release gate

As of exact main `ffd532e9c0b786c15b80e539bd1ee7ce9d9dc776`, post-merge workflow #50415689730 attempt 2 passed 7/7 and canonical readiness archive #17278393801 records 8 PASS, 2 PARTIAL, 0 BLOCKED, 14 MISSING_EVIDENCE and 0 NOT_RUN. It reports `readyForProduction=false` and `NOT_PRODUCTION_CERTIFIED`. Therefore:

- No stable tag, GitHub stable release, npm publication, deployment, or production promotion is authorized by the current readiness evidence.
- The package remains private/unreleased at `0.6.2`.
- `0.7.0` remains the planned next stable SemVer, pending the release gates above.
- Maintainer-authored regression evidence does not substitute for independent security/tenant acceptance, live provider lifecycle tests, or operational approval.

## Release checklist ownership

Every future release PR must include:
- Proposed SemVer and explicit breaking/non-breaking rationale.
- Synchronized package, lockfile, release-manifest and changelog versions.
- Exact source SHA and strict readiness result.
- Exact-source CI, integration, browser/accessibility and security evidence.
- SBOM, dependency audit, provenance/attestation and license/NOTICE disposition.
- Tag name, GitHub release classification (prerelease/stable), and any package registry channel.
- A clear statement of what is not certified or not included.

A release must fail closed if any required artifact is stale, missing, incomplete, or bound to a different source revision.
