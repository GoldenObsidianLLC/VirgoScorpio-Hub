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

## 9. Audit of the submitted release-gate proposal

**Source reviewed:** user-supplied *VirgoScorpio Hub Release Gate* PDF, 12 pages, dated 7 December 2026. This section records a repository comparison, not an assertion that the PDF artifacts have been implemented or validated.

### 9.1 Repository compatibility inventory

| PDF proposal | Repository finding on main | Disposition |
| --- | --- | --- |
| `.github/workflows/release-qualification-gate.yml` | `.github/workflows/` currently contains `ci.yml`; the proposed workflow path is absent. | Do not add a second release workflow until its responsibilities are mapped to existing CI and release-readiness controls. |
| `config/release-gate.profiles.json` | The proposed profile file is absent; current `config/` contains `cpt/` and `widgets/`. | Profile model is a useful future contract, but values and topology semantics require owner approval. |
| `scripts/gate/load-soak.mjs` and `scripts/gate/generate-systemd-overrides.mjs` | `scripts/gate/` is absent. Existing scripts include release-readiness, CI-evidence, observability validation, live integration, Memgraph outage and graph-rebuild checks. | Extend/reuse the established scripts and evidence contracts only after reviewing their interfaces; avoid a parallel gate framework. |
| `gate:load-soak` and `gate:systemd:overrides` package scripts | Neither script exists in the current package scripts. | Defer package-script additions until a tested implementation is accepted. |
| Docker Compose plugin-runner service and isolated networks | Root `compose.yaml` is explicitly local development/test-only and currently has PostgreSQL, Memgraph, optional MinIO, ClamAV and local OTLP collector services; it does not define the PDF's API/plugin-runner services or networks. | Do not paste the PDF service into the current Compose file as-is. Keep production plugin execution on the separately isolated host/runtime path described in `docs/OPERATIONS.md`. |
| systemd plugin-runner template | `deploy/systemd/` currently contains the mail-worker unit and its README; the proposed plugin-runner template is absent. | A separate plugin-runner unit may be evaluated as a deployment-specific artifact after host, network, IPC and service-account requirements are confirmed. |

### 9.2 Existing controls to reuse

- `package.json` already exposes `release:readiness`, `release:assert-ready`, `ci:evidence:stage`, `ci:evidence:aggregate`, `observability:deployment:validate`, `test:integration:live`, `test:integration:memgraph-outage` and `test:graph:rebuild`.
- `.github/workflows/ci.yml` already runs Node 22/24 unit/security/dependency checks, PostgreSQL/Memgraph/Redis integration, browser/accessibility checks, CodeQL and revision-bound evidence staging.
- `scripts/ci-evidence.js` already creates source-bound evidence manifests and rejects unsafe paths/symlinks. Prefer extending its established manifest/aggregation conventions rather than introducing an unrelated evidence uploader.
- `docs/OBSERVABILITY-DEPLOYMENT.md` defines a fail-closed structural deployment-evidence contract, while explicitly leaving provider, retention, ownership and production objectives to deployment approval.
- `docs/OPERATIONS.md` distinguishes local Compose fixtures from production, requires durable shared object storage for multi-instance deployments, and documents independent worker processes and backup/restore expectations.
- Existing PostgreSQL/Memgraph/Redis integration tests are functional evidence. They do not replace a separately approved load, soak, fault-injection or restore exercise.

### 9.3 Review findings in the proposed workflow and runner

1. **Profile and driver defaults are not production approval.** The PDF defines `baseline-1x`, `scale-5x`, and `max-capacity-20x`, and allows Compose, systemd and Kubernetes drivers. These names are not evidence-backed capacity tiers. The workflow's tag expression selects `max-capacity-20x` for version tags while defaulting the driver to Compose. Do not bind a release tag to an unreviewed high-capacity workload or assume the local Compose fixture represents the target deployment. Require an explicit approved profile/driver pair and a protected environment approval before any expensive or destructive scenario.
2. **The proposed runner appears to multiply aggregate request rate by virtual users.** Each virtual-user loop uses an interval derived from the full `targetRps` value. If `targetRps` is intended to be the total workload rate, the aggregate can approach `targetRps × concurrentVUs`, not `targetRps`. Define whether the rate is global or per-VU and implement a shared rate scheduler or divide the budget deterministically before using the runner for qualification.
3. **Scenario selection is nondeterministic.** Weighted selection uses `Math.random()` without a recorded seed. Add a deterministic seed and record the scenario distribution, or use a reproducible schedule, so runs can be compared and replayed.
4. **The sample retains every request latency in memory.** The latency array grows with total request count. For long/high-rate runs, use a bounded histogram or streaming quantile estimator and report sample count/error characteristics; keep raw samples only when the approved volume and retention budget permit.
5. **The memory fallback can misattribute the measurement.** If the remote metrics endpoint is unavailable, the script falls back to its own process RSS. That is the load-generator process, not necessarily the API/worker under test. Mark the target metric unavailable and fail or downgrade the relevant assertion rather than silently substituting a different process.
6. **The load profile includes mutating requests.** The proposed content-post mutation scenario can grow persistent test data during a run. Require a dedicated disposable dataset, deterministic cleanup/reset, bounded request count and an explicit no-production-target guard.
7. **The convergence check is useful but insufficient alone.** Outbox pending depth and Memgraph lag are valuable signals, but the runner should also capture oldest pending age, delivery/retry/dead-letter behavior, pool pressure and projection latency from approved low-cardinality telemetry. A single endpoint response must not be interpreted as complete service health.
8. **The proposed Compose isolation needs redesign before adoption.** The PDF attaches the plugin runner to both a general bridge network and an internal isolated network. A dual-homed container may still have egress through the non-internal bridge; the internal network alone does not prove deny-by-default egress. The configured default IPC URL also points to an API service that is not defined in the current root Compose file. Require an explicit threat-modelled network path, verified egress denial, authenticated IPC and a test proving only the intended peer is reachable.
9. **The systemd allowlist is broader than a least-privilege IPC policy.** The shown private address ranges allow large portions of RFC1918 space. Replace broad ranges with the actual required peer/port path or a local socket where feasible, and validate the resulting unit on the target OS. Generated installer commands that copy units, reload systemd and restart services must remain an explicit operator action, not run automatically from CI.
10. **Workflow teardown and evidence need independent failure handling.** Preserve teardown with `if: always()`, but ensure cleanup failures are surfaced as gate failures or explicit incomplete outcomes. Bind every result to source SHA, run attempt, profile, driver, environment identity and approvals. A successful script exit alone must not certify backup integrity, tenant isolation or RPO/RTO.

### 9.4 Recommended integration sequence

1. Keep the current PR #467 plan as the parent gate contract; do not add the PDF's full workflow, profile tiers, Compose service or systemd installer wholesale.
2. Resolve the approved deployment topology, workload contract, target environment, service objectives, resource budgets and RPO/RTO. The PDF's 1x/5x/20x profiles may be proposed as relative test multipliers only after a measured 1x baseline exists.
3. Implement a small deterministic load runner against an isolated disposable target. Fix aggregate-rate semantics, bound memory, add a seed, prevent production targets, bound mutation data and expose target metrics separately from generator metrics.
4. Reuse the existing CI evidence staging/aggregation and observability contracts. Add a distinct operational qualification workflow only after its manual approval, protected-environment, cancellation, cleanup, artifact-retention and source-binding behavior has been reviewed.
5. Treat Compose, systemd and Kubernetes as separate topology adapters with independently tested setup/teardown contracts. Do not claim equivalent isolation or capacity across drivers without evidence.
6. Add fault-injection and restore drills as separate approved stages. Do not let passing load/soak automatically imply restore success or production certification.

**Audit disposition:** the PDF is a useful design proposal, but it is not repository-ready. The profile concept, staged qualification, outbox/graph convergence measurement, systemd resource controls and structured report are candidates for adaptation. The workflow defaults, request-rate implementation, unbounded latency samples, memory fallback, mutating scenario cleanup, Compose network design and broad systemd network allowances require correction or explicit review before implementation.

**Scope control:** this audit addendum is documentation-only. No workflow, runtime code, deployment unit, Compose topology, dependency, lockfile, schema, migration, package version or SemVer change is made.

## 10. Initial staging runner implementation

The selected qualification approach is **production-equivalent staging**. This selects the environment class, not a specific provider, topology, region, data volume, workload target, service objective or recovery objective. Those remain explicit entry approvals in section 2.

A first reusable measurement utility is implemented in `scripts/load-qualification.js`, exposed as `npm run load:qualification`, with focused tests in `test/load-qualification.test.js`.

### Runner contract and safety boundaries

- Requires `VIRGOSCORPIO_HUB_LOAD_APPROVED=true`, `VIRGOSCORPIO_HUB_LOAD_ENVIRONMENT=staging`, an exact `VIRGOSCORPIO_HUB_LOAD_APPROVED_TARGET_ORIGIN` match, and an explicit full source SHA in `VIRGOSCORPIO_HUB_LOAD_SOURCE_COMMIT` (or GitHub's `GITHUB_SHA`).
- HTTPS only; rejects loopback, unspecified and link-local targets in the operator CLI, including IPv4-mapped IPv6 encodings and the complete IPv6 link-local /10 range. Private staging addresses are permitted only when the exact origin is separately approved.
- Uses one fixed, explicit GET path per invocation, rejects redirects, sends no credentials/cookies and does not support mutations.
- Uses one global request scheduler, not a per-virtual-user RPS multiplier. Concurrency is a ceiling, not a multiplier on the target rate. Reports planned versus dispatched requests, request-start RPS over the capped planned load window, and response-completion RPS over the full drain interval.
- Requires explicit duration, RPS, concurrency, request-count and timeout values. Hard safety ceilings are 300 seconds, 1,000 requests/second, 100 concurrent requests, 100,000 requests and 30 seconds per request. These are tool ceilings, not capacity recommendations or SLOs.
- Keeps latency memory bounded with a fixed histogram and reports percentile bucket upper bounds rather than retaining every sample.
- Emits an `OBSERVATION_ONLY` report. HTTP status codes and transport errors are distinct; the report never declares a capacity pass or substitutes load-generator memory for target-side metrics.
- Writes a local ignored artifact at `artifacts/evidence/load-qualification-run.json`. The target origin is omitted from that report; retain the origin and approval record in the access-controlled run record.
- The current runner is intentionally a single fixed GET-path baseline. Authenticated traffic, multi-route mixes, mutation workflows, weighted scenarios and seeded randomness are deferred until the target workload contract and disposable data/reset strategy are approved. Run separate invocations per path for repeatable measurements.

Example invocation (replace every placeholder with approved staging values; this is not an authorization to run):

~~~sh
VIRGOSCORPIO_HUB_LOAD_APPROVED=true \
VIRGOSCORPIO_HUB_LOAD_ENVIRONMENT=staging \
VIRGOSCORPIO_HUB_LOAD_APPROVED_TARGET_ORIGIN=https://<approved-staging-origin> \
VIRGOSCORPIO_HUB_LOAD_SOURCE_COMMIT=<full-40-character-git-sha> \
npm run load:qualification -- \
  --url https://<approved-staging-origin> \
  --path /health/ready \
  --label staging-api \
  --rps <approved-rate> \
  --duration-seconds <approved-duration> \
  --concurrency <approved-concurrency> \
  --max-requests <approved-request-cap> \
  --timeout-ms <approved-timeout>
~~~

Do not run until the section 2 approvals, test window, stop conditions and target-side telemetry are complete. This initial runner is a measurement primitive, not the final multi-service workload harness or a formal gate validator. PostgreSQL/outbox/Memgraph/object-store metrics, fault injection, backup/restore and rollback remain separate stages.

**Implementation status:** initial bounded HTTP measurement runner and focused unit tests are committed on the draft PR branch. Hosted CI is the validation authority for this branch; no local execution is claimed.


## 8. Stop conditions, OTLP correlation and immutable evidence

The fail-closed run-control, vendor-neutral OTLP and source-bound immutable evidence contract is specified in [Qualification Stop-Condition, OTLP and Immutable Evidence Contract](QUALIFICATION-TELEMETRY-AND-EVIDENCE-CONTRACT.md). It reuses the existing observability deployment validator and post-producer evidence-finalization pattern; it does not select a provider, backend, region, WORM vendor, retention period or topology.

The proposed numerical stop thresholds are candidate values only. The environment owner must approve the actual thresholds, sample minima, observation windows, target-side metric sources and stop authority before any live run. The current single-path runner does not yet enforce the stop-condition state machine or query target OTLP telemetry.

## 9. Stage 2 — authenticated multi-route workload

The design-only specification is [Stage 2 Technical Specification](STAGE-2-AUTHENTICATED-LOAD-SPEC.md). It defines one shared global scheduler, deterministic weighted route selection, synthetic tenant/site fixtures, safe idempotency, read-only target OTLP correlation and evidence finalization. The proposed 80/20 read/write mix is a hypothesis pending workload-owner validation, not a measured production profile.

Stage 2 implementation is gated on PR #467 merging and approval of the concrete staging topology, workload/data profile, SLOs, telemetry backend/query contract and test window. No authenticated or mutating staging workload is enabled by this documentation.
