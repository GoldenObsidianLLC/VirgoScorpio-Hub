# Provider operation semantics contract

## Purpose

The provider adapter registry exposes operation-specific evidence for two claims that must never be inferred from an HTTP status or protocol name:

- **Idempotency:** the provider guarantees that replaying the same operation key within a documented scope and retention window will not create a second billable execution.
- **Definitive non-acceptance:** a provider-specific response proves that the request was rejected before the provider accepted or began processing it.

These claims are separate. An idempotency guarantee does not prove that a particular failure response means non-acceptance; a definitive rejection does not make arbitrary retries safe.

## Current adapter state

The version-1 operation-semantics contract is attached to every adapter and surfaced by `providerInfo()`.

| Adapter | Generate idempotency | Generate definitive non-acceptance | Stream semantics |
|---|---|---|---|
| OpenAI Responses | Unverified | Unverified | Unverified |
| OpenAI-compatible Chat Completions | Unverified | Unverified | Unverified |
| Anthropic Messages | Unverified | Unverified | Unverified |
| Gemini Interactions | Unverified | Unverified | Unverified |
| Cohere Chat v2 | Unverified | Unverified | Not supported by this adapter |
| Deterministic mock | Not applicable | Not applicable | Not applicable |

No production adapter currently advertises provider idempotency or definitive non-acceptance. The Hub does not send idempotency headers, retry after dispatch, or treat generic 4xx/5xx statuses, timeouts, resets, malformed responses, or connection loss as proof that a provider did not accept a request.

`unverified` means no exact operation contract has been proven; it does not mean the provider lacks the feature. `not_applicable` is reserved for the local deterministic mock.

## Evidence required to declare idempotency verified

A future adapter may change an operation from `unverified` to `verified` only when all fields are source-controlled and reviewed:

- Exact idempotency header name.
- Provider key scope, including account/project, endpoint, model/deployment and operation boundaries where applicable.
- Documented retention window in seconds, bounded to one year by the current contract.
- Exact replay semantics, including behavior for same-key/same-payload and same-key/different-payload requests.
- HTTPS provider documentation URL without embedded credentials, query or fragment.
- Verification date no later than the current UTC date.
- Repository conformance test reference that exercises the exact endpoint behavior, including concurrent duplicate requests and replay within the retention window.

A capability predicate returns true only for a valid, version-1, fully evidenced declaration. Invalid metadata fails closed. The contract does not generate keys, add request headers, or initiate retries.

## Evidence required to declare definitive non-acceptance

A future adapter may declare definitive non-acceptance only for exact provider response signals containing both:

- An exact HTTP status.
- An exact provider-specific error code and documented meaning of `definitive_non_acceptance`.

Each signal also requires an HTTPS documentation URL, verification date and conformance test. A status code alone is never sufficient. The predicate compares both status and provider code exactly; generic errors do not match.

## Retry and dispatch policy

The durable worker's execution-start fence remains authoritative:

1. Configuration, health, policy and candidate eligibility are resolved before dispatch.
2. Once the provider handler begins, the task is considered dispatched.
3. A timeout, reset, 5xx, malformed response, lease loss or persistence failure after provider success remains an ambiguous/unknown outcome.
4. No automatic post-dispatch retry or cross-provider fallback is permitted by this metadata contract.
5. A future retry policy would additionally require an explicit task-level attempt budget, spend budget, and a separately reviewed integration with the exact operation's verified semantics. Merely adding a verified adapter declaration does not enable retries.

The operation predicates are evidence gates, not a retry engine. Do not bypass the durable dispatch fence or treat the predicates as authorization to retry without the separate task/budget policy.

## Validation and privacy

- Exact object keys and version are validated; unknown fields fail.
- Verified idempotency requires bounded header, key scope, retention, replay semantics, provenance, date and test reference.
- Verified non-acceptance requires 1–16 unique provider-specific response signals and the same provenance/test evidence.
- Documentation URLs must be HTTPS and cannot include credentials, query strings or fragments.
- Conformance references must remain under `test/`; path traversal is rejected.
- Operation metadata is static adapter metadata surfaced through provider status. It contains no secret, prompt, response body, account identifier or request key.
- No database migration, usage schema change, dependency, provider call, idempotency header, retry, package version bump, tag, release or production enablement is introduced.

See [AI integration](../AI-INTEGRATION.md), [provider usage reconciliation](AI-PROVIDER-USAGE-RECONCILIATION.md), and [provider health eligibility](AI-PROVIDER-HEALTH-ELIGIBILITY.md).
