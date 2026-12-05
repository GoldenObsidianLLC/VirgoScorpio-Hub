# F1.106 — bounded remote plugin-runner response bodies (post-merge)

**Date:** 5 December 2026 UTC<br>
**Issue:** [#432](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/432) — CLOSED<br>
**Pull request:** [#433](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/433) — MERGED<br>
**Candidate code SHA:** 4acdc7e9bfa53ed5eedb1b4ea6c69765bf5eea56<br>
**Main merge SHA:** 71c53ec7c196fc94622671564e3c56bde97f1032<br>
**Exact-main workflow:** [#47499034922](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47499034922) — PASS, 7/7 jobs<br>
**Release boundary:** 0.6.2 remains private/unreleased; production remains NOT_PRODUCTION_CERTIFIED / NO-GO.

## Finding and pre-fix reproduction

The container plugin-runner adapter already enforced a 1 MiB output ceiling. The remote adapter, packages/plugins/src/remote-runner.js, parsed response data with response.json() without bounding response bytes first. On the pre-fix mainline (624b71e71dd690913c855fad1b7009d3149fdf8c), a local mocked HTTPS response carrying a valid JSON payload of 1,048,608 bytes (1 MiB + 32 bytes) was accepted and returned by createRemotePluginRunner().invoke().

This is a resource-bound parity defect. It is distinct from F1.104 authorization admission and does not imply a remote cancellation/fencing defect.

## Implementation

PR #433 introduces packages/plugins/src/runner-limits.js as the single source of truth for MAX_OUTPUT_BYTES = 1024 * 1024. Both container and remote runner adapters import this shared constant; the container adapter retains its existing exported constant for compatibility.

The remote adapter now:

- Rejects a declared Content-Length above the limit as an early optimization, while treating the header as untrusted and non-authoritative.
- Reads the response body from a byte stream and enforces the cumulative byte limit against actual received chunks, including when Content-Length is absent or understated.
- Checks each byte chunk's length before retaining it and avoids an unnecessary copy of accepted chunks.
- Cancels/releases the reader when the cumulative output limit is exceeded.
- Applies the limit to both successful and non-2xx responses before JSON parsing/error-detail extraction.
- Returns ERR_VIRGOSCORPIO_HUB_PLUGIN_OUTPUT_LIMIT for an oversized response and preserves the established in-limit result, structured error, and timeout/abort behavior.
- Does not fall back to unbounded response.json() or arrayBuffer() when a readable byte stream is unavailable.

No schema, migration, package/dependency, lockfile, public API, package version, or SemVer change was made.

## Regression coverage

test/remote-runner-security.test.js adds six regressions:

1. Chunked oversized success response with no Content-Length.
2. Understated Content-Length where actual stream bytes exceed the limit.
3. Oversized non-2xx response.
4. Valid response exactly at the 1 MiB boundary.
5. Existing structured non-2xx error mapping.
6. Existing bounded timeout/abort behavior.

The existing container-runner security suite runs alongside these tests to protect adapter parity.

## Local validation

- Focused remote/container security suites after the final implementation refinement: **15/15 passed**.
- Full serial local unit/security suite on Node.js 26.12.1 before the final bounded-buffer no-copy refinement: **1,196 passed, 0 failed, 3 conditional skips** (1,199 tests). The final refinement was followed by a fresh focused 15/15 rerun.
- Repository verifier: **241 required paths passed; 335 JavaScript files syntax-checked**.
- Generated tenant-isolation inventory freshness: **28 families**, current; no route inventory change was required for this runner resource-bound fix.
- git diff --check: passed.
- The npm run check wrapper was blocked by workstation command policy (LOCAL_PERMISSION_REQUIRED / COMMAND_NOT_ALLOWED); the underlying verifier, inventory check and Node test commands were run directly. No workstation policy was bypassed.

## Hosted validation and merge chronology

Candidate branch: security/f1-106-remote-plugin-response-bound-2026-12-05.

- Push workflow [#47498545502](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47498545502) and PR-context workflow [#47498569070](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47498569070) passed the applicable Node 22/24, PostgreSQL/Memgraph, browser/accessibility, CodeQL and candidate evidence-consolidation jobs. Branch-only supply-chain attestation was skipped by mainline-only policy.
- [PR #433](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/433) merged to main at 71c53ec7c196fc94622671564e3c56bde97f1032; [issue #432](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/432) closed automatically.
- Exact-main [workflow #47499034922](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47499034922) passed all **7/7 jobs** on the exact code merge SHA: Node 22 and 24, hosted PostgreSQL/Memgraph, browser/accessibility, CodeQL, signed mainline lockfile/SBOM attestation and evidence consolidation. Documentation-only [PR #434](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/434) merged at 7228c566f9eba7a96f0640fcb042c11d1e166973; exact-main [workflow #47500658585](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47500658585) passed 7/7 on that SHA. Documentation-only [PR #435](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/435) merged at 7e542ea50e40ae02cd9660a94a79afb35fdc4c96; exact-main [workflow #47502948759](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47502948759) passed 7/7. Documentation-only [PR #436](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/436) then merged at mainline baseline 5f1ac384e361dabfba28d2795641f780afd01ade; exact-main [workflow #47535823374](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47535823374) passed 7/7. These three follow-ups changed Markdown only and did not alter F1.106 runtime code.

### Exact-main test and producer evidence

- Node.js 22.23.4: **1,199/1,199 Hub tests** and **94/94 EnginEx tests**; zero failures, cancellations or skips in the unit/EnginEx suites.
- Node.js 24.22.1: **1,199/1,199 Hub tests** and **94/94 EnginEx tests**; zero failures, cancellations or skips in the unit/EnginEx suites.
- Service-less integration diagnostic on each Node runtime: **1 pass / 66 conditional skips**. This remains PARTIAL, not a live-integration pass.
- Hosted PostgreSQL/Memgraph/Redis integration: **273/273 passed, zero failures/skips**; fresh migrations **22/22** and idempotent second pass **22/22**.
- Browser editor/accessibility smoke, CodeQL, signed mainline supply-chain attestation and canonical evidence consolidation: **PASS**.
- Full and production npm audit scopes: **zero reported vulnerabilities**. Both runtime SBOMs contain 200 components / 201 dependency records and have matching component/dependency graph parity. Lockfile SHA-256: 2161e973aa69dd39bff238fbc6815b29511fbf636ca5ada5242b5860229adc72.

Exact-source artifacts from workflow #47499034922:

- [Canonical release-readiness archive #15923269993](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47499034922/artifacts/15923269993).
- [Signed supply-chain attestations #15923902370](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47499034922/artifacts/15923902370).
- [Hosted PostgreSQL/Memgraph integration evidence #15924340681](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47499034922/artifacts/15924340681).
- [Live integration producer evidence #15924275841](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47499034922/artifacts/15924275841).

## Security and compatibility boundaries

F1.104 / PR #427 revalidates plugins:manage and locks the site-scoped plugin record inside a short admission transaction, then commits before external runner I/O. F1.106 does not change that admission boundary. An invocation admitted before a later revocation or disable is not retroactively cancelled by F1.106; remote execution fencing/cancellation would require a separate design and evidence.

The shared output cap is a response-resource bound. It is not proof of container isolation, CPU/memory/process limits, network-egress restrictions, independent security review, or production certification.

## Disposition

F1.106 is merged and its implementation issue is closed. Parent tracker #124 remains open for separately evidenced security and assurance work. Package virgoscorpio-hub@0.6.2 remains private/unreleased. The release gate remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, readyForProduction=false, NOT_PRODUCTION_CERTIFIED / NO-GO. No SemVer increment, tag, publication, deployment or production promotion is authorized.
