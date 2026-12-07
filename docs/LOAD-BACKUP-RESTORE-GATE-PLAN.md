# Load, Fault-Injection, Backup and Restore Gate Plan

**Formal gate:** `load-backup-restore`  
**Owning issue:** [#24](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/24)  
**Evidence destination:** `artifacts/evidence/load-backup-restore.json`  
**Status:** Planning baseline only — no workload has been qualified and no benchmark or restore drill is claimed complete.

## 1. Purpose and evidence boundary

This plan turns issue #24 into an executable, reviewable sequence. It does not select a production topology, invent capacity targets, or certify a deployment. The approved target topology and workload assumptions must be supplied and reviewed before performance testing begins.

The repository's root `compose.yaml` explicitly defines local development/test fixtures, not a production deployment. Its PostgreSQL, Memgraph and optional MinIO services are useful for isolated engineering exercises, but their local defaults must not be treated as production capacity, durability, security or recovery evidence. The production operations guide separately requires a durable shared object store for multi-instance deployments and independently managed backups/restores.

Existing PostgreSQL/Memgraph integration tests provide functional evidence for selected migration, outage/recovery and graph-rebuild paths. They are not load/soak measurements, provider/network fault qualification, or full backup/restore evidence.

## 2. Entry criteria — approve before running

Record each value with its source, owner and approval date. Use `TBD — owner decision required` rather than substituting a local default.

| Input | Required decision / evidence |
| --- | --- |
| Target topology | Environment purpose, region, network boundaries, API/worker/scheduler/mail-worker instance counts, process supervision and failure domains |
| Runtime versions | Exact commit SHA, Node.js, OS/container runtime, PostgreSQL, Memgraph, Redis-compatible service and object-store versions |
| Data shape | Tenant/site count, representative and maximum tenant sizes, row counts by major family, graph size, media/object count and total bytes |
| Workload mix | Read/write/API mix, collaboration and realtime activity, outbox event families, scheduled publishing, mail queue and object-storage operations |
| Concurrency | Expected normal, peak and burst client/request concurrency; API and worker concurrency |
| Throughput | Approved sustained and burst request/event/object rates, with units and measurement window |
| Service objectives | Per-critical-path latency percentiles, error-rate budget, queue-age/lag limits and recovery objectives |
| Resource budgets | CPU, memory, disk/IOPS, network, PostgreSQL connection/pool limits, Memgraph resources, cache limits and object-store quotas |
| Security boundaries | Test-data classification, synthetic-data provenance, tenant/site isolation, credential handling, network restrictions and approved fault-injection scope |
| Recovery policy | Backup frequency/retention, encryption/key custody, RPO, RTO, restore owner and permitted maintenance window |
| Approval | Named environment owner, test operator, data/security approver and independent reviewer |

**Gate rule:** no load, exhaustion, destructive fault injection or restore exercise against a shared or production environment until the target, scope, stop conditions and rollback plan are explicitly approved.

## 3. Measurement contract

Capture synchronized timestamps and raw samples for at least:

- Request rate, concurrency, response latency (p50/p95/p99), status/error rates and timeouts by critical route class.
- PostgreSQL active/idle connections, pool wait/acquire time, query/transaction duration, lock waits, deadlocks, CPU, memory, disk latency and storage growth.
- Outbox pending depth and oldest age, claim latency, delivery duration, consumer lag, attempts, retries, lease expiry/reclaim, dead letters and replay outcomes by consumer group.
- Memgraph projection latency, failures, memory, transaction pressure and rebuild duration/peak memory.
- Redis-compatible service availability, command latency, connection errors and bounded fallback/degradation outcomes for features that use it.
- Object-store operation latency/error rate, bytes transferred, throttling, integrity checks and lifecycle/retention outcomes.
- Per-process CPU, RSS/peak memory, restarts, event-loop delay where available, shutdown duration and recovery time.

Use low-cardinality labels. Do not export tenant IDs, user IDs, content, credentials, raw payloads, SQL parameters or other sensitive values into benchmark telemetry. Preserve raw metric files and logs in access-controlled evidence storage; publish only redacted summaries.

## 4. Test sequence

Run stages in order. Each stage records the exact commit, topology, versions, workload, start/end time, operator, raw evidence, outcome and limitations.

1. **Preflight and baseline:** verify topology and health; validate synthetic data shape; confirm backups, monitoring, rate limits, secrets, stop controls and cleanup. Capture an idle baseline, then a representative low-load baseline.
2. **Ramp:** increase concurrency and request/event rates in approved bounded steps. Hold each step long enough to observe queueing and resource saturation. Stop at the first approved safety threshold.
3. **Steady-state soak:** hold the approved representative load for the approved duration. Check for latency/error drift, memory growth, pool exhaustion, queue-age growth, retry amplification and resource leaks.
4. **Burst:** apply an approved short-lived spike and measure queue buildup, backpressure, graceful degradation and time to return to baseline.
5. **Resource exhaustion:** in an isolated disposable environment, exercise bounded connection-pool pressure, worker backlog, disk/memory pressure and object-store throttling. Verify safe rejection/backpressure and recovery; never exhaust shared infrastructure.
6. **Fault injection:** one fault at a time, then only approved combinations. Cover API/worker process termination, worker lease expiry/reclaim, network interruption, PostgreSQL unavailability, Memgraph unavailability, Redis-compatible service interruption where enabled, and object-store/provider failure where in scope. Verify duplicate-delivery safety, aggregate ordering, replay, idempotency, restart and authorization behavior.
7. **Backup/restore:** create consistent backups for PostgreSQL, graph projection/rebuild inputs, all in-scope object storage, and required configuration/manifests. Restore into an isolated environment using documented credentials and key-recovery procedures. Verify integrity, tenant/site boundaries, cross-store references, application startup and critical workflows.
8. **Rollback and recovery rehearsal:** exercise the documented rollback/restart/crash-recovery procedure and measure actual recovery against the approved RPO/RTO. Record manual intervention and any data loss or inconsistency.

Do not run the destructive graph rebuild against live traffic. The existing canonical rebuild path is maintenance/test-oriented; coordinate a write/worker pause and use an isolated graph target. A rebuild that clears existing projection nodes can leave a partial graph if replay fails.

## 5. Safety and stop conditions

Before each run, set explicit numerical stop thresholds from the approved budgets. Abort immediately on any of the following:

- Unexpected access to real customer data or a tenant/site boundary violation.
- Loss of control-plane access, inability to stop the workload, or unexpected shared-environment impact.
- Resource use crossing the approved hard limit or threatening unrelated services.
- Sustained error/latency/queue-age breach beyond the approved abort window.
- Data corruption, unbounded retry/replay, unexpected destructive behavior or backup integrity failure.
- Credential exposure, sensitive telemetry leakage or security-control bypass.

Use synthetic or approved sanitized data, least-privilege credentials, isolated networks and disposable targets. Never put secrets, raw customer payloads, unredacted logs or backup contents in GitHub artifacts or issue comments. Store sensitive raw evidence in the approved restricted evidence location and link only to its access-controlled reference.

## 6. Evidence bundle contract

The formal gate artifact `artifacts/evidence/load-backup-restore.json` should be generated from the run record, not manually marked PASS. At minimum it should include:

- `schemaVersion`, `gate`, `status`, `sourceCommit`, `runId`, `startedAt`, `completedAt`.
- `topology`, `environmentVersions`, `dataProfile`, `workloadProfile`, `approvedObjectives`, `resourceBudgets`.
- `scenarios[]`: scenario name, configuration, outcome, measured metrics, thresholds, raw-evidence references and limitations.
- `faults[]`: injected fault, target, start/end, expected behavior, observed recovery, data-integrity result and operator.
- `restores[]`: backup identifiers/checksums, source/target scope, restored stores, integrity checks, tenant/site isolation checks, measured RPO/RTO and exceptions.
- `rollback`: procedure version, rehearsal result, recovery duration and outstanding actions.
- `approvals[]`: named role, decision, timestamp and evidence reviewed.
- `limitations[]`, `followUpIssues[]` and a clear final disposition.

The validator must reject missing required fields, placeholder/TBD values in required approved inputs, mismatched source commits, missing raw-evidence references, unapproved objectives, failed integrity/isolation checks and incomplete approvals. A test definition or successful CI workflow is not a substitute for run evidence.

## 7. Acceptance and closure

Issue #24 may close only when every acceptance criterion is supported by source-bound evidence for the approved target topology, the evidence artifact validates, all restore/integrity/isolation and RPO/RTO checks pass, rollback/recovery is rehearsed, and an independent reviewer records approval. Partial success remains partial; skipped, unavailable or unmeasured checks are not passes.

## 8. Current blockers and next actions

- [ ] Name and approve the target deployment topology and environment owner.
- [ ] Approve representative tenant/site data volumes and workload mix.
- [ ] Approve concurrency, throughput, latency/error objectives and resource budgets.
- [ ] Approve RPO/RTO, backup scope/retention and restore owner.
- [ ] Confirm approved telemetry backend/evidence location and retention/access policy.
- [ ] Implement or select a repeatable runner only after the workload contract is approved; reuse existing integration fixtures and evidence validation patterns rather than adding a parallel harness.
- [ ] Execute the staged scenarios and attach exact-source evidence.

**Current disposition:** BLOCKED ON ENVIRONMENT/WORKLOAD APPROVAL — not a test failure. Production remains NOT_PRODUCTION_CERTIFIED / NO-GO. No application code, API, schema, migration, dependency, lockfile, package version or SemVer change is part of this planning increment.
