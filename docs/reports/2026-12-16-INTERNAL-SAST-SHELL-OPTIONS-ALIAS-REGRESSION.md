# Internal SAST shell-option alias regression — 16 December 2026

## Baseline evidence

- Exact-main source: `281e3d69c4e3200b32ef93f21396a082a1c0c18c`.
- Mainline workflow: [#49882285550](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49882285550), all 7/7 jobs passed.
- Baseline SAST artifact: [#17040070018](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49882285550/artifacts/17040070018).
- Canonical readiness artifact: [#17039796182](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49882285550/artifacts/17039796182).

The exact-main baseline scanner 0.6.5 / rules 2026-12-12.1 was CLEAN / complete / stable: 804 files enumerated, 151 JS/MJS files parsed, 1,804,256 bytes and 454,352 AST nodes; zero findings, parse errors, unsupported files or expression-limit hits. One warm-up plus three measured scans were 364.61 / 374.76 / 456.15 ms min/median/max; peak RSS was 247,580 KiB. This is a single hosted run, not a precision/recall result or approved performance budget.

The canonical readiness report remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN, `readyForProduction=false`, `NOT_PRODUCTION_CERTIFIED` / NO-GO.

## Gap identified

VSSEC-SAST-002 previously recognized shell-enabled `child_process` calls only when the `shell: true` option was an inline object literal. It did not resolve a local options identifier even when that identifier was a unique `const` initialized with `Object.freeze({ shell: true })`. This was a bounded syntactic false-negative shape, not a demonstrated application vulnerability.

A source search found no `shell: true` callsites in `apps/` or `packages/` (28 and 88 files scanned respectively). The improvement is scanner coverage for future code and synthetic fixtures, not a remediation of a current application callsite.

## Change

- Scanner metadata advances to 0.6.6; rule catalog advances to 2026-12-16.1. These are internal scanner identifiers only.
- VSSEC-SAST-002 now resolves inline object literals and a unique `const` alias initialized with an unshadowed `Object.freeze({ ... })` object literal.
- The alias resolver is deliberately narrow: mutable object literals, `let` bindings, shadowed `Object`, multiple declarations and other option factories are not treated as immutable shell configuration.
- Positive fixtures cover a frozen `const` options alias and an inline frozen options object. Negative fixtures cover mutable object aliases, reassignable bindings and shadowed `Object.freeze`.
- Existing shell-false, static command and unrelated same-name API controls remain intact.

## Validation so far

- `node --test test/internal-js-sast.test.js`: 32 passed, 0 failed, 0 skipped.
- Application source search: no `shell: true` callsites in `apps/` or `packages/`.
- Full local suite on Node 26.15.0: 1,397 tests; 1,394 passed, 0 failed, 3 skipped; 108.9 seconds.
- `node scripts/verify.js`: passed; 246 required paths and 364 JavaScript files syntax-checked.
- Working-tree scan: scanner 0.6.6 / rules 2026-12-16.1, CLEAN and complete; 807 files enumerated, 151 JS/MJS parsed, 1,838,776 bytes, 454,556 AST nodes, zero findings, parse errors, unsupported files or expression-limit hits. The scanner's `sourceRevision` reports Git HEAD `281e3d69c4e3200b32ef93f21396a082a1c0c18c`; because scanner/test files were modified in the working tree, this is not an exact-source artifact or canonical gate evidence. Hosted PR CI must rerun on the committed PR head.
- `git diff --check`: passed.

## Post-merge exact-main validation

- Merge commit: `fc11efd3b2c67eea087117b0a5c4f57bd97213cd`.
- Exact-main workflow [#49909396888](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49909396888) passed 7/7 jobs.
- Exact-source diagnostic artifact #17051590195: scanner 0.6.6 / rules 2026-12-16.1; 811 files enumerated, 152 JS/MJS files parsed, 1,812,242 bytes, 456,536 AST nodes; zero findings, parse errors, unsupported files, expression-limit hits or skipped binary/changed/symlink/submodule inputs; `coverageComplete=true`.
- Three measured scans CLEAN at 314.77 / 316.54 / 339.15 ms (min/median/max), peak RSS 222,780 KiB.
- Hub unit/security 1,397/1,397; EnginEx 94/94; live PostgreSQL/Memgraph 276/276 with zero skips; 24/24 fresh and 24/24 idempotent migrations; CodeQL, browser smoke and signed supply-chain attestations passed.
- Canonical readiness artifact #17050622337 remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; `readyForProduction=false`, `NOT_PRODUCTION_CERTIFIED` / NO-GO.


## Assurance boundary

The rule remains bounded AST/scope analysis, not general taint tracking. It does not trace arbitrary option factories, mutable aliases, cross-function command taint, executable-path provenance, injected process wrappers or runtime monkey-patching. The scanner remains read-only and report-only/non-blocking. CodeQL and all existing checks remain enabled.

No application runtime, API, dependency, lockfile, schema, migration, package version, release, deployment or production-readiness status changes. Package 0.6.2 remains private/unreleased. Issue #445 remains OPEN for broader real-callsite precision/recall, false-negative, coverage and rollout acceptance.
