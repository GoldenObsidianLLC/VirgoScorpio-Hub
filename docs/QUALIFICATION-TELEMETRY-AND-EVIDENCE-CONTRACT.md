# Qualification Stop-Condition, OTLP and Immutable Evidence Contract

**Scope:** Issue [#24](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/24), coordinated with [#462](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/462)  
**Status:** Proposed implementation contract; not a staging approval, measured SLO, or production certification  
**Compatibility:** Package `0.6.2`; no SemVer, schema, dependency, or deployment change is implied

## 1. Authority and design boundaries

This contract composes existing repository controls rather than creating a second observability or release-evidence system:

- `npm run observability:deployment:validate` remains the structural validator for an explicitly completed deployment manifest. It does not provision a collector, query a backend, or prove deployment behavior.
- Existing OTLP/HTTP trace and log transport and the deployment manifest remain authoritative for transport, identity, security, governance, owners, delivery and retention declarations. Metrics export and run-scoped correlation must be verified before they are relied on.
- Existing source-bound CI/release-readiness evidence and the repository's post-producer finalization rule (ADR-022) remain the evidence-finalization pattern. Do not introduce a parallel release-readiness format.
- The load runner's global scheduler, bounded histogram and descriptor-safe evidence writer are shared implementation primitives. Stop control, target telemetry and immutable storage are explicit additional stages, not implied capabilities of the current single-path runner.

The contract is vendor-neutral. It does not select a cloud provider, region, OTLP backend, object store, collector deployment mode, CIDR, instance type, or retention period. Any concrete selection belongs in the approved deployment evidence manifest and owner-reviewed environment contract.

## 2. Run identity and source binding

Every qualification run must have:
- A cryptographically strong, unique `qualification.run_id` generated before workload dispatch.
- The exact full 40-character Git commit SHA under `git.commit.sha`.
- `service.name`, package `service.version` (currently `0.6.2`), and `deployment.environment=staging`.
- A UTC start/end interval, scenario/configuration digest, deterministic seed where applicable, and approved target label.
- A run record binding the approved target origin privately to the run. Do not place credentials, origin secrets, tokens, customer content or raw request bodies in telemetry or public artifacts.

Set these as OpenTelemetry resource attributes where applicable so traces, metrics and logs can be joined consistently. A trace-only span attribute is insufficient for resource-level metric/log correlation. Reject missing, malformed or conflicting run/source identity; never infer a source SHA from a branch name or mutable tag.

## 3. Vendor-neutral OTLP transport

Use the repository's existing OTLP/HTTP deployment contract unless a reviewed transport change is separately approved. The logical collector may be a local sidecar, host service or node agent; it must be reachable from the instrumented process through an explicitly defined network namespace and authenticated private path.

- Do not assume `127.0.0.1` inside a container reaches a host or sibling sidecar. Loopback is valid only when the collector shares the caller's network namespace.
- Use TLS 1.2+, authenticated receiver identity, private ingress, restricted ingress sources and controlled egress for remote hops. A same-host local hop still needs an explicit trust and isolation boundary.
- Configure OTLP/HTTP trace, metric and log pipelines. The current deployment manifest describes trace and log endpoints; metrics export, endpoint validation and query-backend correlation must be added and tested before claiming full three-signal coverage.
- Never make the load generator a substitute source for server-side CPU, memory, database pool, graph, outbox or disk measurements.
- If the collector/export path becomes unavailable, late, incomplete, or cannot prove the requested run/SHA dimensions, the run is `OBSERVATION_INCOMPLETE`. Do not fall back to client-side approximations or mark the run passed.

The approved backend, region/data-residency boundary, authentication mode, access controls, secret references, retention, deletion, legal-hold behavior and owners must be recorded using the existing observability deployment manifest and independently reviewed.

## 4. Stop-condition contract

The following values are **proposed candidate thresholds**, not measured capacity targets or yet-approved SLOs. Before a live run, record the final values, evaluation window, minimum sample count, source metric, alert owner and stop action in the run approval record.

| Signal | Candidate trigger | Required semantics |
| --- | --- | --- |
| HTTP 5xx + transport failures | More than 0.5% in any rolling 30-second window | Count dispatched requests; exclude explicitly expected health/control traffic; require an approved minimum sample count. Do not count ordinary business 4xx as 5xx, but authentication/authorization failures in the test workload are separately fatal. |
| Authenticated checkout/idempotency paths | Any unexpected error or invariant violation | Zero tolerance for unexpected auth failure, duplicate side effect, idempotency mismatch or un-reconciled ambiguous outcome. Expected validation responses must be enumerated in the scenario contract. |
| Server-side p99 latency | Above 1,500 ms for two consecutive 30-second intervals | Use target-side histogram/summary data with adequate bucket resolution and a minimum sample count. Do not infer target p99 from runner-only latency. |
| PostgreSQL outbox to graph projection lag | Above 10,000 ms | Measure age from authoritative outbox creation/commit to successful consumer projection, by consumer group; use server timestamps/monotonic age and account for clock skew. |
| OOM, process/container health | Any OOM kill, unexpected restart, or failed required health check | Immediate stop; preserve the first observed reason and target-side evidence. |
| Connection-pool saturation | Above 90% for more than 15 seconds | Define numerator/denominator and include pool waiters/acquire time; distinguish API and worker pools. |
| Host CPU | Above 90% | Require a documented consecutive observation window and target-side CPU source before execution. |
| Critical-volume free disk | Below 15% on PostgreSQL WAL or Memgraph snapshot volume | Immediate stop when verified by target-side storage telemetry; volume identity and measurement source must be declared. |

### Fail-closed state machine

- `RUNNING`: dispatch permitted while all mandatory telemetry is fresh and all stop conditions remain below approved limits.
- `ABORTED_STOP_CONDITION`: a confirmed target SLO/resource threshold or workload invariant breach. Stop scheduling immediately, cancel in-flight reads, and use a bounded shutdown grace period.
- `ABORTED_TELEMETRY_UNAVAILABLE`: the collector/export/query path is unreachable, stale, malformed, incomplete, or cannot prove exact run/source correlation. Stop dispatch immediately. This is a telemetry/control-plane failure, not evidence that the target workload itself breached an SLO.
- `ABORTED_OPERATOR`: an operator or external safety controller requests termination.
- `COMPLETED_OBSERVATION_ONLY`: planned workload completed and telemetry/evidence is complete, but no capacity certification is implied.

The run state and evidence disposition are separate fields. `ABORTED_TELEMETRY_UNAVAILABLE` must produce evidence status `OBSERVATION_INCOMPLETE` (and a non-zero runner exit); it must never be reported as a workload threshold breach or a pass. `ABORTED_STOP_CONDITION` records the confirmed target/workload breach and also produces a non-passing evidence disposition. A stop must be monotonic: later healthy samples cannot erase an earlier abort. Do not automatically restart, retry the whole workload, replay a mutation, or convert an aborted/incomplete run into a pass. Preserve the stop reason, first-trigger timestamp, interval, observed value, threshold and source reference. Bound cancellation and report finalization; if evidence cannot be finalized, report that separately without masking the abort.

The current runner only measures a fixed GET path and does not yet implement this state machine. Do not claim these stop conditions are enforced until code, tests and target-side telemetry correlation land.

## 5. Immutable, source-bound evidence

Reuse the existing evidence producer/finalizer separation:

1. Producers finish first: runner report, target OTLP query snapshot, deployment-manifest validation output, and any scenario/approval metadata.
2. A single finalizer validates required producer completion, exact source SHA/run ID consistency, schema, redaction, file sizes and SHA-256 digests.
3. The finalizer creates a canonical manifest containing relative object names, byte lengths, SHA-256 digests, schema versions, source SHA, run ID, UTC timestamps, status and producer identities.
4. Sign the canonical manifest with an approved signing identity/key. SHA-256 detects content changes; it does not by itself authenticate who created the evidence.
5. Upload once to a private versioned evidence store with retention lock/WORM semantics, delete/overwrite protection, encryption, least-privilege write/read roles and access audit. Verify object version IDs, retention mode/expiry and read-back digests.
6. Record the immutable object references and manifest digest in the existing source-bound release-readiness evidence flow after all producers have completed.

S3 Object Lock in Governance mode is one possible adapter when AWS S3 is selected and its bucket versioning, retention and permissions are verified. It is not a vendor-neutral interface requirement. Other providers or on-premise stores must demonstrate equivalent retention-lock, versioning, access-control, audit and deletion-resistance properties. Do not assume every S3-compatible product implements equivalent WORM guarantees.

The proposed 14-day retention is not a default. Set retention only after data classification, legal/privacy review, evidence-owner approval and restore/deletion policy review. Keep evidence private. Never upload credentials, raw customer records, session cookies, access tokens, full request/response bodies or unredacted logs. Evidence finalization must not rewrite a previously finalized bundle; create a new run/revision and retain the original immutable object.

## 6. Required verification

Before this contract can authorize a staging run, tests and independent evidence must demonstrate:

- Rolling-window evaluation, minimum-sample behavior, boundary conditions, consecutive-interval latency logic and monotonic abort.
- Missing/stale/mismatched OTLP telemetry fails closed and cannot be replaced by runner-side metrics.
- Abort stops new scheduling, bounds in-flight cancellation and records unknown mutation outcomes without blind replay.
- Resource attributes consistently bind service, version, environment, source SHA and run ID across traces, metrics and logs.
- Query adapter returns complete data for the exact run and SHA, with explicit query interval, watermark and freshness.
- Evidence finalizer waits for every producer, verifies digests/signature, rejects conflicting identities and incomplete inputs, and cannot overwrite finalized objects.
- WORM storage policy is verified through a controlled write/read/retention/delete-denial test under least privilege.
- `npm run observability:deployment:validate` passes against the completed, source-bound deployment manifest; this remains structural evidence, not a substitute for live checks.

## 7. Release posture

A fully correlated qualification bundle remains `OBSERVATION_ONLY` until workload, fault-injection, backup/restore, rollback, security and operational gates are independently reviewed under issue #24. Package `0.6.2` remains private/unreleased. No SemVer bump, tag, publication, deployment or production promotion is authorized by this document.
