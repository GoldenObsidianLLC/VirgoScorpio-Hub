# Stage 2 Technical Specification — Authenticated Multi-Route Workload and OTLP Correlation

**Parent gate:** [Issue #24](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/24)  
**Runtime/data coordination:** [Issue #462](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/462)  
**Predecessor:** [PR #467](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/467)  
**Status:** Stage 2 implementation in progress; predecessor PR #467 merged at `92ea65bc9ca781f3e94f80e3e1a735abd5698ca4`. Target-contract and operational approvals remain pending; live workload execution is disabled.

## 1. Goal and non-goals

Extend the existing bounded load-qualification primitive into a deterministic, authenticated, multi-route staging workload and correlate its measurements with target-side OTLP telemetry. Reuse the current global scheduler, bounded histogram approach, descriptor-safe evidence writer, source-bound release evidence and existing observability deployment contract.

This stage does not certify capacity, change production defaults, provision cloud infrastructure, choose a provider, run destructive fault injection, execute backup/restore, or authorize production promotion.

## 2. Entry gates

Before implementation is enabled for a live target, record and approve:
- Provider/service, region, network and actual API/worker/database/graph topology.
- Exact tested source SHA, runtime/container/database/graph versions and collector deployment model.
- Synthetic tenant/site profile, fixture volume and deterministic reset/cleanup contract.
- Approved route inventory, authorization roles, workload weights and expected status outcomes.
- Sustained/burst rates, global concurrency, duration, request cap, latency/error/queue/resource thresholds and stop windows.
- Credentials/identity injection method, secret rotation owner and test-only permission scope.
- OTLP backend, query API, run/SHA attributes, metric names/units, freshness watermark and retention/access policy.
- Approved staging window, on-call/stop authority, rollback and evidence owner.

The proposed 80/20 read/write mix is a starting scenario hypothesis only. The workload owner must approve route weights and rates against observed product usage. Do not interpret 80/20 as a measured production distribution.


## 3. Deployment and failure-domain contracts

These are topology requirements to resolve in the owner-approved staging contract. They do not select a cloud provider, require Terraform/OpenTofu, or authorize infrastructure deployment.

### Collector endpoint and namespace reachability

- Inject the OTLP endpoint explicitly through approved deployment configuration (for example, `OTEL_EXPORTER_OTLP_ENDPOINT`); do not hardcode a host, port, or provider endpoint in the runner.
- A loopback endpoint is valid only when the instrumented process and collector share the same network namespace (for example, a host service or intentionally shared pod/host network).
- For bridged/container-separated deployments, use an authenticated private collector endpoint on an explicitly approved internal network, with TLS and receiver identity verification where the hop crosses a trust boundary.
- Preflight must verify reachability, authentication, expected receiver identity, signal-pipeline availability, and run/source query capability. Missing, unreachable, stale, or mismatched telemetry aborts as `ABORTED_TELEMETRY_UNAVAILABLE`; the evidence disposition is `OBSERVATION_INCOMPLETE` and the runner exits non-zero. Never fall back to generator-side estimates.

### Parameterized network zones

The candidate staging topology uses four named security zones: `Ingress`, `Application`, `State`, and `Plugin-Sandbox`. Treat these as logical trust boundaries; their physical realization may be cloud subnets, Proxmox VLANs, host firewall zones, or container networks.

Any infrastructure adapter must accept owner-supplied, non-overlapping network ranges rather than assuming a universal CIDR. Candidate inputs are `VPC_CIDR`, `APP_SUBNET_CIDRS`, `STATE_SUBNET_CIDRS`, and `SANDBOX_SUBNET_CIDR`. Validate containment, overlap, route reachability, existing VPC/VLAN/Docker bridge conflicts, and address capacity before deployment. Do not commit example CIDRs as environment defaults.

### Plugin-runner request/response boundary

If the staging topology includes a zero-egress `plugin-runner`, define its invocation transport before enabling it. Permit only narrowly scoped synchronous RPC ingress initiated by an authenticated `Application`-zone caller to a single approved listener/port in `Plugin-Sandbox` (for example, mTLS HTTP/gRPC or a Unix-domain-socket proxy with an explicit boundary). Drop new outbound connections from the sandbox at the network/namespace boundary; return traffic for an established invocation may flow only as required by connection tracking. Do not treat a generic egress-deny rule as a complete invocation design.

### PostgreSQL and Memgraph failure isolation

For production-equivalent staging intended to validate graph outage/replay behavior, keep PostgreSQL and Memgraph in the logical `State` zone but place them on separate compute/database instances, preferably within the same availability zone where the approved topology and latency requirements support it. This permits independent Memgraph restart/failure drills while PostgreSQL retains the authoritative outbox for replay. Record the deliberate correlated-failure trade-off, backup scope, network path, and recovery expectations; co-location on one host is not sufficient evidence of independent failure-domain behavior.

## 4. Workload architecture

### Shared scheduler

Reuse one global monotonic request-start coordinator from `scripts/load-qualification.js`; do not create per-route or per-worker schedulers. The current primitive uses fixed-interval pacing based on actual request-start time, re-anchors the next start to the actual start after pauses, and never releases catch-up bursts. It is not a burst-capable token bucket; any future burst allowance requires an explicit specification change and regression coverage. Concurrency remains an independent in-flight ceiling, never an RPS multiplier.

The scheduler must:
- Use monotonic time for pacing and interval boundaries.
- Produce deterministic route selection from an explicit seed and stable scenario definition.
- Enforce duration, global RPS, concurrency, total request and per-request timeout ceilings.
- Stop scheduling immediately on any terminal stop state.
- Bound in-flight cancellation and finalization; no unbounded retries or catch-up bursts after pauses.
- Record planned, scheduled, claimed, started, dispatched, completed, cancelled and outcome-unknown counts separately; classify synchronous pre-dispatch, scheduler-stop and response-body cleanup failures without conflating them with remote outcomes.

### Scenario model

Use a versioned declarative scenario manifest with stable route IDs, method, weight, auth principal class, expected status class, timeout and safety classification. Avoid arbitrary JavaScript scenario execution.

Initial route families:
- EnginEx public/read-only page and readiness paths.
- Authenticated API reads using synthetic tenant/site identities.
- Idempotent draft/checkout mutations against disposable test fixtures only.
- Read-only outbox/projection lag observations through approved telemetry/query interfaces.

Do not mutate shared customer or persistent staging business data. Mutation scenarios require a deterministic fixture factory, isolated tenant/site namespace, unique run-scoped idempotency keys, bounded cleanup and post-run reconciliation. An ambiguous mutation response must be reconciled by querying the same idempotency identity; never blindly submit a new key or replay a side effect.

The 80/20 read/write proposal must be configurable and recorded with its seed and scenario digest. Route weights are normalized across the whole run, not independently per worker.

### Authentication and secrets

Obtain short-lived credentials through the approved staging identity/secret mechanism. Never accept tokens as command-line arguments, include them in process logs, URLs, evidence, telemetry attributes or exception messages. Do not persist cookies or bearer tokens in the report. Use least-privilege synthetic principals and verify tenant/site separation as part of the fixture contract.

## 5. Target-side telemetry correlation

The runner creates `qualification.run_id` before dispatch and passes it as a bounded, non-sensitive correlation attribute through supported request headers/context. Target instrumentation must propagate it to traces and expose it on metrics/logs as a resource or metric attribute where the backend supports that model. All signals must also bind `git.commit.sha`, `service.name`, `service.version` and `deployment.environment`.

At run completion, query the approved OTLP backend through a provider-specific adapter implementing one small provider-neutral interface. The adapter is read-only and returns:
- Backend identity and query interval.
- Exact run ID and source SHA filters used.
- Query execution timestamp and data freshness/watermark.
- CPU, memory/RSS, PostgreSQL pool usage/wait, Memgraph/Bolt latency, outbox oldest age/consumer lag, request latency/status, collector/exporter queue and dropped-record metrics.
- Missing series, partial responses, rate limits, query errors and completeness flags.

Do not expose backend credentials to the load generator if a separate evidence collector can perform the query. No direct production database credentials are granted to the generator. If query completeness, run/SHA filtering or freshness cannot be proven, set `OBSERVATION_INCOMPLETE`.

The existing manifest validator remains the declaration gate. Add schema fields only if required, with strict validation, compatibility tests and no default provider. Do not silently change the current OTLP/HTTP contract.

## 6. Stop-condition controller

Implement the state machine and candidate thresholds in [the Qualification Stop-Condition, OTLP and Immutable Evidence Contract](QUALIFICATION-TELEMETRY-AND-EVIDENCE-CONTRACT.md).

The controller consumes runner observations plus target-side telemetry; it must not synthesize server-side metrics. It records the first stop reason and makes terminal states monotonic. A confirmed target threshold/invariant breach stops as `ABORTED_STOP_CONDITION`; collector/query unavailability, stale data, incomplete results, or run/SHA mismatch stops as `ABORTED_TELEMETRY_UNAVAILABLE` and sets evidence status `OBSERVATION_INCOMPLETE`. These are distinct terminal causes; both exit non-zero and remain non-passing even if later samples recover.

## 7. Evidence bundle

Produce a source-bound run bundle containing:
- Runner summary and bounded route/status/latency histograms.
- Scenario manifest, deterministic seed and digest.
- Redacted approval/run configuration.
- Target OTLP query snapshot with backend/query/freshness metadata.
- Stop-condition timeline and terminal state.
- `npm run observability:deployment:validate` output and manifest digest.
- SHA-256 manifest and signing verification reference.
- Immutable storage object/version references and retention-lock verification.

Use the shared evidence finalizer after every producer has completed. Do not store raw payloads or credentials. Evidence is `OBSERVATION_ONLY`; no automatic capacity PASS is emitted.

## 8. Test plan

Unit and integration coverage must include:
- Deterministic scenario selection across seeds, route weights and concurrency changes.
- Aggregate RPS invariant independent of worker count.
- Bounded histogram and percentile boundary behavior.
- Token expiry/auth failure and tenant/site identity mismatch.
- Idempotent mutation success, timeout ambiguity, reconciliation and duplicate-prevention.
- Stop-controller thresholds, rolling windows, sample minima, consecutive intervals and telemetry loss.
- OTLP query completeness, stale watermark, wrong SHA/run ID and partial series.
- Cancellation, graceful bounded drain and evidence finalization after abort.
- Evidence signature/digest mismatch, incomplete producers, attempted overwrite and WORM retention denial.
- No token, cookie, PII or request body in reports/logs.

Hosted Node 22/24, PostgreSQL/Memgraph integration, CodeQL, browser/accessibility and evidence-consolidation checks must pass on the exact PR head. A controlled staging dry-run is a separate gate after approvals; unit tests do not replace it.

## 9. Implementation checkpoint — 11 December 2026

- Predecessor PR #467 merged at `92ea65bc9ca781f3e94f80e3e1a735abd5698ca4`; the current feature work is isolated on `feat/stage-2-authenticated-load-scheduler-2026-12-10`, based on main `570129e949ee52ba1d100eca01327b6e3ce80505`.
- The observation-only runner now uses one global monotonic start coordinator, skips overdue slots after pauses, stops fail-closed on scheduler failure, aborts active request signals, and reports explicit lifecycle accounting. It remains a single-path unauthenticated GET utility.
- Focused load-qualification tests pass 15/15. The local repository suite reports 1,251 total: 1,247 passed, 1 failed, and 3 skipped; the remaining failure is the SAST test's inability to resolve declared, lockfile-pinned `acorn@8.19.0`, which is not installed in this worktree's `node_modules`. `node scripts/verify.js` passed (243 required paths and 343 JavaScript files syntax-checked).
- Authentication, multi-route scenario execution, the terminal stop-condition controller, target-side OTLP correlation, immutable remote evidence and the approved staging workload contract are not implemented. No staging load, soak, fault-injection or restore run has been performed.

## 10. Delivery sequence

1. Complete owner-led review and regression coverage for the shared scheduler and request lifecycle; keep the implementation isolated until the focused and repository checks are understood.
2. Add the versioned declarative scenario model and synthetic-identity authentication adapter without enabling live workload execution.
3. Implement the terminal stop controller and read-only OTLP query adapter with strict run/SHA correlation and bounded failure handling.
4. Keep live workload execution disabled until environment, workload, SLO, telemetry, secret-handling and operational contracts are explicitly approved.
5. Run a low-rate authenticated dry-run only after those approvals; verify correlation and evidence completeness before requesting a separately approved measured workload window.
6. Feed measured runtime/data bottlenecks into issue #462 and preserve #24 as the operational qualification gate.

## 11. Acceptance criteria

- One shared global scheduler; no duplicated pacing logic.
- Deterministic, bounded, authenticated workload with disposable test data and safe idempotency.
- Verified server-side OTLP correlation on exact run ID and source SHA.
- Fail-closed stop behavior and immutable, signed, source-bound evidence.
- Exact-head hosted CI and owner-led review pass. Independent assurance requirements tracked by #14 and #25 remain separate, open gates and must not be represented as completed by maintainer review or CI.
- No package/runtime dependency, schema/migration, release version, tag or deployment change unless a separately reviewed implementation necessity is demonstrated.
- Production remains `NOT_PRODUCTION_CERTIFIED / NO-GO` until all independent gates close.
