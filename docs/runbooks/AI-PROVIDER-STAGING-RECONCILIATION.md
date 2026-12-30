# AI provider staging usage and billing reconciliation runbook

**Status:** Procedure template only. No authorized staging rehearsal or provider billing evidence is implied.
**Related gates:** [#554](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/554), [#557](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/557), [late-reconciliation tooling #704](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/704).

## Purpose and safety boundary

Use this procedure to reconcile a bounded, owner-approved staging exercise against the exact provider account's authoritative usage/billing records. It compares three distinct evidence layers:

1. **Execution telemetry:** what the Hub recorded for an API request or durable task attempt in `ai_run_audit` and `ai_usage_daily`.
2. **Hub price estimates and reservations:** what the deployment's verified pricing profile estimated, and what the optional reservation ledger held or reconciled in `ai_usage_cost_daily`, `ai_provider_budget_reservations`, and `ai_provider_budget_daily`.
3. **Provider financial evidence:** what the exact provider account reports as accepted usage, billable units, invoice line items, currency, credits, fees, taxes, and final charges for the same account and billing period.

These are not interchangeable. Provider-reported token counters are not an invoice. Hub estimated cost is not a provider charge. A reservation is a pre-dispatch safety hold, not actual spend. A missing record is unknown, not zero.

This runbook does not authorize production activation, post-dispatch retries, task replay, provider failover, direct database edits, or manual reservation release. Keep production worker/admission gates disabled. Use only an isolated staging site, staging credentials, non-sensitive synthetic content, and the exact deployment-approved endpoint/model/profile.

## Required ownership and evidence

Before the exercise, the authorized deployment owner must identify the service owner, on-call operator, cost owner, data owner, provider account/project owner, and approver. Their deployment-owned policy must pin the exact API/worker scope, profile ID, provider, model, protocol, endpoint, alert route, runbook, incident/rollback procedures, dashboard, and recent alert-delivery evidence. Require `AI_PROVIDER_OPERATIONS_POLICY_REQUIRED=true` in both relevant process scopes for the external-provider staging rehearsal.

The evidence pack must record:

- Exact candidate commit SHA and CI run references.
- Staging environment, site identifier, UTC exercise start/end, provider account/project and billing scope, region, endpoint, model, profile, protocol, task operation, and credential reference name (never the credential value).
- Approved per-task and per-site/day ceilings, currency, pricing/model evidence versions and verification dates, and the owner who approved the numbers.
- Provider export/report source, account scope, billing period, retrieval timestamp, provider event/request identifier where available, currency, usage dimensions, line-item amounts, credits/fees/taxes, and the export's secure evidence reference and SHA-256 digest.
- Redacted Hub query outputs, structured-log evidence, reconciliation summary, unexplained differences, quarantine/overrun dispositions, and reviewer sign-off.

Do not commit provider exports, invoice PDFs, raw payloads, prompts, user data, API keys, authorization headers, private dashboard URLs, or unrestricted log dumps to the repository. Store source evidence in the deployment's approved restricted evidence archive; commit only a redacted summary and non-sensitive content digest/reference.

## Preconditions

1. **Exact deployment identity.** Confirm that staging configuration pins the intended provider profile, adapter, model, protocol, endpoint base URL, authentication mode, and exact-origin allowlist. A provider name or compatible URL alone is not qualification.
2. **Governance.** Confirm external-provider allowlisting, consent, data-processing/retention approval, classification, egress policy, and the staging site's permitted operations. Do not use prompts containing customer, employee, or other personal data.
3. **Usage capture.** Enable provider-reported usage only for the exact profile/model/endpoint whose response fields have been qualified. Missing or malformed counters must remain unknown; never derive a total from input plus output.
4. **Pricing and model evidence.** Use deployment-owned pricing and model-catalog entries verified within the configured freshness policy (budget reservations require no more than 30 days). Confirm the exact model context/output limits and supported text-only bounds. Keep unsupported modalities, tools, and unpriced surcharges out of scope.
5. **Numeric budget.** If reservation protection is part of the rehearsal, apply migrations `0030`, `0031`, and `0032`, require the budget document in the relevant process scope, and configure positive per-task and per-site/day ceilings in an explicitly approved currency. Values in examples elsewhere in the repository are illustrative, not recommendations. Do not invent or copy a ceiling. The first reservation fixes the site's daily ceiling for that UTC date/currency; changing it mid-day fails closed.
6. **Dispatch policy.** Confirm the durable execution-start fence and one-dispatch/no-post-dispatch-retry policy are active. A timeout, reset, 429/5xx, cancellation after dispatch, worker interruption, or result-persistence failure is not proof of provider non-acceptance.
7. **Worker safety.** Confirm the staging worker control state, replica count, readiness, alert routes, and process supervisor. A worker pause prevents new claims after the claim lock is acquired; it does not cancel or drain already claimed provider work. Use the deployment supervisor's graceful-stop procedure when an actual process stop is required.

If any prerequisite is missing, do not start billable staging calls.

## Controlled staging exercise

1. Record the exact UTC start boundary and a unique exercise reference in the restricted evidence archive. Confirm no unrelated workload shares the staging provider account/project or billing window, or document how it will be excluded.
2. Start with the smallest owner-approved set of synthetic tasks needed to test the declared operation(s). Submit each task once. Record the Hub task/request identifier, attempt, profile, provider, model, protocol, operation, and timestamp from authorized application evidence.
3. Wait for each task to reach a terminal application state. Keep application result status distinct from `provider_outcome`: a locally invalid result can follow provider success; a timeout or interruption after dispatch may remain unknown.
4. Stop the exercise immediately if a post-dispatch outcome is unknown, usage is missing, a budget reservation is quarantined, an overrun is reported, an unexpected provider/model/endpoint appears, or a provider-side charge cannot be scoped confidently. Do not submit a replacement task or replay the ambiguous task.
5. Close the test window. Pause new worker claims through the audited worker control command if appropriate, then separately verify already claimed tasks have settled. A pause acknowledgement alone is not a drain guarantee. Use the approved process supervisor for graceful stop when needed.
6. Export provider usage/billing evidence for the exact provider account/project, endpoint/model, region, currency, and UTC window. Record the provider's reporting finality/delay policy. An empty or incomplete preliminary export does not prove no charge.

## Collect Hub-side evidence

Run these read-only queries using a least-privilege staging reporting role. Bind the site UUID and exact UTC/date boundaries as parameters. Do not use a superuser for routine evidence collection.

### Per-execution provider usage and priced estimate

```sql
SELECT created_at, request_id, task_id, attempt,
       provider, model, profile_id, protocol, action,
       status, provider_outcome, usage_reported,
       reported_input_tokens, reported_output_tokens, reported_total_tokens,
       reported_cached_input_tokens, reported_reasoning_tokens,
       reported_tool_use_tokens,
       estimated_cost_micros, cost_currency, pricing_profile_id,
       pricing_verified_at, pricing_source_url,
       latency_ms, error_code
FROM ai_run_audit
WHERE site_id = $1
  AND created_at >= $2::timestamptz
  AND created_at < $3::timestamptz
ORDER BY created_at, task_id, attempt;
```

Use this per-execution table as the primary Hub record. `status` is the application outcome; `provider_outcome` is the provider outcome classification. Token columns are nullable. A NULL is unknown, not zero. Cost fields are a deployment-priced estimate and retain the applied pricing profile/date/source/rates; they are not the provider invoice.

### Provider-reported token rollup

```sql
SELECT usage_date,
       reported_input_tokens, reported_output_tokens, reported_total_tokens,
       reported_cached_input_tokens, reported_reasoning_tokens,
       reported_tool_use_tokens, usage_reported_calls
FROM ai_usage_daily
WHERE site_id = $1
  AND usage_date >= $2::date
  AND usage_date <= $3::date
ORDER BY usage_date;
```

The rollup stores zero for an unknown per-execution field because additive aggregates cannot store NULL. Check `usage_reported_calls` and the per-execution audit before interpreting it. Never infer that a zero aggregate means the provider reported zero tokens.

### Hub cost estimates by currency and day

```sql
SELECT usage_date, currency, estimated_cost_micros, estimated_cost_calls
FROM ai_usage_cost_daily
WHERE site_id = $1
  AND usage_date >= $2::date
  AND usage_date <= $3::date
ORDER BY usage_date, currency;
```

This is a post-hoc estimate based on complete provider-reported input/output counts and the exact pricing profile. It is not a billing ledger and does not include provider-side adjustments unless they are represented by the applied pricing schedule.

### Durable task reservation and reconciliation detail

```sql
SELECT task_id, attempt, usage_date, profile_id, provider, model, protocol,
       operation, currency, reserved_cost_micros,
       max_cost_per_task_micros, max_cost_per_site_day_micros,
       status, actual_cost_micros, per_task_overrun,
       reconciled_at, created_at, updated_at
FROM ai_provider_budget_reservations
WHERE site_id = $1
  AND usage_date >= $2::date
  AND usage_date <= $3::date
ORDER BY usage_date, task_id, attempt;
```

```sql
SELECT usage_date, currency, daily_limit_micros,
       reserved_cost_micros, actual_cost_micros,
       overrun_cost_micros, updated_at
FROM ai_provider_budget_daily
WHERE site_id = $1
  AND usage_date >= $2::date
  AND usage_date <= $3::date
ORDER BY usage_date, currency;
```

A reconciled budget row records an estimated actual cost in micro-units using the configured pricing profile; it is not proof of the provider's invoiced amount. `reserved` and `quarantined` rows retain a hold. `overrun_cost_micros` is a reservation-estimate overrun, not automatically an invoice-dispute amount.

## Provider-side comparison

1. Confirm that the provider export belongs to the exact account/project, billing entity, endpoint/region, and model used by the staging profile. Filter to the same UTC window and remove unrelated workloads only using provider-supported dimensions.
2. Match individual events using a provider request/event identifier only when the provider exposes a reliable identifier that can be correlated to the Hub record. The current Hub audit schema does not persist a universal provider request ID. Do not invent a crosswalk from timestamp proximity alone.
3. If exact request-level correlation is unavailable, compare only at the narrowest provider-supported aggregate (account/project + model + endpoint/region + UTC interval). Mark the result **aggregate-only**; do not attribute charges to individual tasks or clear individual ambiguous reservations on that basis.
4. Compare reported input/output/total and cache/reasoning/tool-use dimensions according to the provider's documented accounting rules. Some breakdowns are subsets or separately classified components; do not add them twice or derive missing totals.
5. Compare Hub estimated cost with provider usage-based charges in the same currency and billing interval. Separately list credits, taxes, minimums, surcharges, non-token fees, rounding, and plan-level charges. Never perform an unapproved FX conversion.
6. Calculate and explain every count, token, and currency difference. Apply only a tolerance explicitly approved by the cost owner and supported by provider accounting documentation. This runbook supplies no default percentage or monetary tolerance.
7. Check that all Hub tasks/attempts in the exercise are represented, or explicitly list missing audit events, provider events without a Hub match, delayed records, unknown outcomes, and unrelated account activity.

## Unknown outcomes, quarantine, and overrun handling

- A provider handler `started` event without a terminal event, `provider_outcome='unknown'`, missing usage, persistence failure, or interrupted task after the execution-start fence is ambiguous. The provider may have accepted or billed the request.
- The runtime automatically reconciles a budget reservation only when the execution outcome, exact operation, profile/currency identity, complete usage, and a valid matching pricing estimate permit it. Otherwise the reservation remains `quarantined`; this is intentional fail-closed behavior.
- Do not delete, edit, or release a reservation with direct SQL or an ad hoc script. Use only the supported `npm run ai:usage-reconcile` operator CLI after the exact provider export has been reviewed and archived under the restricted evidence root. Migration 0034 supplies the append-only database decision boundary; a DBA must separately provision the named operator login with only schema USAGE and function EXECUTE. Do not grant table DML, superuser, BYPASSRLS, or API/worker role membership. See the operator CLI procedure below and [#704](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/704). Migration 0033 pins pricing snapshots for new reservations; historical rows and rows without a deployment-pinned provider account reference remain ineligible for account-scoped late reconciliation.
- When provider evidence is delayed, incomplete, aggregate-only, mismatched, or conflicting, retain the hold and keep the affected task terminal. Stop further billable tests until the cost owner resolves the evidence gap through an approved process.
- When an overrun is confirmed, preserve the actual estimate and overrun record, stop additional dispatches if the approved budget is exceeded, and obtain the cost owner's documented disposition. Never lower an amount to force a reconciliation pass.
- Reconciliation does not authorize replay. Any operator-directed replacement requires separate evidence of definitive non-acceptance for the exact provider operation and compliance with the owner-approved duplicate-cost policy in #554. Generic HTTP statuses, `Retry-After`, timeouts, resets, and absence from a preliminary export are insufficient.

## Acceptance and retained evidence

The staging rehearsal is complete only when all of the following are documented:

- Exact provider/account/project, endpoint/region, model/profile/protocol, operation, currency, UTC window, source evidence, and approved numeric budgets are pinned.
- Hub execution rows, structured provider-attempt/usage events, provider usage export, and provider billing lines have been compared. Any aggregate-only comparison is explicitly recorded as weaker than per-request matching.
- Every expected task/attempt is classified as provider-succeeded, provider-unknown, or confirmed not dispatched. No unknown outcome is represented as a successful zero-cost result.
- Every reservation is reconciled or remains explicitly quarantined with a named owner and blocked disposition; no manual hold release or SQL mutation is used.
- Provider-side financial totals, Hub usage counters, Hub price estimates, credits/fees/taxes, and explained deltas are retained separately.
- Per-task and per-site/day limits are numeric, approved, expressed in the configured currency/micro-units, and enforced before dispatch. Any overrun has a written owner disposition.
- Alert delivery, worker pause/graceful stop, incident escalation, rollback, and evidence-retention procedures have been rehearsed and signed off by the named service/on-call/cost/data owners.
- The exact tested commit SHA and evidence references/digests are linked from the release record.

Record the result as **PASS**, **PASS WITH EXPLAINED DIFFERENCES**, or **NO-GO** with rationale and owner sign-off. An unresolved unknown, unmatchable billing line, unapproved budget, absent owner, or unsupported quarantine reconciliation is **NO-GO** for external-provider production enablement.

## Rollback and stop conditions

If provider identity differs from the approved profile, the provider export cannot be scoped, usage is missing, a reservation is quarantined, an overrun is detected, or an alert/rollback control fails:

1. Stop submitting new staging tasks.
2. Use the audited worker pause control to block new claims, then verify current claims have settled; pause is not cancellation or a process stop.
3. If process shutdown is required, use the deployment supervisor's graceful-stop path.
4. Preserve provider exports and Hub evidence in the restricted archive; do not delete or mutate budget rows.
5. Keep external provider flags disabled after the exercise until the cost/data/service owners resolve the blockers and the release gate is reassessed.

## Related implementation contracts

- [Provider usage telemetry and operational SQL](../architecture/AI-PROVIDER-USAGE-RECONCILIATION.md)
- [Budget reservation and overrun semantics](../architecture/AI-PROVIDER-BUDGET-RESERVATIONS.md)
- [Operation idempotency/non-acceptance evidence](../architecture/AI-PROVIDER-OPERATION-SEMANTICS.md)
- [Deployment ownership evidence](../architecture/AI-PROVIDER-OPERATIONS-OWNERSHIP.md)
- [AI worker pause, readiness, and provider attempt telemetry](AI-WORKER-OPERATIONS.md)

## Applying eligible late evidence with independent approval (#704)

This workflow is available only after migrations 0034 and 0035 are applied and a DBA has provisioned two separate, non-privileged login principals. Migration 0035 adds an append-only proposal/approval/application-claim/consumption ledger and independent role-specific SECURITY DEFINER entry points; it creates no roles, logins, memberships, credentials or grants. It has three distinct stages: operator submission, independent reviewer approval, and original-operator application. Do not use an API, worker, migration-owner, superuser, or BYPASSRLS connection.

1. Obtain the authoritative provider usage export from the approved provider account/project and billing period. Record its source reference and UTC retrieval time. Inspect the export and verify the exact task/attempt crosswalk, provider account, provider event or invoice-line ID, profile/provider/model/protocol/operation/currency identity, and all three token counters. An aggregate-only match is never sufficient to clear an individual reservation.
2. Archive the original, unmodified export under a restricted evidence root. Apply deployment filesystem ACL, encryption-at-rest, backup, and retention policy. The CLI accepts a relative file path beneath this root, regular files only, and a maximum artifact size of 10 MiB; the exact-key manifest is limited to 64 KiB. Both inputs are read through a single opened descriptor in bounded chunks, and the CLI rechecks file identity, size, modification time, and change time. Final-component symlinks are rejected. Keep the evidence-root hierarchy operator-owned and non-writable by untrusted principals while the command runs; portable path checks do not eliminate every ancestor-directory replacement race on every platform.
3. Create a UTF-8 JSON manifest with exactly the documented fields below (no digest, cost, actor, or reviewer field is accepted):

```json
{
  "taskId": "22222222-2222-4222-8222-222222222222",
  "attempt": 1,
  "siteId": "11111111-1111-4111-8111-111111111111",
  "profileId": "budget-primary",
  "provider": "openai-compatible",
  "model": "budget-model",
  "protocol": "chat-completions",
  "operation": "content_assist",
  "currency": "USD",
  "providerAccountRef": "provider-account-test",
  "providerEventId": "provider-event-1",
  "invoiceLineId": null,
  "evidenceType": "provider_usage_export",
  "billingPeriodStart": "2026-12-01",
  "billingPeriodEnd": "2026-12-31",
  "evidenceSourceRef": "evidence://provider-usage-export-2026-12",
  "evidenceRetrievedAt": "2026-12-28T23:00:00.000Z",
  "evidenceFile": "account-1/provider-usage.csv",
  "inputTokens": 100,
  "outputTokens": 50,
  "cachedInputTokens": 20
}
```

Replace every example value with independently verified values from the target reservation and provider artifact. `providerEventId` or `invoiceLineId` (or both) is required. `evidenceSourceRef` is a source URL without credentials/query/fragment or a restricted archive reference; `evidenceFile` is the relative path of the original file under the evidence root. The CLI computes SHA-256 itself from the exact file bytes. It does not parse CSV/PDF, contact the provider, validate a vendor signature, or infer manifest values from the file. Human evidence review is mandatory and must be documented in the staging evidence package.

4. A DBA provisions these two NOLOGIN group roles only after reviewing the memberships and deployment policy. The operator login belongs only to the executor group; the reviewer login belongs only to the reviewer group. Both logins must be distinct, non-superuser, non-BYPASSRLS, non-CREATEROLE, non-CREATEDB accounts, and neither may belong to the API/worker roles. Do not grant table DML or direct EXECUTE on the inner reconciliation function.

```sql
CREATE ROLE ai_usage_reconciliation_executor NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE ai_usage_reconciliation_reviewer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO ai_usage_reconciliation_executor, ai_usage_reconciliation_reviewer;

GRANT EXECUTE ON FUNCTION public.submit_ai_provider_budget_usage_evidence(jsonb, text),
  public.apply_ai_provider_budget_usage_evidence_approval(uuid, uuid, integer)
  TO ai_usage_reconciliation_executor;

GRANT EXECUTE ON FUNCTION public.approve_ai_provider_budget_usage_evidence(uuid, jsonb, text)
  TO ai_usage_reconciliation_reviewer;

GRANT ai_usage_reconciliation_executor TO ai_usage_reconciliation_operator_login;
GRANT ai_usage_reconciliation_reviewer TO ai_usage_reconciliation_reviewer_login;
```

After provisioning the groups, LOGIN credentials, grants and memberships, run the read-only preflight from a DBA-approved connection after migrations 0034/0035 have been applied:

```powershell
psql "<DBA-approved PostgreSQL URL>" -X -v ON_ERROR_STOP=1 -f .\scripts\check-ai-provider-usage-reconciliation-roles.sql
```

The preflight fails closed for missing or elevated group roles, nested group membership, overlapping executor/reviewer LOGINs, unsafe LOGIN attributes, incorrect schema/function grants, PUBLIC EXECUTE, or direct privileges on budget/evidence tables. It prints the configured reconciliation LOGINs and their direct role memberships. Compare those memberships with the actual deployment API/worker principals and record that DBA check; arbitrary deployment-specific role names cannot be inferred by the script. The script is transactionally read-only and never provisions or changes a role, grant, password, membership or table.

Provision each LOGIN credential separately through the approved secret manager. The migrations intentionally create no role, login, password, membership, or EXECUTE grant. Review the full membership graph; do not grant a principal both group roles.

5. The original operator uses the dedicated executor login and restricted archive to submit the proposal. Set these values in the operator shell; the database URL must identify the named executor login:

```powershell
$env:VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_URL = '<dedicated executor PostgreSQL URL>'
$env:VIRGOSCORPIO_HUB_AI_USAGE_EVIDENCE_ROOT = 'D:\restricted\provider-evidence'
npm run ai:usage-reconcile -- submit --manifest .\evidence-manifest.json --confirm-task 22222222-2222-4222-8222-222222222222 --confirm-attempt 1
```

Record the returned `proposalId` in the restricted evidence package. The proposal stores the exact normalized manifest, source artifact SHA-256, task/attempt, and database `session_user`. Repeating submission creates a separate proposal; it does not apply or release a reservation.

6. A different person uses the separate reviewer LOGIN and independently inspects the same authoritative export and manifest. The reviewer CLI reopens the archived artifact, recomputes its SHA-256, and passes the complete manifest back to PostgreSQL. The reviewer database URL must identify the named reviewer login:

```powershell
$env:VIRGOSCORPIO_HUB_AI_USAGE_REVIEW_DATABASE_URL = '<separate reviewer PostgreSQL URL>'
$env:VIRGOSCORPIO_HUB_AI_USAGE_EVIDENCE_ROOT = 'D:\restricted\provider-evidence'
npm run ai:usage-reconcile -- approve --proposal <proposal-uuid> --manifest .\evidence-manifest.json --confirm-task 22222222-2222-4222-8222-222222222222 --confirm-attempt 1
```

PostgreSQL compares the reviewer's manifest JSONB and artifact digest with the immutable submitted proposal, rejects the submitter's own approval, requires reviewer-only group membership, and records `session_user` as the reviewer. Approval expires after 30 minutes, can be recorded only once per proposal, and cannot be changed or deleted. If it expires, submit a new proposal and obtain a new independent approval.

7. The original submitter returns with the executor LOGIN and consumes the approved proposal:

```powershell
$env:VIRGOSCORPIO_HUB_AI_USAGE_RECONCILIATION_DATABASE_URL = '<same dedicated executor PostgreSQL URL>'
npm run ai:usage-reconcile -- apply --proposal <proposal-uuid> --confirm-task 22222222-2222-4222-8222-222222222222 --confirm-attempt 1
```

The database requires the original submitter identity, exact task/attempt confirmation, a still-valid independent reviewer approval, and an unconsumed proposal. It sets the verified reviewer identity transaction-locally, calls the inner reconciliation function, and records the final decision and one-time consumption receipt in the same transaction. The append-only decision event records the submitter as `actor_id` and the reviewer as `verifier_id`. Concurrent or repeated apply calls return the stored decision and do not execute the reconciliation a second time.

The CLI never falls back to `DATABASE_URL`; it uses one connection and action-specific function EXECUTE checks. `submit` and `apply` require executor membership; `approve` requires reviewer membership. PostgreSQL also rejects elevated logins and principals belonging to both groups. No operator or reviewer can directly mutate reservation/evidence tables or execute the inner reconciliation function through the documented grants.

A `reconciled` or exact duplicate decision exits zero. `inconclusive`, `conflict`, and missing-reservation decisions exit non-zero; inconclusive/conflict decisions are still appended to the audit and retain/quarantine the hold. Preserve proposal, approval, decision output, and event ID with the restricted evidence package. The CLI cannot authorize task replay, retry, or failover. Independent approval is an evidence control, not production activation or a release approval.
