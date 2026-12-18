# Hosted Internal SAST Performance Evidence — 18 December 2026

**Scope:** Non-blocking hosted diagnostics for the internal JavaScript SAST scanner.  
**Scanner:** `virgoscorpio-internal-js-sast` 0.6.7 / rules 2026-12-17.1.  
**Runtime:** Node.js v26.15.0, Linux x64, npm 11.19.1, GitHub-hosted `ubuntu24/20261129.29.1`.  
**Status:** Repeated comparable observations collected; formal performance acceptance and rollout approval remain open.

## Evidence

All three workflow artifacts were downloaded and inspected. Each records one warm-up plus three measured scans on one source revision, with stable CLEAN status, zero findings and complete working-tree/parser/analysis coverage across the three measured samples.

| Workflow run | Source revision | Files enumerated / parsed | AST nodes | Measured min / median / max | Peak RSS |
|---|---|---:|---:|---:|---:|
| [50200659273](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50200659273) | `2f1aac3144ac756ef9afd0005a1a7e55af1f6df4` | 819 / 152 | 460,206 | 474.38 / 481.72 / 576.02 ms | 206,720 KiB |
| [50202884440](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50202884440) | `82ad1a6d0dbbd8867de2cecb7370e9be1825116c` | 819 / 152 | 460,206 | 534.22 / 550.59 / 607.40 ms | 230,780 KiB |
| [50267767047](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50267767047) | `aa1325a73287e8464300bab0ca39eea78aeb2c32` | 820 / 152 | 460,308 | 296.25 / 307.56 / 324.76 ms | 222,832 KiB |

The latest run is the exact-main post-merge verification for PR #532. It completed successfully with all seven required workflow jobs passing. Its scanner diagnostic artifact reports CLEAN/complete, zero findings, zero parse errors, zero unsupported files, zero analysis-limit hits and no truncated findings.

## Interpretation and limits

- The three runs use the same scanner version, rule version, Node runtime, architecture, npm version and runner-image label. The source revisions and runner instances differ; therefore this is comparable hosted evidence, **not** a controlled same-commit benchmark or a host-to-host variance study.
- Each workflow's three measurements are repeated samples within that run. The observed medians range from 307.56 to 550.59 ms; the largest individual measured sample is 607.40 ms.
- The largest reported peak RSS is 230,780 KiB (approximately 225.4 MiB). The diagnostics field is the runner's process peak RSS and is not a complete CI-job memory profile.
- The scanner parsed 152 JavaScript/MJS files (151 `.js`, one `.mjs`) and about 1.83 MB of source. It did not parse TypeScript, TSX, JSX or CJS in these repository snapshots; parser fixture support is not production-source coverage.
- Zero findings means no enabled rule matched the scanned revision. It does not establish rule precision, recall, absence of vulnerabilities, or equivalence to Aikido/CodeQL.
- The artifact's `coverage.complete=true` describes the scanner's declared working-tree/parser/analysis inventory for these snapshots. It is not a statement about unrelated runtime, third-party, generated, binary, submodule or external-system coverage.

## Proposed rollout budget (not yet approved)

For a comparable first-party source inventory of up to 200 JavaScript/MJS files and 500,000 AST nodes, propose:

1. Every measured scan completes in at most **1,000 ms** on the documented GitHub-hosted Node 26 runner.
2. Peak scanner RSS remains below **256 MiB**.
3. Three measured samples in a run have stable status, finding count, coverage and source revision.
4. No parser errors, unsupported inputs, resource-limit hits, truncated findings or unexplained coverage gaps are accepted as CLEAN.
5. Any regression beyond the budget is investigated and recorded before rollout.

The three observations above fall within the proposed time and memory ceilings. This proposal is an engineering baseline for maintainer consideration, not an approved service-level objective or permission to make the scanner a required CI gate.

## Remaining evidence before rollout

- Capture at least three additional runs against the **same exact source revision** to isolate repeatability from source-revision changes; preserve artifact IDs, runner-image/runtime identity and raw per-sample values.
- Confirm whether the proposed 1,000 ms / 256 MiB limits are acceptable for the repository's expected CI environment and future source growth.
- Continue precision/false-negative evaluation with reviewed real-source callsites; synthetic fixtures are not field precision/recall.
- Keep internal SAST report-only/non-blocking and CodeQL enabled until the maintainer's rollout acceptance is explicitly recorded.

## Artifact provenance

| Workflow | Diagnostic artifact |
|---|---:|
| 50200659273 | 17184555709 |
| 50202884440 | 17184864066 |
| 50267767047 | 17212719045 |

No source code, runtime behavior, dependency, lockfile, schema, migration, package version, release state or deployment configuration was changed by this evidence review.


## Same-revision repeatability campaign — PR diagnostic reruns

Three independent workflow attempts now completed against the exact same checked-out source revision, `82f3967e42b6168007350be94f7c5e420f3f918a`, with scanner 0.6.7 / rules 2026-12-17.1, Node v26.15.0, Linux x64, npm 11.19.1 and runner-image label `ubuntu24/20261129.29.1`.

| Workflow attempt | Diagnostic artifact | Measured min / median / max | Peak RSS |
|---|---:|---:|---:|
| [Attempt 1](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50361420523/attempts/1) | 17256255092 | 498.84 / 513.58 / 589.93 ms | 240,080 KiB |
| [Attempt 2](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50361420523/attempts/2) | 17260835996 | 402.89 / 405.14 / 444.66 ms | 241,144 KiB |
| [Attempt 3](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/50361420523/attempts/3) | 17260858529 | 327.77 / 337.84 / 347.64 ms | 224,208 KiB |

All three attempts report 821 files enumerated, 152 JS/MJS parsed, 460,308 AST nodes, 1,827,826 source bytes, CLEAN status, zero findings, zero parse errors, zero unsupported files, zero resource-limit hits and complete declared scanner coverage. Each artifact contains one warm-up plus three measured scans. Attempt 3 workflow completed successfully; its PR-event attestation job was skipped as expected. The three-run median range is 337.84–513.58 ms; the largest individual measured sample is 589.93 ms and the largest reported peak RSS is 241,144 KiB (approximately 235.5 MiB).

These three attempts hold the source revision and reported runtime/runner-image label constant and provide stronger repeatability evidence than the earlier cross-revision samples. They still do not isolate host-instance variance, and process peak RSS is not a complete CI-job memory profile. The proposed 1,000 ms / 256 MiB budget remains unapproved and is not an SLO or gate authorization. Internal SAST remains report-only/non-blocking; CodeQL remains active.
