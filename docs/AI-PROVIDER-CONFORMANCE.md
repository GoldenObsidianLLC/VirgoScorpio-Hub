# AI Provider Protocol Conformance

**Status:** protocol-level conformance documented; external vendor certification remains deployment-specific  
**Checkpoint:** 26 December 2026
**Related work:** [#557](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/557), [#606](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/606), [#604](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/604), [#603](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/603), [#591](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/591), [#600](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/600), [#601](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/601), [#602](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/602), [#606](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/606), [#607](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/607), [#608](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/608), [#624](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/624), [#628](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/628), [#629](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/629), [#631](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/631), [#632](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/632), [#634](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/634), [#635](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/635)

## Scope and decision

VirgoScorpio Hub is protocol-first, not vendor-list-first. A deployment can use any exact model identifier exposed by a configured provider profile when the endpoint implements one of the tested wire protocols. This avoids maintaining a duplicated adapter for every vendor while preserving explicit endpoint, authentication, model, pricing, usage and capability evidence.

A protocol conformance test is not a certification of every vendor, model, region, gateway, account tier or endpoint version. Operators must qualify the exact production endpoint and model. No live provider credentials or billable calls are used by the conformance suite.

## Implemented adapter matrix

| Adapter / protocol | Request path | Authentication | Enforced output bound | Usage normalization | Streaming |
|---|---|---|---|---|---|
| OpenAI Responses | `POST /v1/responses` | Bearer | `max_output_tokens` | Input, output, total, cached-input and reasoning subsets | Opt-in; typed lifecycle events |
| OpenAI Chat Completions-compatible | `POST /v1/chat/completions` | Bearer or configured API-key header | `max_tokens` | Prompt, completion, total, cached-input and reasoning subsets | Opt-in; SSE and explicit terminal marker |
| Anthropic Messages | `POST /v1/messages` | `x-api-key` plus `anthropic-version` | `max_tokens` | Uncached input, cache creation/read, output and derived total | Opt-in; message/content-block lifecycle |
| Gemini Interactions | `POST /v1/interactions` | `x-goog-api-key` | `generation_config.max_output_tokens` | Input, output, total, cached, thought and tool-use subsets | Opt-in; interaction lifecycle |
| Cohere Chat v2 | `POST /v2/chat` | Bearer | `max_tokens` | `meta.billed_units` only; missing billable values remain unknown | Not supported |
| Amazon Bedrock Runtime Converse | `POST /model/{modelId}/converse` | Bearer Bedrock API key | `inferenceConfig.maxTokens` | `usage.inputTokens`, `usage.outputTokens`, `usage.totalTokens`; missing values remain unknown | Not supported |

All external adapters bind the exact configured model identifier into the request. The model catalog is deployment-owned and versioned; it does not discover models dynamically or substitute aliases.

### Amazon Bedrock Converse profile conformance

The dedicated `bedrock-converse` adapter targets only the regional `bedrock-runtime` HTTPS endpoint and native `POST /model/{modelId}/converse` operation. Deployment profiles pin the exact model ID/ARN, regional base URL, and `credentialEnv`; the endpoint's exact origin must be present in `AI_PROVIDER_ENDPOINT_ALLOWLIST`. The adapter uses an injected Bedrock API key as a Bearer token and deliberately does not implement SigV4, IAM credential discovery, refresh, or arbitrary auth headers. It maps text input to `messages`, system instructions to text system blocks, and the output bound to `inferenceConfig.maxTokens`. Only assistant text response blocks and completed `end_turn` / `stop_sequence` results are accepted. Provider-reported token counts are normalized without deriving missing totals.

The first increment is buffered and text-only. Streaming/`ConverseStream`, tools, image/document input, guardrails, provider-side JSON Schema, and model-specific extension fields remain disabled. A Hub JSON Schema, when supplied by a task, is rendered into system instructions and still must pass local parsing and domain validation. Fake-fetch tests prove Hub-side request construction, profile secret isolation, bounded response handling, and failure normalization only; they do not verify live models, IAM permissions, API-key lifecycle, account entitlements, regional processing, data retention, or provider-side output enforcement. AWS documents that Converse is available through `bedrock-runtime`, and API keys use `Authorization: Bearer`; short-term keys are region-specific and expire with the console session or within 12 hours. Worker-side automatic token refresh is out of scope. See the [Converse API](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html), [Bedrock API keys](https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html), and [supported inference endpoints](https://docs.aws.amazon.com/bedrock/latest/userguide/endpoints.html).

### Compatible endpoint coverage

- **OpenAI Chat Completions-compatible gateways and local runtimes:** supported only when the endpoint honors the tested request, response, usage, output-token and SSE contract. Existing tests exercise common hosted-gateway and local-runtime shapes, including vLLM, Ollama, and LM Studio; the URL-composition matrix also covers Together AI's separate U.S. geo-specific origin. This is not a blanket certification of every endpoint or model.
- **vLLM credentialed loopback profile:** the dedicated `test/provider-profiles.test.js` regression reuses `openai-compatible` at `http://127.0.0.1:8000/v1`, pins the quickstart example model `Qwen/Qwen2.5-1.5B-Instruct`, and binds only the declared `VLLM_API_KEY` secret. It asserts the exact Bearer header, suppresses an unrelated generic `AI_API_KEY`, rejects any alternate API-key header, and issues one buffered `POST /v1/chat/completions` with JSON Schema/streaming/tools disabled. The usage capability remains off. vLLM documents that `--api-key` authenticates only selected path prefixes and does not protect all endpoints, notably `/invocations`; operators must separately restrict network/route access (for example, with a reviewed reverse proxy). This is fake-fetch Hub profile evidence only, not live-server/model or infrastructure-security certification.
- **Ollama credentialless loopback profile:** the dedicated `test/provider-profiles.test.js` regression configures the existing `openai-compatible` adapter at `http://localhost:11434/v1` with pinned model `gemma4:e2b` and no `credentialEnv`. It proves an unrelated global `AI_API_KEY` is suppressed, no authorization/API-key header is sent, one buffered `POST /v1/chat/completions` is issued, and JSON Schema/streaming/tools remain disabled. Explicit `capabilities.usage=true` normalizes only the fake fixture's documented `prompt_tokens`, `completion_tokens`, and `total_tokens`. This is not a live Ollama server, model, or quality verification.
- **Groq OpenAI-compatible Chat Completions:** the documented base URL is `https://api.groq.com/openai/v1`. Groq currently lists `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, and `meta-models/muse-spark-open` for strict Structured Outputs. The Hub generic adapter can emit the documented named `response_format.type: json_schema` shape only when the deployment profile explicitly sets `capabilities.jsonSchema: true`; strict schemas require all fields to be required and object schemas to set `additionalProperties: false`. Groq documents that Structured Outputs does not support streaming or tool use. Its compatibility is described as “mostly” compatible; keep the exact model pinned and recheck the current model-specific constraints. These facts are not a live endpoint/model certification.
- **Strict JSON Schema + streaming interaction:** OpenAI-compatible profiles expose `capabilities.jsonSchemaStreaming` as a separate, default-false declaration. Both `jsonSchema` and `streaming` being enabled is insufficient; only a separately qualified exact endpoint/model may enable their combination. Buffered strict JSON Schema and streaming with default JSON-object mode remain independent. Groq must keep this combination disabled.
- **OpenAI Responses-compatible endpoints:** supported when the endpoint implements the Responses route, typed events, output-token bound and usage semantics.
- **Anthropic Messages-compatible endpoints:** supported when the endpoint implements the Messages headers, request body, content blocks, usage and stream lifecycle.
- **Gemini:** the native adapter targets the Interactions API. The separate `generateContent` API is not claimed by this adapter; it may be used only through a separately qualified compatible endpoint.
- **Regional or vendor-specific endpoint variants:** path compatibility tests do not imply native cloud-signature authentication support. The dedicated Bedrock Converse adapter uses only an explicitly configured Bedrock API-key Bearer token; AWS SigV4, IAM credential-chain discovery, and role assumption are not implemented. Bedrock Converse is a separate native protocol, not an Anthropic Messages variant.

The shared Chat Completions URL-composition fixtures in `test/providers.test.js` include the global and U.S. Together origins plus LM Studio's local endpoint at `http://localhost:1234/v1`. These fixtures verify the Hub's request construction against documented endpoint shapes only; they do not call those endpoints, certify an account/model, or validate regional processing or data handling. The Mistral strict JSON Schema fake-fetch case pins the versioned GA model ID `ministral-8b-2512` and targets the documented OpenAI-compatible base URL `https://api.mistral.ai/openai/v1`. The model card lists Structured Outputs and Chat Completions for this model; the custom Structured Outputs guide documents the `json_schema` request with `strict: true`. A separate profile-factory fake-fetch regression in `test/provider-profiles.test.js` also binds that exact model, Mistral credential reference, exact-origin allowlist, and explicit `capabilities.jsonSchema: true` opt-in. The OpenAI-compatible endpoint itself remains public preview, so these tests prove Hub request/profile construction only; they do not certify live endpoint/model acceptance, account access, provider-side schema enforcement, data handling or production suitability. A separate profile-factory fake-fetch regression exercises Groq's `https://api.groq.com/openai/v1` endpoint with the documented strict-capable model `openai/gpt-oss-20b`; it verifies exact-origin allowlisting, explicit JSON Schema capability opt-in, strict request construction and default-off JSON-object behavior. It proves Hub request construction and profile binding only, not live Groq access, account/model acceptance, schema enforcement, streaming/tool support or regional data handling.

A separate DeepSeek profile-factory fake-fetch regression targets `https://api.deepseek.com` with API model ID `deepseek-v4-pro`, explicit `DEEPSEEK_API_KEY` binding, exact-origin allowlisting and `capabilities.jsonSchema: false`. It asserts that supplying a local JSON Schema to the Hub still results in `response_format: { type: "json_object" }`, with no `json_schema` or `strict` fields. This proves Hub-side request/profile construction only; it does not call DeepSeek or certify model output. DeepSeek Chat Completions documents only `text` and `json_object` response formats. The separate Responses API reference and guide conflict on JSON Schema support, so strict-schema Responses use remains unqualified until the vendor resolves the discrepancy.

A separate LM Studio credentialless-loopback profile fake-fetch regression targets the documented `http://localhost:1234/v1` base URL and `POST /v1/chat/completions` route with an operator-pinned model ID. It places an unrelated legacy `AI_API_KEY` in the environment and asserts the outbound request has no `Authorization`, `api-key`, or `x-api-key` header; this verifies credential isolation and Hub-side request construction only, not a live LM Studio server or locally installed model. Loopback HTTP remains distinct from remote custom endpoints, which still require exact-origin allowlisting and HTTPS whenever credentials are configured.

Potential compatible endpoints documented in [AI Integration](AI-INTEGRATION.md) include Groq, Together AI, Fireworks AI, DeepSeek, Mistral, OpenRouter, DeepInfra, Hugging Face, MiniMax, Perplexity's OpenAI Responses-compatible route, Azure OpenAI/Foundry v1, API-key-compatible Amazon Bedrock Runtime/Mantle routes and Google's OpenAI-compatible Gemini route. These are candidates only when the exact configured endpoint and model implement the tested protocol; names alone do not establish compatibility. The native Cohere Chat API v2 adapter has a separate buffered text-only contract and an explicit profile-only JSON Schema mode; Cohere endpoints and model/schema combinations beyond the documented Structured Outputs subset remain unqualified. Azure legacy deployment/query paths and AWS-native SigV4 remain unqualified. Bedrock Converse has a dedicated Bearer-API-key adapter; it does not claim SigV4 or IAM-chain support, and Bedrock Mantle is not a Converse endpoint.

Cohere Chat v2 Structured Outputs is enabled only by `capabilities.jsonSchema: true` on a Cohere deployment profile; the default is false. The adapter sends `response_format: { type: "json_object", schema }` only when a schema is supplied. Cohere requires an object at the schema root and at least one required property in every object; it documents unsupported composition, numeric bounds, array/string length bounds, selected regular-expression tokens and `uniqueItems`, with only date-time, uuid, date and time formats supported. Its `const` keyword supports only string, number, boolean and null values; the Hub preflight rejects object/array constants and non-finite runtime numbers. The feature is not full JSON Schema compatibility and is not combined with tools or documents. Tests verify exact request construction using a local fake response; they do not certify live model behavior. The opted-in adapter also rejects known Cohere subset incompatibilities before network dispatch and allows only local fragment references. Its preflight traverses nested properties, array items, anyOf branches and definition containers but does not resolve references or perform full JSON Schema validation. Unit tests exercise the Hub-owned task schemas and prove incompatible input is rejected before fetch; they do not certify acceptance or enforcement by a live Cohere model/account. See [Cohere Structured Outputs](https://docs.cohere.com/v2/docs/structured-outputs) and the [Chat API reference](https://docs.cohere.com/v2/reference/chat).

Cohere documents a further limitation: additionalProperties does not enforce required, dependencies, propertyNames, anyOf, allOf, or oneOf inside the additionalProperties value schema. The preflight consequently permits boolean additionalProperties and straightforward scalar/array value schemas, but rejects object schemas (including nested array items), anyOf and references within that context. It also rejects dependencies, dependentRequired and propertyNames rather than implying unsupported validation. Other adapters and Cohere default-off profiles remain unchanged.
The reviewed OpenAI, Anthropic, and Gemini model-catalog endpoints require credentials and are not health checks; no native health probe is configured. See [AI Provider Health Eligibility](architecture/AI-PROVIDER-HEALTH-ELIGIBILITY.md) for the official endpoint references and the fail-closed owner decision.

## Shared transport contract

The adapters share one bounded transport implementation:

- Remote credentialed endpoints require HTTPS. Plain HTTP is limited to loopback development endpoints.
- Redirects are rejected; credentials are never forwarded to a redirect target.
- JSON response bodies are capped at 2 MiB by default and are byte-counted before decoding/parsing. The internal transport ceiling is 16 MiB.
- Event streams are byte-bounded, require an event-stream response, use fatal UTF-8 decoding, and reject malformed, oversized, truncated or unterminated streams.
- Provider timeouts and caller cancellation are distinct outcomes. Raw network errors are converted to safe transport codes without retaining provider URLs, response bodies or credentials.
- HTTP failures expose only a bounded status/code. Provider error bodies are not copied into diagnostics.
- Usage is provider-reported. Missing or unsafe token counts remain absent; they are never invented or treated as zero-cost usage.
- Streaming is opt-in. No automatic retry, implicit idempotency header or post-dispatch provider fallback is performed while idempotency and definitive non-acceptance semantics remain unverified.

Tools, images, audio and video are not part of the bounded text-generation budget contract. They remain disabled for this path rather than being assigned an assumed zero cost.

## Conformance tests

`test/provider-adapter-contract.test.js` uses `test/helpers/provider-adapter-contract.js` to start an ephemeral loopback HTTP server for the four adapters with shared streaming contracts. The Cohere Chat v2 adapter has separate deterministic request/profile/usage and HTTP-failure tests in `test/cohere-provider.test.js`; its 429/5xx matrix verifies sanitized error normalization, one-request/no-retry behavior and no implicit idempotency header (including a `Retry-After` response). Neither suite makes external provider calls.

The shared fake-server matrix exercises the four adapters with common streaming contracts for:

- Exact HTTP method, path, content type, authentication placement, pinned model ID and protocol-specific output-token field.
- JSON response and normalized token usage, including cached, reasoning and tool-use subsets where the protocol reports them.
- Streaming request opt-in, fragmented UTF-8 boundaries, text deltas, usage and protocol-specific terminal success/failure.
- HTTP error normalization, redirect rejection, timeout, caller abort, no retry, and absence of implicit idempotency headers.
- Safe transport errors with no prompt, response body, credential or raw endpoint leakage.

Shared transport tests cover bounded JSON bodies, malformed JSON, unsupported content types, stream truncation and mid-response disconnects. Existing worker execution tests separately verify that fallback is allowed only before the durable provider-dispatch fence.

## Budget eligibility and deployment checklist

A provider/model is eligible for monetary reservations only when all of the following are true:

1. The exact profile, provider, protocol, model and operation are pinned in deployment-owned configuration.
2. The endpoint enforces its declared context window and the adapter enforces its output-token ceiling.
3. Model and pricing evidence is fresh, sourced and currency-consistent.
4. Provider-reported usage is enabled and normalized for the exact protocol.
5. The profile is explicitly limited to bounded text generation; tools and image modalities remain disabled.
6. The endpoint origin, authentication mode, data-processing/retention policy and regional constraints are approved.
7. The deployment has applied the budget reservation migration and configured per-task and per-site/day ceilings.

A compatible endpoint that cannot prove these properties may still be evaluated outside the budget-enforced path, but it must not be silently treated as budget-safe.

## Adding another provider

Prefer reusing an existing adapter when the provider truly implements the same wire protocol. Add a dedicated adapter only when authentication, route construction, request/response shape, usage, streaming or error semantics materially differ. A new adapter must add:

- A strict, deployment-owned profile/configuration contract and safe endpoint validation.
- Protocol-specific request/response and usage normalization.
- Output-bound enforcement and explicit unsupported capability declarations.
- Local fake-server conformance coverage for success, errors, timeouts, cancellation, streaming and data-leakage boundaries.
- Documentation updates and regression tests; no live provider spend is required for the protocol gate.

Do not enable retries or post-dispatch failover until provider idempotency and definitive non-acceptance are separately documented and tested.
