# Hosted Internal SAST Diagnostics

> **Status:** Non-blocking diagnostics only. This job does not gate merges, releases or production promotion and does not replace CodeQL or independent assurance.

## Purpose

The internal JavaScript/TypeScript SAST scanner previously had local Node 22/24 timing samples but no source-bound hosted-runner measurements. The workflow now captures repeatable observations on pull requests and mainline pushes so maintainers can review runtime, memory, coverage and finding behavior on the actual CI runner.

## Execution contract

- Workflow job: `Internal SAST diagnostics (non-blocking)`.
- Runs on pull-request events and pushes to `main`; Ubuntu 24.04, Node 22.23.4 and 24.22.1, and the fixed npm CLI 11.20.0. Each runtime uploads a separate artifact; the artifact records the actual npm and hosted-runner image versions.
- Installs the committed dependency graph with lifecycle scripts disabled. No dependency or lockfile changes are made.
- Runs the repository scanner twice: first pass and repeat pass. Both runs use the scanner's existing bounded defaults: 2,000 source files, 1 MiB per file, 100,000 AST nodes per file, and 5,000 findings.
- Records elapsed milliseconds per pass, RSS before/after, process peak RSS in Linux KiB, Node/platform/architecture, scanner/rule/parser versions, source revision, checkout SHA, PR head SHA, workflow run/attempt, coverage counters and finding counts by rule/severity.
- Stores up to 1,000 minimized finding records containing only rule ID, severity, confidence, repository-relative path, line and stable fingerprint. It omits finding messages and source material; the diagnostics wrapper does not include source text, raw expressions, credentials, stack traces or exception messages.
- Creates a randomly suffixed, owner-only directory with `fs.mkdtempSync` under the hosted runner's temporary directory (outside the checked-out repository), writes the report with owner-only file permissions, then uploads it as a run-specific artifact with 14-day retention.

## First exact-main observation — 12 December 2026

Source SHA `7838060b69c907e91861fb9428afe78d3009583d`; exact-main workflow [#48948092031](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48948092031) passed 9/9 jobs, including both diagnostic jobs and signed lockfile/SBOM attestation. Runner image was `ubuntu24/20261129.29.1`, npm 11.20.0; Acorn 8.19.0 and Babel 7.29.17 were used.

| Runtime | First pass | Repeat pass | Peak RSS | Artifact |
|---|---:|---:|---:|---|
| Node 22.23.4 | 634.49 ms | 410.85 ms | 162,284 KiB | [#16604868337](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48948092031/artifacts/16604868337) |
| Node 24.22.1 | 693.61 ms | 434.48 ms | 291,160 KiB | [#16604973167](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48948092031/artifacts/16604973167) |

Both scans enumerated 764 files, parsed 145 JavaScript files and processed 1,696,642 source bytes. Both reported **PARTIAL**, one expression-limit file, five request-source expression-depth-limit hits and zero findings. PARTIAL must not be represented as CLEAN. The two-pass timings are one workflow observation per runtime; they are not a median/p95, capacity claim, precision acceptance or performance budget. Repeat on comparable exact source revisions and retain artifacts before setting acceptance criteria.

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
