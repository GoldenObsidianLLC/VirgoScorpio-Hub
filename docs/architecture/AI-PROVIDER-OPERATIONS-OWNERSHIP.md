# AI provider operations ownership and production evidence

The API and durable worker can optionally load a deployment-owned operations policy through `AI_PROVIDER_OPERATIONS_POLICY_JSON`. Set `AI_PROVIDER_OPERATIONS_POLICY_REQUIRED=true` to require a fresh exact entry for every external provider in the process scope. The default is optional; a supplied document is always validated strictly. See [ai-provider-operations-policy.schema.json](../../config/ai-provider-operations-policy.schema.json).

## Version 1 contract

The document has `version: 1`, a global `maxAgeDays` freshness window (1–365), and at most 128 entries. Each entry binds to the exact scope, profile ID, provider, model, protocol and endpoint base URL, then declares:

- `serviceOwnerTeam`: accountable service-owning team identifier.
- `onCallTeam`: operational escalation/on-call team identifier.
- `costOwnerTeam`: team accountable for reviewing provider usage and cost reconciliation.
- `dataOwnerTeam`: team accountable for provider data-processing/retention decisions.
- `alertRoute`: deployment-owned alert route identifier.
- HTTPS evidence URLs for the AI runbook, incident response procedure, rollback procedure, monitoring dashboard and a recent alert-delivery test.
- `verifiedAt`: date on which the ownership and evidence bindings were reviewed.

Team and alert-route values are stable lowercase slugs, not personal names, email addresses or credentials. API entries use the fixed profile ID `api-default`; worker entries use each configured profile ID or `worker-default` for legacy single-provider worker mode. A shared JSON document may contain both API and worker entries.

The policy fails startup in required mode if any external provider is missing, stale, unused, or mismatched to the current deployment identity. Mock-only deployments need no entry. All URLs must be HTTPS and must not contain credentials, query strings or fragments.

## What the gate proves — and does not prove

This is a deployment-owned evidence and accountability declaration. It does not resolve team slugs against an identity provider, verify that an on-call rota is staffed, fetch or test dashboard links, deliver a live page, inspect provider behavior, or certify incident/rollback procedures. The referenced alert-delivery evidence must be produced by a separate deployment test and retained by the operations team. Release gate `operations-release-approval` and `observability-production` still require actual production monitoring, notification delivery, restore/recovery and operational approval evidence.

The policy does not enable a provider, alter routing, activate streaming, grant production approval, or change retry/failover semantics. It is one required declaration that can be enforced before external-provider startup; production rollout remains blocked by any other missing evidence gate.

## Example entry shape

Use the schema and copy actual deployment values from the team's source of truth. Do not commit real team assignments, private dashboard URLs, incident links, or environment-specific configuration to the repository. There are deliberately no example owner names or alert-route values in this document.
