# AI Worker Operations: Pause and Resume

## Purpose and safety boundary

Migration `0029_ai_task_worker_control.sql` adds a database-backed singleton control state and an append-only operator action history; status reads are bounded. New installations start **paused**. The dedicated AI worker checks this state before doing queue work, and the queue claim statement independently enforces it under a shared transaction advisory lock.

A successful pause waits for any claim statement already holding the shared lock, commits the paused state, and prevents later claims. Tasks already claimed before the pause may finish under their existing lease and authorization rules. Pause is not cancellation, process termination, provider interruption, or queue admission shutdown. To stop the process itself, use the deployment supervisor and the documented SIGTERM/graceful-shutdown path.

Queue admission and worker execution remain independently disabled by default. A resume operation does not enable either feature flag and does not approve production execution.

## Database role separation

Use a trusted migration/database-owner role to apply migrations. Do not run the worker as a table owner or PostgreSQL superuser.

The worker/application DB principal needs the existing queue permissions plus read access to the control row. Migration 0029 grants `SELECT` on `ai_task_worker_control` to `PUBLIC`, but revokes all public writes and does not grant access to the action history or control function.

Provision a dedicated, non-superuser operator role (example name only):

```sql
GRANT USAGE ON SCHEMA public TO ai_worker_operator;
GRANT SELECT ON public.ai_task_worker_control TO ai_worker_operator;
GRANT SELECT ON public.ai_task_worker_control_events TO ai_worker_operator;
GRANT EXECUTE ON FUNCTION public.set_ai_task_worker_paused(boolean, text)
  TO ai_worker_operator;
```

Do not grant direct `UPDATE`, `INSERT`, or `DELETE` on either table to the operator or worker role. The SECURITY DEFINER function is the sole supported write path. It validates the reason, takes the exclusive transaction advisory lock, updates the singleton row, and appends an event atomically. It records `session_user` as the operator identity; the CLI does not accept a caller-supplied actor field. Keep the function owned by the trusted migration/database-owner role and do not grant its EXECUTE privilege to PUBLIC.

The worker's normal `DATABASE_URL` must not use the operator role, a table-owner role, or a PostgreSQL superuser. It needs its existing queue permissions plus SELECT on the control row, but must not inherit direct INSERT/UPDATE/DELETE/TRUNCATE privileges on that row. Verify the effective worker principal before deployment:

```sql
SELECT current_user,
  has_table_privilege(current_user, 'public.ai_task_worker_control', 'SELECT') AS can_read_control,
  has_table_privilege(current_user, 'public.ai_task_worker_control', 'INSERT') AS can_insert_control,
  has_table_privilege(current_user, 'public.ai_task_worker_control', 'UPDATE') AS can_update_control,
  has_table_privilege(current_user, 'public.ai_task_worker_control', 'DELETE') AS can_delete_control,
  has_table_privilege(current_user, 'public.ai_task_worker_control', 'TRUNCATE') AS can_truncate_control;
```

Expected: `can_read_control=true`; every write privilege is false. Supply a separate `VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_URL` only to the operator command environment through a secret manager. Do not put the operator URL in the worker service environment or committed files.

## Commands

After migration 0029 and the grants above:

```sh
npm run ai-worker:control -- status
npm run ai-worker:control -- pause --reason "planned database maintenance"
npm run ai-worker:control -- resume --reason "maintenance complete and queue reviewed"
```

The status command reports the current state and up to ten recent actions. Reasons are required for pause/resume and are limited to 500 printable characters. The event history is read-only through the CLI. Keep reasons operational and non-sensitive: never include credentials, personal data, prompts, or customer content. Events are append-only and are not automatically pruned; any retention change requires a separately approved audit policy. The command does not print database URLs, credentials, prompts, task IDs, or provider data.

## Runtime behavior

- Missing control schema or initial state prevents worker startup.
- A control-state read failure during runtime fails the worker loop closed; the process exits and should be handled by the deployment supervisor.
- While paused, the worker continues its heartbeat and health reporting but does not reap exhausted leases or claim new work.
- Each claim statement obtains a shared transaction advisory lock and reads the singleton control row in the same statement. The operator function obtains the matching exclusive transaction lock. This closes the check-then-claim race across worker replicas.
- The pause acknowledgement waits for an in-flight claim statement to finish. It does not wait for already claimed provider work to finish.
- Resume is explicit and audited. It does not bypass the worker's independent feature flags, production approval gate, execution-time authorization, or provider policy.
- Control action history records pause state, bounded reason, database session identity, revision, and timestamp. It contains no tenant or task identifiers.

## Rollback and recovery

Do not manually delete or edit the singleton row to recover from a pause. Use the operator CLI with a reviewed reason. If the operator connection is unavailable, restore the dedicated operator DB credential/role through the approved secret-management and database-access process; do not fall back to the worker credential or expose an HTTP control endpoint.

Migration 0029 is additive. If the control feature must be disabled, keep the worker feature flag off and leave the database state paused. Dropping the tables/function is not part of routine rollback because it removes operational audit history and makes worker startup fail closed. Any destructive rollback requires a separately reviewed database change and backup plan.

## Process supervision and readiness reference

A host-adaptable systemd unit and deployment checklist are provided in `deploy/systemd/virgoscorpio-hub-ai-worker.service` and `deploy/systemd/AI-WORKER.md`. They are reference artifacts only: no unit is installed or enabled, no deployment-specific identity or resource limits are approved, and the feature flags remain off by default.

Use `npm run ai-worker:ready` as an external readiness probe. It requires the configured expected number of fresh `running` heartbeat instances and exits non-zero for missing/stale/failed instances, an unavailable heartbeat schema, or a truncated result. Set `VIRGOSCORPIO_HUB_AI_WORKER_EXPECTED_INSTANCES` to the approved replica count; optionally scope it with `VIRGOSCORPIO_HUB_AI_WORKER_READINESS_ID`. This is not a systemd `Type=notify` integration and must be wired into the target platform probe mechanism with deployment-specific cadence and timeout.

## Queue alert signals and deployment policy

The worker queue monitor emits bounded structured snapshots for pending tasks, processing tasks, failed tasks in the last 24 hours, and oldest pending-task age. Optional threshold alerts are supported for pending count, oldest pending age, and failed-task count:

- `VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_PENDING_THRESHOLD`
- `VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_OLDEST_PENDING_AGE_SECONDS`
- `VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_FAILED_LAST_24H_THRESHOLD`
- `VIRGOSCORPIO_HUB_AI_QUEUE_ALERT_COOLDOWN_MS` (defaults to 300000 ms)

Each threshold is disabled when unset/blank. Configure only numeric thresholds explicitly approved for the target deployment. Values must be positive bounded integers; invalid values fail worker runtime configuration rather than silently applying an assumed policy. The evaluator emits redacted `alert_triggered` and `alert_recovered` structured events, with repeated active alerts limited by the configured cooldown. It does not send notifications or implement provider-specific routing.

Use the platform's approved log/OTel pipeline to route these events. The readiness command's non-zero exit should separately feed the platform's worker availability alert. Define owner-approved severity, sustained duration, routing, escalation, suppression, and delivery fallback before enabling these thresholds. Track policy approval in #552; do not infer alert thresholds from the example configuration.

## Provider attempt outcome telemetry

The worker emits `virgoscorpio_hub.ai_worker.provider_attempt` structured events around each handler invocation:

- `providerOutcome=started` records that the worker entered the provider handler.
- `providerOutcome=succeeded` records that the handler returned successfully; it does not prove the queue result was durably committed.
- `providerOutcome=unknown` records that the handler threw or was interrupted after invocation began. The provider may or may not have accepted or billed the request.

Events include the task identifier, bounded provider/model identifiers, attempt number, and a sanitized error code when available. They exclude prompts, task payloads, credentials, and provider response bodies. A start event without a corresponding terminal event can indicate process interruption; it is not proof of provider acceptance.

Treat unknown as an ambiguous billable outcome. Do not infer that retry or failover is safe from these events, and do not manually replay a task without checking provider usage and the approved duplicate-cost policy.

The worker now applies a conservative dispatch boundary:

- Transient failures before the provider handler is entered may use the bounded queue retry path; no provider request has been dispatched.
- Once the provider handler is entered, caught failures are terminal for automatic retry, regardless of HTTP 429/4xx/5xx, timeout, connection reset, malformed output, or other transient-looking error codes.
- A provider `Retry-After` response header is advisory for a later operator decision only. It never authorizes an automatic retry, replay, new task attempt, or provider failover after handler entry. Reconcile provider usage and task/result state first, then follow the approved duplicate-cost policy in #554 before any operator-directed replay; do not expose the header as a task retry hint.
- A provider handler success followed by result-persistence failure is also not retried automatically. Reconcile provider usage and task/result state before any manual replay.
- The database execution-start fence persists across lease expiry. A task whose lease expires after that fence is excluded from normal claims and moved to terminal failed with error code ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN; encrypted input is cleared. This avoids automatic re-dispatch after a worker crash at or after the fence.
- The ambiguous-lease reaper runs before normal claims and uses the same shared transaction advisory pause lock. It does not cancel live claims and does not bypass operator pause.
- Cancellation after the execution fence requests worker/provider abort but cannot prove the provider did not accept or bill the request. Treat executionStarted=true / abortRequested=true as an unknown provider outcome and reconcile usage before submitting a replacement task.

The execution-start fence is deliberately conservative: a crash after the fence but before the actual network request may also be classified as unknown. This favors avoiding duplicate provider charges over automatically retrying potentially unissued work. It does not establish exactly-once provider execution or a provider-side idempotency guarantee. Retention and access for telemetry remain subject to the deployment's approved log policy.

## Staging provider usage and billing reconciliation

Before any authorized external-provider staging exercise, follow the [AI provider staging usage and billing reconciliation runbook](AI-PROVIDER-STAGING-RECONCILIATION.md). It defines the controlled test window, provider-account export, read-only audit/usage/reservation queries, currency and estimate comparison, evidence retention, and stop conditions.

Do not treat provider-attempt events, ai_run_audit counters, or the reservation ledger as invoice evidence. A quarantined reservation retains its hold until authoritative, task-correlated evidence is reviewed and applied through the three-stage `npm run ai:usage-reconcile` workflow (`submit`, `approve`, `apply`). Migrations `0034`/`0035` provide the append-only decision, independent reviewer approval and one-time consumption boundaries. A dedicated executor LOGIN submits; a different reviewer-only LOGIN independently re-reads and hashes the same evidence; the original executor applies only that exact, unexpired approval. PostgreSQL binds approval to every manifest field and digest, records distinct actor/verifier database identities, and prevents reuse of a consumed proposal. Separate executor/reviewer roles and credentials must be DBA-provisioned; migrations create no roles or grants. The CLI never falls back to API/worker `DATABASE_URL` and does not parse provider exports or validate signatures, so human source review remains mandatory. Migration `0033` pins pricing snapshots and optional non-secret account scope for new reservations only; historical rows are not eligible for account-scoped late reconciliation. Unknown provider outcomes remain terminal and must not be replayed under the one-dispatch policy in #554.

## Data-processing policy evidence freshness

The API and worker validate `AI_DATA_PROCESSING_POLICY_JSON` at startup when configured. The policy may include `policy.maxEvidenceAgeDays` (1–3650) to expire provider source evidence after a deployment-approved number of UTC calendar days. The exact boundary remains valid; older entries fail startup before an API request or worker task dispatch.

This field is optional for version-1 backward compatibility. When omitted, the Hub checks date syntax and rejects future dates but does not apply an age cutoff. Do not assume a global freshness duration or copy a sample value into production without owner approval. This date check does not fetch documentation, monitor provider terms, or certify the actual processing/storage path; refresh the source evidence and deployment-owned policy when the provider terms change. See `docs/architecture/AI-DATA-PROCESSING-POLICY.md` and issue #647.

## Provider-neutral configuration and expansion

The provider-neutral adapter registry (contract v1), deployment-owned provider profiles, ordered task candidate routing, exact-origin custom endpoint policy, and expanded protocol conformance matrix are implemented in `packages/ai/src/provider-factory.js` and `packages/ai/src/provider-profiles.js` (PRs #559-#564). The dedicated worker constructs one service per configured profile and selects the first candidate that passes execution-time global/site provider policy, external-content consent, and classification checks. Selection and provider/model binding occur before dispatch inside the authorization fence. This is deterministic policy fallback, not health-based fallback.

Supported protocol adapters:

- Native protocols: OpenAI Responses, Anthropic Messages, and Google Gemini Interactions.
- Generic OpenAI-compatible Chat Completions: one adapter for conforming hosted gateways and self-hosted inference endpoints.
- Mock: deterministic test-only behavior.

The generic adapter gives broad provider/model coverage without duplicating nearly identical clients. Candidate hosted endpoints documented by their providers include:

| Provider/service | OpenAI-compatible base URL | Qualification note |
| --- | --- | --- |
| Groq | `https://api.groq.com/openai/v1` | Chat Completions; Responses API is separately documented as beta. |
| Together AI | `https://api.together.ai/v1` | Official OpenAI-client integration; regional endpoints may differ. |
| Fireworks AI | `https://api.fireworks.ai/inference/v1` | Official OpenAI-compatible integration; the Hub profile fixture pins a model and uses the declared `FIREWORKS_API_KEY` reference. See the AI Integration inventory for qualification limits. |
| DeepSeek | `https://api.deepseek.com` | Pin a current model ID; provider aliases and model availability change. |
| Mistral AI | `https://api.mistral.ai/openai/v1` | OpenAI-compatible endpoint is public preview; native API differs. |
| OpenRouter | `https://openrouter.ai/api/v1` | Chat Completions requests on the exact official origin disable public upstream-provider fallback with `provider.allow_fallbacks=false` for buffered and streaming requests. This is not an exactly-once or billing guarantee; review private endpoint and account-level routing separately. |
| DeepInfra | `https://api.deepinfra.com/v1/openai` | Chat Completions and Responses endpoints documented. |
| Hugging Face Inference Providers | `https://router.huggingface.co/v1` | Provider router; review upstream routing and retention. |
| MiniMax | `https://api.minimax.io/v1` | Chat Completions and Responses. U.S. Hosting uses the separate `https://api-us.minimax.io/v1` origin for M4 / M4-Highspeed and pay-as-you-go API keys only; use a profile with `requestOptions.includeResponseFormat=false` and `requestOptions.includeTemperature=false`. |
| Azure OpenAI | `https://{resource}.openai.azure.com/openai/v1` | Resource-specific origin; `model` is the deployment name; use profile `authMode: "api-key"` for API-key header authentication. |
| Amazon Bedrock Runtime | `https://bedrock-runtime.{region}.amazonaws.com/openai/v1` | Regional Chat Completions; API-key authentication supported. |
| Amazon Bedrock Mantle | `https://bedrock-mantle.{region}.api.aws/v1` | Compatibility endpoint; model-specific path prefix may vary. |
| vLLM | Deployment-owned, e.g. `http://127.0.0.1:8000/v1` | Self-hosted; qualify server version, model, and chat template. |
| Ollama | Deployment-owned, e.g. `http://127.0.0.1:11434/v1` | Local inference; verify the served model and compatibility surface. |

See `docs/AI-INTEGRATION.md#provider-endpoint-compatibility-matrix` for the Responses and Anthropic Messages endpoint lists, official provider documentation, and deployment qualification rules. These are protocol-entry examples, not a certified provider/model matrix. The conformance test uses mocked HTTP responses to verify URL composition, request shape, response extraction, Bearer and API-key header handling, and redirect rejection; it does not prove live vendor compatibility. Each endpoint/model pair must pass an authorized, deployment-specific qualification before use. Every external provider requires an explicit deployment-pinned model identifier; missing or malformed IDs fail startup rather than selecting a guessed default. Provider model catalogs change: do not commit guessed model IDs, scrape catalogs during runtime, or allow prompts/users to choose endpoints or models.

The generic adapter sends Chat Completions requests with `max_tokens`, a fixed temperature, and JSON-object response mode (or configured strict-schema mode). It offers an optional adapter-level Server-Sent Events iterator only when a compatible deployment profile explicitly sets `capabilities.streaming=true`; qualify exact endpoint/model SSE framing, `[DONE]`, cancellation, and size limits first. Unsupported tool-call output and provider-truncated completions fail closed. This does not change the worker/service buffered `generate()` path or expose partial results in the public API. When streaming and usage are both explicitly enabled, the adapter requests and emits a final normalized usage event when reported; it never estimates missing usage. Compatible profiles default to Bearer authentication; set `authMode: "api-key"` only for documented API-key-header endpoints. The adapter never accepts arbitrary header names or prefixes, and profile auth mode overrides the legacy `OPENAI_COMPATIBLE_AUTH_MODE` environment setting. Tools, image input, provider idempotency, and regional/retention guarantees remain unsupported. Registry capabilities intentionally remain conservative. A protocol-compatible endpoint may reject optional fields or implement them differently; only add capability support after contract changes, conformance coverage, and endpoint qualification. Usage metadata normalization is implemented for Chat Completions, Responses, Anthropic Messages, and Gemini Interactions, but remains disabled unless the deployment profile explicitly declares `capabilities.usage=true` after qualifying that endpoint/model. The Gemini Interactions normalizer reads the protocol's `total_input_tokens`, `total_output_tokens`, and `total_tokens` fields. Mock remains usage-unsupported.

Profiles are deployment-owned and contain explicit adapter, model, endpoint, optional secret-environment reference, optional compatible-adapter `authMode`, and optional capability declarations. `capabilities.streaming=true` is accepted for the OpenAI-compatible, OpenAI Responses, Anthropic Messages, and Gemini Interactions adapters, and remains disabled unless explicitly enabled after exact endpoint/model qualification. Each adapter consumes its own protocol's terminal event and text-delta shape; the shared SSE transport enforces strict UTF-8/JSON, event-stream content type, byte ceilings, timeout/cancellation, early-consumer cleanup, and redirect rejection. OpenAI Responses requires `response.completed`; Anthropic requires `message_stop`; Gemini requires `interaction.completed`; Chat Completions requires `[DONE]`. Tool/function-call output and unsupported non-text output fail closed; Gemini thought summaries/signatures are not exposed. Usage is emitted only when separately enabled and reported in the protocol's final event. These iterators are adapter-level only; worker and public API generation remain buffered until a separate consumer-facing streaming design is approved. Compatible profiles default to `bearer`; `api-key` requires a credential reference. `capabilities.usage=true` is an explicit per-profile opt-in available only for Chat Completions, Responses, Anthropic Messages, and Gemini Interactions adapters; omitted/false remains disabled, and a deployment must qualify usage reporting for the exact endpoint/model. Normalized token counts are best-effort audit metadata, not a billing ledger or quota input. Optional `cachedInputTokens`, `reasoningTokens`, and `toolUseTokens` breakdowns are emitted only when reported. Their accounting is protocol-specific: cached input is included in input tokens; Chat Completions/Responses reasoning is included in output tokens; Gemini thought/tool-use tokens are separate aggregate components and its total may include other categories. Never add breakdowns to a reported aggregate a second time. `AI_PROVIDER_ENDPOINT_ALLOWLIST` restricts custom non-loopback origins by exact origin. Credential-bearing remote endpoints require HTTPS; loopback HTTP remains available for local inference. The origin allowlist is not DNS/IP pinning or a complete SSRF defense: deployment egress policy must block metadata services and unintended private-network destinations. Provider error diagnostics use bounded categories (`http`, `rate_limited`, `timeout`, `cancelled`, `transport`, `policy`, `validation`, or `provider`) and include an HTTP status only when the adapter supplies its provider-response `status` field; application `statusCode` values are not misreported as provider HTTP responses. Diagnostics omit response bodies, arbitrary messages, URLs, headers, credentials, and raw exceptions, and never alter retry/failover policy.

The worker uses `AI_PROVIDER_PROFILES_JSON` and `AI_TASK_PROVIDER_ROUTES_JSON` together; if neither is set, legacy single-provider configuration remains supported, and if only one is set startup fails. Keep `AI_ALLOWED_PROVIDERS=mock` and `AI_ALLOW_EXTERNAL_CONTENT=false` as defaults. Store credentials in a secret manager, never in profile JSON or logs.

A policy-ineligible candidate may be skipped before dispatch. There is no runtime health probing. Once a provider handler is entered, the outcome may be ambiguous and automatic second dispatch/retry remains prohibited. Do not add post-dispatch failover until issue #554's owner-approved acceptance criteria, provider-side idempotency evidence, explicit spend limits, and durable outcome semantics are satisfied. Retention, legal-hold, deletion, and data-processing region approvals remain separate deployment gates.

## Consumer-facing streaming boundary

The provider adapters' `generateStream()` iterators are not a worker or public API contract. The proposed [AI Consumer-Facing Streaming Contract](../architecture/AI-CONSUMER-STREAMING-CONTRACT.md) keeps durable queue execution independent of browser connections: disconnecting a task submitter or status subscriber must not cancel an admitted job, and task cancellation remains governed by the persisted execution-start fence. Workers persist only complete validated results; never persist or publish provider deltas. Direct request streaming, if later implemented, must use a separate authenticated route, abort the provider on disconnect, and treat cancellation after dispatch as an unknown provider outcome with no automatic retry/fallback.

## AI provider ownership and escalation evidence

Before enabling external providers in a deployment, set `AI_PROVIDER_OPERATIONS_POLICY_JSON` and `AI_PROVIDER_OPERATIONS_POLICY_REQUIRED=true` in both API and worker environments. The same versioned document may contain separate `api` and `worker` entries. Each entry must pin the exact profile/provider/model/protocol/endpoint and current team slugs for service owner, on-call, cost owner and data owner; it must also link the alert route, runbook, incident response, rollback procedure, dashboard and a recent alert-delivery test. See [AI provider operations ownership](../architecture/AI-PROVIDER-OPERATIONS-OWNERSHIP.md) and the schema at `config/ai-provider-operations-policy.schema.json`.

The startup validator checks syntax, freshness and exact provider binding only. It does not resolve team slugs, verify rota coverage, test alert delivery, or prove that linked procedures are rehearsed. Retain live alert-delivery, incident and rollback rehearsal results in the release evidence archive. Do not treat a valid policy document as production approval.

## Remaining deployment acceptance

The reference unit, readiness probe, and optional structured queue alert evaluator do not provide target-specific process supervision approval, notification delivery qualification, provider fallback, backup/restore qualification, or load/soak evidence. Those remain separate #546 operational acceptance gates and must be configured and tested for the target deployment before production enablement.
