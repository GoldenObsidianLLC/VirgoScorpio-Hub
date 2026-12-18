# Internal SAST Remaining Rule-Family Callsite Review

**Review date:** 18 December 2026
**Repository baseline:** `82ad1a6d0dbbd8867de2cecb7370e9be1825116c` (PR #530 exact-main documentation checkpoint)
**Scanner:** `virgoscorpio-internal-js-sast` 0.6.7 / rules 2026-12-17.1
**Scope:** VSSEC-SAST-001 through VSSEC-SAST-005 source/sink families; current first-party JavaScript inventory; representative known-safe wrapper and false-negative sampling.

## Executive result

The current first-party callsite sweep did not justify another broad or heuristic SAST rule. Existing rules remain useful as narrow review tripwires, but the probe set confirms material, documented alias and interprocedural blind spots. The right disposition is to retain report-only behavior, keep CodeQL active, preserve the exact safe-wrapper boundaries, and finish the outstanding evidence-dependent #445 gates before any rollout decision.

This is a source-anchored engineering review, not an independent security assessment, taint-analysis proof, production certification, or claim that all callsites and flows have been exhaustively modeled.

## 1. Current source inventory and language coverage

A tracked-file inventory at the review baseline found **819 tracked paths**. Under `apps/`, `packages/` and `scripts/`, excluding test/fixture/vendor/build trees, the first-party code inventory contained **150 JavaScript-family files: 149 .js and one .mjs**. No first-party .cjs, .jsx, .ts or .tsx source file was present in that inventory.

The scanner's separate local working-tree pass enumerated 819 files and parsed 152 JavaScript/MJS files (151 .js and one .mjs), totaling 1,863,769 bytes and 460,206 AST nodes. The difference between the 150-file first-party inventory and 152 scanner inputs reflects the scanner's broader repository scope; it is not evidence of additional product-language coverage. Babel parser support for JSX/TS/TSX remains fixture-validated, not validated against first-party application modules.

## 2. Source-to-sink callsite dispositions

| Rule family | Current source/sink review | Disposition |
|---|---|---|
| **001 — Dynamic JavaScript evaluation** | No first-party global `eval`, dynamic `Function` constructor, or imported `node:vm` execution callsite was identified. Search candidates include `RegExp.prototype.exec()` and Redis `client.eval()` in `packages/realtime/src/connection-quota.js:257` and `packages/realtime/src/redis-presence.js:94-95,163`. | Redis `eval` executes source-controlled Redis Lua, not JavaScript. Preserve as a negative control. No new rule or suppression is justified. |
| **002 — Shell command execution** | Current direct product `spawn` callsites include `packages/media/src/optimizer.js:11` and `packages/plugins/src/archive-inspector.js:14`. Developer/CI process calls occur in scripts such as `scripts/bootstrap-dev.js`, `scripts/ci/docker-test-services.js`, `scripts/dev-doctor.js`, `scripts/generate-sbom.js`, `scripts/release-readiness.js` and test/verification helpers. | Product wrappers pass argument arrays with `shell: false`; archive inspection validates bounded metadata without extracting submitted trees, and media optimization uses generated temporary paths with bounded input/output/time. CI/dev calls are not request-facing product sinks. Executable-path ownership for configured binaries remains a separate privileged-configuration concern. Do not infer shell injection from a variable executable when shell execution is disabled. |
| **003 — Dynamic DOM HTML insertion** | Current browser sinks are the math-render response path in `apps/admin/assets/platform.js:62` and two Studio assignments in `apps/admin/assets/studio.js:59,328`. | Studio clears with an empty string and inserts a source-controlled constant template. The math path is the exact reviewed rendered-response contract: bounded API input, server-side formula validation, constrained KaTeX configuration and escaped fallback. This remains a narrow route/renderer exception, not a general sanitizer or blanket `innerHTML` exemption. |
| **004 — Request-derived outbound HTTP destination** | Server-side fetch callers include configured OIDC discovery/provider requests (`packages/auth/src/oidc.js:27`), fixed-origin Resend/SendGrid mail (`packages/notifications/src/mailer.js:42,48`), and the configured internal plugin-runner hop (`packages/plugins/src/remote-runner.js:93`). AI providers share an injected `fetchImpl` transport; Stripe also injects its transport; cloud SDKs use provider adapters. Browser fetches in admin assets are same-origin application calls, not server-side SSRF sinks. | No direct request-field-to-server-fetch flow or Node `http(s).request/get` client callsite was identified in this sweep. Fixed provider origins, cloud authority allowlisting, OIDC redirect rejection, and remote-runner endpoint checks are distinct controls. They do not establish universal DNS/IP/private-address binding. Injected transports, SDK internals, and arbitrary helper-return flow remain outside the AST rule. |
| **005 — Request-derived filesystem path** | Reviewed local-storage and file callsites include `apps/api/src/static-asset-files.js:18,54,63,66,73`, `packages/library/src/file-store.js:141-155`, `packages/library/src/reconcile-local-objects.js:21,39,56,58`, `packages/media/src/local-store.js:47,51,88,112`, `packages/media/src/optimizer.js:31-38`, `packages/plugins/src/archive-inspector.js:27`, and `packages/security/src/malware-scanner.js:31,34,96`. Repository scripts also contain many filesystem calls for fixed build, evidence, migration and configuration paths. | Static admin asset reads use a filename allowlist and the shared descriptor-safe reader with no-follow where supported, descriptor/path identity checks, symlink-segment and canonical-root rechecks, descriptor reads and an 8 MiB bound. Media/library storage paths derive from validated site identifiers, generated UUIDs and allowed extensions; original upload names remain metadata. Reconciliation uses `lstat`, skips symlinks and rechecks before unlink. Temp-file paths are generated. These are path-specific controls, not proof against every concurrent filesystem race or custom filesystem adapter. |

## 3. Representative false-negative and wrapper probes

The following probes were run directly through `analyzeSource` against the current scanner. All returned complete syntax analysis; a clean result therefore means the syntax was outside the current rule model, not that the flow was safe.

| Probe | Observed result | Interpretation |
|---|---|---|
| `const evaluate = globalThis.eval; evaluate(input)` | No finding | Global evaluator aliases are not followed. This is a documented Rule 001 limitation. |
| `globalThis[key](input)` where `key = 'eval'` | No finding | Reflective/dynamic property access is not resolved. |
| Mutable `{ shell: true }` options object passed to `child_process.spawn` | No finding | Rule 002 resolves inline options and narrowly accepted frozen const aliases, not mutable options aliases. |
| A wrapper calling `child_process.exec(command)` with a dynamic parameter | Rule 002 finding | The sink is still found when the dynamic value enters the sink through a local helper parameter. |
| `innerHTML = buildHtml(value)` | Rule 003 finding | Dynamic expressions are flagged at the DOM sink even when the expression calls a helper. |
| `fetch(resolveDestination(req))` assigned through a helper return | No finding | Rule 004 does not follow arbitrary helper returns or interprocedural source flow. |
| `fetch(alias)` where alias is a local const of `req.body.url` | Rule 004 finding | The supported bounded local const alias path is detected. |
| `fs.promises.readFile(resolveFile(req))` | No finding | Rule 005 does not follow arbitrary helper returns. |
| `fs.readFile(alias)` where alias is a local const of `req.query.path` | Rule 005 finding | The supported bounded local const alias path is detected. |

These are deliberately labeled limitations, not a production precision/recall sample. The 24-fixture corpus remains 2 positive and 2 negative fixtures per rule; its 100% synthetic metrics are only a check of those hand-authored snippets. The probe outcomes above show why those metrics cannot be presented as field recall.

## 4. Existing regression and scanner validation

Focused tests were run on this worktree:

```text
node --test --test-concurrency=1 test/internal-js-sast.test.js test/internal-js-sast-corpus.test.js

34 tests passed
0 failed
0 skipped
```

The synthetic corpus reported, for each of six rules, TP=2, FP=0, FN=0, TN=22 over 24 hand-labeled snippets. This is fixture consistency only.

A separate local repository scan completed **CLEAN / complete**:
- 819 files enumerated; 152 JS/MJS files parsed.
- 1,863,769 bytes; 460,206 AST nodes.
- 0 findings, parse errors, unsupported inputs, node/source limits or expression-analysis limit hits.
- Acorn 8.19.0 and @babel/parser 7.29.17.
- This is one local diagnostic pass, not hosted performance acceptance or a replacement for the three-sample hosted artifact.

## 5. Evidence-dependent gates not closed

- **Historical Aikido reconciliation:** retained repository evidence still describes 12 historical SAST records plus one secret-history record only in aggregate form. Per-finding identifiers, affected asset identity, source locations, disposition and completed-scan history are not available in this review input. No finding is marked remediated or closed. Continue under #234 using the authorized evidence-export runbook.
- **Outbound egress policy:** `docs/security/OUTBOUND-DESTINATION-POLICY-DESIGN.md` remains proposal-only. Provider ownership, deployment topology, DNS resolution policy, private/link-local address treatment, redirect behavior and runtime enforcement inputs are not sufficiently approved to enable a universal policy. No runtime egress change is proposed here.
- **Hosted performance and rollout:** one local scan and existing hosted samples do not constitute a repeated comparable hosted-runner acceptance set or an approved performance budget. Scanner remains report-only/non-blocking; CodeQL remains active.
- **Language expansion:** no first-party TypeScript/TSX/JSX modules were found in the reviewed tracked application inventory. Do not claim real first-party TypeScript coverage until those sources exist and are included in the supported inventory.

## 6. Decision and next work

No additional rule was added. Broadening on method names alone would increase false positives without solving the observed alias and interprocedural gaps. Keep the six current rules narrow, preserve known-safe wrapper controls and explicit limitations, and do not make the scanner a required blocking check.

Issue #445 remains **OPEN**. The next evidence-bearing work is to obtain and reconcile the individual historical Aikido findings, obtain approved provider/deployment egress-policy inputs, and collect repeated comparable hosted diagnostics against a maintainer-approved budget. No release, production-readiness, independent-assurance, or issue-closure gate is changed by this review.

**Change boundary:** documentation and tests only for this review; no application runtime, database, migrations, dependencies, lockfile, package version, release artifact, or production policy changes.
