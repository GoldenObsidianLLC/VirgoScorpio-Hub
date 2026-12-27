# Consumer-Facing AI Streaming Contract

**Status:** Service boundary, opt-in API route, and browser consumer implemented; deployment feature flag remains off; reverse-proxy qualification pending
**Contract version:** 1
**Decision scope:** API consumers, AI service boundary, durable worker interaction
**Related:** AI adapter contract v1; provider streaming conformance in PRs #571 and #572; roadmap issue #557

## 1. Decision

Keep provider streaming internal until a consumer-facing contract and its conformance tests are implemented. The existing adapter `generateStream()` iterators are provider-protocol primitives, not a public response contract.

The public contract uses authenticated HTTP Server-Sent Events (SSE) over a request/response stream. The first implementation must not expose provider wire events, raw JSON fragments, tool-call arguments, reasoning/thought metadata, provider error messages, or unvalidated structured output.

**Validation is the publication boundary.** A delta is provisional display data only. A successful terminal event is the first point at which a result may be treated as authoritative. For the current four AI task types (`page_draft`, `content_assist`, `seo`, `translate`), provider output is JSON parsed and then task/domain validated. Until a task has a separately approved incremental-safe output representation, do not forward provider text deltas for it. The first API release may therefore stream lifecycle events and a single validated result rather than promising token-by-token content for existing structured tasks.

## 2. Goals and non-goals

### Goals

- Keep API and UI consumers independent of provider protocols and model vendors.
- Make event ordering, validation, cancellation, failure, and terminal states deterministic.
- Preserve the existing authorization, classification, provider allowlist, execution-start fence, and duplicate-cost safeguards.
- Bound memory, event size, duration, and downstream buffering.
- Keep usage and audit metadata provider-reported, normalized, optional, and non-billing.
- Preserve buffered APIs and durable queue semantics unless a caller explicitly selects a separately authorized streaming path.

### Non-goals

- WebSockets, bidirectional tool execution, resumable streams, or provider event passthrough.
- Streaming partial page-document JSON or allowing clients to parse provider JSON fragments.
- Saving, publishing, or approving output from a delta.
- Worker-to-browser attachment to a durable job's provider connection.
- Automatic retry, provider switching, or fallback after dispatch.
- A claim of exactly-once provider execution, guaranteed cancellation, or exact provider billing.

## 3. Layer boundaries

| Layer | Responsibility | Must not do |
| --- | --- | --- |
| Provider adapter | Parse provider-specific SSE and yield normalized `text_delta` / final `usage`; enforce protocol terminal event and transport bounds. | Define public event names, write task results, or decide tenant authorization. |
| AI service | Enforce input/provider/external-content policy; aggregate output; parse JSON; run task/domain validation; normalize safe usage; emit one terminal audit outcome. | Treat provider completion as application validation or expose raw provider errors. |
| API route | Authenticate, authorize site capability, validate request, choose an eligible profile, establish response headers, map service events to public SSE, propagate disconnect cancellation. | Bypass the execution-start fence or make a second provider dispatch after an ambiguous outcome. |
| Durable worker | Keep claim, execution-start, lease, completion, and failure state authoritative; persist only a fully validated result. | Couple a durable job to a browser connection or persist deltas as a completed result. |
| Client | Render provisional output distinctly, process monotonic events, discard partial output on failure, and use only the validated terminal result for save/preview workflows. | Treat a delta, disconnect, or provider event as success. |

## 4. Transport and request lifecycle

### Proposed HTTP shape

Use `POST /api/v1/ai/content-assist/stream` as the first direct-request streaming route. The path itself is the explicit streaming preference; the JSON body reuses the content-assist input fields (`text`, optional `operation` and `tone`) and accepts the existing `siteId` and `dataClassification` selectors. The route is authenticated and uses Fetch streaming. Do not change the existing buffered `POST /api/v1/ai/content-assist` route or the durable `POST /api/v1/ai/tasks` submission contract or its idempotency behavior.

Use Fetch streaming rather than browser `EventSource`: task input is a JSON POST body and the route requires existing session/bearer and CSRF protections. The client passes an `AbortSignal`; aborting the fetch closes the connection. The server must also observe request/response disconnect and abort its local provider signal.

Successful stream headers:

- `Content-Type: text/event-stream; charset=utf-8`
- `Cache-Control: no-store, no-transform`
- `X-Accel-Buffering: no` where supported by the deployment proxy
- No permissive CORS or cache behavior beyond the existing API policy.

Complete authentication, CSRF, site membership/capability checks, request parsing, task validation, deployment profile selection, and provider eligibility checks **before** committing streaming headers. A preflight failure uses the existing bounded JSON error response and HTTP status. Once SSE headers are committed, failures use a terminal SSE event; the server must not attempt to switch back to JSON.

Do not add heartbeat events unless a deployment proxy requires them. If required, send SSE comment heartbeats only; they are not contract events and do not advance the sequence number.

### Lifecycle

1. Request accepted and preflight authorized.
2. A single provider candidate is selected and authorized under the existing routing and policy rules; no provider request has yet been sent.
3. The stream begins and emits `stream.started`.
4. Dispatch the one selected provider request. For a future task explicitly qualified for provisional text, emit zero or more `output.delta` events. Current structured tasks emit no provider text deltas.
5. Collect the complete provider output and provider-reported usage, if available.
6. Parse and validate the complete result locally, including domain normalization where applicable.
7. Emit exactly one terminal event: `stream.completed`, `stream.failed`, or `stream.cancelled`.
8. Close the response and finalize one redacted audit outcome.

A stream has one terminal event at most. No events follow a terminal event. A clean TCP close without a terminal event is an incomplete/unknown client observation, never success.

## 5. Version 1 event envelope

Each SSE data payload is JSON with this common envelope:

```json
{
  "version": 1,
  "requestId": "server-generated request identifier",
  "sequence": 0,
  "type": "stream.started",
  "data": {}
}
```

SSE `event:` must match `type`. Sequence numbers are non-negative safe integers, start at zero, and increase by one for every contract event in a stream. The server is the sole sequence authority. Do not include provider request IDs, raw endpoints, credential references, prompts, or internal exception messages.

### Event types

| Type | Data | Semantics |
| --- | --- | --- |
| `stream.started` | `{ taskType, outputMode }` | Preflight passed and the consumer stream is established. `outputMode` is `validated-result` or `provisional-text`. Does not prove provider acceptance. |
| `output.delta` | `{ text, provisional: true }` | Optional, only for a task contract explicitly approved for incremental-safe text. Never authoritative or persistable. Not allowed for current structured JSON tasks. |
| `stream.completed` | `{ result, validation: { valid: true }, usage? }` | Exactly one complete, locally parsed and task/domain-validated result. Optional usage is normalized provider-reported metadata only. |
| `stream.failed` | `{ error: { code, category }, partialOutputDisposition: "discard" }` | Terminal failure after headers. Error code/category are bounded normalized values; category is one of `http`, `rate_limited`, `timeout`, `cancelled`, `transport`, `policy`, `validation`, or `provider`. No provider message or raw exception. |
| `stream.cancelled` | `{ reason, providerOutcome }` | Terminal cancellation when the connection remains writable. `reason` is a bounded server-defined value such as `client_abort`, `client_disconnect`, `server_shutdown`, or `timeout`. `providerOutcome` is `not_dispatched` or `unknown`; cancellation after dispatch cannot prove provider non-acceptance. |

Example terminal success:

```text
event: stream.completed
data: {"version":1,"requestId":"...","sequence":2,"type":"stream.completed","data":{"result":{"text":"..."},"validation":{"valid":true}}}

```

For `validated-result`, sequence 1 may be the terminal event; no empty delta is required. For `provisional-text`, all deltas are provisional and the final `result` is still required. The client must replace its provisional buffer with the terminal result after success.

## 6. Validation and partial-output policy

- The adapter's protocol completion event only establishes provider-protocol completion. It does not establish valid JSON, schema conformance, domain invariants, authorization, or safe persistence.
- Structured task output is accumulated server-side, subject to the existing output character ceiling, then parsed and validated exactly once before `stream.completed`.
- Never emit raw structured JSON fragments to the public client. A future plain-text task may opt into `provisional-text` only after its task contract defines incremental safety, content limits, final validation, and UI discard behavior.
- A provisional delta must carry `provisional: true`; clients must render it as an uncommitted preview. It cannot be used as an API result, saved, published, indexed, or fed into another privileged workflow.
- On provider error, malformed/truncated stream, output-limit breach, parse failure, schema failure, domain failure, timeout, or cancellation, emit no successful result. If provisional deltas were sent, terminate with failure/cancellation and `partialOutputDisposition: "discard"`. The client must clear or visibly mark the provisional buffer as unusable.
- Never silently switch to buffered generation after streaming has started. Do not replay the same prompt to another provider because the client saw no delta or because the stream failed.

## 7. Cancellation, disconnect, and durable work

### Direct request stream

- Client abort or connection close aborts the service's local `AbortController`; the service passes its signal through the provider iterator and calls iterator cleanup/return in a `finally` path.
- Stop reading provider bytes and release transport resources promptly. Do not keep a disconnected response writer or unbounded queue alive.
- Before the provider request is sent, cancellation is `not_dispatched`. After request dispatch begins, cancellation is `unknown`: the provider may have accepted, processed, or billed the request.
- A disconnected client cannot be guaranteed to receive `stream.cancelled`; the server still records the terminal audit outcome. Do not treat socket close as evidence that the provider did not run.
- No automatic retry or fallback after the dispatch fence, including after cancellation, timeout, connection reset, provider 5xx, malformed output, or missing terminal event.

### Durable queued task

The current `POST /api/v1/ai/tasks` endpoint returns a durable task admission/replay response, and worker execution is independent of any HTTP request. A browser disconnect must not cancel an admitted durable job. The existing explicit task-cancel endpoint and database execution fence remain authoritative.

Do not attach an SSE subscriber directly to the worker's provider iterator. If task-status streaming is later needed, implement it as a separate authorized subscription to persisted task-state transitions (queued/running/succeeded/failed/cancelled/blocked). It must not expose provider deltas or alter job cancellation semantics. A future explicit job-cancel request must retain current `executionStarted` / `abortRequested` and unknown-outcome behavior.

## 8. Backpressure and resource limits

- Prefer a pull-driven async iterator / response writer. Await downstream writes and pause provider iteration when the consumer is slow.
- If the HTTP framework requires an intermediate queue, it must be bounded by both event count and bytes. On overflow, abort the provider and fail the stream; never silently drop or reorder text deltas.
- Reuse provider transport timeout, response-byte, and output-character ceilings. The first route defaults to a 60-second provider duration, 10-second maximum downstream drain wait per write, 160 KiB maximum event, 192 KiB total event bytes, 64 KiB request body, 4 concurrent streams globally, 2 per site, 1 per principal, and 5 requests per actor/site per 60-second fixed window. Development uses bounded process-local buckets; production requires a Redis-backed distributed actor/site request-rate limiter and distributed concurrency quota. Both share VIRGOSCORPIO_HUB_AI_STREAM_REDIS_URL and fail closed on Redis unavailability; the request budget is atomic across API replicas.
- The response writer is pull/backpressure aware, waits for `drain`, and rejects event/total byte overflow. No heartbeat is emitted; proxy idle-timeout qualification remains a deployment gate.
- Do not buffer the entire provider output twice. Keep one bounded aggregate for validation and only the minimal bounded transport/write buffer.
- Disable intermediary response buffering/compression for SSE where required, and verify behavior through the actual reverse proxy/load balancer.
- Enforce request rate limits and per-actor/site concurrency before dispatch. A disconnected stream must release its slot in a `finally` path.

## 9. Usage, audit, and observability

- Usage is optional and emitted only when both the selected profile's streaming and usage capabilities are enabled and the adapter reports a valid final usage object.
- Include normalized `inputTokens`, `outputTokens`, `totalTokens`, and supported subcategories only when provider-reported. Missing values remain unknown; do not estimate, reconstruct, price, or bill from token counts.
- Put usage only in `stream.completed` after validation. If cancellation/failure prevents final usage, record it as unavailable; never invent a final usage event.
- Emit one terminal audit record per request with request/actor/task identifiers allowed by the existing audit policy, provider/profile/model identifiers, elapsed time, input/output character counts, terminal outcome, normalized error category/code, and optional reported usage. Record whether dispatch was entered so an unknown provider outcome is distinguishable from a pre-dispatch rejection.
- Never log prompt text, response text, provisional deltas, credentials, headers, raw provider bodies, arbitrary error messages, or full endpoint URLs.
- Client disconnect after dispatch is not proof of zero provider cost. Reconcile provider-side usage before manual replay. Normalized token counts are operational metadata, not a billing ledger.

## 10. Routing and fallback

- Apply global/site provider allowlists, external-content consent, data classification, endpoint allowlist, region/retention approval, task capability requirements, and budget eligibility before dispatch.
- Provider profile and model are server/deployment selected; client request fields cannot select an endpoint, model, provider, region, or capability.
- A stream binds to one selected provider/model. Do not change providers mid-stream or append a second provider's output to the same response.
- A pre-dispatch ineligible candidate may be skipped according to existing ordered route policy. After provider dispatch begins, outcome is ambiguous unless a future provider-specific contract proves definitive non-acceptance and an approved duplicate-cost budget permits another attempt. Version 1 does not implement that exception.
- If the selected provider lacks the required streaming capability, return a preflight capability error or use a separately requested buffered endpoint. Do not silently downgrade an explicitly requested stream.

## 11. Client behavior

Clients must:

1. Validate response status and `Content-Type` before reading the body.
2. Parse SSE framing incrementally; do not assume one network chunk equals one event.
3. Validate envelope version, request ID, event type, and strictly increasing sequence.
4. Treat `output.delta` as provisional and clear it on failure/cancellation.
5. Treat only `stream.completed` with `validation.valid === true` as a usable result.
6. Stop reading on a terminal event and cancel/release the reader.
7. Treat EOF without a terminal event as incomplete; do not retry automatically.
8. Keep existing human-review requirements. A validated AI result remains a proposal, not saved or published content.

## 12. Required conformance and rollout gates

Before enabling any public streaming route, add tests for:

- Authorization, CSRF, site membership, task validation, profile selection, and capability rejection before headers.
- Exact event envelope, version, sequence, framing, UTF-8 chunk boundaries, multi-event chunks, and terminal-event uniqueness.
- Structured JSON withholding until full parse/schema/domain validation; malformed and invalid results never emit `stream.completed`.
- Provisional text discard on provider failure, truncation, timeout, cancellation, client disconnect, and output-limit breach.
- Backpressure, bounded queues, slow readers, write errors, iterator cleanup, and concurrent-stream limits.
- Usage enabled/disabled, missing/invalid final usage, and audit finalization exactly once.
- No provider retry/fallback after dispatch, including cancellation and ambiguous outcomes.
- Durable queue isolation: disconnect does not cancel a queued task; explicit cancellation still obeys the execution-start fence.
- Reverse-proxy buffering, compression, idle timeout, and disconnect propagation in integration tests.

Roll out behind an off-by-default API feature flag plus the existing per-profile `capabilities.streaming=true` gate. Keep the existing buffered endpoints unchanged. Enable only after endpoint/model qualification, security review, observability, resource budgets, and deployment-specific proxy tests. Rollback disables new stream admission; it must not change already admitted durable task state or trigger retries.

## 13. Implementation sequence

1. **Complete:** Add a provider-neutral service stream method for `content_assist`, aggregate provider deltas under existing limits, and validate the final structured result before returning success.
2. **Complete:** Add a versioned SSE encoder/writer with monotonic sequence, bounded backpressure, cancellation propagation, and terminal-event enforcement.
3. **Implemented behind an off-by-default flag:** Add the authenticated `POST /api/v1/ai/content-assist/stream` route with request, auth, CSRF, site capability, provider capability, site policy, rate, and quota preflight before SSE headers. Keep durable task submission/status/cancellation routes unchanged.
4. **Implemented:** Add a browser/client parser and Studio UI for validated-result state handling. The Fetch-SSE consumer validates UTF-8 framing, version, request ID, event name, monotonic sequence, and the validated terminal result; it supports cancellation and requires explicit human application to the local draft.
5. **Partially complete:** Add integration tests through the real API server. Reverse-proxy/load-balancer qualification and exact provider/model profile qualification remain rollout gates.
6. Consider durable task-status subscriptions only as a separate persisted-state stream, never as a provider token stream.

## 14. Implementation decisions and progress

The first service-layer increment implements the internal aggregation boundary for **`content_assist`**. This is the smallest existing structured task result (the `TEXT_RESULT_SCHEMA` contract plus a bounded 30,000-character domain check) and does not require inventing an incremental-safe text format. Provider `text_delta` events remain private to the service; the caller receives only the complete validated result and separately opted-in normalized provider usage. No other task type is eligible yet.

The provider-neutral service method requires both the selected provider's explicit `capabilities.streaming === true` declaration and a callable stream iterator. It reuses global provider allowlisting, external-content consent, input/output ceilings, JSON parsing, task validation, cancellation, and redacted audit behavior. Once iterator consumption begins, audit records mark dispatch as entered; errors and cancellation are terminal and never trigger a buffered replay or provider fallback.

The API route and event writer are implemented behind `VIRGOSCORPIO_HUB_AI_STREAMING_ENABLED`, which defaults off. The first route emits only `stream.started` and one validated `stream.completed`, or a normalized failure/cancellation terminal event; it does not emit provider deltas. The Studio client parses the versioned SSE contract, rejects incomplete or malformed streams, and exposes only validated suggestions for explicit human application. Production startup now provisions Redis-backed distributed concurrency and actor/site request-rate adapters when streaming is explicitly enabled; both fail closed if the Redis URL or service is unavailable. Reverse-proxy and exact provider/model qualification remain outstanding; public streaming remains unavailable while the feature flag is off.

## 15. Remaining rollout gates

- Browser consumer unit coverage is implemented for arbitrary UTF-8/CRLF chunk boundaries, envelope/version/request/sequence validation, terminal failures, and incomplete streams. Studio Playwright coverage now exercises the validated-result UI flow, explicit application, and failed-stream discard using an authenticated-session fixture and a stubbed SSE transport. A route-level session test separately proves same-origin CSRF rejection occurs before provider dispatch and acceptance succeeds with the valid token. These are deterministic contract tests, not a live identity-provider or reverse-proxy qualification.
- A disposable, hardened Nginx reference proxy and CI qualification harness exercise response flush before completion, streamed request-body forwarding, disabled compression, a 2.5-second idle interval within the configured read timeout, and downstream-disconnect propagation. CI records the Nginx image digest and config SHA-256. This is reference-fixture evidence, not certification of any production proxy.
- Qualify the exact production reverse proxy/load balancer/CDN/ingress configuration for buffering, compression, idle timeout, response flushing, and disconnect propagation. Add heartbeat comments only if required by that measured deployment behavior.
- Confirm the production Redis URL is configured and reachable, and that its site/principal/global concurrency limits plus actor/site fixed-window request budget match the documented bounded configuration; custom production hosts must inject equivalent shared concurrency and request-rate limiters.
- Verify the Redis-backed actor/site fixed-window request budget across all API replicas, including Redis outage behavior and Retry-After semantics. Configure any additional IP/network-edge ingress limits in the deployed reverse proxy; those remain a separate deployment-specific control.
- Complete the deployment-specific audit retention and actor/site identifier review, plus security and observability review.
- Keep incremental text deltas disabled until a separate task-specific safe-output contract and client discard behavior are approved.

The route is not enabled merely because it is implemented. Keep the feature flag off until all rollout gates pass.
