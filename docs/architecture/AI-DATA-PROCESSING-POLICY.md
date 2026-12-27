# AI data-processing and region policy

## Purpose and boundary

The API and durable worker can require a deployment-owned declaration of provider data-processing locations and terms before using an external provider. The policy binds to the exact provider profile, adapter, model, protocol and normalized endpoint base URL visible to the process.

This is a fail-closed configuration control, not an independent certification of a provider's legal terms, network path, data center, storage system or subprocessors. A declaration is only as reliable as the current provider documentation and deployment-owner verification behind it. The Hub does not infer a region from a hostname, provider brand, model name or protocol.

## Configuration

- `AI_DATA_PROCESSING_POLICY_JSON`: one shared version-1 JSON document for API and worker processes, with entries separated by `scope` (`api` or `worker`).
- `AI_DATA_PROCESSING_POLICY_REQUIRED`: when `true`, every external provider in the current process scope must have a matching entry. Mock-only processes remain usable without a policy.
- See [`config/ai-data-processing-policy.schema.json`](../../config/ai-data-processing-policy.schema.json) for the strict document shape.

Each policy declares deployment-wide:
- `allowedProcessingRegions`: exact region identifiers permitted to process request data.
- `allowedStorageRegions`: exact region identifiers permitted to retain request data.
- `maxRetentionDays`: maximum provider retention duration (zero means no retention).
- Optional `maxEvidenceAgeDays`: deployment-selected maximum age of scoped provider evidence; omission preserves version-1 behavior without age-based expiry.
- `allowTrainingUse`: whether provider use of submitted data for training is permitted.

Each external provider entry declares:
- Exact `scope`, `profileId`, provider adapter ID, model ID, protocol and full normalized `endpointBaseUrl`.
- Non-empty `processingRegions` and zero or more `storageRegions`.
- Explicit `retentionDays` and `trainingUse` boolean.
- HTTPS provider documentation `sourceUrl` and a `verifiedAt` date no later than today.

The parser rejects unknown fields, invalid or duplicate regions, duplicate/unused entries, missing external-provider entries, endpoint/provider/model/protocol drift, region allowlist violations, retention over the deployment maximum, disallowed training use, future verification dates, unsafe URLs and unbounded documents. When `maxEvidenceAgeDays` is set, entries older than that many UTC calendar days also fail startup; the exact boundary is accepted. If omitted, no age-based expiry is applied for backward compatibility. Remote endpoints must use HTTPS; plain HTTP is allowed only for loopback development endpoints.

## Runtime enforcement

- API startup validates the `api` scope against the effective default provider binding.
- Worker startup validates every external profile in the `worker` scope; legacy single-provider worker configuration binds as `worker-default`.
- If a policy document is supplied, all external providers in the current scope must match even when the required flag is false.
- If required is true and no policy is supplied for an external provider, startup fails before request or queue dispatch.
- Mock providers are excluded from external-provider entries.
- Full endpoint base URLs are available only through the internal `deploymentInfo()` method used by startup validation. Public provider status and health payloads do not expose endpoint URLs.

## Limits

- The Hub does not fetch source URLs, contact provider endpoints, discover data centers, inspect network routes, or verify legal terms automatically.
- Evidence age is only a deployment-selected freshness bound on the recorded verification date; it does not re-read the source URL or independently validate that underlying provider terms remain accurate.
- The policy does not configure provider region routing, guarantee data locality, alter retention at the provider, redact user content before sending, or replace tenant/site AI governance.
- Region identifiers are deployment-owned strings (for example, a documented provider region or the explicit `global` value); the Hub does not map provider-specific region names into a universal geography.
- A zero-retention declaration (`retentionDays: 0`) is within any non-negative deployment maximum. Positive retention requires at least one declared storage region and cannot exceed `maxRetentionDays`.
- If the provider's processing, storage, retention or training terms are unknown or not documented, do not invent values. Leave the policy absent in development or keep external traffic disabled; production deployments should set the required flag and fail closed until verified evidence exists.

## Validation and privacy

The runtime validator is authoritative and is covered by the JSON Schema and tests for exact binding, scope separation, missing/stale/duplicate entries, region allowlists, storage regions, retention, training use, endpoint URL safety and provenance dates. The endpoint base URL is kept out of public `providerInfo()`, API health responses, audit events and structured logs.

No database migration, dependency, provider call, spend, data transfer, package version bump, tag, release or production activation is introduced by the policy contract.
