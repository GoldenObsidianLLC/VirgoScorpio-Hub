# AI Provider Health Eligibility

**Status:** Implemented for explicitly configured OpenAI-compatible worker profiles and the direct API default provider; disabled when no probe is configured.
**Scope:** Pre-dispatch eligibility only. This is not a provider/model availability guarantee or a retry/failover mechanism.
**Related:** [AI integration guide](../AI-INTEGRATION.md), [provider usage reconciliation](AI-PROVIDER-USAGE-RECONCILIATION.md), roadmap issues #557 and #590.

## Interface and responsibility

`createAIProviderHealthMonitor({ fetchImpl, now })` exposes one operation: `evaluate(profile)`. It returns a bounded immutable snapshot containing `state`, `eligible`, `reason`, `checkedAt`, `latencyMs`, and `ageMs`. The module owns request construction, timeout, caching, single-flight coalescing, stale refresh behavior, and result normalization.

`selectHealthEligibleProviderCandidates(profiles, ...)` evaluates the ordered worker deployment candidates concurrently and preserves their configured order. It removes ineligible profiles before the existing tenant/governance authorizer sees the candidate list. The authorizer remains the sole authority that checks site policy and binds exactly one candidate to the durable execution-start fence. Direct API calls using the legacy single-provider `AI_PROVIDER` path use the same monitor through `AI_PROVIDER_HEALTH_PROBE_JSON`; the check runs after policy/quota admission and before the durable task is marked running.

## Configuration contract

Health probes are optional and are initially supported only for an OpenAI-compatible provider with an explicit `baseUrl`. Worker profiles declare `healthProbe` inline. The direct API default provider declares the same object through the `AI_PROVIDER_HEALTH_PROBE_JSON` environment variable (maximum 4096 bytes) and must set `AI_BASE_URL` explicitly. Invalid JSON, unsupported providers, or a missing explicit endpoint fail API startup.

```json
{
  "id": "approved-gateway",
  "adapter": "openai-compatible",
  "model": "deployment-pinned-model",
  "baseUrl": "https://gateway.example.invalid/v1",
  "credentialEnv": "GATEWAY_API_KEY",
  "healthProbe": {
    "path": "/health",
    "intervalMs": 30000,
    "timeoutMs": 2000,
    "onUnknown": "deny"
  }
}
```

Only these fields are accepted:

| Field | Default | Bounds / meaning |
|---|---:|---|
| `path` | required | Absolute same-origin path, max 256 characters; no authority, query, fragment, encoded path, or dot-segment traversal |
| `intervalMs` | 30,000 | 1,000–300,000 ms; maximum cache age |
| `timeoutMs` | 2,000 | 250–10,000 ms and no greater than interval |
| `onUnknown` | `deny` | `deny` or explicit `allow`; applies only to unknown state |

The path is resolved against the profile's exact configured origin. A separate URL, arbitrary method, body, credentials, authorization headers, arbitrary headers, and redirects are not configurable. Custom endpoint origin allowlisting and TLS validation remain mandatory under the existing provider-factory rules.

## Probe transport and privacy

- Send one unauthenticated `GET` with only `Accept: application/json`.
- Use `cache: no-store`, `credentials: omit`, `redirect: error`, `referrerPolicy: no-referrer`, and an abort timeout.
- Never send provider credentials, task payload, prompt, model request, or generated content.
- Never read, persist, or log the response body.
- Never log endpoint URLs, query values, raw network exceptions, headers, or secret references.
- A 2xx status is healthy; a non-2xx status is unhealthy. Timeouts, transport errors, and invalid responses are unknown.
- Worker probes may run before a later site-policy denial because candidate resolution is intentionally outside the authorization database transaction. They contain no user/task content or credential and are limited to the explicitly configured health path.
- The direct API default-provider probe runs after policy/quota admission and before the durable task start transition. It does not create a candidate fallback path.

A health endpoint can report gateway/process readiness while a particular model is unavailable, rate-limited, misconfigured, or unable to satisfy the requested task. Health is an advisory candidate filter, not a correctness guarantee, provider contract test, or live model benchmark.

## State machine

| State | Meaning | Default eligibility |
|---|---|---|
| `unconfigured` | No probe declared; no network request made | Eligible, preserving legacy profile behavior |
| `healthy` | Probe returned 2xx | Eligible |
| `unhealthy` | Probe returned non-2xx | Ineligible |
| `unknown` | Timeout, transport/response error, or failed refresh after prior result expired | Ineligible |

Each worker or API process keeps its own per-profile cache. Concurrent evaluations of one profile share one in-flight request. A result is fresh only while its age is below `intervalMs`. An expired result is never reused as healthy when refresh fails: the new state becomes `unknown` with reason `stale_probe_failed`. An explicit `onUnknown: "allow"` can admit unknown results, but it never admits a definitive unhealthy result.

No background timer is required; a configured probe is refreshed when a task resolves its candidate list or the direct API is about to start a single-provider task. Up to ten worker candidates are checked concurrently, bounding selection latency by the longest individual timeout rather than the sum of sequential timeouts.

## Dispatch and retry semantics

**Worker profile routing**
1. The worker resolves the task's ordered deployment profiles.
2. Configured health probes run before the authorization transaction and before the execution-start fence.
3. Unhealthy and default-denied unknown candidates are removed; unconfigured and healthy candidates remain.
4. The existing authorizer checks site capability, site AI policy, external-content approval, classification, and provider allowlists for the remaining candidates.
5. The authorizer binds exactly one selected candidate to the durable execution-start fence.
6. Only then may the handler dispatch to the provider.

**Direct API single-provider routing**
1. The API completes existing site policy and quota admission.
2. If `AI_PROVIDER_HEALTH_PROBE_JSON` is configured, the default provider is probed before the durable task is marked running.
3. An unhealthy or default-denied unknown result returns 503; no provider handler is invoked. A healthy or explicitly allowed unknown result proceeds to the existing provider call.
4. This single-provider path has no candidate fallback. Once the provider handler begins, the existing ambiguous-outcome rule remains unchanged.

If every candidate is ineligible, the worker returns a bounded 503 pre-dispatch error. Existing queue retry/backoff may retry the task later because no provider handler has begun. Once a provider handler begins, the existing ambiguous-outcome rule remains unchanged: no automatic provider retry or fallback. Health checks never trigger a post-dispatch switch.

## Observability

The worker emits a structured `virgoscorpio_hub.ai_worker.provider_health_eligibility` event; the API emits `virgoscorpio_hub.ai.provider_health_eligibility`. Approved fields are profile ID, health state/reason, eligibility, cache age, and probe latency. The central structured logger allowlist maps these fields to bounded OTLP attributes. No provider URL, model input, raw error, response body, or credential is logged.

## Native provider endpoint qualification — 24 December 2026 (issue #590)

The native provider API references reviewed do not document an unauthenticated health endpoint that meets the Hub's probe contract. Their model-catalog routes require provider credentials and are not health checks:

| Native adapter | Documented catalog request | Success response semantics | Authentication requirement | Decision |
|---|---|---|---|---|
| OpenAI Responses | `GET https://api.openai.com/v1/models` | `200` model list for the authenticated organization | `Authorization: Bearer` API credential | Not eligible; do not send credentials from a health probe. |
| Anthropic Messages | `GET https://api.anthropic.com/v1/models` | `200` paginated model catalog | Provider API credential (documented bearer authentication; API credentials are required) | Not eligible; catalog availability does not establish Messages/model readiness. |
| Gemini Interactions | `GET https://generativelanguage.googleapis.com/v1beta/models` | `200` model catalog | `x-goog-api-key` API key | Not eligible; do not send credentials from a health probe. |

Official references: [OpenAI List Models](https://developers.openai.com/api/reference/resources/models/methods/list), [Anthropic List Models](https://platform.claude.com/docs/en/api/models/list), and [Gemini API authentication](https://ai.google.dev/gemini-api/docs/api-key).

**Owner decision:** no native adapter receives a health probe. Do not repurpose model-catalog endpoints as health endpoints, guess a vendor `/health` path, send credentials, or make a generation request for health. Billing behavior of catalog requests is not relied upon; the explicit unauthenticated requirement is already unmet. Native provider health therefore remains `unconfigured`; no network request is made and the existing profile behavior is preserved. This is a deliberate fail-closed qualification result, not missing implementation. Existing OpenAI-compatible gateway probes remain opt-in and must use an explicitly approved, unauthenticated, non-billable same-origin path. Unknown state remains deny by default.

## Limitations and follow-on work

- Initial probes apply only to OpenAI-compatible worker profiles and the direct API default provider when an explicit endpoint is configured. Native OpenAI Responses, Anthropic, Gemini, and mock providers remain `unconfigured`; do not guess vendor health paths or send credentialed health requests.
- Health state is process-local, not a distributed quorum or cross-worker consensus. Each worker makes its own bounded probe and candidate decision.
- A healthy probe does not establish model ID validity, model capacity, protocol compatibility, request success, data-processing approval, pricing, usage reporting, or idempotency.
- The explicit model catalog and provider-operation-specific idempotency remain separate architecture tasks. Do not infer either from health.
- Exact production gateway/CDN/load-balancer qualification remains a rollout gate.
