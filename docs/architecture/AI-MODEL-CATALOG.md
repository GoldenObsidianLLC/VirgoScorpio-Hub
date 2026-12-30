# Deployment-owned AI model catalog

**Status:** Implemented as an opt-in startup validation contract for API and worker provider bindings.
**Schema:** `config/ai-model-catalog.schema.json` (version 1).
**Runtime:** `packages/ai/src/model-catalog.js`.

## Purpose

Provider profile configuration pins an adapter, model ID, protocol, and effective capabilities. The model catalog adds an independently reviewable provenance record for each external provider binding. It prevents a deployment from silently changing model identity, protocol, or effective capabilities without updating its reviewed catalog.

The catalog is metadata, not a model discovery mechanism, provider router, billing ledger, or token-budget enforcement system.

## Configuration

- `AI_MODEL_CATALOG_JSON` contains one version-1 JSON document shared by the API and worker processes.
- `AI_MODEL_CATALOG_REQUIRED` accepts only `true` or `false`; the default is `false`.
- When the catalog is supplied, every external provider binding visible to the current process must have exactly one matching entry. Partial catalogs and stale entries in the current scope fail startup.
- When `AI_MODEL_CATALOG_REQUIRED=true`, an external provider cannot start without a catalog entry.
- Mock providers are exempt. This preserves local development and deterministic tests.
- With no catalog and the required flag unset/false, existing deployments retain their current behavior.

The same JSON can contain both scopes. The API validates `scope: "api"` entries; the worker validates `scope: "worker"` entries. Entries for the other process scope are structurally validated but are not treated as stale local profiles.

## Entry contract

Every entry contains:

| Field | Meaning |
|---|---|
| `scope` | `api` or `worker`. |
| `profileId` | `api-default` for the API's legacy single-provider service; the exact deployment profile ID for a worker profile; `worker-default` for the worker's legacy single-provider service. |
| `provider` | Exact provider adapter ID reported by the configured service. |
| `model` | Exact deployment-pinned model ID reported by the configured service. No default or guessed ID is introduced. |
| `protocol` | Exact protocol identifier reported by the configured service. |
| `verifiedAt` | UTC calendar date on which the deployment operator last verified the entry; the date cannot be later than the current UTC calendar date. |
| `sourceUrl` | HTTPS documentation URL used for verification. It is recorded, never fetched by the application. |
| `capabilities` | Exact effective capability map reported by the provider service, including boolean values and the supported `configured` / `endpoint-dependent` states. OpenAI-compatible profiles also record the separate `jsonSchemaStreaming` combination capability. |
| `requestOptions` | Optional normalized, non-default request-shape overrides reported by the provider service. Version 1 currently permits only `includeResponseFormat: false` and/or `includeTemperature: false` for OpenAI-compatible profiles; default behavior is omitted to preserve older catalog documents. When present, the entry must exactly match the effective profile settings. |
| `metadataCapabilities` | Exact provider-reported metadata capability map. |
| `budgetCapabilities` | Optional separate budget contract. Budget-enabled entries must declare exactly `{ "boundedTextGeneration": true }`; it must match the adapter's fixed contract and does not alter the general capability map. |
| `contextWindowTokens` | Optional documented positive integer. |
| `maxOutputTokens` | Optional documented positive integer; cannot exceed a supplied context window. |

Example shape only; replace every illustrative value with the exact values returned by the configured provider service and verified against the linked provider documentation:

```json
{
  "version": 1,
  "entries": [
    {
      "scope": "api",
      "profileId": "api-default",
      "provider": "openai-compatible",
      "model": "replace-with-exact-model-id",
      "protocol": "openai-chat-completions",
      "verifiedAt": "2026-12-23",
      "sourceUrl": "https://provider.example/docs/model",
      "capabilities": {
        "jsonSchema": "endpoint-dependent",
        "streaming": "endpoint-dependent",
        "jsonSchemaStreaming": false,
        "tools": false,
        "images": false,
        "cancellation": true,
        "usage": false
      },
      "metadataCapabilities": { "usage": true }
    },
    {
      "scope": "worker",
      "profileId": "gateway-primary",
      "provider": "openai-compatible",
      "model": "replace-with-exact-model-id",
      "protocol": "openai-chat-completions",
      "verifiedAt": "2026-12-23",
      "sourceUrl": "https://provider.example/docs/model",
      "capabilities": {
        "jsonSchema": false,
        "streaming": true,
        "jsonSchemaStreaming": false,
        "tools": false,
        "images": false,
        "cancellation": true,
        "usage": true
      },
      "metadataCapabilities": { "usage": true },
      "budgetCapabilities": { "boundedTextGeneration": true },
      "contextWindowTokens": 131072,
      "maxOutputTokens": 8192
    }
  ]
}
```

For OpenAI-compatible profiles, `jsonSchemaStreaming` is a separately reviewed boolean combination capability. It may be true only after the exact endpoint and pinned model have been qualified for strict `json_schema` output with `stream: true`; it does not follow from separate `jsonSchema` and `streaming` support. The model catalog must match the effective value exactly. The conservative default is false.

The example capability values and limits are illustrative only. Do not copy them as vendor facts. Omit context/output limits when authoritative documentation does not establish them.

## Validation and failure behavior

At API startup, the catalog is checked against the effective default provider as `api-default`. At worker startup, it is checked against every configured external profile, or `worker-default` when profile routing is not configured.

Validation compares provider, exact model ID, protocol, all capability keys and values, normalized non-default `requestOptions` when present, and metadata capability keys and values. If `budgetCapabilities` is present, it must exactly match the provider adapter's separate budget-capability contract. Existing version-1 entries may omit it; budget-enabled profiles cannot. It also rejects duplicate scope/profile identities, unknown fields, invalid HTTPS provenance, invalid or future-dated verification dates, unsafe/oversized documents, invalid token limits, missing entries, and unused entries in the current scope.

After confirming that `verifiedAt` is a real ISO calendar date, runtime validation compares its canonical `YYYY-MM-DD` value with the current UTC calendar date (`toISOString()`); past and current UTC dates pass, while a later date fails startup without being clamped or rewritten. This is a date-direction check only: it does not impose a maximum evidence age or freshness threshold. Any approved age limit remains a separate deployment-policy decision.

The schema rejects additional properties, including prices, billing rates, cost estimates, and arbitrary metadata. For compatible endpoint request shaping, only explicit false overrides may appear; true/default settings are normalized away and need not be repeated in the catalog. The runtime does not fetch model lists, call provider discovery endpoints, infer missing values, or calculate spend.

Configuration mismatches fail startup with a bounded configuration error. They do not trigger provider fallback.

## What the catalog does not do

- It does not change task routing order or tenant/governance authorization.
- It does not select a model automatically or discover available models.
- It does not send provider requests or incur provider spend.
- It does not enforce context/output token limits yet; optional limits are verified metadata only.
- It does not contain prices or estimate billing.
- It does not enable automatic post-dispatch retries or failover.

## Operational recommendation

Keep the catalog JSON in deployment configuration/IaC under normal review and change control; it is configuration, not a secret. Set `AI_MODEL_CATALOG_REQUIRED=true` in production before enabling external AI provider traffic. Update the catalog in the same change as a provider/model/protocol/capability change, and re-verify the source documentation and date.