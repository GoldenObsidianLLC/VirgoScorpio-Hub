# AI Provider Usage Reconciliation

**Status:** Provider-reported usage capture and site/day reconciliation implemented; telemetry is not billing or quota enforcement.
**Schema migration:** `0030_ai_provider_usage_reporting.sql`
**Related:** [AI integration guide](../AI-INTEGRATION.md), [consumer streaming contract](AI-CONSUMER-STREAMING-CONTRACT.md), roadmap issue #557.

## Purpose

Record the usage counters a provider actually reports, consistently across buffered API requests, consumer streaming requests, and durable worker executions. Keep those measurements separate from character-based estimates and from any future commercial billing or budget system.

## Data flow

1. A deployment profile explicitly opts into usage metadata for a supported adapter/protocol. Capabilities are never inferred from a model name or endpoint.
2. Provider adapters translate their protocol-specific response fields into normalized `inputTokens`, `outputTokens`, `totalTokens`, `cachedInputTokens`, `reasoningTokens`, and `toolUseTokens`.
3. The AI service validates each field as a non-negative safe integer. Unknown, malformed, absent, and unsafe values remain unknown; the service never calculates a missing total.
4. The service emits a provider/model/profile/protocol usage event before validating the returned task content. This preserves provider-reported usage when the provider completed but the result later fails local JSON or domain validation.
5. The API records one request audit row. The durable worker records one row for each task attempt.
6. The audit row and site/day aggregate update share one PostgreSQL transaction. A partial unique index on `(task_id, attempt)` makes durable-attempt insertion idempotent and prevents duplicate aggregate increments.

## Storage contract

### `ai_run_audit`

The additive fields record request/task correlation, attempt number, profile and protocol, provider outcome, whether usage was reported, and the six normalized provider-reported counters. `status` is the application execution outcome; `provider_outcome` distinguishes a confirmed provider success from an unknown provider outcome. For example, a provider can succeed while local result validation fails.

### `ai_usage_daily`

The additive counters aggregate provider-reported values by `site_id` and usage date. The API uses its admitted request date; a worker uses the durable task creation date. `usage_reported_calls` counts executions with at least one valid reported counter.

Per-execution missing values are stored as SQL NULL. The aggregate adds zero for an unknown field because an additive total cannot contain NULL; this does not mean the provider reported zero. Consult the per-execution audit and `usage_reported_calls` before interpreting an aggregate. Never derive `totalTokens` from input plus output.

## Privacy and safety

- Do not persist prompts, generated output, provider response bodies, raw usage objects, credentials, authorization headers, or provider error messages.
- Store only bounded provider/model/profile/protocol identifiers, safe request/task identifiers, normalized counters, latency, status, and a sanitized error code.
- Keep provider-reported counters separate from legacy estimated-token fields and input/output character accounting.
- No model pricing, currency conversion, cache discount, spend estimate, invoice reconciliation, token quota, or provider-specific billing guarantee is introduced.
- Usage telemetry does not change provider routing, retry policy, external-processing governance, data classification, or execution-start fencing.
- No post-dispatch retry, automatic provider fallback, or implicit model selection is introduced.

## Readiness and failure behavior

The API readiness check and AI worker startup verify the migration's required columns and task-attempt unique index. They fail closed when the schema is incomplete; apply the normal migration sequence before starting either process.

The API and worker preserve the primary AI task outcome if the separate audit write fails, while emitting a sanitized persistence-failure log. Durable worker telemetry is recorded after provider execution and is best-effort operational telemetry, not an atomic part of the provider request or task-result transaction. A process failure can therefore leave a missing usage row; the audit does not claim exactly-once provider execution or guaranteed complete reconciliation. The unique task/attempt key prevents duplicate rows when a telemetry write is repeated.

## Operational queries

Site/day rollup:

```sql
SELECT usage_date, requests, input_chars,
       reported_input_tokens, reported_output_tokens, reported_total_tokens,
       reported_cached_input_tokens, reported_reasoning_tokens,
       reported_tool_use_tokens, usage_reported_calls
FROM ai_usage_daily
WHERE site_id = $1
ORDER BY usage_date DESC;
```

Execution detail:

```sql
SELECT created_at, request_id, task_id, attempt, provider, model,
       profile_id, protocol, action, status, provider_outcome, usage_reported,
       reported_input_tokens, reported_output_tokens, reported_total_tokens,
       reported_cached_input_tokens, reported_reasoning_tokens,
       reported_tool_use_tokens, latency_ms, error_code
FROM ai_run_audit
WHERE site_id = $1
ORDER BY created_at DESC;
```

Use the per-execution records to distinguish missing measurements from reported zero values. Reconcile spend only against the provider's authoritative usage/billing records and the exact account, model, and billing period; these application counters alone are not financial evidence.

## Staging billing reconciliation procedure

The [AI provider staging usage and billing reconciliation runbook](../runbooks/AI-PROVIDER-STAGING-RECONCILIATION.md) describes how to compare per-execution audit rows, daily usage aggregates, deployment-priced estimates, budget reservations, and the exact provider account's authoritative usage/billing export. Keep each evidence source separate. In particular, ai_usage_cost_daily and estimated_cost_micros are pricing estimates, not provider invoice amounts; usage counters are not commercial billing evidence.

The Hub audit schema does not store a universal provider request ID, so exact request-level correlation depends on an identifier actually exposed by the provider and available in both evidence systems. If that crosswalk is unavailable, record the result as aggregate-only and do not use it to clear a specific task's ambiguous reservation.

Migration `0034_ai_provider_usage_evidence_audit.sql` adds a database-only SECURITY DEFINER function and append-only evidence decision table for eligible late usage. The function does not accept a monetary amount; it computes an estimate from the reservation-pinned rates and records prior/result status, evidence provenance, SHA-256 digest, and `session_user`. It requires exact task/attempt/site/profile/provider/model/protocol/operation/currency/account identity, a provider event or invoice-line reference, complete usage counters, and a billing period covering the reservation usage date. Inconclusive and conflicting evidence retains the hold. No operator CLI or production role grant exists yet; do not invoke the function directly from psql or ad hoc scripts. Actor and verifier are the same principal today, not dual approval. The one-dispatch and no-post-dispatch-replay policy remains unchanged.

## Remaining architecture work

- Add pre-dispatch provider configuration/health eligibility with bounded probes and explicit stale/unknown semantics. Health checks must not send billable prompts or leak secrets.
- Define an explicit, reviewable model catalog from deployment-supplied facts; do not scrape or guess model IDs, prices, context limits, or feature support.
- Add provider-operation-specific idempotency only when the provider's exact endpoint and retention semantics are documented and tested. Keep the default one-dispatch/unknown-outcome behavior.
- Expand conformance tests for usage semantics and response-body variants across supported provider protocols.
- Complete exact deployment proxy, provider/model, data-processing, observability, and operational qualification before enabling public streaming or durable external-provider execution.

## Operator evidence decision boundary (migration 0034)
