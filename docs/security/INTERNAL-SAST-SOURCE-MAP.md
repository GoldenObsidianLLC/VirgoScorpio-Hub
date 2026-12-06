# Internal SAST Source Map and Parser Decision

> **Status:** Phase 2 implementation preview — 6 December 2026 UTC; five AST rules enabled on an unmerged feature branch.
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
| AI provider clients | `packages/ai/src/providers/*.js`, `packages/ai/src/providers/utils.js` | Provider adapters construct destinations from configured `baseUrl` values and call shared `postJson(url, ..., { fetchImpl })`; the helper accepts an injected transport and enforces timeout/cancellation | This is a configuration/helper boundary, not a direct request-parameter flow. The new syntactic rule does not trace through `postJson` or certify provider URL configuration; retain separate endpoint validation review |
| CI evidence API | `scripts/ci-evidence.js` | `fetch(url)` consumes a URL assembled from GitHub Actions runner environment / API configuration | CI-only environment input, not a product HTTP request parameter; do not flag a generic dynamic `fetch(url)` without a request-source trace |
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

### Initial implementation and rule-catalog checkpoint — 6 December 2026 UTC

The initial AST preview is implemented in `scripts/security/sast-scan.js` and exposed through `npm run security:sast`. It deliberately reuses Phase 1's `scanWorkingTree` inventory/descriptor-safe reads, ignore policy, source-revision lookup, path normalization, `fingerprintFor`, and configurable `toSarif` writer. This avoids a second file traversal/reporting contract and keeps Phase 1's secret scanner behavior covered by its unchanged regression suite.

Enabled rules:

- `VSSEC-SAST-001`: dynamic global evaluation — global `eval`, dynamic `Function` constructor/call and imported `node:vm` execution APIs. CommonJS/ESM aliases and lexical shadowing are accounted for; Redis `client.eval()` remains a negative control.
- `VSSEC-SAST-002`: dynamic shell execution — non-literal `child_process.exec/execSync`, plus `spawn/spawnSync/execFile/execFileSync` only when an explicit literal `shell: true` is present with dynamic command/argument input. Existing `shell: false` wrappers and unrelated similarly named methods remain negative controls.
- `VSSEC-SAST-003`: dynamic DOM HTML insertion — non-literal assignments to `innerHTML`/`outerHTML`, dynamic second arguments to `insertAdjacentHTML`, and dynamic arguments to unshadowed global `document.write/writeln`. Constant strings/templates, `textContent`, unrelated `.write()` methods and locally shadowed `document` are negative controls. A single narrow exception recognizes only the exact `apps/admin/assets/platform.js` `const data = await json('/api/v1/math/render', ...)` response when `output.innerHTML = data.html` occurs in the `if (data.rendered)` consequent; it is backed by source-level checks of the API route, formula validator, KaTeX trust/strict/size/expansion options and escaped fallback. No general sanitizer-name or `innerHTML` exemption exists.
- `VSSEC-SAST-004`: request-derived outbound HTTP destination — server-side unshadowed global `fetch` and imported CommonJS/ESM `node:http`/`node:https` `request`/`get` sinks are reported when a supported destination value contains request data rooted at a function parameter named `req` or `request` through `body`, `query`, `params`, `headers`, `url`, `originalUrl`, `href`, `host`, `hostname`, `origin` or `protocol`. It follows unique local `const` aliases and nested URL/request expressions. For Node HTTP options objects it inspects only destination-affecting `hostname`, `host`, `protocol` and `port` properties (including const aliases and object spreads), so request data confined to `headers` or `path` is not itself reported. Static URLs, configuration-only values, lexically shadowed `fetch`, browser asset paths and invalid object-literal `fetch` inputs are negative controls. This is bounded syntactic source tracing, not general taint analysis: it does not follow arbitrary helper parameters/returns, destructuring, mutable aliases, `fetchImpl` injection or every HTTP library.
- `VSSEC-SAST-005`: request-derived filesystem path — Node `fs`/`fs/promises` read/write/delete/open/stream/copy/rename/directory/link/symlink/permission/metadata/path-inspection sinks are checked when path arguments are rooted at a `req`/`request` function parameter through recognized request fields and unique local `const` aliases. Multi-path operations such as `copyFile`, `rename`, `link` and `symlink` inspect both path arguments. A narrow same-block exception accepts a fail-closed `if (!file.startsWith(root + path.sep)) throw/return` guard only when `file` is a `const path.resolve(...)` value and the checked root structurally matches the base arguments of that exact `path.resolve`. Bare `path.resolve`, a different root, non-failing checks, sanitizer/helper names and `path.basename` are not trusted. Static configuration paths, generated storage-key flows not rooted in recognized request parameters, lexically shadowed `fs`, and browser paths are negative controls. This bounded syntactic rule does not trace arbitrary helper parameters/returns, mutable aliases, destructuring or path values across services. Symlink containment and `realpath`/`lstat` semantics require separate review; a string-prefix guard alone is not a complete symlink defense.

The parser scope builder records declarations before resolving candidates so later declarations shadow globals/require names throughout their lexical scope. The scanner bounds source files (2,000), file size (1 MiB), AST visits per pass (100,000) and findings (5,000). It returns `PARTIAL` for parse errors, unsupported extensions/syntax or reached bounds; it does not fall back to regex. It emits normalized redacted JSON or SARIF 2.1.0 through the shared writer.

Local validation for scanner 0.6.0 / rules 2026-12-06.6 on Node 26.12.1: the combined Phase 1 and Phase 2 focused suites pass 41/41 (26 SAST + 15 secret-scanner tests), with zero skips. The current working-tree scan parsed 141 JavaScript files / 1,634,533 bytes with 407,340 AST-node visits, zero parse errors, zero unsupported files, zero limit hits and zero findings for the five enabled rules. Rule 004 includes destination-property precision tests (request data in headers alone is ignored; request-derived hostname aliases and object spreads are detected). Rule 005 includes directory/copy/symlink path sink tests. All five rules expose complete immutable metadata in JSON and SARIF. Three repeated full-scan samples on this Windows workstation measured 1,029 ms, 1,038.7 ms and 1,347.2 ms (median 1,038.7 ms); this is a local performance sanity check, not a stable benchmark or hosted CI threshold. Its `CLEAN` status is limited to these syntactic rules and scanned files; it does not prove absence of vulnerabilities, provide general interprocedural taint analysis or resolve legacy vendor records.

Hosted exact-head validation passed in both contexts for the five-rule implementation commit `92682becf46e253b5df19515e170d39626fe5475`: push workflow [#47632355650](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47632355650) and PR workflow [#47632360818](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47632360818). Node 22/24 unit-security-dependency checks, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration and evidence consolidation passed. Branch-only lockfile/SBOM attestation was skipped by policy. Require successful Node 22/24, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration and evidence-consolidation checks on the final exact PR head before acceptance; prior green runs on the baseline commit do not validate later changes.

`VSSEC-SAST-004` is enabled as a bounded direct request-source to outbound HTTP sink rule. Manual review of the current fetch call sites distinguished configured OIDC issuer/metadata requests, the environment-governed plugin-runner URL, the cloud endpoint allowlist, fixed mail-provider origins, configuration-supplied AI provider URLs using the shared `postJson` transport, and GitHub Actions CI evidence requests from direct request-parameter sources. The implementation now narrows Node HTTP options inspection to destination-affecting `hostname`, `host`, `protocol` and `port`; request-derived header-only data is a regression-tested negative control. The rule does not blanket-flag a dynamic URL or claim all wrappers are safe.

`VSSEC-SAST-005` is enabled for direct request-derived paths reaching Node filesystem APIs. The source sweep identified static-asset path handling in `apps/api/src/server.js` that combines `path.resolve`, a same-block fail-closed `startsWith(root + path.sep)` guard and strict filename checks. Synthetic tests cover accepted matching-root guards, rejected mismatched-root guards, generated storage-key controls, module aliases, directory/copy/symlink sinks and multiple path arguments. The matching-root exception is string-based containment only; symlink handling remains a separate concern. This is not proof that every file access route is safe and does not disposition any historical vendor finding. Keep the scanner a feature-branch preview and non-blocking; no required CI gate is introduced.

## 3. Initial rule set

Start with a small set that is well-defined in AST terms. Each rule must resolve imported/required aliases and avoid matching similarly named methods on unrelated objects.

| Rule ID | Initial rule | AST match / conditions | Key false-positive controls |
|---|---|---|---|
| `VSSEC-SAST-001` | Dynamic JavaScript evaluation | Global `eval(...)`, `new Function(...)`, and imported `node:vm` dynamic execution APIs | Do not flag member calls such as Redis `client.eval(script, ...)`; account for locally shadowed identifiers; include module-binding fixtures |
| `VSSEC-SAST-002` | Dynamic shell command execution | `child_process.exec/execSync` with a computed command string; `spawn/spawnSync` or `execFile` only where `shell: true` is explicitly enabled and command/arguments are dynamic | Resolve destructured CommonJS and ESM imports; static literals alone are not reported; `shell: false` wrapper fixtures must remain clean |
| `VSSEC-SAST-003` | Dynamic DOM HTML insertion | Non-literal `innerHTML`/`outerHTML` assignments, dynamic `insertAdjacentHTML` content arguments, and dynamic global `document.write/writeln` arguments | Ignore static literals and `textContent`; respect shadowed `document`; recognize only the exact reviewed math-render client endpoint/const/`rendered`-guard contract; never trust sanitizer-like names or suppress all `innerHTML` |
| `VSSEC-SAST-004` | Request-derived outbound HTTP destination | Server-side global `fetch` or imported `node:http`/`node:https` `request`/`get` with a request-derived argument, including unique local `const` aliases and URL/options expressions | Require a function parameter named `req`/`request` and recognized request fields; ignore browser paths, static/config-only URLs, shadowed `fetch`, `fetchImpl` wrappers and fixed-origin clients; no arbitrary interprocedural flow is claimed |
| `VSSEC-SAST-005` | Request-derived filesystem path | Node `fs`/`fs/promises` path APIs receive a request-derived path from a recognized `req`/`request` field and unique local `const` chain | Accept only a same-block fail-closed `startsWith(root + path.sep)` guard where the exact root matches the `path.resolve` base; do not trust a different root, a bare `path.resolve`, helper names or basename; symlink containment remains unmodeled |

The current preview enables VSSEC-SAST-001 through VSSEC-SAST-005. Rule 004 fixtures cover direct request fields, local `const` alias chains, ESM `node:https` aliases and Node HTTP options; negative controls cover configuration-only values, static absolute URLs, shadowed `fetch`, browser assets and invalid object-literal `fetch` inputs. The current app-source sweep found no direct request-parameter flow into the scanned outbound sinks; the rule is enabled as a synthetic regression-backed guardrail, not as evidence that the app already had an SSRF finding. Rule 005 fixtures cover CommonJS namespace and ESM named filesystem imports, nested `fs.promises`, direct request-derived paths, `rename`'s two path arguments, configured storage-key controls, shadowed modules, browser paths, a matching-root fail-closed guard and a mismatched-root guard that must still report. The scanner deliberately does not claim symlink containment or arbitrary interprocedural path-source tracking.

## 4. Shared implementation design

- Reuse the Phase 1 finding schema, source-revision field, location-only fingerprint strategy, shared output redaction, deterministic ordering, JSON/SARIF projection and explicit `PARTIAL` status. Enrich the shared SARIF projection with the declarative rule catalog rather than implementing a second SARIF writer.
- Keep file inventory, ignore rules, size bounds, parser selection, parser diagnostics and source locations in shared scanner infrastructure.
- Keep rule metadata declarative and immutable: `id`, `name`, `description`, owner, threat, sources, sinks, known-safe wrappers, severity and rationale, confidence, CWE/reference links, limitations and first supported scanner version. Publish the same rule catalog in canonical JSON and SARIF driver rule properties; test completeness and parity.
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

- Exact-head Node 22/24 CI, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration and evidence consolidation passed on the five-rule parent commit `92682becf46e253b5df19515e170d39626fe5475`. Complete Node 22/24, CodeQL, browser/accessibility, PostgreSQL/Memgraph integration and evidence-consolidation checks on the final exact PR head. Keep the scanner non-blocking and PR #446 open/stacked on #444; do not merge before maintainer review.
- Review the initial rule fixtures and false-positive behavior, especially lexical/import shadowing, Redis `client.eval`, literal-only commands, and existing `shell: false` process wrappers.
- Review rule 003 precision and false-positive behavior on the current branch; preserve the exact math-render exception and add no blanket `innerHTML`/sanitizer suppression.
- Recheck `VSSEC-SAST-004` precision against new outbound call sites and provider configuration changes; do not expand it into a generic `fetch(url)` detector.
- Recheck `VSSEC-SAST-005` containment precision against new filesystem call sites and the project's canonical-root/archive wrappers. Add symlink-aware or interprocedural analysis only as a separately designed capability with explicit positive/negative fixtures; do not treat the current lexical guard as a full filesystem defense. Preserve explicit partial coverage for TS/TSX/JSX until a separate parser decision supports them.
- Keep #445 open until all enabled rules meet the issue acceptance criteria; do not close #234 until the vendor aggregate records can be investigated individually. This local scan is not a finding disposition.
