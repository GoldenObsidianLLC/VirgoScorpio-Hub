# Load, fault-injection and backup/restore test brief

**Tracking:** issue #24 · Gate `load-backup-restore`  
**Status:** functional integration/recovery evidence exists; production-equivalent qualification has not been performed.  
**Preparation date:** 15 December 2026.

## Purpose

Define the minimum safe plan for representative capacity, soak, resource-exhaustion, fault-injection, backup/restore and recovery qualification after a supported deployment topology, workload envelope, accountable SRE owner and isolated test environment have been approved.

This document is a test plan only. It does not authorize load generation, resource consumption, destructive fault injection, backup operations against production, cloud provisioning or expenditure.

## Candidate and existing evidence

- Latest finalized exact-main evidence checkpoint at this refresh: `c892c187f2440a077ea0f080c3970f8a2d7b8123` (PR #501; documentation-only). PR #502 is a documentation-only follow-up; runtime evidence is unchanged.
- Runtime-bearing main implementation: `28d2d198cd1ef4c345e97e0a585d58fb90542bbd`.
- Runtime-source exact-main workflow [#49351781242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242) passed 7/7 jobs. Documentation-only mainline revalidation [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463) also passed 7/7; live database artifact #16920933146 confirms 275/275 and 24/24 fresh/idempotent migrations.
- Hosted PostgreSQL/Memgraph functional integration passed 275/275 with zero failures/skips; 24/24 migrations applied fresh and 24/24 idempotent re-entry checks passed.
- Existing integration includes Redis outage authorization fallback, Memgraph outage/outbox recovery, graph rebuild, WebSocket expiry denial, PostgreSQL-backed collaboration, and Checkout reconciliation concurrency/audit rollback.
- These are functional integration/recovery tests, not a representative production topology load/soak, resource-exhaustion campaign, complete fault-injection matrix, full backup/restore, or measured RPO/RTO drill.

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
