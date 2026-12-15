# Operations and release-owner approval handoff

**Tracking:** issue #26 · Gate `operations-release-approval`  
**Status:** OPEN; named owners, deployment-specific rehearsals and exact-SHA approval are absent.  
**Preparation date:** 15 December 2026.

## Purpose

Turn the existing operational documentation into an accountable, deployment-specific rehearsal and approval process. This is not a documentation-only checkbox: a named authorized owner must approve the actual target topology, accept the runbooks, witness or perform rehearsals, and make an explicit exact-SHA GO/NO-GO decision.

## Current baseline and limitations

Latest finalized exact-main evidence checkpoint at this refresh: `c892c187f2440a077ea0f080c3970f8a2d7b8123` (PR #501; documentation-only). PR #502 is a documentation-only follow-up; runtime evidence is unchanged. Runtime-bearing implementation SHA: `28d2d198cd1ef4c345e97e0a585d58fb90542bbd`. Runtime-source exact-main CI [#49351781242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49351781242) passed 7/7; documentation-only mainline revalidation [#49627346463](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49627346463) also passed 7/7. It does not establish named ownership, topology approval, rehearsed controls or release approval.

Existing operational references include:
- `docs/OPERATIONS.md`
- `docs/REALTIME-OPERATIONS.md`
- `docs/OBSERVABILITY-DEPLOYMENT.md`
- `docs/RELEASE_READINESS.md`
- `docs/RELEASE-SCOPE.md`
- `docs/PRODUCTION-CERTIFICATION-PLAN.md`

These are engineering guidance and contracts, not proof of deployment-specific acceptance. The documented owner gaps remain real; do not infer an assignment from GitHub activity, commit authorship or issue closure.

## Required named roles

The authorized governance/product process must record a person and authority for each role; proposed role labels alone are insufficient.

| Role | Required accountability |
|---|---|
| Product/release decision owner | Approves frozen scope and makes exact-SHA GO/NO-GO decision |
| Operations/release owner | Owns deployment, rollback, release checklist and change window |
| API/application on-call | Owns application health, incidents and escalation |
| Database owner | Owns PostgreSQL availability, migration, backup and restore |
| Graph/realtime owner | Owns Memgraph projection, Redis/realtime and recovery |
| Secrets/security owner | Owns secret provisioning, access, rotation and compromise response |
| Observability owner | Owns telemetry, dashboards, alerts, retention and access |
| Support/incident coordinator | Owns support escalation, incident communications and data-subject requests |

One person may hold multiple roles only where the authority and coverage are explicit and practical. Record alternates/on-call coverage and escalation paths.

## Required topology and service decision

Before rehearsal, document:
- hosting provider/account/region, network zones, ingress/proxy and TLS termination;
- supported OS, Node.js runtime, deployment artifact and process/container orchestration;
- PostgreSQL version, topology, migration/backup strategy and connection management;
- Memgraph and Redis enablement, topology, persistence/rebuild/failover assumptions;
- local/object storage provider, encryption, lifecycle, backup and restore responsibilities;
- email/identity/payment providers actually enabled, with test/production boundaries;
- secret manager, workload identity, access policies and rotation mechanism;
- monitoring/logging/tracing backends, retention, alert routing and support coverage;
- approved RPO/RTO, availability objectives, maintenance window and rollback constraints.

Every unvalidated or unselected provider/capability must remain disabled or explicitly excluded from the release claim.

## Rehearsal matrix

Only execute after the environment, owner, funding and written authorization prerequisites are met. Use isolated non-production infrastructure unless a separately approved production change window explicitly authorizes otherwise.

| Rehearsal | Required evidence |
|---|---|
| Deploy exact candidate | artifact digest, config version, owner, run log, health checks and deviations |
| Database migration | preflight, backup confirmation, migration output, post-migration integrity and timing |
| Rollback | trigger, decision authority, rollback steps, data compatibility and measured recovery |
| Secret rotation | access audit, rotation, dependent service refresh, old-secret revocation and compromise response |
| Monitoring/alerting | dashboard links, alert delivery, acknowledgement/escalation and log retention/access |
| Backup/restore | link to #24 evidence, restore integrity and measured RPO/RTO |
| Incident tabletop | provider outage, security incident/data breach, database/graph/realtime degradation, customer communications and post-incident review |
| Support/data lifecycle | support ownership, escalation, retention/deletion requests and evidence of controlled handling |

For each rehearsal capture the exact SHA, topology, participants/roles, timestamp, procedure, observed result, failures, corrective actions, retest and sign-off.

## Exact-SHA decision record

The release owner must explicitly record:
- full source SHA and artifact digest;
- package version and release classification;
- approved topology/provider/feature scope and exclusions;
- evidence artifact set and readiness result;
- open findings, accepted risks, compensating controls and expiry;
- deployment/rollback/recovery rehearsal results;
- named decision-maker, authority basis, decision, date and conditions.

A CI pass, PR merge, checklist completion or technical recommendation is not release approval. If any required gate is missing, critical/high finding remains unresolved, or owner authority is unclear, the decision is NO-GO.

## Acceptance criteria mapped to issue #26

- [ ] Named operations/release owner and supported environment are recorded.
- [ ] Deployment, migration, rollback and recovery runbooks are reviewed and rehearsed.
- [ ] Secrets are provisioned through the approved mechanism; rotation and compromise response are demonstrated.
- [ ] Monitoring, alerting, dashboards, log retention and escalation paths are validated.
- [ ] Backup schedule and successful restore evidence are linked.
- [ ] Incident response, provider outage, data breach and security incident procedures are tabletop-tested.
- [ ] Data retention/deletion and support responsibilities are clear.
- [ ] Owner records explicit approval for the exact full commit SHA and frozen scope, or records NO-GO with blockers.

## Funding and governance boundary

Issue #32 records no funding or liquid reserve and no approved spending authority. This handoff does not appoint personnel, authorize hiring/compensation, approve a vendor, provision infrastructure, incur spend, or adopt a company resolution. No-cost documentation review and non-binding quote requests only are permitted. Actual rehearsals and release approval require valid company authority, named owners, approved topology, available funding where cost applies, and transaction-specific authorization.
