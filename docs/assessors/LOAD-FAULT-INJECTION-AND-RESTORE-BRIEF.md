# Load, fault-injection and backup/restore test brief

**Tracking:** issue #24 · Gate `load-backup-restore`  
**Status:** the load harness now supports optional, explicit HTTP objective evaluation; production-equivalent qualification has not been performed.  
**Preparation date:** 30 December 2026.

## Purpose

Define the minimum safe plan for representative capacity, soak, resource-exhaustion, fault-injection, backup/restore and recovery qualification after a supported deployment topology, workload envelope, accountable SRE owner and isolated test environment have been approved.

This document is a test plan only. It does not authorize load generation, resource consumption, destructive fault injection, backup operations against production, cloud provisioning or expenditure.

## Candidate and existing evidence

- Latest exact-main candidate: `d71e9daeae7995689ed7001346e1c607170e5ac5` (PR #509). Exact-main workflow [#49781331212](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49781331212) passed 7/7 jobs. Live PostgreSQL/Memgraph functional integration passed 275/275 with zero failures/skips; all 24 migrations applied fresh and skipped on idempotent re-entry. Hub unit/security tests passed 1,394/1,394 and EnginEx tests 94/94. This is functional CI evidence only, not load/soak or full recovery qualification.
- The runner `scripts/load-qualification.js` requires an explicitly approved staging environment and exact approved origin, HTTPS origin-only target, fixed path, redirect:error, no request credentials and bounded duration/RPS/concurrency/request/timeout values. Its focused safety/measurement test suite passed 15/15 on Node 26.15.0 before the objective-evaluation increment; hosted CI on this candidate is authoritative for the updated suite. It is not a production load tool.
- The current candidate's load gate remains **NOT RUN / MISSING EVIDENCE**. No live load, resource exhaustion, destructive fault injection, or backup/restore drill was executed. The exact staging origin/topology, isolated environment, named operational owners, numeric workload/SLO/resource limits, monitoring, stop/rollback authority, test window and funding/authorization prerequisites are not recorded.

## Preconditions — do not execute until all are satisfied

- [ ] Authorized product/release decision-maker approves the exact in-scope candidate and supported topology.
- [ ] Named SRE/test owner, database owner, graph owner, storage owner and incident contact are recorded.
- [ ] A dedicated isolated environment and restore target are provisioned with transaction-specific funding approval where cost applies.
- [ ] Synthetic data and tenant fixtures are prepared; production/customer data and production credentials are excluded.
- [ ] Workload assumptions, data volume, target concurrency/throughput, SLOs, resource ceilings, stop conditions and cleanup plan are approved.
- [ ] Backup coverage includes PostgreSQL, graph projection/rebuild inputs, object storage and all required configuration/key references; secrets themselves are handled through the approved secret manager, not copied into test artifacts.
- [ ] A test window, rollback authority, monitoring access and abort contact are agreed.

If any prerequisite is missing, record BLOCKED/NOT_RUN and stop. Do not infer approval from CI or repository access.

## Workload and measurement design

### Explicit HTTP objective evaluation

The runner remains an observation tool. It can optionally compare its HTTP measurements with deployment-approved objectives, but it does not choose or infer SLO values. Supply all four objective options together:

- `--objectives-ref`: non-sensitive identifier for the approved objective record.
- `--max-p95-latency-ms`: approved maximum; comparison uses the histogram's conservative p95 bucket upper bound.
- `--max-error-rate`: approved error-rate ratio from 0 to 1 (for example, 0.01 means 1%).
- `--min-successful-rps`: approved minimum count of successful 2xx responses per measured second.

If any objective option is supplied, all are required and validated; there are no default thresholds. The report records `objectives.status` as `PASS`, `FAIL`, `INDETERMINATE`, or `NOT_CONFIGURED`, with each observed value and its bound. `getExitCode()` fails on objective failure or indeterminate measurements. The top-level report status remains `OBSERVATION_ONLY` even when every supplied objective passes; that result does not certify capacity or satisfy this issue.

The runner does not measure CPU, memory, database saturation, queue age, graph/object-store health, RPO/RTO, multi-tenant workload mix, or full restore integrity. Those values must be defined in the approved plan and correlated from deployment observability. Resource budgets and external operational evidence remain mandatory.


Before execution, define representative user journeys and workload mix, tenant cardinality, data/object sizes, connection counts, read/write ratios, queue/outbox rates, realtime connection counts, burst profile and expected background work. Define numeric SLOs for latency percentiles, error rate, throughput, queue age, CPU, memory, disk, connection pools and recovery time. Document the basis for every target.

Planned phases:
1. Baseline health and low-load control.
2. Gradual ramp to approved target concurrency/throughput.
3. Steady-state soak for the approved duration.
4. Bounded burst and recovery.
5. Controlled resource ceilings/exhaustion with predefined abort thresholds.
6. Recovery observation and data-integrity checks.

Capture time-series metrics, traces, sanitized logs, workload generator version/configuration, environment versions, exact SHA, test fixture digest, and all deviations. Do not publish sensitive tenant identifiers or secrets.

## Fault-injection matrix

Select only faults supported by the approved topology and written rules:
- application process restart/crash and worker interruption;
- PostgreSQL connection loss, failover/restart and bounded saturation;
- Redis unavailability, reconnect and stale/expired state behavior;
- Memgraph unavailability, outbox replay and deterministic projection rebuild;
- object-storage timeout/denied operation and partial multipart interruption, if that provider is in scope;
- network partition/latency between approved components;
- provider/API timeout or 5xx only with isolated non-production test endpoints;
- queue backlog, worker pause/resume and duplicate/replayed delivery.

For each case define injected fault, scope, start/stop condition, expected fail-safe behavior, recovery procedure, observed data loss/duplication, tenant-boundary assertions and cleanup. Never inject faults into production or a shared/unapproved environment.

## Backup and restore procedure

1. Freeze exact source/configuration versions and inventory all persistent state.
2. Capture coordinated backups/snapshots for PostgreSQL and all in-scope object storage; document how graph state is reconstructed or backed up.
3. Verify backup integrity and record checksums/metadata without exposing secret material.
4. Restore into a fresh isolated environment with equivalent supported versions/configuration.
5. Rebuild graph projections from authoritative sources where applicable; compare counts, checksums and invariants.
6. Verify tenant boundaries, membership/authorization state, object references/download behavior, outbox consistency and idempotent worker recovery.
7. Measure achieved RPO and RTO from timestamps; compare to approved objectives.
8. Exercise restart/rollback and document exact operator steps, failure points and cleanup.

## Required output

- exact source SHA, topology diagram and environment versions;
- approved workload/SLO assumptions and test plan;
- raw metric exports, sanitized logs and test-generator configuration/digests;
- fault matrix with pass/fail/blocked/not-run disposition;
- backup inventory, backup verification, restore procedure and integrity comparison;
- measured RPO/RTO and deviations;
- rollback/restart evidence and recovery owner sign-off;
- findings, remediation references, retest results and reviewer/date;
- final evidence record at `artifacts/evidence/load-backup-restore.json`.

## Acceptance criteria mapped to issue #24

- [ ] Workload, concurrency, throughput, data volume, SLOs and resource budgets are approved before execution.
- [ ] Ramp, steady-state soak, burst and exhaustion scenarios are executed and monitored.
- [ ] Relevant service/process/network/provider/graph/cache interruptions and recovery are tested.
- [ ] Full restore is completed in an isolated environment for PostgreSQL, graph projection and all in-scope object storage.
- [ ] Data integrity, tenant boundaries, RPO/RTO and consistency are verified.
- [ ] Rollback/restart/crash recovery steps are rehearsed and measured.
- [ ] Exact commit, topology, versions, raw graphs/logs, outcomes, reviewer/date and limitations are retained.

## Funding and safety boundary

The current governance record says no approved budget or spending authority exists. This plan does not authorize resource consumption, cloud provisioning, paid tooling, destructive testing or external staffing. No-cost plan refinement is permitted; actual execution must wait for approved topology, named owners, an isolated environment, written test authorization and cleared transaction-specific funding where required.
