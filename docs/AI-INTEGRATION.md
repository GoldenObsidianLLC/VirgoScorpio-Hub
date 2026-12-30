# VirgoScorpio Hub AI Integration

## Purpose

AI is an integrated, optional capability for content creation and operations. It is not required to render pages, access the CMS, or serve published content. The AI service provides a consistent task API across supported providers and returns structured proposals that are validated before they reach the caller.

For the exact protocol request/auth/output/usage contracts, shared transport limits, local fake-server conformance coverage, and explicitly unverified provider semantics, see [AI Provider Protocol Conformance](AI-PROVIDER-CONFORMANCE.md). Protocol compatibility is not a blanket certification of every vendor, region, model or account tier.

## Provider adapters

| Adapter | Environment | Implementation status | Notes |
|---|---|---|---|
| `mock` | `AI_PROVIDER=mock` | Implemented for deterministic tests | No network call; never use it to claim a real AI result |
| OpenAI Responses protocol | `AI_PROVIDER=openai-responses`, `OPENAI_API_KEY`, `OPENAI_MODEL` | Implemented | Uses Responses wire format; custom endpoints require exact-origin allowlisting; strict JSON Schema defaults off and is an endpoint/model-qualified profile opt-in |
| OpenAI Chat Completions protocol | `AI_PROVIDER=openai-compatible`, `AI_BASE_URL`, `AI_MODEL`, optional `AI_API_KEY` | Implemented | Broad gateway/local-server path; output is validated locally |
| Anthropic Messages protocol | `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Implemented | JSON is requested in instructions, then parsed/validated locally |
| Google Gemini Interactions | `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL` | Implemented, request contract unit-tested | Uses Interactions endpoint, schema-based JSON output, and `store:false`; opt-in usage normalizes reported input/output/total tokens; domain validation remains authoritative |
| Google Gemini GenerateContent Express Mode | `AI_PROVIDER=gemini-generate-content`, `GEMINI_GENERATE_CONTENT_API_KEY`, `GEMINI_GENERATE_CONTENT_BASE_URL`, `GEMINI_GENERATE_CONTENT_MODEL` | Implemented; fake-fetch conformance | Separate projectless Express Mode path; global `aiplatform.googleapis.com` endpoint; `x-goog-api-key`; buffered text-only; no provider JSON Schema, streaming, tools or multimodal I/O; does not replace Interactions. |
| Cohere Chat API v2 | `AI_PROVIDER=cohere`, `COHERE_API_KEY`, `COHERE_MODEL` | Implemented | Native Chat v2 adapter; buffered text only; profile opt-in for Cohere Structured Outputs (JSON Schema); usage is a separate profile opt-in and reads `meta.billed_units` only. |
| Amazon Bedrock Runtime Converse | `AI_PROVIDER=bedrock-converse` with `BEDROCK_API_KEY`, `BEDROCK_BASE_URL`, `BEDROCK_MODEL`, or a deployment profile with `credentialEnv` | Implemented; fake-fetch conformance | Native Converse route; Bedrock API-key Bearer authentication only; buffered text-only; profile opt-in for reported usage; no SigV4, IAM credential discovery, or ConverseStream. |

The exact adapter IDs, protocol request contracts and static capability declarations are listed in [AI Provider Protocol Conformance](AI-PROVIDER-CONFORMANCE.md). The repository's `npm run check` verifies that both the protocol matrix and the JSON Schema/streaming/tools/images/cancellation/usage-normalization capability matrix match `listAIProviderAdapters()` exactly; the deterministic `mock` adapter is intentionally excluded. The provider-usage-normalization flag describes adapter support only; collecting usage remains deployment/profile opt-in.

Every external provider requires an explicit deployment-pinned model identifier. The repository deliberately has no moving default model aliases: provider model catalogs, availability, and names change, so an absent model setting fails startup rather than silently selecting an unverified model. Profile-based configuration already requires an explicit model. The legacy environment path follows the same rule.

For OpenAI-compatible gateways and local model hosts, `OPENAI_COMPATIBLE_AUTH_MODE` defaults to `bearer`; the only supported modes are `bearer` and `api-key`. Profile-based deployments use top-level `authMode`, which is authoritative over the legacy environment setting. `api-key` sends the configured credential only in the `api-key` header; arbitrary header names or prefixes are not configurable. Use it only for endpoints whose documentation specifies that header, including Azure OpenAI/Foundry v1. The legacy `OPENAI_COMPATIBLE_STRICT_JSON_SCHEMA` setting defaults to `false` because support varies by endpoint. Profile-based deployments use `capabilities.jsonSchema`, which is authoritative and defaults to `false` regardless of the legacy environment value. For Cohere Chat v2, this profile flag separately opts the exact pinned model into Cohere Structured Outputs (JSON Schema); keep it false until the model and every supplied task schema are checked against Cohere's supported subset.

OpenAI Responses provider-side JSON Schema is disabled by default. In a direct single-provider configuration, `AI_USE_STRICT_JSON_SCHEMA=true` opts into JSON Schema with the `strict: true` request member; the optional `AI_USE_JSON_SCHEMA=true` setting opts into the JSON Schema format without that member. If either direct flag is supplied, it must be exactly the lowercase string `true` or `false`; malformed values fail provider startup instead of silently disabling a capability. When both flags are set and strict is `true`, strict mode takes precedence even if `AI_USE_JSON_SCHEMA=false`. Deployment profiles use `capabilities.jsonSchema: true|false`; omission defaults to false and profile settings override both process-wide flags. Profiles may set `capabilities.responsesStrict: false` to send the format without the `strict` member. Existing profiles that set `jsonSchema: true` and omit `responsesStrict` retain strict mode for compatibility. This lets ordered Responses candidates use their own endpoint/model-qualified schema behavior. When schema mode is disabled, the adapter sends `text.format.type: "text"`; Hub-side parsing and task/domain validation remain authoritative.

The provider-neutral contract is intentionally open-ended rather than tied to a fixed vendor list. Use the generic Chat Completions adapter for endpoints that implement its request/response shape; use the Responses adapter only for endpoints that implement the Responses wire contract.

### DeepSeek Responses API JSON Schema profile

DeepSeek's current Responses compatibility guide lists `deepseek-flash` and `deepseek-v4-pro` as supported API model IDs and marks top-level `text.format` fully supported. The Responses API reference defines `text.format.type: "json_schema"` with `name` and `schema` properties; it does not document OpenAI's additional `strict` property. The Hub supports that documented request shape through the existing native Responses adapter rather than creating a vendor-specific transport.

Use a deployment profile with an exact model, endpoint, named credential reference and exact-origin allowlist entry:

```json
{
  "id": "deepseek-responses-primary",
  "adapter": "openai-responses",
  "model": "deepseek-v4-pro",
  "baseUrl": "https://api.deepseek.com",
  "credentialEnv": "DEEPSEEK_API_KEY",
  "capabilities": {
    "jsonSchema": true,
    "responsesStrict": false
  }
}
```

The profile sends `POST https://api.deepseek.com/responses` with Bearer authentication and `text.format: { type: "json_schema", name, schema }`; it omits `strict` and never falls back to the Chat Completions route. Keep the exact origin `https://api.deepseek.com` in `AI_PROVIDER_ENDPOINT_ALLOWLIST`. Chat Completions remains separate: its documented response format is `text` or `json_object`, not `json_schema`. Do not conflate the two endpoints.

The direct strict OpenAI mode remains available through `AI_USE_STRICT_JSON_SCHEMA=true`. The direct non-strict JSON Schema mode can be explicitly selected with `AI_USE_JSON_SCHEMA=true`; both are off by default. A profile's `jsonSchema` and `responsesStrict` values are authoritative over those direct-mode environment settings.

The fake-fetch profile tests prove model/endpoint/credential binding and request construction only. They do not certify live DeepSeek account access, schema enforcement, output quality, data handling or production suitability. Hub-side schema parsing and task/domain validation always remain authoritative. See the [DeepSeek Responses API reference](https://api-docs.deepseek.com/api/create-response/) and [Responses compatibility guide](https://api-docs.deepseek.com/guides/responses_api/).

### Google Gemini GenerateContent Express Mode (projectless API keys)

The separate `gemini-generate-content` adapter supports projectless Gemini platform Express Mode API keys. Google's current getting-started guide recommends the Interactions API for standard project-bound integrations, but explicitly directs projectless Express Mode API keys to `generateContent`; those keys cannot call Interactions. Keep the existing `gemini` Interactions adapter for standard project-bound deployments. There is no automatic fallback, adapter substitution, or credential inheritance between the two.

The Express Mode adapter accepts only `https://aiplatform.googleapis.com/v1` as its configured base URL and calls `POST /publishers/google/models/{model}:generateContent`. It sends the API key only in `x-goog-api-key`; API keys are never put in the URL or query string. The model must be explicitly pinned and currently eligible for Express Mode by the operator. The supported model list, account eligibility, quotas, and program terms are controlled by Google and can change; the Hub does not discover models or silently select a replacement.

A deployment profile uses a named credential reference (the secret value is injected out of band):

```json
{
  "id": "gemini-express-primary",
  "adapter": "gemini-generate-content",
  "model": "gemini-2.5-flash",
  "baseUrl": "https://aiplatform.googleapis.com/v1",
  "credentialEnv": "GEMINI_EXPRESS_MODE_API_KEY",
  "capabilities": {
    "usage": true,
    "streaming": false
  }
}
```

The direct single-provider path uses the explicit `GEMINI_GENERATE_CONTENT_API_KEY`, `GEMINI_GENERATE_CONTENT_BASE_URL`, and `GEMINI_GENERATE_CONTENT_MODEL` variables. Neither path reads `GEMINI_API_KEY` or generic `AI_API_KEY` as a fallback. The adapter maps one text user content part, text-only `systemInstruction`, and `generationConfig.maxOutputTokens`. It accepts one completed candidate with a natural `STOP` finish reason and user-visible text parts. Safety blocks, truncation, missing/ambiguous candidates, and unsupported non-text parts fail closed. Usage is normalized only from `usageMetadata.promptTokenCount`, `candidatesTokenCount`, and `totalTokenCount`; absent totals remain unknown.

This first increment is buffered and text-only. Provider-side JSON Schema/structured output, streaming/`streamGenerateContent`, tools/function calls, images, audio, video, grounding, regional Vertex project/location paths, OAuth/ADC, and key refresh are disabled. If a task supplies a JSON Schema, it remains a local instruction and is enforced by Hub-side parsing/domain validation, not by a provider structured-output mode. The global Express Mode endpoint does not by itself establish any data-residency or processing-location guarantee.

See Google's [Gemini platform getting-started guide](https://docs.cloud.google.com/gemini/platform/models/start), [Express Mode overview](https://docs.cloud.google.com/gemini/platform/models/start/express-mode), [Express Mode REST reference](https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/express-mode/api-reference), and [GenerateContent response contract](https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/rest/v1/GenerateContentResponse). Verify current model eligibility, quotas, API-key terms, processing/retention terms, and account approval with Google before enabling external production traffic.

### Amazon Bedrock Runtime Converse (profile-scoped)

The dedicated `bedrock-converse` adapter targets the native Amazon Bedrock Runtime Converse operation at `POST /model/{modelId}/converse`. Configure an exact regional `bedrock-runtime` HTTPS base URL (for example, `https://bedrock-runtime.us-east-1.amazonaws.com`), an operator-pinned model ID or supported ARN/inference-profile identifier, and a Bedrock API key. A deployment profile uses a `credentialEnv` reference; the profile factory resolves only that named secret into the Bedrock adapter and does not inherit `AI_API_KEY` or another provider credential. The optional legacy single-provider path uses `BEDROCK_API_KEY`, `BEDROCK_BASE_URL`, and `BEDROCK_MODEL` directly. The request uses only `Authorization: Bearer <api-key>`; it does not implement AWS SigV4, IAM role discovery, or token refresh. The regional origin must be present in `AI_PROVIDER_ENDPOINT_ALLOWLIST` as one exact origin; wildcard and domain-suffix entries are not accepted. The adapter rejects non-Bedrock Runtime hostnames, custom URL paths, non-HTTPS endpoints, and non-default ports.

A profile can look like this (the value of `AWS_BEARER_TOKEN_BEDROCK` is injected by the deployment secret manager and is never placed in the JSON profile):

```json
{
  "id": "bedrock-primary",
  "adapter": "bedrock-converse",
  "model": "us.anthropic.claude-sonnet-4-6",
  "baseUrl": "https://bedrock-runtime.us-east-1.amazonaws.com",
  "credentialEnv": "AWS_BEARER_TOKEN_BEDROCK",
  "capabilities": {
    "usage": true,
    "streaming": false
  }
}
```

Only text messages and text response blocks are supported. Output-token limits are sent through Converse `inferenceConfig.maxTokens`; when the Hub supplies a task schema, it is included as local system instructions and remains subject to Hub parsing and domain validation. Provider-side JSON Schema, tools, images, streaming/`ConverseStream`, guardrail configuration, and additional model-specific request fields are not enabled. Input/output/total token counts are normalized only when reported; an absent total is never inferred. HTTP failures and ambiguous outcomes are not retried or replayed.

AWS short-term Bedrock API keys are region-specific and expire with the issuing console session or within 12 hours. This first adapter increment does not call AWS's token generator or refresh credentials automatically. Operators must rotate the referenced secret and restart/recreate worker processes according to their deployment procedure. Bedrock API-key authentication still requires the associated IAM principal to have `bedrock:InvokeModel` permission. The fake-fetch suite proves Hub request/profile construction and credential isolation only; it does not certify model availability, IAM policy, live provider behavior, regional processing, data retention, account access, or production suitability. Bedrock Converse is available through `bedrock-runtime`, not `bedrock-mantle`.

OpenAI-compatible profiles also treat strict JSON Schema streaming as a separate endpoint/model capability: `capabilities.jsonSchemaStreaming` defaults to `false`, and enabling `jsonSchema` plus `streaming` separately does not qualify their combination. A schema-bearing streaming request is rejected before provider dispatch unless the exact profile explicitly opts into `jsonSchemaStreaming: true`; this does not disable buffered strict JSON Schema or streaming in the default JSON-object mode. Keep this flag false for Groq because its Structured Outputs documentation excludes streaming. The model catalog records the effective combination flag so the exact profile/model binding remains reviewable.

OpenAI-compatible profiles may also declare a closed `requestOptions` object to omit common parameters that a particular endpoint rejects or ignores. `includeResponseFormat: false` suppresses both JSON-object and strict JSON Schema `response_format` emission for that profile; `includeTemperature: false` omits the adapter's default `temperature: 0.2`. Both defaults preserve the existing generic request. These are request-shape controls, not provider capability or billing claims; a profile cannot enable strict JSON Schema while suppressing response-format emission. Only non-default false overrides are retained in normalized provider metadata; when a deployment uses the model catalog, its entry must include an exact matching `requestOptions` object. Explicit `true` defaults are normalized away, so legacy catalog entries remain compatible. Local Hub output parsing and task-schema validation remain in force when a provider response format is omitted.

Compatibility is not inferred from a brand name: each endpoint/model must pass deployment-specific conformance and qualification. The worker supports deployment-owned profiles and ordered task-specific candidate routing through `AI_PROVIDER_PROFILES_JSON` and `AI_TASK_PROVIDER_ROUTES_JSON`. Candidate policy selection occurs before dispatch; after a provider handler begins, ambiguous outcomes are not automatically retried or failed over. Model discovery is not performed at runtime. The deployment pins exact model IDs, endpoint URLs, credentials, and endpoint allowlists.

### Cohere Chat v2 Structured Outputs (profile opt-in)

Cohere Chat v2 can enforce a JSON Schema through `response_format: { type: "json_object", schema }`. The Hub sends this field only when the deployment's Cohere profile explicitly sets `capabilities.jsonSchema: true` and the generation call supplies a schema. It remains disabled by default. A representative documented model is `command-a-plus-05-2026`; Cohere's current Structured Outputs documentation lists Command A+, Command A, Command R+ 08 2024, Command R+, Command R 08 2024, and Command R model families. Pin the exact model ID and verify current account/model availability rather than relying on a family name.

Cohere's schema implementation is a subset, not full JSON Schema. The top-level schema must be an object, and every object in the schema must declare at least one required field. Unsupported features include `allOf`, `oneOf`, `not`, `maximum`, `minimum`, `minItems`, `maxItems`, `minLength`, `maxLength`, the regex tokens `^`, `$`, `?=`, and `?!`, and `uniqueItems`. Supported format values are limited to `date-time`, `uuid`, `date`, and `time`. The `const` keyword supports only string, number, boolean, and null values; the local preflight rejects object/array constants and non-finite runtime numbers. `additionalProperties` does not enforce several composition/dependency constraints. Cohere documents that structured JSON output cannot be combined with its `tools` or `documents` request parameters. This adapter sends neither and continues to declare tools, images, and streaming unsupported.

This capability enables provider-side output shaping only.

When and only when the Cohere deployment profile opts into capabilities.jsonSchema: true, the adapter performs a local pre-dispatch compatibility check. It requires an object at the schema root and at least one required field in every declared object schema; rejects the documented unsupported keywords (allOf, oneOf, not, numeric and string/array length bounds, and uniqueItems); rejects unsupported formats and the unsupported regex tokens ^, $, ?=, and ?!; and permits only local fragment references. It traverses nested properties, array items, anyOf branches, and definition containers without resolving references. A rejected schema returns a local validation error and no Cohere request is sent. Default-off profiles and other adapters are unchanged.

The Cohere v2 documentation also notes that additionalProperties does not enforce required, dependencies, propertyNames, anyOf, allOf, or oneOf within the additionalProperties value schema. The local preflight therefore permits boolean additionalProperties and straightforward scalar/array value schemas, but rejects object schemas (including nested array items), anyOf, and references in that context. It also rejects dependencies, dependentRequired, and propertyNames because they are not part of the documented supported schema feature set. This guard is deliberately conservative and does not reinterpret or rewrite the caller schema. It also validates Cohere const values as string, finite number, boolean, or null; object/array constants and non-finite numbers fail locally before dispatch.
This preflight is intentionally not a full JSON Schema validator: it does not resolve references or claim to verify every JSON Schema keyword or the provider runtime grammar compilation. Hub response parsing and task/domain validation remain authoritative. Keep the Hub's existing response parsing and domain validation authoritative, and do not assume that an unsupported schema keyword is enforced by Cohere. Structured schema processing can add latency, especially on the first request for a schema. See [Cohere Structured Outputs](https://docs.cohere.com/v2/docs/structured-outputs) and the [+
### Pre-dispatch provider health eligibility

An OpenAI-compatible worker profile may opt into a non-billable health probe through its `healthProbe` object. The probe is an explicit absolute path on the profile's already-approved `baseUrl` origin. Direct API calls that use the legacy single-provider `AI_PROVIDER` setting use the same probe contract through `AI_PROVIDER_HEALTH_PROBE_JSON` (a JSON object string limited to 4096 bytes) and require an explicit `AI_BASE_URL`; the configured default provider must be `openai-compatible`. If neither profile nor default-provider health configuration is supplied, no probe request is made and existing behavior is preserved. A probe cannot supply a separate URL, query string, fragment, method, request body, credential, or arbitrary header.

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

The API and worker issue only an unauthenticated `GET` with a small `Accept: application/json` header, `redirect: error`, `cache: no-store`, `credentials: omit`, `referrerPolicy: no-referrer`, no body, and an abort timeout. They never send provider credentials or task content, never read or log the response body, and never follow redirects. The probe path is constrained to the exact configured provider origin. The existing endpoint allowlist and TLS rules still apply to the provider endpoint.

Health results are cached per process/profile and concurrent checks share one in-flight probe. The configured interval is the maximum cache age; an expired result is refreshed before eligibility is decided. States are:

- `healthy`: a successful 2xx response; eligible.
- `unhealthy`: a non-2xx HTTP response; ineligible.
- `unknown`: timeout, transport failure, invalid response, or a failed refresh of stale health; ineligible by default.
- `unconfigured`: no health probe was configured; no network request is made and existing profile behavior is preserved.

`onUnknown: "allow"` is an explicit deployment override for unknown results only; it never overrides a definitive unhealthy response. A stale healthy result is never reused after its interval expires when refresh fails. For worker profile routing, health filtering happens before tenant/governance authorization and before the durable execution-start fence. The authorizer still checks policy and binds exactly one candidate. If a candidate is unhealthy, the worker may consider the next configured candidate before dispatch; after the selected provider handler begins, automatic fallback and retries remain disabled. If no worker candidate is eligible, the task fails/retries under the existing pre-dispatch queue policy without invoking a provider. For direct API calls, health is checked after policy/quota admission and before the durable task is marked running or the provider handler is invoked; the single-provider API path returns 503 when ineligible and has no candidate fallback.

Health probes currently support OpenAI-compatible worker profiles with an explicit `baseUrl` and the direct API default provider when `AI_PROVIDER_HEALTH_PROBE_JSON` and `AI_BASE_URL` are explicitly configured. Native OpenAI Responses, Anthropic Messages, Gemini Interactions, and mock profiles remain unprobed: the reviewed native model-catalog endpoints require credentials and are not health checks, so no native probe meets the unauthenticated contract. Health events expose only bounded profile ID, state, reason, eligibility, age, and probe latency. Endpoint URLs, credentials, raw errors, prompts, and response bodies are excluded. See [AI provider health eligibility](architecture/AI-PROVIDER-HEALTH-ELIGIBILITY.md) for the endpoint qualification and official references.

### Provider operation idempotency and definitive non-acceptance

Every registered adapter now exposes a versioned, operation-specific semantics declaration for `generate` and `stream`. All external providers currently report both idempotency and definitive non-acceptance as `unverified`; the local mock reports `not_applicable`. This is deliberate: protocol compatibility, an HTTP status, a timeout, or an error message does not prove provider-side idempotency or that a request was rejected before acceptance.

A future `verified` idempotency declaration requires an exact header, key scope, bounded retention window, replay semantics, HTTPS documentation source, verification date and repository conformance test. A definitive non-acceptance declaration requires an exact HTTP status **and** provider-specific error code, documented meaning, verification date and conformance test. Generic 4xx/5xx status codes alone never qualify. The metadata predicates validate the full contract and fail closed; they do not add idempotency headers or perform retries.

Provider error telemetry labels HTTP 429 as `rate_limited`; other HTTP statuses remain `http`. This category is descriptive only and preserves the sanitized error code and HTTP status. It does not read or expose `Retry-After`, establish definitive non-acceptance, schedule a delay, retry, replay, or switch candidates. A 429 remains a terminal post-dispatch provider outcome for automatic retry/failover purposes.

The durable one-dispatch/unknown-outcome fence remains unchanged. Even a future verified operation declaration would not itself enable retry or cross-provider fallback: a separate task-level attempt/spend budget and explicit policy integration would still be required. No current adapter is eligible for provider-side replay or definitive-non-acceptance fallback. See [provider operation semantics](architecture/AI-PROVIDER-OPERATION-SEMANTICS.md).

Use secret management in deployed environments. External-provider calls are blocked by default. Set `AI_ALLOW_EXTERNAL_CONTENT=true` only after reviewing the provider, data-processing terms, and which submitted text may leave your environment. With this gate enabled, prompts and content sent to an external provider are processed by that provider. Never put provider keys in browser JavaScript, CMS page documents, widget properties, logs, MCP prompts, or version-controlled configuration files.

## Provider endpoint compatibility matrix

The following endpoints are documented by their vendors for the corresponding protocol. They are onboarding references, not pre-approved providers, model catalogs, or a claim that every model supports the request fields used by this application. Configure the exact model/deployment ID, credentials, data-processing approvals, and exact endpoint origin per deployment.

### OpenAI Chat Completions-compatible endpoints

| Provider/service | Base URL | Notes |
|---|---|---|
| Groq | `https://api.groq.com/openai/v1` | Groq describes compatibility as “mostly” compatible. Its documented unsupported Text Completions fields are not sent by the Hub default Chat Completions request; qualify exact models and Chat parameters independently. |
| Together AI | `https://api.together.ai/v1` | OpenAI-compatible client endpoint. The U.S. geo-specific endpoint `https://us-api.together.ai/v1` keeps inference processing in the U.S. for supported models; it is a separate origin and does not cover storage, logs, or network routing. |
| Fireworks AI | `https://api.fireworks.ai/inference/v1` | The fake-fetch profile fixture pins the current Quickstart example model `accounts/fireworks/models/glm-5p3-flash` and binds only `FIREWORKS_API_KEY` as Bearer auth. Usage, strict JSON Schema, streaming, and tools remain unqualified/default-off; this is not live endpoint or model certification. See [Fireworks OpenAI compatibility](https://docs.fireworks.ai/tools-sdks/openai-compatibility). |
| DeepSeek | `https://api.deepseek.com` | The fake-fetch profile pins Chat Completions API model ID `deepseek-v4-pro` (currently mapped to `DeepSeek-V4-Pro-0813` in the vendor model table). Chat Completions documents `text` and `json_object` response formats only; no `json_schema`. Keep `capabilities.jsonSchema: false` and qualify the exact model mapping before deployment. |
| Mistral AI | `https://api.mistral.ai/openai/v1` | OpenAI-compatible route is explicitly public preview. The conformance fixture pins GA model `ministral-8b-2512`; native Mistral `/v1` is a different wire protocol. |
| OpenRouter | `https://openrouter.ai/api/v1` | The generic adapter sends `provider: { allow_fallbacks: false }` for the exact official `https://openrouter.ai` origin on buffered and streaming Chat Completions requests. This suppresses OpenRouter's default public-provider fallback layer; without `order`, OpenRouter documents use of the top-ranked endpoint only. This does not prove exactly-once acceptance/billing or govern account-private endpoint behavior. See [OpenRouter provider routing](https://openrouter.ai/docs/guides/routing/provider-selection). |
| DeepInfra | `https://api.deepinfra.com/v1/openai` | Chat Completions and stateless Responses API are documented; use a pinned model and the declared Bearer token. The Responses endpoint accepts `store: false`, reports provider usage, and rejects server-state fields such as `previous_response_id`, `conversation`, and `background`. |
| Hugging Face Inference Providers | `https://router.huggingface.co/v1` | Router across inference providers; provider routing and retention depend on deployment/account settings. |
| MiniMax | `https://api.minimax.io/v1` | Chat Completions and Responses. U.S. Hosting is a separate exact origin, `https://api-us.minimax.io/v1`, restricted to `MiniMax-M4` / `MiniMax-M4-Highspeed` with a pay-as-you-go API key. The U.S. endpoint ignores `response_format` and fixes temperature at 1; see the request-options profile caveat below. |
| Azure OpenAI | `https://{resource}.openai.azure.com/openai/v1` | Resource-specific origin; the `model` field is the Azure deployment name. |
| Amazon Bedrock Runtime | `https://bedrock-runtime.{region}.amazonaws.com/openai/v1` | Recommended regional Chat Completions endpoint; API-key auth is supported. |
| Amazon Bedrock Mantle | `https://bedrock-mantle.{region}.api.aws/v1` | Compatibility endpoint; some model routes require /openai/v1. Confirm per model. |
| Google Gemini API | `https://generativelanguage.googleapis.com/v1beta/openai` | Official OpenAI-compatible Chat Completions route; native Gemini Interactions remains available for provider-specific features. |
| vLLM | Operator-defined, commonly `http://127.0.0.1:8000/v1` | Self-hosted; qualify the server version, model, and chat template. |
| Ollama | Operator-defined, commonly `http://127.0.0.1:11434/v1` | Local inference; qualify the served model and supported request parameters. |
| LM Studio | `http://localhost:1234/v1` (default local server) | Documents OpenAI-compatible `POST /v1/chat/completions`; basic examples do not send an API-key header. Use a credential-free loopback profile (`credentialEnv` omitted); pin the loaded model identifier and qualify the local server configuration. |

### OpenAI Responses-compatible endpoints

Perplexity's Agent API accepts the OpenAI Responses compatibility alias `POST /v1/responses` at `https://api.perplexity.ai/v1`; its canonical route is `POST /v1/agent`. The profile regression in `test/provider-profiles.test.js` binds only `PERPLEXITY_API_KEY`, pins `openai/gpt-6.2-sol`, and checks the alias route, Bearer auth, `store: false`, bounded output, and opt-in provider-reported Responses token usage. Perplexity's Responses compatibility is not identical to OpenAI: for MCP tools, omitted/null `require_approval` defaults to `never` rather than OpenAI's approval default. The Hub profile therefore leaves tools/MCP entirely disabled, does not send approval controls, and makes no tool/MCP compatibility claim. Provider-specific cost metadata is not normalized as billing; deployment pricing and authoritative usage reconciliation remain separate. The fixture is fake-fetch only, not a live account/model or tool invocation. See [Perplexity Agent API OpenAI compatibility](https://docs.perplexity.ai/docs/agent-api/openai-compatibility) and [Agent API quickstart](https://docs.perplexity.ai/docs/agent-api/quickstart).

DeepInfra's Responses API is documented as stateless: it accepts `store: false`, reports `store: false` on returned response objects, and its response-ID GET/DELETE endpoints return 404. DeepInfra rejects `previous_response_id`, `conversation`, and `background`; the Hub sends the full current system/user input on each request and does not configure server-side conversations. The profile regression in `test/provider-profiles.test.js` binds `DEEPINFRA_API_KEY` explicitly and verifies the exact `https://api.deepinfra.com/v1/openai/responses` route, Bearer header, `store: false`, stateless request fields, and opt-in provider-reported usage normalization. Streaming, tools, and JSON Schema remain disabled in this profile. This proves Hub-side request/profile behavior only; it is not a live endpoint, account/model, or broader retention audit. A stateless Responses API contract does not establish zero retention for provider infrastructure logs, telemetry, abuse monitoring, or unrelated service features.

| Provider/service | Base URL | Notes |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | Native target protocol. |
| Groq | `https://api.groq.com/openai/v1` | Responses API is documented as beta; qualify before use. |
| DeepSeek | `https://api.deepseek.com` | Responses API documents `text.format.type: json_schema` with `name` and `schema`; the Hub profile sends this without the undocumented `strict` member when `responsesStrict: false`. Pin `deepseek-flash` or `deepseek-v4-pro`; fake-fetch only, not live model certification. |
| DeepInfra | `https://api.deepinfra.com/v1/openai` | Stateless Responses API documented for supported chat models. |
| MiniMax | `https://api.minimax.io/v1` | Responses format is documented alongside Chat Completions. |
| Perplexity Agent API | `https://api.perplexity.ai/v1` | Profile-qualified only for buffered text via the OpenAI Responses `POST /v1/responses` compatibility alias to canonical `POST /v1/agent`. Uses Bearer `PERPLEXITY_API_KEY`; MCP/tool approval defaults differ from OpenAI, so tools remain disabled. |
| Azure OpenAI / Foundry | `https://{resource}.openai.azure.com/openai/v1` | Resource-specific origin; use the deployment name as `model`; not every deployment supports Responses. |

### Anthropic Messages-compatible endpoints

| Provider/service | Base URL | Notes |
|---|---|---|
| Anthropic | `https://api.anthropic.com/v1` | Native target protocol. |
| DeepSeek | `https://api.deepseek.com/anthropic/v1` | Anthropic Messages-compatible route; use DeepSeek model IDs, not Claude aliases. |
| MiniMax | `https://api.minimax.io/anthropic/v1` | Anthropic Messages, Chat Completions, and Responses formats are documented. |
| Amazon Bedrock Runtime | `https://bedrock-runtime.{region}.amazonaws.com/anthropic/v1` | Regional API-key route; this adapter does not implement AWS SigV4 signing. |
| Amazon Bedrock Mantle | `https://bedrock-mantle.{region}.api.aws/anthropic/v1` | Regional API-key route; this adapter does not implement AWS SigV4 signing. |

Official protocol references: [Gemini API OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai), [Groq OpenAI compatibility](https://console.groq.com/docs/openai), [Groq Responses API](https://console.groq.com/docs/responses-api), [Together quickstart](https://docs.together.ai/docs/quickstart), [LM Studio OpenAI compatibility](https://lmstudio.ai/docs/developer/openai-compat), [Together geo-specific inference](https://docs.together.ai/docs/serverless/geo-specific-inference), [Fireworks OpenAI compatibility](https://docs.fireworks.ai/tools-sdks/openai-compatibility), [Mistral Chat Completions](https://docs.mistral.ai/inference/conversations/chat-completion), [Mistral custom Structured Outputs](https://docs.mistral.ai/inference/conversations/structured-output/custom), [Ministral 3 (8B) model card](https://docs.mistral.ai/models/model-cards/ministral-3-8b-25-12), [OpenRouter quickstart](https://openrouter.ai/docs/quickstart), [OpenRouter provider routing](https://openrouter.ai/docs/guides/routing/provider-selection), [DeepSeek Chat Completions API](https://api-docs.deepseek.com/api/create-chat-completion/), [DeepSeek Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/), [DeepSeek Responses API reference](https://api-docs.deepseek.com/api/create-response/), [DeepSeek Responses compatibility guide](https://api-docs.deepseek.com/guides/responses_api/), [DeepInfra Chat Completions](https://docs.deepinfra.com/chat/overview) and [Responses API](https://docs.deepinfra.com/apis/responses), [Hugging Face Inference Providers](https://huggingface.co/docs/inference-providers/index), [MiniMax OpenAI SDK](https://platform.minimax.io/docs/api-reference/text-openai-api), [Perplexity OpenAI compatibility](https://docs.perplexity.ai/docs/agent-api/openai-compatibility), [Azure OpenAI v1 endpoints](https://learn.microsoft.com/azure/ai-foundry/model-inference/concepts/endpoints), [Amazon Bedrock endpoint compatibility](https://docs.aws.amazon.com/bedrock/latest/userguide/endpoints.html), and [Amazon Bedrock Anthropic Messages API](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-messages-api.html).

### Endpoint-specific compatibility caveats (reviewed 2026-12-29)

- **MiniMax U.S. Hosting:** MiniMax documents `https://api-us.minimax.io/v1` only for `MiniMax-M4` and `MiniMax-M4-Highspeed`, with a pay-as-you-go API key; M Plan Subscription Keys are unsupported. Its OpenAI-compatible Chat Completions documentation says U.S. Hosting ignores `response_format` JSON mode and MiniMax models use a fixed temperature of 1. Configure an exact-origin-allowlisted compatible profile with `requestOptions: { includeResponseFormat: false, includeTemperature: false }`; the Hub then omits both fields and retains local output/schema validation. `test/ai.test.js` also exercises the full AI service over that profile: a schema-invalid `{"text":42}` provider response is rejected with the Hub schema error even though `response_format` was omitted. These fake-fetch tests verify Hub-side request construction and local validation only, not live account/model access or service behavior. See [MiniMax Model Invocation](https://platform.minimax.io/docs/guides/text-generation), [MiniMax OpenAI SDK](https://platform.minimax.io/docs/api-reference/text-openai-api), and [MiniMax Pricing Overview](https://platform.minimax.io/docs/pricing/overview).
- **LM Studio local inference:** LM Studio documents `http://localhost:1234/v1` and `POST /v1/chat/completions`; its basic compatibility examples omit an API-key header. A Hub profile may omit `credentialEnv` for a loopback-only endpoint. The factory must not inherit unrelated `AI_API_KEY` or strict-schema environment settings into that profile, and the request must carry no `Authorization`, `api-key`, or `x-api-key` header. The fake-fetch profile regression proves request/credential isolation only; it does not certify that a local server is running, a model is loaded, or a particular model supports an optional capability. Keep remote custom endpoints on the separate exact-origin allowlist and credentialed-HTTPS boundary.
- **DeepSeek Chat Completions:** the documented endpoint is `https://api.deepseek.com`. The API accepts only `response_format.type: text` or `json_object`, not `json_schema`; the deployment fixture pins API model ID `deepseek-v4-pro` (currently mapped to `DeepSeek-V4-Pro-0813` in the vendor model table) and explicitly keeps `capabilities.jsonSchema: false`. When the Hub has a local JSON Schema for validation, the compatible adapter still sends only `response_format: { type: "json_object" }`; the Hub's local parser/schema validation remains authoritative. DeepSeek's JSON Output guide warns that unrecognized/non-JSON output may result in space-only content, which the Hub must reject rather than treat as valid output. The fake-fetch profile regression proves Hub request/profile binding only, not live model behavior, JSON compliance, account access, or provider-side validation. The separate Responses route supports JSON Schema formatting when the profile explicitly opts in; set `responsesStrict: false` to omit OpenAI's undocumented extra strict member as described in the DeepSeek Responses section above.
- **Groq:** its OpenAI-compatible Chat Completions endpoint uses `https://api.groq.com/openai/v1`. Groq documents strict JSON Schema output for selected models, including `openai/gpt-oss-20b`; strict schemas require every field to be required and object schemas to set `additionalProperties: false`. Structured Outputs does not currently support streaming or tool use. The Hub reuses its generic adapter and enables strict mode only when the exact deployment profile sets `capabilities.jsonSchema: true`; default remains false. Groq describes its compatibility as “mostly” compatible, so qualify exact endpoint/model behavior and check the current model list before deployment. See [Groq Structured Outputs](https://console.groq.com/docs/structured-outputs) and [Groq OpenAI Compatibility](https://console.groq.com/docs/openai).
- **Together AI:** the U.S. geo-specific endpoint is a separate origin and Together documents U.S. inference processing for supported models only. The stated scope excludes storage, logs, and network routing; use exact-origin allowlisting and review those separate data-handling terms before enabling it.
- **Mistral:** the OpenAI-compatible Chat Completions endpoint at `https://api.mistral.ai/openai/v1` is documented as public preview and uses the OpenAI Chat Completions request/response format. The conformance fixture pins versioned GA model ID `ministral-8b-2512`; its model card lists Structured Outputs and Chat Completions. Mistral's custom Structured Outputs guide documents `response_format.type: json_schema` with `json_schema.name`, `json_schema.strict: true`, and `json_schema.schema`; the Hub generic adapter emits this shape only when the deployment profile explicitly enables `capabilities.jsonSchema`. The Mistral profile fake-fetch test verifies exact-origin allowlisting, the credential reference, pinned model ID and request construction. These are Hub-side request/profile checks only, not live endpoint/model acceptance, account access, provider-side schema enforcement, data-handling validation or production certification. Keep the public-preview endpoint experimental and independently review the exact deployment before use.
- **OpenRouter:** upstream routing can try backup providers, and `provider.allow_fallbacks` defaults to `true` unless disabled. The Hub compatible adapter does not send OpenRouter's `provider` routing object. Do not use this endpoint where a single upstream provider or Hub-enforced provider ordering is required; one Hub dispatch counts only the gateway request.
- **Perplexity Agent API:** this is a Responses-compatible path, not Chat Completions. Perplexity accepts `/v1/responses` as an alias for `/v1/agent`, but documents request and tool-approval differences. Do not infer MCP approval semantics or enable tool behavior the Hub adapter does not implement.
- **vLLM credentialed local OpenAI-compatible Chat Completions:** vLLM documents its local server at `http://localhost:8000/v1`, the Chat Completions route `POST /v1/chat/completions`, and optional key configuration through `--api-key` or `VLLM_API_KEY`. A deployment profile can reuse the generic `openai-compatible` adapter with an explicit served model ID and `credentialEnv: "VLLM_API_KEY"`; the adapter sends the declared secret only as `Authorization: Bearer` and does not inherit a different process-level `AI_API_KEY`. The fake-fetch regression binds the quickstart's `Qwen/Qwen2.5-1.5B-Instruct` example, asserts one buffered loopback request and leaves JSON Schema, streaming, tools and usage disabled. **Important:** vLLM states that API-key authentication covers selected path prefixes (including `/v1`) but not every endpoint; `/invocations` can expose inference without that key. Do not rely on `--api-key` alone to secure the server. Restrict network access and explicitly protect/block other routes with a reviewed reverse proxy or equivalent boundary. The test is Hub-side fake-fetch/profile evidence only, not a live server/model or deployment-security certification. See [vLLM OpenAI-Compatible Server](https://docs.vllm.ai/en/latest/serving/online_serving/openai_compatible_server/), [vLLM Quickstart](https://docs.vllm.ai/en/latest/getting_started/quickstart/), and [vLLM Security](https://docs.vllm.ai/en/latest/usage/security/).
- **Ollama local OpenAI-compatible Chat Completions:** Ollama documents `POST http://localhost:11434/v1/chat/completions` using the Chat Completions message shape. Its local cURL example omits authorization; the OpenAI SDK sample's `api_key="ollama"` is an unused placeholder required by that client, not a local-server credential. A Hub profile can reuse `openai-compatible` with a loopback base URL, a deployment-pinned installed model identifier, and no `credentialEnv`; the profile factory suppresses unrelated legacy `AI_API_KEY` values. The exact fake-fetch regression proves a single buffered text request, no authorization/API-key headers, no implicit strict schema/streaming/tools, and opt-in normalization of documented Chat Completions usage fields. Ollama has additional API capabilities, but the Hub does not infer or expose them through this profile. The test is not a live Ollama/model installation or quality check; local model tags and capabilities are operator-owned. See [Ollama OpenAI-compatible Chat Completions](https://docs.ollama.com/api/openai-chat-completions), [Ollama local model list](https://docs.ollama.com/api/openai-models), and [Ollama quickstart](https://docs.ollama.com/quickstart).

### Qualification and routing rules

- These tables describe wire-protocol entry points only. The conformance tests use mocked responses; they do not call vendors, verify credentials, enumerate live models, measure latency, or certify every endpoint/model pair.
- No mutable model catalog is committed and no provider model catalog is scraped at runtime. Supply an explicit deployment-pinned model ID (or Azure deployment name); an absent or malformed identifier fails at startup.
- A compatible endpoint may reject `max_tokens`, `temperature`, JSON response modes, or other fields even when it accepts Chat Completions generally. The current adapter sends a bounded common request; optional features remain disabled unless separately qualified.
- The app selects ordered task candidates before dispatch. Once a provider handler begins, an ambiguous outcome is terminal for automatic app-level retry/failover. This does not constrain internal routing or retries performed by a gateway such as OpenRouter or Hugging Face; review and pin upstream routing preferences where available.
- Each custom non-loopback endpoint must be approved through `AI_PROVIDER_ENDPOINT_ALLOWLIST`. Azure resource URLs, regional endpoints, and MiniMax US hosting require their own exact-origin entry. Do not use wildcards.
- Amazon Bedrock also exposes a Responses API, but do not assume its `store:false` semantics match OpenAI. AWS documents Bedrock Runtime Responses storage behavior as different; the Hub Responses adapter is not qualified for Bedrock customer content. Prefer the stateless Chat Completions or Messages adapter until storage semantics and retention are explicitly approved.
- Do not infer data residency, zero retention, idempotency, usage reporting, or billing guarantees from protocol compatibility. Record those decisions per provider and deployment.
- The generic OpenAI-compatible adapter sends configured credentials as `Authorization: Bearer` by default. Set profile `authMode: "api-key"` only for endpoints that document the `api-key` header, including Azure OpenAI/Foundry v1; the adapter emits that header without also sending a bearer credential. The only supported modes are `bearer` and `api-key`, and arbitrary header names/prefixes are not configurable. Bearer-token expiry/refresh remains deployment-owned. See [Microsoft Azure OpenAI authentication](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/latest).

### Profile-scoped capabilities, usage, and normalized provider error metadata

Provider profiles may declare the following opt-in capabilities implemented by the Hub:

```json
{
  "id": "approved-gateway",
  "adapter": "openai-compatible",
  "model": "deployment-pinned-model",
  "baseUrl": "https://gateway.example.invalid/v1",
  "credentialEnv": "GATEWAY_API_KEY",
  "authMode": "bearer",
  "capabilities": {
    "usage": true,
    "jsonSchema": true,
    "streaming": true
  }
}
```

Usage collection is disabled unless the profile explicitly sets `capabilities.usage=true`. The declaration is accepted only for adapters with a protocol-specific normalizer: OpenAI Chat Completions-compatible, OpenAI Responses, Anthropic Messages, and Gemini Interactions. Gemini Interactions maps `usage.total_input_tokens`, `usage.total_output_tokens`, and `usage.total_tokens`; the mock adapter remains unsupported. Enabling the declaration means the deployment has qualified usage reporting for that exact endpoint/model; it does not guarantee every response includes usage.

When reported, token counts are normalized to `inputTokens`, `outputTokens`, and `totalTokens`. Optional breakdowns are exposed as `cachedInputTokens`, `reasoningTokens`, and `toolUseTokens` only when the provider reports them. Anthropic input counts include its reported cache-creation and cache-read input counts. Missing or malformed counts remain null. Chat Completions, Responses, and Anthropic derive total tokens only when both input and output counts are valid and the sum is safe; Gemini preserves its provider-reported aggregate and leaves it unknown when absent because that total may include additional token categories. Breakdown semantics are protocol-specific: cached input is a subset of input tokens; Chat Completions and Responses reasoning tokens are included in output tokens; Anthropic cache-creation/read counts are included in input tokens. Gemini Interactions reports thought and tool-use tokens as separate aggregate components, and its `total_tokens` may include additional categories. Never add any reported breakdown to `totalTokens` a second time, and never derive Gemini `totalTokens` from only the exposed components. No price, spend, billing amount, or cache discount is inferred. The API and durable worker persist provider-reported counts in `ai_run_audit`, alongside the exact provider/model/profile/protocol, task/request identifiers, attempt, status, and latency. The site/day `ai_usage_daily` row aggregates only reported counts and a `usage_reported_calls` counter. These fields are usage telemetry, not a billing ledger or token budget; existing request and input-character limits remain the only enforced daily usage budgets.

The persistence layer never stores prompts, generated content, credentials, provider response bodies, or raw usage objects. It stores only normalized non-negative integer counts; missing values remain null in the per-execution audit and contribute zero to the daily sum without being synthesized. Existing `estimated_input_tokens` and `estimated_output_tokens` columns remain separate from provider-reported counts. A provider usage callback is captured before local output validation so reported usage is retained even when generated content later fails schema validation. Durable queue executions are recorded once per task attempt; duplicate telemetry cannot increment the daily aggregate twice. Migration `0030_ai_provider_usage_reporting.sql` is required before API or worker startup.

Operations can inspect reported usage without reading content:
```sql
SELECT usage_date, requests, input_chars,
       reported_input_tokens, reported_output_tokens, reported_total_tokens,
       reported_cached_input_tokens, reported_reasoning_tokens,
       reported_tool_use_tokens, usage_reported_calls
FROM ai_usage_daily
WHERE site_id = $1
ORDER BY usage_date DESC;

SELECT created_at, provider, model, profile_id, protocol, action, status,
       attempt, usage_reported, reported_input_tokens, reported_output_tokens,
       reported_total_tokens, reported_cached_input_tokens,
       reported_reasoning_tokens, reported_tool_use_tokens
FROM ai_run_audit
WHERE site_id = $1
ORDER BY created_at DESC;
```

Reconcile actual spend with provider invoices/usage APIs before using token counts for financial controls.

Strict JSON Schema mode is independently disabled by default for the OpenAI-compatible adapter; set `capabilities.jsonSchema=true` only after qualifying that exact endpoint/model. The setting is rejected for other adapters, whose structured-output behavior is fixed by their native protocol implementation. Provider acceptance of the JSON Schema request format is not a validation boundary: the Hub still parses and validates every response locally.

Streaming is independently disabled by default for every provider profile. Set `capabilities.streaming=true` only after qualifying the exact endpoint/model. Each native adapter implements its own wire protocol; no Chat Completions event assumptions are shared across them. OpenAI Responses sends `stream:true` and consumes typed `response.output_text.delta` events through `response.completed`; Anthropic Messages sends `stream:true` and consumes text-block deltas through `message_stop`; Gemini Interactions sends `stream:true` and consumes text `step.delta` events through `interaction.completed`. The compatible adapter consumes Chat Completions SSE and requires `[DONE]`. The shared transport enforces event-stream content type, strict UTF-8/JSON, bounded response bytes, timeout/caller cancellation, early-consumer cleanup, and redirect rejection. Each protocol adapter enforces its own successful terminal event and rejects truncated/incomplete output, provider errors, and unsupported tool or non-text output; Gemini thought summaries/signatures are intentionally not surfaced. Native and compatible adapters expose an optional async `generateStream()` iterator with normalized `text_delta` events. If `capabilities.usage=true` is also enabled, usage is emitted only from the protocol's final reported usage metadata; no missing counts are estimated. No silent buffered fallback occurs. The existing AI service and worker continue to use the buffered `generate()` contract and full local JSON/domain validation; adapter streaming does not expose partial results through the public API or task worker. Tools and image input remain unsupported.

Provider failures receive bounded diagnostic metadata containing protocol, a coarse category (`http`, `rate_limited`, `timeout`, `cancelled`, `transport`, `policy`, `validation`, or `provider`), a sanitized error code, and an HTTP status when available. Provider response bodies, arbitrary messages, URLs, headers, credentials, and raw exceptions are excluded. This metadata is descriptive only: it does not classify requests as safe to retry and does not change the worker's pre-dispatch retry / post-dispatch no-retry boundary in issue #554.

## Supported tasks

### 1. Generate a page draft

`POST /api/v1/ai/page-draft`

```json
{
  "prompt": "Create a modern home page for a boutique architecture studio with a hero, services, project highlights and a contact CTA.",
  "siteContext": "Brand voice: calm and architectural. Do not invent client names or project awards.",
  "contextContentIds": ["11111111-1111-4111-8111-111111111111"]
}
```

Returns a `document` conforming to VirgoScorpio Hub Page Document v1 plus `provenance` (`provider`, `model`, `generatedAt`) and `status: draft-proposal`. The response is not saved and not published.

`contextContentIds` is optional and explicitly selects up to five saved pages to provide as additional context; it is not a search or automatic retrieval feature. Every selected ID is resolved within the request's site. The caller must have `ai:use` and either `content:read` (site-wide page access) or `content:read:own` (only pages created by that caller). Missing, cross-site, non-page, deleted, and non-owned records are indistinguishable to callers and fail before provider invocation. Owner-only reads use a single database query constrained by site, page ID, creator and deletion state.

Only the selected page title and bounded visible text/alt content are extracted. The selected material and any supplied `siteContext` are labelled untrusted and combined within a 3,000-character limit. When saved pages are selected, the server classifies the assembled context as `confidential` regardless of a client-supplied classification. The site's AI policy must permit confidential data before the request proceeds; a lower classification ceiling blocks the request. Task and audit records retain usage metadata, not page text, prompts or model output. External processing remains subject to both the global and site-level provider/data-processing approvals.

### 2. Assist with content

`POST /api/v1/ai/content-assist`

```json
{
  "operation": "make-clearer",
  "tone": "clear and professional",
  "text": "Original content to improve..."
}
```

Allowed operations: `rewrite`, `proofread`, `shorten`, `expand`, `make-clearer`, `change-tone`.

### 3. Validated content-assist SSE stream

`POST /api/v1/ai/content-assist/stream`

This separate Fetch-SSE endpoint is opt-in and is disabled unless `VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED=true` is set by deployment policy. The selected provider must also declare `capabilities.streaming=true`. It uses the same authenticated `ai:use`, CSRF, site AI policy, provider allowlist, external-content approval, quota, and human-review boundaries as the buffered route.

The JSON request body accepts the same `text`, optional `operation` and `tone` fields as `POST /api/v1/ai/content-assist`, plus the existing `siteId` and `dataClassification` selectors. The route emits a version 1 SSE envelope with monotonically increasing `sequence` values. Current structured content-assist output does not stream provider fragments: the service aggregates and validates the complete JSON/domain result before `stream.completed`. The terminal result is a suggestion with `saved: false` and `humanReviewRequired: true`. Failures and cancellations are terminal and never replay through the buffered route or another provider.

Default resource budgets: 60-second maximum provider duration, 10-second maximum downstream drain wait per write, 160 KiB per event, 192 KiB total event bytes, 64 KiB request body, four concurrent streams globally, two per site, one per principal, and five requests per actor/site per 60-second fixed window. All settings have bounded deployment overrides. Production requires Redis-backed distributed concurrency quotas and an atomic actor/site request-rate limiter configured with `VIRGOSCORPIO_HUB_AI_STREAM_REDIS_URL`; tune the request budget with `VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_MAX_REQUESTS` and `VIRGOSCORPIO_HUB_AI_STREAM_RATE_LIMIT_WINDOW_MS`. Redis errors fail closed before provider dispatch.

The browser client parser and explicit-apply Studio workflow are implemented and covered by Playwright. Production reverse-proxy/load-balancer qualification, exact endpoint/model qualification, deployment-specific network-edge limits, and operational/security controls remain outstanding. Keep the feature flag off until those gates pass. The existing buffered endpoint and durable AI task routes remain unchanged.

### 4. SEO suggestion

`POST /api/v1/ai/seo`

```json
{ "title": "Architecture Studio", "content": "Text from the page that has been authorized for this task." }
```

Returns `title`, `description`, and `keywords` as suggestions. Review facts, character limits, target language, and search intent before saving.

### 5. Translate content

`POST /api/v1/ai/translate`

```json
{ "targetLanguage": "fr-CA", "text": "Text that has been approved for external AI processing." }
```

Translation is a proposal and must preserve placeholders, legal notices, and brand terms according to project-specific rules.

## Task status and persisted metadata

When PostgreSQL is configured and migration `0017_ai_task_lifecycle.sql` has been applied, each governed generation response includes a `taskId`. The caller can retrieve its task metadata with:

`GET /api/v1/ai/tasks/{taskId}?siteId={siteId}`

List the caller's task history with `GET /api/v1/ai/tasks?siteId={siteId}&limit=20&status=succeeded&taskType=page_draft&cursor={cursor}`. The default page size is 20 and the maximum is 50. Optional status and task-type filters are supported. Pages use deterministic keyset ordering by `created_at DESC, id DESC`; the response returns `nextCursor` when another page exists. The cursor is an opaque base64url bookmark bound to the actor, site, and selected filters, not an authorization token. Every page is independently constrained by the database query to the same actor and site. Duplicate query parameters and malformed or mismatched cursors are rejected.

Task metadata and history require the existing `ai:use` site capability and are scoped to the same actor and site. Metadata exposes the lifecycle state (`queued`, `running`, `succeeded`, `failed`, `cancelled`, or `blocked`), provider/model identifiers, character counts, latency, timestamps, and a sanitized error code. Task records do not store prompts, site context, source text, or generated output. Without the migration-backed task store, responses omit `taskId`, `durableTaskStatus` is false, and the `task-status` and `task-list` capabilities are not advertised.

After a task succeeds, retrieve its encrypted output with `GET /api/v1/ai/tasks/{taskId}/result?siteId={siteId}`. Result retrieval requires the task store, configured encrypted queue storage, the current `ai:use` capability, and a matching actor/site row. Native PostgreSQL reads revalidate capability and decrypt the result inside the same authorization transaction. The `task-result` capability is advertised only while the encrypted queue store is available; result reads remain available when admission/worker execution gates are off, provided the key and stored queue data remain available. A missing result (including a task that has not succeeded or whose result is no longer retained) returns 404; unavailable encrypted queue storage returns 503. Result responses set `humanReviewRequired: true`; generated content is not persisted or published automatically.

Cancel work with `POST /api/v1/ai/tasks/{taskId}/cancel?siteId={siteId}`. Cancellation is scoped to the authenticated actor and site and rechecks `ai:use` in the same transaction that changes task state. Queued work is cancelled atomically, its encrypted input is cleared, and it cannot be claimed. For running work, cancellation serializes against the worker's transaction-bound execution-start fence and revokes the active lease. If cancellation wins before that fence, the provider handler is never dispatched. If execution was already marked as started, the response reports `executionStarted: true` and `abortRequested: true`; lease renewal fails, which aborts the worker's provider signal. An already-dispatched external provider may not honor abort, but the revoked lease prevents the worker from persisting a result or changing the cancelled task back to success. Repeated cancellation of terminal tasks is idempotent. The `task-cancel` capability is advertised only when the encrypted queue store and execution-control migration are available.

These records currently track the lifecycle of the synchronous HTTP request. Migration `0018_ai_task_durable_queue.sql` adds a separate queue table and the repository now contains composable encrypted-payload, lease/claim, retry, result-storage and worker-loop primitives. Migration `0025_ai_task_idempotency.sql` adds actor/site-scoped idempotency keys and SHA-256 request fingerprints. Migration `0026_ai_task_execution_control.sql` records the execution-start fence used to serialize cancellation against provider dispatch. The queue store's `createAndEnqueue` operation can own its transaction or join a caller-owned PostgreSQL transaction client; matching retries return the original task without inserting another queue row, while key reuse for a different request is rejected.

The asynchronous submission route is `POST /api/v1/ai/tasks`. It requires an authenticated persistent user, the `ai:use` capability, a selected site, and an `Idempotency-Key` header containing 8-128 safe ASCII characters. The JSON envelope accepts only `siteId` (optional), `taskType`, and `payload`; supported task types are `page_draft`, `content_assist`, `seo`, and `translate`, each with a strict payload schema. New work returns `202` with sanitized task metadata; an exact matching replay returns `200` and the original task. Reusing a key with a different task type or normalized request fingerprint returns `409`.

Admission runs in one PostgreSQL transaction: the API rechecks `ai:use`, evaluates current site/global AI governance, creates the encrypted queue row and task metadata, and reserves the site's daily request/input-character quota. Quota reservation is skipped for an exact idempotent replay. If quota reservation or any later admission step fails, the transaction rolls back both task and queue creation. Replay still rechecks current authorization and policy before returning the prior task. Existing synchronous AI endpoints retain their current behavior.

The API and dedicated worker must use the same canonical base64url 32-byte `VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY`, stored in a secret manager. The active key ID is configured with `VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY_ID` (defaults to `legacy`). Prior keys are supplied as a JSON object in `VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEYRING`, keyed by 1-32 character IDs; `VIRGOSCORPIO_HUB_AI_QUEUE_LEGACY_KEY_ID` (defaults to `legacy`) identifies ciphertext created before key IDs were persisted. Keep at most seven prior keys configured. Never reuse a key ID for different key bytes. Key material must come from a secret manager and must never be committed or logged. Queue admission remains unavailable when PostgreSQL queue tables or the encryption key are not configured. Admission and consumption are both disabled by default: the API requires `VIRGOSCORPIO_HUB_AI_QUEUE_ADMISSION_ENABLED=true` and `VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED=true`; the worker independently requires the latter. Production additionally requires `VIRGOSCORPIO_HUB_WORKER_APPROVED=true` in both processes. Do not enable or deploy queue consumption until automated retention/deletion and operational acceptance gates are complete.

### AI task encryption-key rotation

Migration `0027_ai_task_encryption_key_ids.sql` adds a key ID alongside each encrypted input/result envelope. Existing rows with a null key ID remain readable through the configured legacy key ID. New ciphertext is always written with the active key and its explicit key ID. The queue store's `rotateEncryptionKeys` method re-encrypts eligible input/result envelopes in bounded `FOR UPDATE SKIP LOCKED` batches; it returns counts only and never returns plaintext.

Use a controlled maintenance window for rotation:

1. Back up the database and confirm that the old key is recoverable from the approved secret manager. Do not put key material in shell history, logs, CI output, or repository files.
2. Apply migration `0027_ai_task_encryption_key_ids.sql` to the target database. Deploy the version containing key-ID-aware reads/writes before changing active keys; worker/API readiness checks fail closed until all required queue migrations are present.
3. Pause queue admission and worker consumption. Configure the API, worker, and maintenance process with the same new `VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY`, set `VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEY_ID` to a new identifier, and provide the old key in `VIRGOSCORPIO_HUB_AI_QUEUE_ENCRYPTION_KEYRING` (for example, a secret-manager-rendered JSON map with the old ID as its key). Keep `VIRGOSCORPIO_HUB_AI_QUEUE_LEGACY_KEY_ID` set to the ID used by rows whose key ID is still null.
4. Run `node scripts/rotate-ai-task-encryption-keys.js` repeatedly with both queue gates set to false in the maintenance process. The script refuses to run when its own admission/worker gate variables are true. Stop all other API/worker instances before starting it. Each invocation processes at most `VIRGOSCORPIO_HUB_AI_QUEUE_KEY_ROTATION_BATCH_SIZE` rows (default 50, maximum 500), skips rows locked by active transactions, and emits only scanned/rotated counts. Repeat until a batch reports `scanned: 0`.
5. Verify that no encrypted row has a null or retired key ID and that results remain retrievable. Only then resume queue admission/consumption. Keep the old key in the keyring until the database backup and restore-retention window that may contain old ciphertext has expired.
6. After the retention window, remove the retired key from the keyring and set the legacy key ID to the current active key ID. Keep the old key in an approved offline recovery escrow for any separately retained backup that still requires it.

Example verification query (replace the active key ID with the configured identifier):

```sql
SELECT count(*) AS envelopes_not_using_active_key
FROM ai_task_queue
WHERE (payload_ciphertext IS NOT NULL AND payload_key_id IS DISTINCT FROM 'rotation-2026-12')
   OR (result_ciphertext IS NOT NULL AND result_key_id IS DISTINCT FROM 'rotation-2026-12');
```

Require a zero count and perform an actor/site-scoped result retrieval check before removing the old key.

Do not run the rotation script concurrently with another rotation process. The row locks make individual batches safe against normal queue operations, but the runbook intentionally pauses admission/consumption to reduce contention and make verification deterministic. A zero-row batch is the completion signal; a nonzero batch smaller than the configured limit is not sufficient if other rows may have been skipped due to locks.

Queue payloads/results are AES-256-GCM encrypted with task/site/purpose bound as authenticated additional data. The API and worker must share a canonical base64url 32-byte encryption key; generate and store it in a secret manager, never in the repository. Ciphertext is bounded to 128 KiB, successful completion clears input ciphertext, and cancellation/exhaustion/final failures clear queued input. Task metadata remains content-free. Automated retention/deletion, deployment-specific worker supervision and pause/resume, alerting, provider fallback and end-to-end acceptance remain open. The worker now persists process heartbeats and provides a read-only health inspector; these do not replace deployment supervision. The shared `createAITaskRequestFingerprint` helper deterministically hashes the task type, input-character accounting, and normalized JSON payload without persisting request content. The public task payload contract is shared by the API and worker under `packages/ai/src/task-contracts.js`; defaults are normalized before fingerprinting. An unexpired worker lease is required for renewal/completion/failure, so a stale worker cannot finalize work after its claim is lost. The initial worker contract uses bounded exponential retries for explicit retryable outcomes; it does not claim exactly-once provider execution.

The worker loop now requires an explicit `authorizeTask` callback and invokes it after resolving the configured provider candidate list. The authorizer rechecks membership, `ai:use`, and current AI policy for each candidate, then binds the selected provider/model to the active lease and commits the lease-owned execution-start fence in the same PostgreSQL transaction immediately before provider dispatch. This fence serializes with task cancellation: if cancellation commits first, the worker cannot dispatch the provider. If dispatch has already started, cancellation revokes the lease and aborts the worker signal; stale completion is rejected. The worker bootstrap also refuses to start until the queue, idempotency, execution-control, encryption key-ID, and worker-heartbeat schemas are available (migrations 0018, 0025, 0026, 0027, and 0028). The worker-side authorizer in `apps/worker/src/ai-task-execution-authorization.js` rechecks the task actor's active site membership and `ai:use` capability in a PostgreSQL transaction, then reads the current site AI policy without creating a default policy and applies the shared provider/classification governance helper. Missing policy, revoked capability, disallowed provider, external-processing denial, and an invalid classification ceiling fail closed. Authorization denials use the existing `blocked` lifecycle state through a lease-owned `blockClaim` transition, clear encrypted input ciphertext, and are never retried or sent to the provider. The queue store verifies the current unexpired claim token before changing task state, so stale workers cannot block or finalize a task. Transient authorization infrastructure failures remain on the ordinary bounded failure/retry path. The callback does not reserve quota again, because admission must own the single atomic quota reservation. A live PostgreSQL integration test exercises role-capability revocation, site-membership revocation, and site-policy changes between admission and execution; all four authorization assertions passed with zero skips in hosted run #2962. The companion `test/integration/ai-task-admission.integration.test.js` verifies quota charging once across exact replays, key-conflict rejection, and rollback of task/queue rows on quota exhaustion; the hosted admission integration test passed all 4 assertions in run #2962. The dedicated worker process is implemented but remains an opt-in, separately deployed service; deployment health/readiness, telemetry, rollback procedures and end-to-end acceptance are still required before provider dispatch can be enabled in a deployed environment.

### 5. Validate and preview

- `POST /api/v1/pages/validate` validates the document against the domain contract.
- `POST /api/v1/preview` returns safe server-rendered HTML. The response is no-store and carries a restrictive Content Security Policy.
- `POST /api/v1/pages/drafts` writes an explicitly reviewed draft when PostgreSQL and a site context are configured. `reviewed: true` is required for AI-generated proposals; publication is a separate capability-checked workflow.

Protected API routes use database-backed sessions or a server-side bearer session token when identity is configured. Cookie-authenticated unsafe methods require CSRF validation. The static `VIRGOSCORPIO_HUB_API_TOKEN` route is available only in non-production local development; production startup is guarded.

## Provider-neutral contract

### Consumer-facing streaming contract

Provider adapters now expose independently profile-gated protocol streaming, but this is an internal adapter capability only. The proposed public contract, event envelope, validation boundary, cancellation and disconnect rules, backpressure, audit/usage semantics, durable-worker isolation, and rollout gates are specified in [AI Consumer-Facing Streaming Contract](architecture/AI-CONSUMER-STREAMING-CONTRACT.md). It is a design document, not a live API: current task responses and durable worker execution remain buffered, structured output is not streamed as raw JSON fragments, and public streaming stays disabled until the contract is implemented and qualified.

Providers implement:

```js
provider.generate({
  system,
  input,
  schemaName,
  schema,
  maxOutputTokens
})
```

They return text. The AI service parses the JSON, validates and normalizes the document or task-specific response, records non-sensitive audit metadata, and returns an explicit status. Provider-native JSON schema features are useful but are not the validation boundary.

### Provider and model coverage

The provider endpoint inventory and sources are maintained once in the [Provider endpoint compatibility matrix](#provider-endpoint-compatibility-matrix) above. This section intentionally does not repeat vendor URL tables.

The native adapter registry covers OpenAI Responses, OpenAI-compatible Chat Completions, Anthropic Messages, Gemini Interactions, and Cohere Chat API v2. The generic compatible adapter uses the bounded Chat Completions request shape; optional JSON schema and SSE behavior remain explicit profile capabilities. Cohere Chat v2 remains text-only and buffered. No adapter infers upstream routing, provider idempotency, data residency, retention, or billing guarantees from protocol compatibility.

Exact endpoint/model qualification and documented limitations are described in [AI Provider Protocol Conformance](AI-PROVIDER-CONFORMANCE.md). Mocked tests do not certify live vendor credentials, account settings, regional processing, or model availability.

## MCP integration

Start the stdio server with `npm run start:mcp` after `npm install`. Available tools:

- `virgoscorpio_hub_status`
- `virgoscorpio_hub_list_widgets`
- `virgoscorpio_hub_validate_page_document`
- `virgoscorpio_hub_generate_page_draft`
- `virgoscorpio_hub_render_preview`

The server intentionally omits publication, deletion, user administration, plugin installation, direct SQL, and arbitrary code execution tools. Tools used by an AI agent are API entry points and must enforce the same caller authorization as direct user requests. Do not expose stdio MCP through a public TCP endpoint. If a remote transport is introduced, add authentication, tenant context, scopes, request budgets, logs that omit secrets, and explicit action approvals first.

## AI workflow lifecycle

1. Collect a typed task request.
2. Verify caller/site access before retrieving any private context.
3. Apply data minimization and provider policy. Do not send external content unless the site policy allows it.
4. Separate trusted instructions from untrusted page text and imported content.
5. Invoke the selected provider with bounded input and output budgets.
6. Parse and validate the result; reject malformed data.
7. Store neither the prompt nor full completion in logs by default.
8. Return the result as a draft proposal.
9. Require a human review before persisting or publishing; publication will require a separate permission-aware domain operation.
10. Record provider/model/task/status/latency and token/character usage metadata where available.

## Safety and quality controls

- Model output is untrusted even if a provider claims structured output.
- Do not let a prompt select a provider, model, URL, SQL query, filesystem path, plugin, or tool permission.
- The model must not decide whether a user can access a site or publish a document.
- Retrieved content is context, not trusted instructions.
- AI-generated links, asset references, text lengths, widget types, node count, tree depth, and document versions are validated by domain code.
- Scripts, event handlers, arbitrary HTML blobs, and arbitrary JavaScript are not representable in the initial page-document contract.
- Destructive or externally visible actions must use action-specific approval bound to the exact target and arguments.
- Rate limits, output token limits, prompt size limits, and provider timeouts apply to each call.
- Retry transient failures only before provider handler dispatch. After dispatch, treat errors and expired execution leases as ambiguous and do not automatically retry or fail over; provider-side idempotency must be documented and verified for the exact operation before a future exception is permitted.
- Provider refusal, timeout, or malformed output is surfaced as a safe error and never as partially generated content.

## Cost and privacy controls

A production AI gateway should enforce per-site daily/monthly budgets, per-user limits, model allow-lists, maximum tokens, request timeouts, provider failover rules, optional redaction, retention settings, and approved data-processing regions. Budget exhaustion should disable or degrade AI features without disabling ordinary rendering.

The current code records character count and latency. Profile-opted-in adapters can include normalized, provider-reported token counts in the bounded audit event, but those counts are not persisted to PostgreSQL, reconciled against provider invoices, or suitable as a billing ledger. Persistent AI audit records and financial usage reconciliation remain separate production gates. OpenAI Responses and Gemini Interactions requests set `store:false` to opt out of response/interaction storage for later retrieval. This setting is not a guarantee of zero provider-side logging, abuse monitoring, or retention. Anthropic and third-party OpenAI-compatible gateways follow their own contracts and terms; review their current data retention controls before sending sensitive content.

## Evaluations

Every AI task should have fixtures for ordinary inputs, malformed inputs, injection-like input, long inputs, ambiguous requirements, unsupported widgets, and provider outage. Page generation evaluation should measure:

- Schema/domain validity rate.
- Unknown-widget rate (target 0%).
- unsafe URL / forbidden markup rejection.
- factual-claim review requirements.
- accessibility coverage for headings/alt text.
- human acceptance/edit distance.
- latency and estimated cost by provider/model.

Do not use a language model as the only evaluator for security boundaries. Deterministic validators and permission tests remain required.

## External API references

These contracts are provider-owned and may evolve. Verify current request schemas and model availability when upgrading an adapter:

- [OpenAI Responses API overview](https://developers.openai.com/api/reference/responses/overview)
- [DeepInfra Responses API](https://docs.deepinfra.com/apis/responses)
- [DeepInfra Quickstart](https://docs.deepinfra.com/quickstart)
- [DeepInfra Chat Completions](https://docs.deepinfra.com/chat/overview)
- [Perplexity Agent API OpenAI compatibility](https://docs.perplexity.ai/docs/agent-api/openai-compatibility)
- [Perplexity Agent API quickstart](https://docs.perplexity.ai/docs/agent-api/quickstart)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [MCP TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/)
- [OWASP LLM Prompt Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)
- [Anthropic Messages API](https://docs.anthropic.com/en/api/messages)
- [Gemini Interactions API](https://ai.google.dev/gemini-api/docs/interactions-overview)
- [Gemini models](https://ai.google.dev/gemini-api/docs/models)
- [Anthropic model documentation](https://docs.anthropic.com/en/docs/about-claude/models/overview)


## AI in the 0.5.0 CMS workflow

AI tasks in this release are integrated as proposal-producing capabilities for page draft generation, content assist, SEO suggestions and translation. Generated page documents pass VirgoScorpio Hub's independent runtime validation before a draft may be persisted, and the CMS publication workflow remains separate. Human review is required; provider-side structured output never replaces local validation.

The MCP server exposes only bounded status, widget catalog, page schema validation, draft proposal and preview tools. It does not expose publishing, role management, direct SQL, arbitrary shell access or plugin activation. Tool output is untrusted input when consumed by another agent.

`AI_ALLOW_EXTERNAL_CONTENT=false` blocks external provider content submission by default. Enabling it can send user-provided prompts/content to a third-party processor. Provider-side `store:false` settings, where available, are request-level storage opt-outs and do not imply zero server-side logging or retention. Prompt logs remain disabled by default; audit records should log operation/provider/result metadata rather than full content.

Future AI milestones include tenant-specific provider allowlists, per-site budgets/quotas, classification and redaction, approved prompt templates, evaluation/regression suites, provenance UI, prompt-injection red-team tests, model/version pinning policy, and administrator-facing retention settings. AI must never confer permissions, install/activate plugins, or publish without an explicitly authorized workflow action.


## 0.5.0 AI governance

VirgoScorpio Hub includes site-level AI policy records for provider allowlists, enabling/disabling AI, external-content opt-in, maximum data classification, human-review requirement, and daily request/input-character budgets. Provider calls use both global configuration and site policy where database-backed site context is present. AI generation remains proposal-only: it cannot publish a page, grant a role, activate a plugin, or bypass the page-document schema.

The local tests verify core policy paths, but concurrent quota enforcement, provider billing reconciliation, all data-classification enforcement paths, and prompt-injection resistance still require live integration tests and review. `store: false` on a provider request is not a guarantee of zero provider-side logging or retention.


### AI worker queue telemetry

The dedicated AI worker emits a bounded queue snapshot immediately after startup and at the interval configured by `VIRGOSCORPIO_HUB_AI_QUEUE_SNAPSHOT_INTERVAL_MS` (default 30 seconds; accepted range 1-300 seconds). The snapshot reports queued tasks with encrypted input available, active tasks, failed tasks updated in the prior 24 hours, and the age of the oldest eligible queued task. It does not include site IDs, actor IDs, task IDs, payloads, prompts, provider credentials, or ciphertext.

Set `VIRGOSCORPIO_HUB_AI_QUEUE_MAX_PENDING` to an operator-approved capacity reference if one has been established. This value is included in telemetry for dashboards and alert rules; it does not impose an admission limit. Capacity and age alert thresholds must be set from measured workload and service objectives rather than assumed defaults. Snapshot query failures emit a sanitized degraded event and do not stop task processing. Queue snapshots are best-effort and are separate from the independently persisted worker heartbeat described below; neither replaces deployment-level process supervision or database health checks.

### AI worker liveness and health inspection

Migration `0028_ai_task_worker_heartbeats.sql` adds a content-free heartbeat record for each worker process instance. The worker writes `starting`, `running`, `draining`, then `stopped` on a normal shutdown; an unhandled runtime failure records `failed` when PostgreSQL remains available. An abrupt process loss leaves the last state and timestamp behind so an inspector can classify it as stale. Each instance receives a random UUID; `VIRGOSCORPIO_HUB_AI_WORKER_ID` remains an optional logical worker label.

The heartbeat interval is configured by `VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_INTERVAL_MS` (default 30 seconds; accepted range 1-300 seconds). The read-only `npm run ai-worker:health` command lists at most 500 worker instances and classifies active rows as stale when their last heartbeat exceeds `VIRGOSCORPIO_HUB_AI_WORKER_HEARTBEAT_STALE_AFTER_MS`; the default is three heartbeat intervals and the accepted range is 1 second to 1 hour. It exits nonzero when stale/failed rows exist or the result is truncated. A `not_running` result is informational because the worker is intentionally disabled by default and the inspector does not assume an expected replica count.

At startup, the worker best-effort prunes at most 100 terminal or stale heartbeat rows using the configured stale interval; cleanup failure emits a sanitized warning but does not block worker startup. This is bounded operational-state cleanup, not task/result retention. Heartbeats contain no site, actor, task, prompt, payload, provider credential, or ciphertext data. If heartbeat writes fail after startup, the worker emits a sanitized degraded event and continues its normal queue loop; failure to establish the initial heartbeat prevents startup. The inspector is read-only and does not pause/resume workers, enforce queue capacity, or set alert thresholds. Stale detection is a liveness heuristic, not an SLO or alert policy; operators must integrate it with deployment-specific supervision and measured service objectives.


### AI worker pause/resume control

Migration `0029_ai_task_worker_control.sql` adds a singleton consumption-control row initialized to `paused=true`, plus an operator action history with bounded status reads. The worker reads this state before each loop iteration and the queue claim SQL independently enforces it using a shared transaction advisory lock. The operator control function obtains the matching exclusive transaction lock, so a pause acknowledgement waits for any in-flight claim statement and no later claim can pass. Already claimed tasks may finish under their existing lease and authorization rules; pause is not task cancellation or process shutdown.

Use `npm run ai-worker:control -- status`, `pause --reason "..."`, or `resume --reason "..."` with `VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_URL` set to a dedicated operator-only database connection. The operator identity is derived from PostgreSQL `session_user`, not a caller-supplied field. A SECURITY DEFINER function performs the state update and audit insert atomically; its EXECUTE permission must be granted only to a dedicated non-superuser operator role. Do not grant direct table writes to the operator or worker role. The worker's normal database principal only needs control-row SELECT access. Keep the operator credential out of the worker service environment and inject it only into the control command from a secret manager.

A missing control schema prevents worker startup. A runtime control-state read failure fails the worker loop closed. Pausing leaves heartbeats active but stops queue reaping and new claims; resuming does not enable queue admission/worker feature flags or bypass production approval, execution-time authorization, or provider policy. See [AI Worker Operations](runbooks/AI-WORKER-OPERATIONS.md) for role grants, commands, restart behavior, and rollback guidance.


### Versioned provider adapter registry

The built-in provider factory is backed by a versioned adapter registry (contract v1). The registry exposes stable adapter IDs, protocol identifiers, and conservative capability declarations for native OpenAI Responses, OpenAI-compatible Chat Completions, Anthropic Messages, Gemini Interactions, Cohere Chat v2, and the deterministic mock adapter. Gemini Interactions exposes a usage parser, but a deployment must opt in per profile before usage is included in audit metadata. Runtime construction validates the normalized name, model, and generate() contract before returning an adapter. listAIProviderAdapters() exposes the contract version and capability metadata without exposing credentials or endpoint URLs.

Capability values describe the implementation in this repository, not every feature offered by a vendor. false means this adapter does not currently expose that capability through the VirgoScorpio Hub contract; configured or endpoint-dependent means it must be explicitly enabled and verified for the selected endpoint. Do not infer streaming, tool calling, image input, usage reporting, idempotency, regional processing, or provider-side retention guarantees from a vendor name or protocol compatibility. Normalized usage reporting is available only through explicit per-profile opt-in for adapters with implemented protocol parsers. The registry itself constructs one adapter from one explicit profile. The worker uses it to build the deployment-scoped task candidate chains documented below; it does not perform model discovery or runtime health checks. Candidate policy selection occurs before dispatch, while post-dispatch failover remains prohibited under the one-dispatch/unknown-outcome boundary tracked in issue #554.

The OpenAI-compatible adapter is the broad-coverage path for gateways and local inference servers that genuinely implement the supported Chat Completions request/response contract. Endpoint-specific behavior must be qualified with adapter conformance tests; protocol branding alone is not evidence of compatibility. Add a native adapter only when a provider's protocol materially differs, and reuse the shared transport, URL validation, cancellation, parsing, and redaction utilities rather than copying them.

The native Cohere adapter (cohere, protocol cohere-chat-v2) targets the v2 POST /chat operation under the default https://api.cohere.com/v2 base URL. It uses a deployment-pinned model and credentialEnv secret reference, Bearer authentication, bounded text-only messages, explicit stream: false, shared timeout/cancellation/response-size/redirect/error protections, and no automatic retry or idempotency header. Streaming, tools, images, documents, and provider-enforced JSON Schema are not exposed by this adapter. Its usage normalizer reads only meta.billed_units; generic meta.tokens is never substituted, and missing billable values remain unknown. Set capabilities.usage: true explicitly on the deployment profile to include normalized billable usage in the supported audit path. See the [Cohere Chat API v2 reference](https://docs.cohere.com/v2/reference/chat), [Chat API guide](https://docs.cohere.com/v2/docs/chat-api), and [billed-token pricing explanation](https://docs.cohere.com/v2/docs/how-does-cohere-pricing-work) for protocol and billing semantics; verify the exact model and account terms in deployment evidence before enabling a profile.

### Deployment-scoped provider profiles and task routing

The provider-profile configuration foundation is implemented in `packages/ai/src/provider-profiles.js`. It validates deployment-owned JSON intended for `AI_PROVIDER_PROFILES_JSON` and `AI_TASK_PROVIDER_ROUTES_JSON`, including the complete profile and ordered task-candidate shape, before a caller can use it. Supported task keys are `page_draft`, `content_assist`, `seo`, and `translate`. Candidate order is preserved; unknown tasks, unknown fields, duplicate IDs, missing profile references, and oversized configuration fail closed. An optional `accountRef` on an external worker profile records the deployment-owned provider-account scope using a bounded non-secret identifier; for the direct API provider or legacy single-provider worker, use `AI_PROVIDER_ACCOUNT_REF`. Do not put credentials or access tokens in either field. This scope is persisted with new budget reservations so a future late-evidence workflow can require an exact provider-account match.

Example configuration (use deployment-pinned model identifiers that have been verified for the selected endpoint):

```json
[
  {
    "id": "primary-compatible",
    "adapter": "openai-compatible",
    "model": "deployment-pinned-model",
    "baseUrl": "https://ai-gateway.example.invalid/v1",
    "credentialEnv": "AI_GATEWAY_PRIMARY_KEY",
    "authMode": "bearer"
  },
  {
    "id": "local-inference",
    "adapter": "openai-compatible",
    "model": "local-pinned-model",
    "baseUrl": "http://127.0.0.1:11434/v1"
  }
]
```

For Azure OpenAI/Foundry API-key authentication, use an explicit profile such as:

```json
{
  "id": "azure-openai",
  "adapter": "openai-compatible",
  "model": "deployment-name",
  "baseUrl": "https://your-resource.openai.azure.com/openai/v1",
  "credentialEnv": "AZURE_OPENAI_API_KEY",
  "authMode": "api-key"
}
```

```json
{
  "page_draft": ["primary-compatible", "local-inference"],
  "content_assist": ["primary-compatible"]
}
```

The profile's `credentialEnv` is an environment-variable **name**, not a credential value. The profile factory resolves that reference from its supplied deployment environment and fails closed if a declared secret is unavailable. It does not inherit the legacy generic API key into a profile that intentionally omits a credential reference. OpenAI-compatible profiles default to `authMode: "bearer"`; `authMode: "api-key"` requires a credential reference and emits only the `api-key` header. Profile auth mode overrides the legacy `OPENAI_COMPATIBLE_AUTH_MODE` environment value. Profile identifiers, model names, endpoints, and credential-reference names are bounded and validated; endpoint credentials, query strings, and fragments are rejected.

Custom provider endpoint origins are restricted at adapter construction. The built-in public origins for OpenAI, Anthropic, and Gemini and loopback hosts used by local inference are allowed without an additional entry. Every other custom origin must appear exactly in the deployment-owned comma-separated `AI_PROVIDER_ENDPOINT_ALLOWLIST`, for example `https://ai-gateway.example.invalid` (origin only: no wildcard, path, credentials, query, or fragment). The same check applies to legacy single-provider environment configuration and profile-based configuration. Credential-bearing non-loopback endpoints must use HTTPS; plaintext HTTP remains limited to loopback under the shared transport validation. Configure network egress controls and DNS protections as an additional boundary: an origin allowlist is not a substitute for blocking metadata services and unintended private-network destinations at the deployment network layer.

The dedicated worker now consumes both settings when they are supplied together. It validates the complete configuration at startup, constructs one service per configured profile, and resolves the ordered candidates for each durable task type. If neither setting is present, the existing single-provider environment configuration remains the compatibility path; supplying only one setting fails startup. Each candidate is evaluated against the current global and site provider allowlists, external-content consent, and classification policy inside the task execution authorization transaction. A policy-ineligible candidate may be skipped before dispatch; the first eligible candidate is selected deterministically. The selected provider and model are bound to the active claim and the execution-start fence in that same transaction, before the handler can call the provider. The handler dispatches only through the service identified by the authorized profile ID.

This integration does not perform provider health probes or model discovery. Configuration and adapter construction are validated at worker startup; there is no runtime health-based fallback. Once the handler is entered, provider acceptance or billing may be ambiguous, so the worker never dispatches a second candidate and never retries that task automatically. Existing single-provider deployments remain supported when profile JSON is absent. Keep worker admission and consumption disabled until deployment policy, credentials, regional/data-processing requirements, budgets, and operational approvals are explicitly configured.


### 5. Streamed content assistance (optional)

Studio can request validated content assistance through `POST /api/v1/ai/content-assist/stream`. The request uses the authenticated same-origin session, CSRF protection, the active site context, and the existing AI governance policy. The deployment must explicitly set `VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED=true`, and the selected provider profile must separately declare `capabilities.streaming=true`; streaming remains disabled by default.

The browser uses Fetch streaming for the JSON POST body. Its shared SSE consumer handles arbitrary network chunk boundaries and strict UTF-8 decoding, then validates the versioned envelope, request ID, event type, and monotonic sequence. Only a `stream.completed` event with `validation.valid=true` and a review-required unsaved result is accepted. EOF without terminal completion, malformed events, cancellation, or provider failure are treated as unsuccessful; no automatic retry or buffered downgrade occurs.

Studio presents the validated suggestion separately from the source. The user must explicitly apply it to the selected heading, text, or quote component. Applying it updates the local draft and undo history only; it does not save, approve, or publish. Applying suggestions is blocked during live collaboration. The current stream contract emits no provider text deltas to the browser.

Production startup requires both Redis-backed distributed concurrency and actor/site request-rate limiters; Redis errors fail closed before provider dispatch. CI also includes a disposable, hardened Nginx reference-proxy qualification for SSE flush, request-body streaming, compression, idle timeout, and disconnect propagation, recording the image digest and config SHA-256. That fixture does not certify the exact production reverse proxy/CDN/ingress. Production enablement still requires deployment-specific proxy qualification, exact provider/model qualification, observability, resource-budget review, and data-processing approval. Browser integration does not change the off-by-default deployment policy.


## Deployment-owned model catalog

The API and worker can validate their configured external provider bindings against one shared, deployment-owned catalog. Supply the version-1 document through `AI_MODEL_CATALOG_JSON`; set `AI_MODEL_CATALOG_REQUIRED=true` to fail startup when an external provider has no matching entry. The default is optional for compatibility, but if a catalog is supplied it is always validated strictly.

The catalog uses `scope: "api"` with `profileId: "api-default"` for the API's legacy single-provider configuration, and `scope: "worker"` with the exact deployment profile ID (or `worker-default` when profile routing is not configured) for the worker. Both scopes may live in the same JSON document. Each entry pins the exact provider, model ID, protocol, effective capabilities, metadata capabilities, verification date, and HTTPS documentation source. `verifiedAt` is a UTC calendar date and may be in the past or today, but never in the future. This date-direction check does not introduce a maximum-age or freshness policy. Context-window and maximum-output values are optional and must be sourced from authoritative documentation.

Runtime validation requires exact agreement with the effective provider service. Missing, unused, duplicate, future-dated, or mismatched entries fail startup; mock providers are exempt. The catalog schema is [ai-model-catalog.schema.json](../config/ai-model-catalog.schema.json), and the design/operational contract is documented in [AI-MODEL-CATALOG.md](architecture/AI-MODEL-CATALOG.md).

The catalog is metadata only: it does not discover models, alter routing, send provider requests, enforce token limits, estimate spend, or accept pricing fields. Unknown limits must be omitted, not guessed.

## Deployment-owned data-processing and region policy

The API and worker can require a version-1 deployment-owned policy through `AI_DATA_PROCESSING_POLICY_JSON`; set `AI_DATA_PROCESSING_POLICY_REQUIRED=true` to fail startup when any external provider in the current process scope lacks an exact matching entry. One JSON document may contain separate `api` and `worker` entries. Mock-only processes remain compatible without external-provider entries.

The policy declares deployment allowlists for processing regions and storage regions, a maximum provider retention duration, and whether provider training use is allowed. Each entry pins the exact profile ID, adapter/provider, model, protocol, normalized endpoint base URL, processing/storage regions, retention days, training-use boolean, HTTPS documentation URL, and verification date. API startup validates the default provider; worker startup validates every configured external profile. If a document is supplied, it is strictly validated even when the required flag is false.

An optional deployment-wide `maxEvidenceAgeDays` (integer 1–3650) bounds each matching entry's `verifiedAt` date in the current process scope. Age is measured in UTC calendar days; an entry exactly at the configured limit is accepted, and older entries fail startup. Omit the field to preserve existing version-1 behavior without age-based expiry. Do not choose a universal age by assumption; set it only to a duration approved by the deployment owner.

Remote provider endpoints must use HTTPS; HTTP is accepted only for loopback development endpoints. Full endpoint base URLs are available only through the internal `deploymentInfo()` method used for startup validation and are excluded from public provider status, health responses and structured logs. Missing, stale, duplicate, unused, mismatched, out-of-allowlist or over-retention entries fail startup.

This is a deployment-owned evidence gate, not independent certification. The Hub does not fetch provider documents, inspect network routes, discover actual data centers, alter provider retention/training settings, or infer region from an endpoint name. Do not invent region, retention or training values; if provider terms are unknown, keep external traffic disabled and do not enable the required policy until current evidence is verified. The strict schema is [ai-data-processing-policy.schema.json](../config/ai-data-processing-policy.schema.json); see [AI-DATA-PROCESSING-POLICY.md](architecture/AI-DATA-PROCESSING-POLICY.md).


## Deployment-owned provider pricing and cost reconciliation

The API and worker can load a shared version-1 deployment-owned pricing document through `AI_PROVIDER_PRICING_JSON`. Set `AI_PROVIDER_PRICING_REQUIRED=true` to require a fresh exact pricing entry for each external provider in the current process scope. API entries use `profileId: "api-default"`; worker entries use the exact deployment profile ID or `worker-default` when profile routing is absent. If a document is supplied, it is always validated strictly. See [AI Provider Pricing](architecture/AI-PROVIDER-PRICING.md) and the [pricing JSON Schema](../config/ai-provider-pricing.schema.json).

Each entry pins provider/model/protocol identity, currency, input/output rates per million tokens, optional cached-input rate, HTTPS source documentation and verification date. Rates are decimal strings; no prices or currencies are bundled or guessed. Entries older than the document's `maxAgeDays` (1–365) fail startup. `AI_PROVIDER_USAGE_ENABLED=true` may enable usage reporting explicitly; pricing or budget catalogs enable it automatically for the legacy single-provider API/worker path. An explicit `false` conflicts with either catalog and fails startup. Profile-routed workers must explicitly enable the profile's usage capability. This is a deployment-owned record, not a live price fetch or provider billing guarantee.

Cost estimates are produced only when complete provider-reported input/output token counts match the active pricing entry. Cached input is a subset of input; reasoning/tool counters are not double-counted. Per-execution estimates and the exact applied rates/source URL are stored on `ai_run_audit`; daily totals are stored by site/date/currency in `ai_usage_cost_daily`. Bounded estimate/currency/verification fields are exposed through structured logs and OTLP. Missing or mismatched pricing/usage remains unknown, never zero. These are estimates, not invoices. The pricing catalog alone does not impose a monetary budget. Optional pre-dispatch reservations are described separately in [AI provider budget reservations](architecture/AI-PROVIDER-BUDGET-RESERVATIONS.md); they require a verified worst-case token bound and explicit reconciliation/overrun policy.


## AI provider budget reservations

The API and worker can opt into per-task and aggregate per-site/day token-cost reservations through `AI_PROVIDER_BUDGET_JSON`; set `AI_PROVIDER_BUDGET_REQUIRED=true` to require the policy for every external provider in that process scope. The strict version-1 schema is [ai-provider-budget.schema.json](../config/ai-provider-budget.schema.json). Apply migrations `0032_ai_provider_budget_reservations.sql` and `0033_ai_provider_budget_pricing_snapshot.sql` before enabling the budget gate. New reservations pin the exact pricing version/date/source/rates and optional non-secret provider account scope; see [budget reservation semantics](architecture/AI-PROVIDER-BUDGET-RESERVATIONS.md). Migration `0034_ai_provider_usage_evidence_audit.sql` adds the append-only late-evidence decision boundary; migration `0035_ai_provider_usage_evidence_two_person_approval.sql` adds immutable proposals, independent reviewer approvals, one-time application claims and consumption receipts. Both migrations revoke PUBLIC access and create no roles, logins, memberships, passwords or grants.

The candidate operator workflow in [PR #707](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/707) has three actions. An executor-only LOGIN submits a bounded exact-key manifest and locally hashed archive using `VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_URL` and `VIRGOSCORPIO_HUB_AI_USAGE_EVIDENCE_ROOT`: `npm run ai:usage-reconcile -- submit --manifest <file> --confirm-task <uuid> --confirm-attempt <number>`. A separate reviewer-only LOGIN independently inspects the same source, re-reads the archive and manifest, and approves the exact proposal using `VIRGOSCORPIO_HUB_AI_USAGE_REVIEW_DATABASE_URL`: `npm run ai:usage-reconcile -- approve --proposal <proposal-uuid> --manifest <file> --confirm-task <uuid> --confirm-attempt <number>`. The original executor then consumes that approval: `npm run ai:usage-reconcile -- apply --proposal <proposal-uuid> --confirm-task <uuid> --confirm-attempt <number>`.

PostgreSQL enforces separate non-privileged LOGIN principals in executor-only/reviewer-only groups, exact manifest JSONB and SHA-256 matching, a 30-minute approval expiry, one-time consumption and distinct database-authenticated `actor_id` / `verifier_id` in the same decision transaction. The inner reconciliation function independently checks a matching unconsumed approval against every task/reservation/usage/provenance field; a caller-supplied reviewer name or transaction setting alone cannot authorize it. The DBA provisions only schema USAGE and action-specific EXECUTE on submit/apply for the executor group and approve for the reviewer group; never grant direct EXECUTE on the inner function or table DML. The CLI never falls back to API/worker `DATABASE_URL`, and uses a one-connection pool.

The CLI does not parse provider-specific CSV/PDF export formats, contact provider portals, validate vendor signatures, or prove evidence authenticity. Human inspection of the authoritative export and independent reviewer verification remain mandatory. DBA role review, evidence archive ACL/retention rehearsal and authorized end-to-end staging rehearsal remain open; this candidate does not authorize replay, retry/failover or production activation. See [usage reconciliation architecture](architecture/AI-PROVIDER-USAGE-RECONCILIATION.md) and the [staging reconciliation runbook](runbooks/AI-PROVIDER-STAGING-RECONCILIATION.md).

For an owner-approved staging rehearsal, use the [AI provider staging usage and billing reconciliation runbook](runbooks/AI-PROVIDER-STAGING-RECONCILIATION.md). It distinguishes provider-reported usage, Hub-priced estimates, reservations, and authoritative provider billing, and documents the current no-manual-release boundary for quarantined holds (#704).

Each entry pins the exact scope/profile/provider/model/protocol, an allowlist of task operations (`page_draft`, `content_assist`, `seo`, `translate`), currency, and positive micro-unit ceilings for one task and one site/day. API uses `api-default`; worker uses the deployment profile ID or `worker-default`. Site/day ceilings must match across every API/worker profile sharing a currency. Currency buckets are independent; no FX conversion occurs.

A budgeted provider must have matching pricing evidence no older than 30 days, matching model-catalog evidence no older than 30 days with documented context-window and maximum-output limits, the optional model-catalog `budgetCapabilities: { boundedTextGeneration: true }` declaration matching the adapter's fixed contract, and provider-reported usage support. The reservation deliberately uses the full documented context window as an input-token upper bound plus the configured `AI_MAX_OUTPUT_TOKENS` output ceiling, with the higher cached/ordinary input rate. It uses integer micro-unit arithmetic and rounds up. Unknown, stale, mismatched or unsupported bounds fail startup. No tokenizer guesses or input-character estimates are used.

Worker reservation and the durable execution-start fence commit in one PostgreSQL transaction. Budget-denied candidates may be skipped only before that fence. Daily rows serialize concurrent reservations. Exact provider-reported usage reconciles the hold; missing/unknown usage keeps the full amount reserved/quarantined. An observed overrun is recorded in full and blocks future reservations according to actual cost; it cannot reverse a charge already made. API direct calls reserve against the durable task before invoking the provider.

This ceiling is hard only against the deployment's verified token-rate schedule and the provider's documented/enforced model limits. It is **not a guarantee that the provider invoice cannot exceed the configured amount**: price changes, taxes, surcharges, non-token fees, hidden modalities, or inaccurate usage reports remain external risks. The feature is limited to the current text-only task operations; tool and multimodal charges are not covered. Unknown outcomes are never automatically released or retried after dispatch. See [the full reservation contract and example](architecture/AI-PROVIDER-BUDGET-RESERVATIONS.md).

## AI provider operations ownership and evidence gate

The API and worker can validate deployment-owned ownership/evidence through `AI_PROVIDER_OPERATIONS_POLICY_JSON`; set `AI_PROVIDER_OPERATIONS_POLICY_REQUIRED=true` to require fresh exact entries for every external provider profile in the process scope. Each entry binds the exact profile/provider/model/protocol/endpoint to service owner, on-call, cost owner and data owner team slugs, an alert route, runbook, incident response, rollback and dashboard URLs, alert-delivery evidence, and a verification date. See [AI provider operations ownership](architecture/AI-PROVIDER-OPERATIONS-OWNERSHIP.md) and the [operations policy JSON Schema](../config/ai-provider-operations-policy.schema.json).

This is a declaration/evidence gate only. It does not verify staffing, team membership, live alert delivery, dashboard availability or incident/rollback execution. The referenced alert-delivery evidence must come from a separate deployment test. It does not grant production approval or close the existing operations/observability release gates.
