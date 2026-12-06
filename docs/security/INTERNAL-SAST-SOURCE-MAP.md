# Internal SAST Source Map and Parser Decision

> **Status:** Phase 2 discovery checkpoint — 6 December 2026 UTC.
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
| Admin math rendering | `apps/admin/assets/platform.js` | The browser inserts `data.html` into an `innerHTML` sink after `POST /api/v1/math/render` | Security review lead: trace the server renderer, HTML escaping/KaTeX trust configuration and allowed formula capabilities before disposition; do not claim XSS solely from the sink name |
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

### Local installation gate

The attempted exact-version `npm install --save-dev --save-exact --ignore-scripts acorn@8.19.0` was denied by the connected workstation command policy (`COMMAND_NOT_ALLOWED`). No package file or lockfile was modified, and no alternate executable or indirect installation path was used. The dependency addition and executable AST implementation remain blocked until the workstation owner authorizes the npm executable through the local approval flow. This is a local environment permission prerequisite, not a code/test failure.

## 3. Initial rule set

Start with a small set that is well-defined in AST terms. Each rule must resolve imported/required aliases and avoid matching similarly named methods on unrelated objects.

| Rule ID | Initial rule | AST match / conditions | Key false-positive controls |
|---|---|---|---|
| `VSSEC-SAST-001` | Dynamic JavaScript evaluation | Global `eval(...)`, `new Function(...)`, and imported `node:vm` dynamic execution APIs | Do not flag member calls such as Redis `client.eval(script, ...)`; account for locally shadowed identifiers; include module-binding fixtures |
| `VSSEC-SAST-002` | Dynamic shell command execution | `child_process.exec/execSync` with a computed command string; `spawn/spawnSync` or `execFile` only where `shell: true` is explicitly enabled and command/arguments are dynamic | Resolve destructured CommonJS and ESM imports; static literals alone are not reported; `shell: false` wrapper fixtures must remain clean |
| `VSSEC-SAST-003` | Dynamic DOM HTML insertion | Assignment to `innerHTML`/`outerHTML` or calls to `insertAdjacentHTML`/`document.write` with non-literal content | Ignore empty/static literals; model the reviewed math-render result as an explicit source/sanitizer review case; no blanket sanitizer-name trust |
| `VSSEC-SAST-004` | Direct request-to-network sink | `fetch`, `http(s).request` or supported HTTP client called directly with request-derived URL values | Respect `cloudEndpointAllowed`, fixed-origin provider clients and OIDC redirect policy; do not claim full interprocedural taint analysis |
| `VSSEC-SAST-005` | Direct path traversal sink | Filesystem APIs receive request-derived path values without a recognized canonical-root containment guard | Reuse path-boundary helper definitions and archive member validation; do not report safe `path.resolve` calls based on name alone |

The first code increment should enable only the rules with positive and negative fixtures and known-safe wrapper coverage. Remaining rules can stay registered as planned/not enabled until their source mapping and precision are demonstrated.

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

- Obtain owner approval for the local npm executable so Acorn can be pinned and the lockfile generated using npm (no manual lockfile fabrication).
- Implement the shared AST visitor and import resolver.
- Add `VSSEC-SAST-001` and `VSSEC-SAST-002` with synthetic fixtures first; confirm no false positive on Redis `client.eval` or existing safe `shell: false` runners.
- Trace the math-render HTML response and document its sanitizer/renderer boundary before enabling `VSSEC-SAST-003`.
- Add direct SSRF/path checks only with explicit source and safe-wrapper modeling.
- Keep #445 open until the acceptance criteria are met. Keep #234 open until the vendor aggregate records can be investigated individually; this source map is not a finding disposition.
