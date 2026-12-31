# Hosted Internal SAST Diagnostics

> **Status:** Non-blocking diagnostics only. This job does not gate merges, releases or production promotion and does not replace CodeQL or independent assurance.

## Latest exact-main hosted scan — 31 December 2026 (PR #714 merge SHA)

Source SHA `8a895c57620cd860497dbb46a455911f0042eaaa`; exact-main workflow [#3705](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/52871697050) passed all 7/7 jobs. Internal SAST diagnostic artifact [#18290976885](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/52871697050/artifacts/18290976885) was generated on attempt 1. Scanner 0.6.9 / rules 2026-12-18.2; Node 26.15.0; npm 11.19.1; Acorn 8.19.0; Babel parser 7.29.17; runner image `ubuntu24/20261129.29.1`.

- One warm-up plus three measured scans; all three measured samples were CLEAN, coverage-complete and stable on the exact merge SHA, with zero findings, parse errors, unsupported files, skipped source files or expression-limit hits.
- 947 repository paths enumerated; 191 JavaScript/MJS files parsed (190 `.js`, one `.mjs`); 2,298,761 source bytes and 574,872 AST nodes.
- Measured min / median / max: 442.59 / 477.66 / 544.91 ms; observed peak RSS: 242,436 KiB.
- No first-party TypeScript, TSX or JSX modules were parsed in this run; Babel parser support remains fixture-validated, not first-party language coverage.
- Artifact retention expires 14 January 2027. Preserve the workflow artifact with the source revision when retaining release evidence.

This is a bounded, read-only, non-blocking diagnostic. CLEAN describes only completion without findings in the declared JS/MJS inventory; it does not establish field precision/recall, arbitrary interprocedural coverage, absence of vulnerabilities, p95/capacity, an approved performance budget or production readiness. CodeQL and the other required security/supply-chain checks remain separate controls.

---

## Previous exact-main hosted scan — 19 December 2026 (superseded by 31 December scan)

Source SHA `ffd532e9c0b786c15b80e539bd1ee7ce9d9dc776`; exact-main workflow [#50415689730](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50415689730), attempt 2, passed 7/7 jobs. Artifact [#17279527631](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50415689730/artifacts/17279527631). Scanner 0.6.9 / rules 2026-12-18.2; Node 26.15.0; npm 11.19.1; Acorn 8.19.0; Babel parser 7.29.17; runner image `ubuntu24/20261129.29.1`.

- One warm-up plus three measured scans; CLEAN / complete / stable, zero findings, parse errors, unsupported files, skipped source files or expression-limit hits.
- 822 repository paths enumerated; 152 JS/MJS files parsed; 1,829,812 bytes; 460,802 AST nodes.
- Measured min / median / max: 319.79 / 326.10 / 355.41 ms; peak RSS: 229,540 KiB.
- No TS/TSX/JSX source modules were present; Babel support remains synthetic-fixture validated.
- Canonical readiness archive [#17278393801](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50415689730/artifacts/17278393801) remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE; `readyForProduction=false`, NOT_PRODUCTION_CERTIFIED / NO-GO.

This is a bounded report-only diagnostic, not proof of absence, field precision/recall, p95, capacity or an approved performance budget. Keep CodeQL active.


---

## Prior same-source hosted measurements — 18 December 2026 (PR #538 code-bearing SHA)

Source SHA `67a29494d2e92b2db124a8a0f75936442548bf86`; exact-main workflow [#50407359369](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50407359369). Scanner 0.6.9 / rules 2026-12-18.2; Node 26.15.0; npm 11.19.1; Acorn 8.19.0; Babel parser 7.29.17; runner image `ubuntu24/20261129.29.1`.

| Attempt | Artifact | Measured min / median / max | Peak RSS |
|---|---|---:|---:|
| 1 | [#17275665839](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50407359369/artifacts/17275665839) | 323.51 / 323.91 / 357.77 ms | 234,884 KiB |
| 2 (same SHA rerun) | [#17279398145](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50407359369/artifacts/17279398145) | 389.57 / 391.50 / 403.68 ms | 220,364 KiB |

Both attempts ran one warm-up plus three measured scans and were stable CLEAN/complete with zero findings. Each enumerated 822 repository paths, parsed 152 JS/MJS files, processed 1,829,812 bytes and visited 460,802 AST nodes; parse errors, unsupported files, skipped source files and expression-limit hits were zero. No TS/TSX/JSX source files were present in this checkout; Babel support remains synthetic-fixture validated.

The same-SHA medians differ by approximately 20.9%; peak RSS differs by approximately 6.2%. Runner image/toolchain match, but host identity is not retained. Treat these as separate hosted job-attempt observations, not a controlled host-to-host benchmark. They do not establish p95, capacity, precision/recall, vulnerability absence or an approved performance budget. The proposed 1,000 ms / 256 MiB values remain unapproved. Keep the scanner report-only/non-blocking and CodeQL active.

The canonical readiness archive [#17276105780](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50407359369/artifacts/17276105780) records 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE, with `readyForProduction=false`. See the [19 December release-gate report](../reports/2026-12-19-VirgoScorpio-Hub-Release-Gate-and-Roadmap-Report.md).

---

## Historical exact-main scan — 16 December 2026 (superseded by the same-source PR #538 measurements above)

Source SHA db2ed100727b667432a37c14e1c0dc7b86330c2b; workflow [#49774357989](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49774357989). This is a documentation-only successor to application-source SHA 5b10322ceaace9857c01f86a1a80ceab73833543. Scanner 0.6.5 / rules 2026-12-12.1; Node 26.15.0; npm 11.19.1; Acorn 8.19.0; Babel parser 7.29.17; runner image ubuntu24/20261129.29.1.

| Attempt | Artifact | Measured min / median / max | Peak RSS |
|---|---|---:|---:|
| 1 | [#16987106424](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49774357989/artifacts/16987106424) | 365.41 / 388.39 / 425.05 ms | 245,356 KiB |

The scan was CLEAN / complete / stable with zero findings. It enumerated 799 files, parsed 151 JS/MJS files, processed 1,803,900 bytes and visited 454,308 AST nodes; parse errors, unsupported files and expression-limit hits were zero. No TS/TSX/JSX source files were present in this checkout; Babel parser support remains synthetic-fixture validated.

This is one exact-main sample, not a performance budget or precision/recall result. The prior two attempts 3 and 4 below measured application-source SHA 5b103 (before documentation-only PR #507); do not pool their medians with this different source revision. The release-readiness artifact [#16987995947](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49774357989/artifacts/16987995947) remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN and NOT_PRODUCTION_CERTIFIED.

## Prior same-source repeat attempts — 16 December 2026 (application-source SHA 5b103; before documentation-only PR #507)

Source SHA 5b10322ceaace9857c01f86a1a80ceab73833543; workflow [#49764773831](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49764773831). Scanner 0.6.5 / rules 2026-12-12.1; Node 26.15.0; npm 11.19.1; Acorn 8.19.0; Babel parser 7.29.17; runner image ubuntu24/20261129.29.1.

| Workflow attempt | Artifact | Measured min / median / max | Peak RSS |
|---|---|---:|---:|
| 3 | [#16982333063](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49764773831/artifacts/16982333063) | 309.68 / 311.99 / 326.19 ms | 228,068 KiB |
| 4 | [#16983949028](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49764773831/artifacts/16983949028) | 445.46 / 477.09 / 568.52 ms | 242,640 KiB |

Both attempts ran one warm-up plus three measured scans and were stable CLEAN/complete with zero findings. Each enumerated 798 files, parsed 151 JS/MJS files, processed 1,803,900 bytes and visited 454,308 AST nodes; parse errors, unsupported files and expression-limit hits were all zero. No TS/TSX/JSX source files were present in this checkout; Babel parser support is covered by synthetic fixtures.

Attempt medians differ by 52.9%; peak RSS differs by 6.4%. The runner image/toolchain match, but host identity is not retained. Treat these as separate hosted job-attempt observations, not a verified host-to-host benchmark. The variation argues against combining them into a performance budget. They do not establish p95, capacity, precision/recall, vulnerability absence or rollout acceptance. Keep the scanner report-only/non-blocking and CodeQL active. See the [rule-level fixture and precision checkpoint](../reports/2026-12-16-INTERNAL-SAST-PRECISION-CHECKPOINT.md).

## Historical exact-main sample — 15 December 2026 (superseded)

Source revision `c892c187f2440a077ea0f080c3970f8a2d7b8123`; workflow [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463), artifact [#16921406222](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463/artifacts/16921406222). Scanner 0.6.5 / rules 2026-12-12.1, Acorn 8.19.0, Babel parser 7.29.17; Node v26.15.0, npm 11.19.1, Ubuntu 24.04 image `ubuntu24/20261129.29.1`.

- One warm-up plus three measured samples; all CLEAN, zero findings, complete coverage and same source revision.
- 795 files enumerated; 151 JavaScript files parsed; 1,799,935 bytes; 453,190 AST nodes visited; zero parse errors, unsupported files, node/source limits or expression-limit hits.
- Measured elapsed min/median/max: 317.95 / 318.18 / 341.70 ms; peak RSS: 232,728 KiB.
- Stable within this run. This single run is descriptive only; it does not establish host-to-host variance, p95, precision/recall, absence of vulnerabilities, or a performance budget. Keep the scanner report-only/non-blocking and CodeQL active.

## Purpose

The internal JavaScript/TypeScript SAST scanner previously had local Node 22/24 timing samples but no source-bound hosted-runner measurements. The workflow now captures repeatable observations on pull requests and mainline pushes so maintainers can review runtime, memory, coverage and finding behavior on the actual CI runner.

## Execution contract

- Workflow job: `Internal SAST diagnostics (non-blocking)`.
- Runs on pull-request events and pushes to `main`; Ubuntu 24.04, with the current supported application runtime Node 26.15.0 and pinned npm CLI 11.19.1. Earlier Node 22/24 measurements below are historical and are not current supported-runtime claims. Each run uploads a separate artifact recording the actual npm and hosted-runner image versions.
- Installs the committed dependency graph with lifecycle scripts disabled. No dependency or lockfile changes are made.
- Runs the repository scanner four times per runtime: one warm-up pass followed by three measured samples. All four use the scanner's existing bounded defaults: 2,000 source files, 1 MiB per file, 100,000 AST nodes per file, and 5,000 findings. The warm-up is excluded from timing summaries.
- Records each pass's elapsed milliseconds, RSS before/after and process peak RSS in Linux KiB, plus Node/platform/architecture, scanner/rule/parser versions, source revision, checkout SHA, PR head SHA, workflow run/attempt, coverage counters and finding counts by rule/severity. The three measured samples are summarized with min/median/max elapsed time and stability indicators for scan status, finding count, coverage completeness and source revision.
- Stores up to 1,000 minimized finding records containing only rule ID, severity, confidence, repository-relative path, line and stable fingerprint. It omits finding messages and source material; the diagnostics wrapper does not include source text, raw expressions, credentials, stack traces or exception messages.
- Creates a randomly suffixed, owner-only directory with `fs.mkdtempSync` under the hosted runner's temporary directory (outside the checked-out repository), writes the report with owner-only file permissions, then uploads it as a run-specific artifact with 14-day retention.

## First exact-main observation — 12 December 2026

Source SHA `7838060b69c907e91861fb9428afe78d3009583d`; exact-main workflow [#48948092031](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48948092031) passed 9/9 jobs, including both diagnostic jobs and signed lockfile/SBOM attestation. Runner image was `ubuntu24/20261129.29.1`, npm 11.20.0; Acorn 8.19.0 and Babel 7.29.17 were used.

| Runtime | First pass | Repeat pass | Peak RSS | Artifact |
|---|---:|---:|---:|---|
| Node 22.23.4 | 634.49 ms | 410.85 ms | 162,284 KiB | [#16604868337](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48948092031/artifacts/16604868337) |
| Node 24.22.1 | 693.61 ms | 434.48 ms | 291,160 KiB | [#16604973167](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48948092031/artifacts/16604973167) |

Both scans enumerated 764 files, parsed 145 JavaScript files and processed 1,696,642 source bytes. Both reported **PARTIAL**, one expression-limit file, five request-source expression-depth-limit hits and zero findings. PARTIAL must not be represented as CLEAN. The two-pass timings are one workflow observation per runtime; they are not a median/p95, capacity claim, precision acceptance or performance budget. Repeat on comparable exact source revisions and retain artifacts before setting acceptance criteria.

## Latest exact-main observations — 12 December 2026 (PR #485)

Source SHA `4e2759e3064787da2ff8f6b857aa1dd951dc73ba`; exact-main workflow [#48952447902](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902) passed 9/9 jobs on attempt 1. Diagnostic-only reruns on attempts 2–5 also completed successfully; all non-diagnostic required jobs passed on attempt 1. Runner image: `ubuntu24/20261129.29.1`; npm 11.20.0; Acorn 8.19.0; Babel 7.29.17. Scanner 0.6.5; rules 2026-12-12.1.

| Runtime | Same-SHA samples | First-pass median (range) | Repeat-pass median (range) | Peak RSS median (range) | Artifacts |
|---|---:|---:|---:|---:|---|
| Node 22.23.4 | 3 | 703.62 ms (682.40–904.38) | 398.94 ms (380.70–547.59) | 166,828 KiB (166,668–172,148) | [#16606594505](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902/artifacts/16606594505), [#16609681328](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902/artifacts/16609681328), [#16610136158](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902/artifacts/16610136158) |
| Node 24.22.1 | 3 | 872.49 ms (495.01–903.08) | 559.19 ms (352.13–571.35) | 246,616 KiB (241,952–269,820) | [#16606739412](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902/artifacts/16606739412), [#16609882236](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902/artifacts/16609882236), [#16609723192](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902/artifacts/16609723192) |

All six exact-SHA scans enumerated 765 files, parsed 145 JavaScript files and processed 1,698,522 source bytes. All reported **CLEAN / complete**, zero findings, zero expression-limit files/hits, zero parse errors and zero unsupported files. The previous five request-source depth-limit hits were in `scripts/ci-evidence.js`, which has no recognized `req`/`request` parameter source; PR #485 now skips that irrelevant traversal while retaining outer-scope request bindings and reports bounded paths for genuine limit hits.

Three samples per runtime provide a small same-SHA diagnostic baseline, not p95, capacity evidence, precision acceptance or an approved performance budget. The Node 24 first-pass range is relatively wide; collect additional samples before drawing a stable latency conclusion. The scanner remains report-only/non-blocking.

## Latest exact-main baseline — 12 December 2026 (PR #491)

Mainline docs-only SHA `30d1f82d5f031614842005687cdaeca821d5c906`; latest runtime-bearing application SHA `64e847ef77757aa96883b72c2a8063c1eddb155f`. Exact-main workflow [#49007152316](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49007152316) passed 9/9. Runner image `ubuntu24/20261129.29.1`; npm 11.20.0; Acorn 8.19.0; Babel 7.29.17; scanner 0.6.5; rules 2026-12-12.1.

| Runtime | First pass | Repeat pass | Peak RSS | Artifact |
|---|---:|---:|---:|---|
| Node 22.23.4 | 624.97 ms | 401.80 ms | 167,604 KiB | [#16630008757](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49007152316/artifacts/16630008757) |
| Node 24.22.1 | 740.54 ms | 526.77 ms | 260,844 KiB | [#16629859236](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49007152316/artifacts/16629859236) |

Both diagnostics were CLEAN/complete: 765 files enumerated, 145 JavaScript files parsed, 1,700,268 bytes scanned, zero findings, zero parse/unsupported files and zero expression-limit hits. This was the pre-change two-pass harness; timings are one workflow observation per runtime, not a median/p95, capacity claim, precision acceptance or performance budget.

## Updated sampling model

The diagnostics harness now performs one warm-up scan followed by three measured scans per runtime. Each measured sample includes its elapsed time, scanner status, finding count, coverage completeness and source revision. A deterministic summary records the minimum, median and maximum elapsed time, distinct status/finding/coverage values, source-revision consistency and a single `stable` indicator. Missing source revision or any cross-sample variation prevents the summary from claiming stability.

This increases within-run repeatability without changing scanner rules, scan bounds, finding policy or CI blocking behavior. It does not establish host-to-host variance, p95 latency, scanner precision/recall, capacity, an approved performance budget or independent assurance. Additional workflow attempts on the same exact SHA are still needed for cross-run comparisons.

## Failure and non-blocking behavior

- Scanner findings, `PARTIAL` coverage, missing parser dependencies or scanner exceptions do not fail the required CI workflow.
- The wrapper writes `diagnosticStatus: ERROR` with only an error name and stable error code when scanner loading/execution fails; it deliberately omits exception messages and stacks. Report files are created outside the checkout in a randomly named owner-only temporary directory and owner-only file to avoid writing through repository-controlled paths or exposing diagnostic metadata to other local users.
- The job and its scanner step use `continue-on-error`; the artifact is uploaded with `if: always()`. An unavailable artifact or `diagnosticStatus: ERROR` is a failed diagnostic observation, never a clean scan.
- The job is not a dependency of evidence consolidation and is not a required branch-protection check. The required CodeQL, unit/security/dependency, browser/accessibility and PostgreSQL/Memgraph checks remain unchanged.

## Interpretation and acceptance

- `scan.status=CLEAN` means only that this bounded scanner completed without findings. It is not proof of absence.
- `scan.status=FINDINGS` requires finding triage and disposition; it is not automatically a release blocker or accepted risk.
- `scan.status=PARTIAL` means one or more source files/sinks were not fully analyzed. It must never be interpreted as clean.
- Compare first-pass and repeat-pass timings separately. Use multiple exact-SHA runs before establishing median/p95 performance baselines; one run is not performance acceptance.
- Record runner image, Node/parser/scanner/rules versions and source SHA when comparing measurements. Do not compare unlike revisions or environments as if they were controlled samples.
- Precision acceptance requires reviewed real-callsite findings, synthetic positive/negative and safe-wrapper fixtures, documented false positives/false negatives, coverage counters and maintainer disposition. Performance acceptance requires repeated hosted measurements against an agreed budget. Until those gates are accepted, the scanner remains report-only/non-blocking.

Issue #445 remains OPEN for broader source-map/precision review, outbound destination policy inputs, hosted-runner performance acceptance criteria and explicit maintainer rollout acceptance. Independent tenant/platform assessments #14/#25 and dependency/license governance #23 remain separate gates.

### Expression-limit triage

The scanner now skips request-source expression traversal when neither a `req` nor `request` function-parameter binding exists in the current or outer lexical scope; deep expressions with no supported request source therefore do not consume the request-source analysis budget. For genuine limit hits, coverage includes a sorted, bounded list of repository-relative paths plus an explicit truncation flag. At most 50 paths are recorded; absolute paths and source expressions are never emitted. This makes a PARTIAL report actionable without changing its status or treating skipped analysis as clean.
