# AI provider budget reservations

## Status and enablement

Provider monetary reservations are opt-in and disabled by default. Configure `AI_PROVIDER_BUDGET_JSON` to enable the gate for a process scope; set `AI_PROVIDER_BUDGET_REQUIRED=true` to make the document mandatory for every external provider in that scope. Apply migrations `0032_ai_provider_budget_reservations.sql` and `0033_ai_provider_budget_pricing_snapshot.sql` before enabling the feature.

A budgeted external profile must have all of the following:
- An exact deployment-owned pricing entry, with `maxAgeDays` no greater than 30.
- An exact model-catalog entry verified within 30 days, including documented `contextWindowTokens` and `maxOutputTokens`, plus the optional separate `budgetCapabilities: { boundedTextGeneration: true }` declaration that must match the provider adapter's fixed budget contract.
- Provider-reported usage enabled in both adapter capabilities and metadata capabilities.
- A deployment-owned budget entry matching exact scope, profile, provider, model, protocol, operation allowlist and currency.
- The configured `AI_MAX_OUTPUT_TOKENS` ceiling no greater than the model-catalog output limit.

Missing, stale, mismatched, unpriced, unsupported or unbounded profiles fail startup. Native providers without qualified usage reporting cannot be budget-enabled. Mock profiles do not require reservations.

## Version 1 budget document

The strict JSON Schema is [ai-provider-budget.schema.json](../../config/ai-provider-budget.schema.json). The root object contains `version: 1` and at most 128 entries. Each entry pins:
- `scope`: `api` or `worker` (`api` uses `api-default`);
- exact `profileId`, `provider`, `model`, `protocol` and a non-empty allowlist of exact task operations (`page_draft`, `content_assist`, `seo`, `translate`);
- ISO 4217 uppercase `currency`;
- positive integer decimal strings `maxCostPerTaskMicros` and `maxCostPerSiteDayMicros`.

Amounts are micro-units (one millionth of the currency unit), not floating-point values. Per-task limits cannot exceed per-site/day limits. Every profile sharing a currency, including API and worker scopes, must use the same site/day ceiling. Different currencies are partitioned and never converted.

## Defensible reservation bound

The Hub does not guess a tokenizer or infer token counts from input characters. Instead, it reserves the documented full model context as the maximum billable input-token bound, plus the configured `AI_MAX_OUTPUT_TOKENS` as the output-token bound. The model catalog must document both limits and the provider API must enforce its context and output limits. The full context window is reserved as input even when output may also count toward that window; this is deliberately conservative.

The maximum input rate is the greater of ordinary-input and cached-input rates, so cache discounts cannot under-reserve. Output uses the exact output rate. Each component is rounded up using integer arithmetic. The result must fit the per-task ceiling before a provider can be selected for dispatch. The bound covers the current text-only Hub task operations; tools, image/audio/video input, other modalities, unpriced fees and provider-specific surcharges are not supported by this reservation contract.

A model or pricing document older than 30 days is not eligible. The deployment must verify that the documented context and output limits apply to the exact pinned model and endpoint. Provider-side hidden processing must remain within the documented model context. If a provider does not enforce the declared limits, do not enable this feature for that profile.

## Reservation lifecycle

The database serializes reservations by site, the UTC calendar date at reservation transaction start, and currency. The date expression is independent of each connection's session time zone, so workers with different local time zones cannot split a site's daily ceiling:
1. Lock or create the daily aggregate row.
2. Reject a changed daily ceiling or a reservation that would exceed actual plus in-flight reserved cost.
3. Verify the exact task operation is allowlisted by the deployment budget entry.
4. Insert one reservation for the durable task's committed attempt and increment the reserved aggregate; the `(task_id, attempt)` key makes repeated reservation attempts idempotent.
5. A unique task-level constraint prevents a second provider dispatch on any later attempt. For worker tasks, reservation and the durable execution-start fence commit in the same PostgreSQL transaction; a pre-dispatch retry has no committed reservation because its transaction rolled back. A budget-denied candidate can be skipped only before that fence; the next policy-eligible candidate may be considered.
6. Hold the reservation while the provider call is in flight. A completed execution reconciles only from exact provider-reported usage and the matching pricing profile.
7. Reconciliation atomically removes the hold and adds actual estimated cost. Duplicate completion is idempotent.
8. Unknown outcomes, missing usage, identity/currency mismatch, or persistence failure retain the hold as reserved/quarantined. A later exact usage event may reconcile a quarantined reservation. Lease expiry after the execution fence and cancellation after that fence quarantine active worker reservations.
9. If provider-reported cost exceeds the reserved amount, record the full actual estimate and reservation overrun; separately flag per-task and site/day ceiling overruns. Do not discard actual cost or pretend the limit was respected. Future reservations are evaluated against the increased actual total, including any amount above the daily ceiling.

Daily ceilings are fixed for a site/day/currency once the first reservation creates the row. A configuration change during that day fails closed rather than silently changing the budget while other API/worker instances still use the previous value.

## What the ceiling does and does not guarantee

This is a hard pre-dispatch ceiling against the deployment's verified token-rate schedule and the documented/enforced token bounds. It is **not a guarantee that a provider invoice cannot exceed the configured amount**. Provider-side price changes before the next verification, taxes, credits, minimum charges, non-token fees, endpoint behavior changes, or inaccurate/omitted provider usage reporting can create invoice differences. These are explicit residual risks, not silently priced as zero. The full model context window is reserved as input to cover provider-side hidden prompt overhead; no unpriced modality or tool input is admitted.

When actual reported cost exceeds the reservation, the full amount is booked and a reservation-overrun warning is emitted. If actual cost exceeds the per-task ceiling, an error event records the per-task overrun; if actual plus in-flight reservations exceeds the site/day ceiling, an error event is emitted and subsequent reservations for that currency/site/day are denied. Unknown outcomes remain fully reserved/quarantined until reconciled; no automatic release or post-dispatch retry is permitted. Operators must investigate and reconcile ambiguous reservations using authoritative provider usage evidence before releasing any hold manually.

The existing character/request quotas and post-hoc `ai_usage_cost_daily` estimates remain separate controls. The latter are not a reservation ledger. No provider pricing is fetched, no live provider call is made for validation, and no FX conversion is performed.

## Operator reconciliation boundary

Successful executions reconcile automatically only when provider outcome, operation, profile/currency identity, complete provider-reported usage, and a valid matching pricing estimate are present. Missing usage, unknown outcomes, mismatched identity, or persistence problems leave the reservation quarantined; this is intentional fail-closed behavior.

Use the [AI provider staging usage and billing reconciliation runbook](../runbooks/AI-PROVIDER-STAGING-RECONCILIATION.md) to collect authoritative provider evidence and compare it with Hub audit and reservation records. A quarantined row must not be released by direct SQL, an ad hoc script, or an assumed zero-cost result. Candidate PR [#707](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/707) implements a three-stage, append-only late-evidence workflow: a dedicated executor LOGIN submits an exact manifest/artifact digest; a different reviewer-only LOGIN approves the same JSONB manifest and SHA-256; the original executor consumes that approval once. Migrations `0034`/`0035` verify exact reservation identity, distinct non-privileged role memberships, 30-minute approval expiry and one-time consumption before using reservation-pinned rates. DBA role provisioning, archive retention/access rehearsal and authorized staging proof remain deployment gates. Vendor export parsing/signature validation are not automated; the flow never authorizes replay.

Even a successfully reconciled reservation contains a deployment-priced estimate, not the provider invoice. Keep provider billing evidence, Hub estimated cost, reservation state, and any credits/fees/taxes as separate records. Reconciliation never authorizes task replay or cross-provider failover.

## Example

The values below are illustrative only; they are not provider pricing recommendations:

```json
{
  "version": 1,
  "entries": [
    {
      "scope": "worker",
      "profileId": "gateway-primary",
      "provider": "openai-compatible",
      "model": "deployment-pinned-model",
      "protocol": "chat-completions",
      "operations": ["content_assist", "seo"],
      "currency": "USD",
      "maxCostPerTaskMicros": "250000",
      "maxCostPerSiteDayMicros": "5000000"
    }
  ]
}
```

A matching fresh pricing entry and model-catalog entry with documented context/output limits are required; this document alone cannot enable reservations.


## Reservation-time pricing evidence

Migration `0033` pins the pricing catalog version, verification date, HTTPS source, and input/output/cached-input rates on every new reservation. These values are part of reservation idempotency: a repeated task/attempt must present the exact same snapshot or it is rejected as a conflict. The optional `provider_account_ref` is a deployment-owned, non-secret scope identifier (`AI_PROVIDER_ACCOUNT_REF` for a direct provider or `accountRef` on a worker profile). Do not place credentials or access tokens in this field. Reservations created before migration `0033` retain NULL snapshots and are not retroactively attributed. A reservation without a pinned provider account reference is not eligible for a future account-scoped late-evidence workflow; keep its hold until exact provenance can be established.
