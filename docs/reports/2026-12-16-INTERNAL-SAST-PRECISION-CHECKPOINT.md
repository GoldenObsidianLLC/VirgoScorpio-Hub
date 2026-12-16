# Internal SAST precision and hosted diagnostics checkpoint — 16 December 2026

## Decision and scope

**Source revision:** 5b10322ceaace9857c01f86a1a80ceab73833543
**Workflow:** [#49764773831](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49764773831)
**Scanner:** 0.6.5 / rules 2026-12-12.1
**Runtime/toolchain:** Node 26.15.0, npm 11.19.1, Acorn 8.19.0, @babel/parser 7.29.17, Ubuntu image ubuntu24/20261129.29.1.

This checkpoint adds repeat exact-source hosted diagnostics and inventories the existing synthetic rule fixtures. It does **not** claim scanner precision/recall acceptance, Aikido parity, vulnerability absence, independent assurance, or permission to make the scanner a required CI gate.

## Exact-source repeatability evidence

Two separate hosted SAST job attempts scanned the same exact main SHA with the same runner image and parser/runtime versions. Each attempt performed one warm-up plus three measured scans.

| Workflow attempt | Artifact | Measured elapsed min / median / max | Peak RSS | Result |
|---|---|---:|---:|---|
| 3 | [#16982333063](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49764773831/artifacts/16982333063) | 309.68 / 311.99 / 326.19 ms | 228,068 KiB | CLEAN / complete / stable |
| 4 | [#16983949028](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49764773831/artifacts/16983949028) | 445.46 / 477.09 / 568.52 ms | 242,640 KiB | CLEAN / complete / stable |

Both attempts reported identical scan scope and outcomes:

- 798 files enumerated; 151 JavaScript/MJS files parsed (150 JS, one MJS).
- 1,803,900 source bytes and 454,308 AST nodes visited.
- Zero findings, parse errors, unsupported files, AST/source limits, or expression-limit hits.
- Complete working-tree, parser and analysis coverage for the declared JavaScript/TypeScript/JSX/TSX candidate-file scope.
- No TS, TSX or JSX source files existed in this exact checkout. The Babel parser path is covered by synthetic TypeScript/TSX/JSX tests; no claim is made that those languages were exercised against production source in this run.

The median elapsed time increased by 52.9% between the two job attempts; peak RSS increased by 6.4%. The runner image and toolchain match, but the artifact does not retain a host identity, so this is a comparison of separate hosted job attempts—not a verified host-to-host benchmark. The variance is a reason **not** to combine these samples into a performance budget or infer stable latency. No p95, capacity or performance acceptance is established.

## Existing rule fixture inventory

The scanner currently has five intentionally narrow, read-only rules. The focused suite test/internal-js-sast.test.js contains positive and negative synthetic coverage for each rule, safe-wrapper/shadowing cases, parser behavior, resource limits and deterministic redacted output.

| Rule | Scope exercised by fixtures | Representative test ranges |
|---|---|---|
| VSSEC-SAST-001 | Dynamic global eval/Function and imported node:vm aliases; excludes member eval methods, lexical shadowing and shadowed global objects. | 50–111, 471–507 |
| VSSEC-SAST-002 | Dynamic child_process exec and shell-enabled spawn/execFile; requires explicit shell semantics where applicable; excludes static/shell:false calls, unrelated same-name methods and shadowed require. | 113–171, 508–524 |
| VSSEC-SAST-003 | Dynamic DOM HTML sinks; excludes static markup and textContent; exact reviewed math-render request/branch guard and escaped fallback are regression-bound. | 525–608 |
| VSSEC-SAST-004 | Request-derived fetch and node:http(s) destinations, aliases/destructured properties and URL/options overloads; excludes configured/static destinations, shadowed fetch and browser clients. | 609–749 |
| VSSEC-SAST-005 | Request-derived filesystem paths through fs aliases/path builders, including directory/copy/symlink sinks; excludes configuration paths, generated storage keys, shadowed fs and browser code. | 750–852 |

Shared tests also cover Acorn/Babel parsing, TypeScript parameter properties, TS/TSX/JSX fixtures, parse-error and AST-node-limit PARTIAL behavior, expression traversal bounds, deterministic normalized JSON/SARIF, redaction, immutable rule metadata and CLI resource-bound validation. Focused local execution passed **35/35** tests with zero failures/skips. The exact-main Node 26.15.0 CI unit/security job also passed in workflow #49764773831.

## Precision and coverage limitations

- These fixtures establish behavior for the tested syntax shapes; they do not measure field precision/recall or bound false negatives.
- The scanner is syntactic and bounded. It does not provide general interprocedural taint analysis, arbitrary helper/return-flow tracking, mutable alias propagation, complete custom HTTP-client coverage, or proof of tenant authorization.
- Rule 003's DOM sink model does not classify every receiver type or source. Rule 004 recognizes a finite request-parameter/property vocabulary. Rule 005's lexical containment guard is not proof of symlink-safe filesystem containment.
- The exact-main scan was CLEAN only within its measured candidate-file scope. CodeQL remains enabled as an independent supplemental control.
- The internal secret-history scanner remains a separate tool and reports PARTIAL for binary assets and the EnginEx submodule. This SAST report does not upgrade secret-scan coverage.
- The historical Aikido report remains aggregate-only (12 SAST and one secret-history finding); individual fingerprints/rules/paths/secret identities are unavailable. No legacy finding is mapped, dismissed or marked resolved by this checkpoint.

## Current-main callsite review

The current-main source-to-sink delta review (application-source SHA 5b10322ceaace9857c01f86a1a80ceab73833543; documentation-only main successor db2ed100727b667432a37c14e1c0dc7b86330c2b) is recorded in [the current callsite review](2026-12-16-INTERNAL-SAST-CURRENT-CALLSITE-REVIEW.md). It maps the static-asset descriptor-safe helper, membership checkout/reconciliation, provider transports, CI evidence API and staging load target, while preserving the interprocedural, injected-transport, DNS/IP and authorization limitations.

## Next engineering actions

1. Review the five rule implementations against curated real callsites and known-safe wrappers, recording exact source anchors and false-positive/false-negative examples. Add fixtures only for demonstrated gaps.
2. Expand source/sink or alias models only when a concrete in-repository path justifies the change; keep shared parsing, scope, finding normalization, redaction and SARIF code reusable.
3. Keep outbound DNS/IP binding, private/link-local/metadata address policy, provider host/port allowlists and network-layer enforcement gated on approved provider/deployment inputs and a documented policy owner.
4. Keep the scanner read-only, report-only and non-blocking. Retain CodeQL and existing dependency/SBOM/provenance checks.
5. Keep #234 open until detailed historical Aikido records are available or an authorized risk-owner disposition is documented. Do not infer legacy dispositions from a clean internal scan.

## Release and governance boundary

This checkpoint changes documentation only. No application source, scanner rules, dependencies, lockfile, runtime contract, schema, migration, API, package version or CI blocking policy changes. Package 0.6.2 remains private/unreleased; no tag, publication, deployment or production promotion occurred. The canonical release gate remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN and production remains NOT_PRODUCTION_CERTIFIED / NO-GO. Issues #23, #14, #25, #24 and #26 remain separate gates.