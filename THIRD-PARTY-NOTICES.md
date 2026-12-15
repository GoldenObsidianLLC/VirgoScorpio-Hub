# Third-Party Notices

## VirgoScorpio Hub root package

The root package virgoscorpio-hub declares GPL-2.0-or-later, matching package.json, package-lock.json, and RELEASE-MANIFEST.json. The identifier describes the intended license for original project materials; it is not a qualified compatibility or distribution-obligations determination for separately licensed dependencies, optional native binaries, the EnginEx submodule, or bundled transitive libraries. The 15 December source-bound automation-assisted technical pre-review is at docs/assessors/DEPENDENCY-AND-LICENSE-TECHNICAL-PRE-REVIEW-2026-12-15.md; the earlier maintainer pre-review is at docs/reports/2026-12-02-VirgoScorpio-Hub-Dependency-SBOM-Maintainer-PreReview.md. The current SBOM records 200 components / 201 dependency records, including ten optional Sharp/libvips LGPL-3.0-or-later components and four optional Sharp platform components with compound Apache/LGPL/MIT expressions. These are machine metadata observations, not a compatibility or compliance conclusion. Formal dependency/license review issue #23 remains OPEN / PARTIAL pending qualified human review and distribution/notice disposition.

## EnginEx 7.0.0

VirgoScorpio Hub links EnginEx 7.0.0 as a Git submodule at **vendor/enginex/**. The canonical source repository is [GoldenObsidianLLC/EnginEx](https://github.com/GoldenObsidianLLC/EnginEx). Current original EnginEx project materials controlled by the maintainers are licensed under GNU GPL-2.0-or-later; see the submodule's LICENSE, COPYRIGHT, and NOTICE.md files.

The direct dependencies listed in the Hub package manifest are third-party software and retain their respective licenses. A release build must generate and review a package lockfile, produce a software bill of materials (SBOM), and run a license and vulnerability scan before distribution.

The submodule is pinned to an exact commit in the Hub Git tree. CI and automated source checkouts must initialize submodules recursively so the renderer, tests, schemas, and release evidence are present.