# Internal SAST Source Map and Parser Decision

> **Status:** Phase 2 implementation preview — 6 December 2026 UTC; three AST rules enabled on an unmerged feature branch.
> **Parent:** [Issue #443](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/443).
> **Implementation work:** [Issue #445](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/445).
> **Baseline:** Phase 1 candidate PR #444, source revision `232e4cf4399bbd5784b3794359ffdc2a61bc224b`.

## 1. Source inventory

A tracked-file inventory of the Phase 1 branch found 744 tracked paths, including 336 `.js` files and one `.mjs` file. The non-test, non-vendor first-party JavaScript inventory used for this discovery pass contained 140 source files across the API, browser administration assets, plugin runner, workers, packages and maintenance scripts. There are no tracked `.ts` or `.tsx` application files in this snapshot.

The discovery scan is deliberately a candidate-location inventory, not a finding report. It used API-name and syntax text searches to locate call sites; those text matches are not vulnerability determinations. In particular, JavaScript `RegExp.prototype.exec()` and Redis `client.eval()` calls were initial text-search false positives. The AST implementation must resolve syntax and import bindings before reporting a rule.

### Relevant trust boundaries and reusable wrappers

| Area | Source location | Observed pattern / existing guard | SAST treatment |
|---|---|---|---|
| Plugin process isolation | `packages/plugins/src/container-runner.js` | `spawn` of configured container runtime; immutable image digest and explicit allowlist; fixed argument vector; `shell: false`; no network; read-only container; resource, output, timeout and cleanup limits | Known-safe process wrapper; regression fixture must ensure it is not flagged |
| Plugin archive inspection | `packages/plugins/src/archive-inspector.js` | `spawn('tar', args)` with `shell: false`; archive and entry-count/entry-path limits; archive member path validation | Known-safe process wrapper; retain archive traversal tests |
| Media optimization | `packages/media/src/optimizer.js` | `spawn(command, args)` with `shell: false`; bounded input, output and timeout; fixed FFmpeg argument layout; configurable binary path | Review the configuration source and executable-path ownership; do not infer command injection from a variable executable alone |
| Dev/CI utilities | `scripts/bootstrap-dev.js`, `scripts/dev-doctor.js`, `scripts/ci-evidence.js`, `scripts/generate-sbom.js`, `scripts/release-readiness.js`, `scripts/test-*.js`, `scripts/verify.js` | Process calls are principally fixed `git`, `docker`, or `process.execPath` invocations with argument arrays and `shell: false` in the inspected sites | Keep developer/CI tooling in the source inventory but distinguish it from app-runtime exposure; rule context and call configuration matter |
| Plugin runner HTTP hop | `packages/plugins/src/remote-runner.js` | `fetch(new URL('/v1/invoke', endpoint))`; destination is an internal runner endpoint configured through the existing endpoint policy | Treat `endpoint` validation/allowlisting as a safe wrapper; do not flag `new URL` or `fetch` generically |
| Cloud provider endpoints | `packages/cloud/src/storage-adapters.js` | `cloudEndpointAllowed()` rejects invalid protocols/credentials/query/fragment, requires production HTTPS and exact hostname/port authority allowlisting | Reuse as a canonical outbound URL policy helper |
| OIDC outbound requests | `packages/auth/src/oidc.js` | Discovery/provider fetch uses `redirect: 'error'` and bounded timeout; endpoints originate from validated issuer/provider configuration | Review issuer/discovery trust establishment; redirect behavior is a known control, not a blanket exemption |
| Email provider clients | `packages/notifications/src/mailer.js` | Fixed Resend/SendGrid API origins | Distinguish fixed vendor URLs from request-derived URLs |
| Admin math rendering | `apps/admin/assets/platform.js`; `apps/api/src/platform-routes.js`; `packages/math/src/renderer.js` | Browser inserts response `data.html` only when `rendered` is true. The POST route bounds JSON input and calls `renderMath`; the renderer validates formula type/length, forbidden TeX commands, control characters and brace balance, then configures KaTeX with `trust: false`, `strict: 'error'`, `throwOnError: true`, `maxSize: 10` and `maxExpand: 1000`. If KaTeX is unavailable, the formula is HTML-escaped into a `<code>` fallback. | This is a narrow reviewed trusted HTML producer, not a general sanitizer exemption. The AST rule must model this exact route/renderer/response chain or classify the sink as a review lead; never suppress all `innerHTML` uses. Regression fixtures must pair this reviewed path with unsafe direct HTML sources. |
| Visual editor | `apps/admin/assets/studio.js` | One empty-string `innerHTML` assignment and one constant, source-controlled markup template | Known-safe literal fixtures; dynamic HTML rule must ignore static literals |
| SAML redirect | `apps/api/src/auth-routes.js` | Redirect target is returned by the configured SAML service and must use HTTPS in production before the response location header is written | Review provider metadata/origin binding; do not flag every 302 response as open redirect |
| Request URL parsing | `apps/api/src/server.js` | Request path is parsed against a constant `http://localhost` base and routing uses the parsed pathname | Do not mistake relative request-target parsing for outbound SSRF |

No issue is marked resolved by this inventory. The 12 historic SAST and one secret-history Aikido records remain aggregate-only in the retained evidence and are still tracked under #234.

## 2. Parser decision

Use **Acorn 8.19.0 as an exact-pinned development dependency** for the first JavaScript AST ruleset.

Rationale:

- The reviewed first-party application source is JavaScript/CommonJS and one ESM `.mjs` file; the current tracked tree contains no TypeScript, TSX or JSX source that requires a TypeScript/JSX parser.
- Acorn is a purpose-built ECMAScript parser, supports CommonJS and ESM entry points, has no runtime dependencies, and is MIT-licensed.
- Pin the exact version in `devDependencies` and the npm lockfile; never consume a transitive parser installation or an npm CLI private module.
- Implement a small shared AST walker in the internal scanner instead of adding `acorn-walk` as a second dependency. This keeps AST traversal semantics and resource bounds under project control.
- Parse `.mjs` as module source and `.js` as CommonJS source. Record `sourceType`, parser version and parse status with scanner evidence.
- A future introduction of TypeScript/JSX requires a documented parser/coverage decision; it must not silently fall back to regex or skip files while reporting a complete scan.

Official parser release references: Acorn 8.19.0 was published on 5 October 2026; the upstream changelog documents that release and its fixes. See [Acorn npm package](https://www.npmjs.com/package/acorn) and [upstream changelog](https://github.com/acornjs/acorn/blob/master/acorn/CHANGELOG.md).

### Local dependency installation and provenance

Windows Local Commander rejects `.cmd` batch launchers as non-native executables. The installation therefore reused the existing approved `node.exe` permission to invoke the npm CLI entry point directly:

```powershell
node "C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js" install --save-dev --save-exact --ignore-scripts acorn@8.19.0
```

The command completed with npm 11.20.0. Acorn is recorded as exact `devDependencies.acorn = 8.19.0`; its lockfile entry is MIT-licensed, marked development-only, and has no dependencies. The install used `--ignore-scripts`; npm audited 181 packages and reported zero vulnerabilities. This uses the already-approved native Node executable and does not widen the workspace permission set.

### Initial implementation checkpoint — 6 December 2026 UTC

The initial AST preview is implemented in `scripts/security/sast-scan.js` and exposed through `npm run security:sast`. It deliberately reuses Phase 1's `scanWorkingTree` inventory/descriptor-safe reads, ignore policy, source-revision lookup, path normalization, `fingerprintFor`, and configurable `toSarif` writer. This avoids a second file traversal/reporting contract and keeps Phase 1's secret scanner behavior covered by its unchanged regression suite.

Enabled rules:

- `VSSEC-SAST-001`: dynamic global evaluation — global `eval`, dynamic `Function` constructor/call and imported `node:vm` execution APIs. CommonJS/ESM aliases and lexical shadowing are accounted for; Redis `client.eval()` remains a negative control.
- `VSSEC-SAST-002`: dynamic shell execution — non-literal `child_process.exec/execSync`, plus `spawn/spawnSync/execFile/execFileSync` only when an explicit literal `shell: true` is present with dynamic command/argument input. Existing `shell: false` wrappers and unrelated similarly named methods remain negative controls.
- `VSSEC-SAST-003`: dynamic DOM HTML insertion — non-literal assignments to `innerHTML`/`outerHTML`, dynamic second arguments to `insertAdjacentHTML`, and dynamic arguments to unshadowed global `document.write/writeln`. Constant strings/templates, `textContent`, unrelated `.write()` methods and locally shadowed `document` are negative controls. A single narrow exception recognizes only the exact `apps/admin/assets/platform.js` `const data = await json('/api/v1/math/render', ...)` response when `output.innerHTML = data.html` occurs in the `if (data.rendered)` consequent; it is backed by source-level checks of the API route, formula validator, KaTeX trust/strict/size/expansion options and escaped fallback. No general sanitizer-name or `innerHTML` exemption exists.

The parser scope builder records declarations before resolving candidates so later declarations shadow globals/require names throughout their lexical scope. The scanner bounds source files (2,000), file size (1 MiB), AST visits per pass (100,000) and findings (5,000). It returns `PARTIAL` for parse errors, unsupported extensions/syntax or reached bounds; it does not fall back to regex. It emits normalized redacted JSON or SARIF 2.1.0 through the shared writer.

Local validation on Node 26.12.1: the combined Phase 1 and Phase 2 focused suites passed 35/35 (20 SAST + 15 secret-scanner tests). The current repository scan parsed 141 JavaScript files / 1,610,546 bytes with 402,204 AST-node visits, zero parse errors, zero unsupported files, zero limit hits and zero findings for the three enabled rules. The local `CLEAN` status describes only those supported rules and source files; it does not prove absence of vulnerabilities, provide interprocedural taint analysis, or resolve the legacy vendor records.

Hosted exact-head validation passed in both contexts: push workflow [#47617330114](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47617330114) and PR workflow [#47617334235](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47617334235). Node 22/24 unit-security-dependency checks, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration and evidence consolidation passed. Branch-only lockfile/SBOM attestation was skipped by policy.

`VSSEC-SAST-003` is now enabled with the narrow reviewed math-render response contract described above; it is not an interprocedural taint engine. `VSSEC-SAST-004` (request-derived outbound destinations) and `VSSEC-SAST-005` (path traversal) remain planned. Keep the scanner a feature-branch preview and non-blocking; no required CI gate is introduced.

## 3. Initial rule set

Start with a small set that is well-defined in AST terms. Each rule must resolve imported/required aliases and avoid matching similarly named methods on unrelated objects.

| Rule ID | Initial rule | AST match / conditions | Key false-positive controls |
|---|---|---|---|
| `VSSEC-SAST-001` | Dynamic JavaScript evaluation | Global `eval(...)`, `new Function(...)`, and imported `node:vm` dynamic execution APIs | Do not flag member calls such as Redis `client.eval(script, ...)`; account for locally shadowed identifiers; include module-binding fixtures |
| `VSSEC-SAST-002` | Dynamic shell command execution | `child_process.exec/execSync` with a computed command string; `spawn/spawnSync` or `execFile` only where `shell: true` is explicitly enabled and command/arguments are dynamic | Resolve destructured CommonJS and ESM imports; static literals alone are not reported; `shell: false` wrapper fixtures must remain clean |
| `VSSEC-SAST-003` | Dynamic DOM HTML insertion | Non-literal `innerHTML`/`outerHTML` assignments, dynamic `insertAdjacentHTML` content arguments, and dynamic global `document.write/writeln` arguments | Ignore static literals and `textContent`; respect shadowed `document`; recognize only the exact reviewed math-render client endpoint/const/`rendered`-guard contract; never trust sanitizer-like names or suppress all `innerHTML` |
| `VSSEC-SAST-004` | Direct request-to-network sink | `fetch`, `http(s).request` or supported HTTP client called directly with request-derived URL values | Respect `cloudEndpointAllowed`, fixed-origin provider clients and OIDC redirect policy; do not claim full interprocedural taint analysis |
| `VSSEC-SAST-005` | Direct path traversal sink | Filesystem APIs receive request-derived path values without a recognized canonical-root containment guard | Reuse path-boundary helper definitions and archive member validation; do not report safe `path.resolve` calls based on name alone |

The current preview enables VSSEC-SAST-001 through VSSEC-SAST-003. The first two have positive/negative, alias and known-safe wrapper fixtures; rule 003 has dynamic/static sink controls, shadowed-global controls, and a source-backed regression for the one reviewed math-render response path. VSSEC-SAST-004 and 005 remain planned until source/guard mapping and precision are demonstrated.

## 4. Shared implementation design

- Reuse the Phase 1 finding schema, source-revision field, location-only fingerprint strategy, shared output redaction, deterministic ordering, JSON/SARIF projection and explicit `PARTIAL` status.
- Keep file inventory, ignore rules, size bounds, parser selection, parser diagnostics and source locations in shared scanner infrastructure.
- Keep rule metadata declarative: `id`, `name`, severity, confidence, threat, accepted syntax, sources, sinks, known-safe wrappers, tests, owner and limitations.
- Implement one bounded AST visitor and a small module-binding resolver. Do not parse entire object graphs repeatedly for each rule.
- Continue to exclude tests/vendor/generated output from production-source results, but run targeted parser/rule tests over synthetic fixtures separately.
- A parse error, unsupported file type, file limit or truncated source makes coverage partial; it cannot be rendered as a clean pass.
- Do not log source excerpts or values. SARIF locations and safe rule explanations are sufficient.
- Keep the scanner non-blocking in CI until exact-head evidence and maintainer review approve a required check.

## 5. Validation plan

Each enabled rule needs:

1. Positive fixture for the exact dangerous AST shape.
2. Negative fixture for safe constant arguments.
3. Negative fixture for a legitimate same-name member call (especially Redis `client.eval`).
4. Negative fixture for known-safe wrapper/import usage.
5. Alias fixtures for CommonJS destructuring, namespace require and ESM imports.
6. Syntax-error and unsupported-syntax fixtures proving explicit partial coverage.
7. A deterministic JSON/SARIF golden assertion proving redaction and stable locations.

Run source syntax checks, focused tests on Node 22 and 24, repository verification, npm audit, SBOM generation and exact-head hosted CodeQL/CI. A zero-finding result is not proof of absence. Keep CodeQL and independent assurance gates enabled.

## 6. Next actions

- Complete exact-head Node 22/24 CI, CodeQL and repository verification for the new candidate branch; keep the scanner non-blocking and PR #446 in draft while Phase 1 PR #444 awaits maintainer review.
- Review the initial rule fixtures and false-positive behavior, especially lexical/import shadowing, Redis `client.eval`, literal-only commands, and existing `shell: false` process wrappers.
- Review rule 003 precision and false-positive behavior on the current branch; preserve the exact math-render exception and add no blanket `innerHTML`/sanitizer suppression.
- Implement `VSSEC-SAST-004` and `VSSEC-SAST-005` only after concrete source-to-sink modeling and safe-wrapper tests are added. Preserve explicit partial coverage for TS/TSX/JSX until a separate parser decision supports them.
- Keep #445 open until all enabled rules meet the issue acceptance criteria; do not close #234 until the vendor aggregate records can be investigated individually. This local scan is not a finding disposition.
