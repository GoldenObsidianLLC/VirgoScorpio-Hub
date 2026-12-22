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
- A provider handler success followed by result-persistence failure is also not retried automatically. Reconcile provider usage and task/result state before any manual replay.
- The database execution-start fence persists across lease expiry. A task whose lease expires after that fence is excluded from normal claims and moved to terminal failed with error code ERR_VIRGOSCORPIO_HUB_AI_PROVIDER_OUTCOME_UNKNOWN; encrypted input is cleared. This avoids automatic re-dispatch after a worker crash at or after the fence.
- The ambiguous-lease reaper runs before normal claims and uses the same shared transaction advisory pause lock. It does not cancel live claims and does not bypass operator pause.
- Cancellation after the execution fence requests worker/provider abort but cannot prove the provider did not accept or bill the request. Treat executionStarted=true / abortRequested=true as an unknown provider outcome and reconcile usage before submitting a replacement task.

The execution-start fence is deliberately conservative: a crash after the fence but before the actual network request may also be classified as unknown. This favors avoiding duplicate provider charges over automatically retrying potentially unissued work. It does not establish exactly-once provider execution or a provider-side idempotency guarantee. Retention and access for telemetry remain subject to the deployment's approved log policy.

## Provider-neutral configuration and expansion

The current worker selects one provider adapter and model at process startup. It does not yet provide an ordered multi-provider chain or per-task routing. The supported adapter surface is intentionally vendor-agnostic:

- Native adapters: OpenAI Responses, Anthropic Messages, and Google Gemini Interactions.
- Generic OpenAI-compatible Chat Completions: endpoints that pass the adapter's request/response conformance tests, including compatible local inference servers and gateways.
- Mock: deterministic test-only behavior.

Use exact deployment-approved model IDs and endpoint URLs. The generic compatibility label does not guarantee identical support for strict JSON Schema, streaming, tools, images, usage reporting, cancellation, idempotency, region controls, or retention. Treat these as adapter capabilities that must be explicitly verified. Do not select a model from prompt content, trust a provider's advertised feature set without tests, or assume that an OpenAI-compatible endpoint implements every optional field.

Keep AI_ALLOWED_PROVIDERS=mock and AI_ALLOW_EXTERNAL_CONTENT=false as defaults. A deployment must explicitly allowlist the adapter and approve external data processing before sending customer content. Store credentials in the secret manager, validate remote credentialed endpoints over HTTPS, and do not put secrets in model profiles or logs. The generic adapter currently represents one configured endpoint/model per worker; do not create an implicit fallback chain by rotating environment values during execution.

Provider/model registry, task-specific ordered routing, capability negotiation, and explicit multi-provider fallback are tracked in #557. Until that work is qualified, use a single explicitly configured provider/model per worker deployment and keep production worker gates off.

## Remaining deployment acceptance

The reference unit, readiness probe, and optional structured queue alert evaluator do not provide target-specific process supervision approval, notification delivery qualification, provider fallback, backup/restore qualification, or load/soak evidence. Those remain separate #546 operational acceptance gates and must be configured and tested for the target deployment before production enablement.
