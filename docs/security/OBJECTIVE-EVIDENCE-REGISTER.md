# Objective Evidence Register

> **Purpose:** Durable reference identifying where objective, reviewable evidence is required before security, operational, release, or production-readiness claims are made.
>
> **Snapshot date:** 2026-12-12
> **Operating model:** Solo-developer, owner-led engineering. Independent PR reviewers and external assessors are not assumed or required for routine development. Internal verification must be labelled accurately and never represented as independent assurance.
> **Current release posture:** **NOT_PRODUCTION_CERTIFIED / NO-GO**. This register does not change any issue, release, deployment, or certification status.
> **Verified mainline snapshot:** `4e2759e3064787da2ff8f6b857aa1dd951dc73ba` after PR #485; latest runtime-bearing application SHA is `d3c09da4547ba74112fa4a3b43e1b0a79d601fe9` (PR #484). Exact-main workflow [#48952447902](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902) passed 9/9, including CodeQL, browser/accessibility, PostgreSQL/Memgraph, Node 22/24, hosted non-blocking SAST diagnostics on both runtimes, signed lockfile/SBOM attestation and evidence consolidation. Canonical readiness artifact [#16606789803](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/48952447902/artifacts/16606789803) records **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, with `readyForProduction=false`; PostgreSQL/Memgraph passed 273/273 with zero skips and 22/22 fresh plus 22/22 idempotent migrations. SAST 0.6.5 / rules 2026-12-12.1 is CLEAN/complete on this exact main for both supported runtimes, zero findings and zero expression-limit hits across three same-SHA samples per runtime; these are bounded scanner observations, not proof of absence, precision acceptance or rollout approval. PR #484 hardens credential-bearing redirects and production media S3 custom endpoints; PR #485 makes expression-limit reporting actionable. Remaining destination policy is recorded in [OUTBOUND-EGRESS-BOUNDARY-INVENTORY.md](OUTBOUND-EGRESS-BOUNDARY-INVENTORY.md). This remains automated source-bound CI evidence, not production certification, independent assessment, load/soak qualification, or backup/restore qualification.

## 1. How to use this register

For each applicable control:

1. Identify the exact candidate commit SHA and target environment.
2. Record the check, command or workflow URL, date, operator, environment/configuration, outcome, totals including skips, limitations, and artifact digest where available.
3. Retain raw output or a machine-readable artifact, not only a prose summary.
4. Link evidence to the issue, PR, release candidate, or decision it supports.
5. Re-run evidence when the source SHA, dependency graph, configuration, infrastructure, or relevant environment changes.
6. Mark missing, skipped, stale, or unverified evidence as such. Do not infer a pass from the absence of a failure.

### Evidence labels

| Label | Meaning |
|---|---|
| OWNER_VERIFIED | Owner performed and recorded the check against a stated SHA/environment. |
| AUTOMATED_CI_PASS | Named CI workflow completed successfully for the exact SHA and run attempt. |
| TARGETED_REGRESSION_PASS | A defined threat/failure scenario has a reproducible passing test. |
| NOT_RUN / SKIPPED | The check did not execute; it is not a pass. |
| MISSING_EVIDENCE | Required artifact or proof has not been produced or retained. |
| INDEPENDENT_REVIEW_NOT_PERFORMED | No independent assessment occurred. Distinct from owner verification. |
| NOT_APPLICABLE | The control does not apply to this candidate; record why. |

## 2. Evidence register

The rows below identify evidence required before making the corresponding claim. They are target evidence contracts, not statements that artifacts currently exist or have passed.

| Area / decision | Objective evidence to retain | Minimum acceptance / validation | Current reference or gate |
|---|---|---|---|
| **Source integrity and traceability** | Repository URL; branch; base and head full SHAs; clean/dirty status; complete diff; commit metadata; submodule SHAs; dependency/lockfile diff. | Candidate is based on the intended maintained branch; reviewed diff matches committed files; no unexplained generated or dependency changes. | Every security-sensitive PR and release candidate. |
| **Build, tests and static checks** | Exact CI workflow/run URL and attempt; job matrix; command output; test totals, failures and skips; coverage where required; lint/type/build outputs. | Required jobs pass on the exact candidate SHA. Skips are listed with reasons and do not count as passes. | PR checks and exact-main validation. |
| **Tenant route and capability inventory** | Generated artifacts/security/tenant-isolation-route-inventory.json; catalog; capability map; generator/check output; source and test references. | Generator is deterministic; freshness check passes; route/source/test anchors resolve. Inventory is a navigation/drift aid only—not proof of exhaustive discovery or tenant isolation. | PR #470 updates F1.105/F1.106 inventory references; generated inventory is not an assessment. |
| **Tenant isolation and authorization behavior** | Synthetic multi-tenant fixtures; actor/role matrix; route/worker/webhook/CLI/realtime coverage; request cases; response bodies/headers; before/after database and object snapshots; outbox, audit, cache, graph, Redis/realtime and provider-side-effect evidence as applicable. | Positive same-tenant and negative cross-tenant controls; selector-conflict rejection before side effects; non-disclosing foreign-ID behavior; no unauthorized state/effect changes; concurrency/revocation cases for affected flows. | Issue #14 remains OPEN / NOT PERFORMED for independent tenant/site assessment. Owner tests do not satisfy its independent evidence contract. |
| **Platform-wide security assessment** | Threat model and scope; deployment/configuration baseline; attack-surface inventory; identity/secret/network/storage/queue/provider controls; findings register; remediation and retest records; accepted residual-risk decision. | Every in-scope platform boundary has traceable evidence; unresolved findings are explicitly dispositioned by the authorized owner. | Issue #25 remains OPEN / NOT PERFORMED for independent platform assessment. |
| **Dependency, license and supply-chain governance** | Lockfile; SBOM; provenance/attestation verification; dependency scanner outputs; license inventory and obligations review; exception/risk decisions; package/distribution scope decision. | Exact-SHA artifacts verify; high/critical findings and license obligations have documented dispositions; package/distribution claims match the actual release model. | Issue #23 remains OPEN / PARTIAL. Exact-main lockfile/SBOM attestation passed in workflow #48892681449; remaining license, distribution and dependency-risk governance is still open. |
| **Product scope and provider qualification** | Approved product/release scope; provider matrix; provider configuration and IAM evidence; secret-manager integration evidence; webhook/signature/idempotency tests; egress/SSRF controls; failure-mode tests. | Every enabled provider and feature has an explicit owner-approved scope and tested security/operational contract. Unconfigured providers remain disabled/fail-closed; no real secret is exposed in evidence. | Issue #13 remains open for the 0.6.2 scope/provider decision. |
| **Performance, capacity and resilience** | Staging load/soak plan; workload model; environment sizing/configuration; raw metrics and logs; latency/error/saturation results; queue/backlog behavior; resource ceilings; failure-injection records. | Agreed workload and duration completed; thresholds and deviations documented; recovery and degradation behavior measured. Unit tests or ordinary CI are not load/soak evidence. | Issue #24 remains open for load/soak, fault injection, and backup/restore evidence. |
| **Fault injection and recovery** | Approved fault matrix; exact environment; injected failure and timing; service/queue/database/object-store observations; recovery logs; data-integrity comparisons; residual-loss measurements. | Relevant component, dependency, network, worker and storage failures exercised in isolated non-production infrastructure; recovery demonstrated and repeatable. | Issue #24. Never run destructive tests against production or customer data. |
| **Backup and restore** | Backup job/configuration; immutable backup identifier and timestamp; retention/encryption evidence; restore procedure; isolated restore logs; row/object counts and integrity checks; measured RPO/RTO. | Restore from a retained backup into an isolated environment; verify application consistency, tenant boundaries, object references, and documented RPO/RTO. A successful backup job alone is not restore proof. | Issue #24. |
| **Deployment, migration and rollback** | Deployment runbook; environment/configuration inventory; migration plan and logs; forward/backward compatibility evidence; rollback rehearsal; post-rollback health and data-integrity checks. | Rehearsed on representative non-production infrastructure; operators can detect failure, halt, roll back or recover without undocumented manual steps. | Issue #26 remains open for deployment, migration, rollback and recovery rehearsals and named operating/release ownership. |
| **Operational ownership and governance** | Named owner and escalation responsibilities; access-control review; incident response and communications procedure; change/approval records; capacity and continuity decisions. | Responsibilities and authority are explicit and accepted; operational procedures exercised or tabletop-tested; no implied team or independent reviewer is listed. | Issue #26; governance/funding decisions remain subject to their own authority and evidence. |
| **Release readiness and certification** | Release candidate SHA/tag; version and changelog; all applicable evidence above; issue-gate disposition; CI and supply-chain artifacts; deployment/rollback/restore records; final owner decision and rationale. | Every required gate is satisfied with current evidence or explicitly remains a blocker. A documentation update, green PR CI, or maintainer self-review alone cannot establish production readiness. | Package 0.6.2 remains private/unreleased. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED. |

## 3. Tenant-isolation evidence: minimum observable record

For every relevant denied cross-tenant operation, capture applicable items—not only the HTTP status:

- **Identity and authorization:** synthetic actor, tenant membership, role/capability, session state, and authorization decision.
- **Request surface:** method, route/handler, tenant selectors, supplied identifiers, and relevant headers/body fields (with secrets redacted).
- **Response:** status, stable error code, body and headers; confirm no foreign metadata is disclosed.
- **Authoritative state:** before/after PostgreSQL rows and relevant version/status/timestamp values for both tenants.
- **Side effects:** outbox/events, audit, email/notification, task, webhook receipt, payment/provider invocation, plugin runner, and external request counts as applicable.
- **Storage and derived state:** object metadata and byte hashes, variants, temporary URLs, graph projection, caches, Redis keys/channels/leases, realtime subscriptions and delivery queues as applicable.
- **Positive control:** prove the legitimate actor can still perform the allowed operation in their own tenant.
- **Concurrency and lifecycle:** duplicate/replayed requests, revocation during operation, stale sessions, retries, and transaction rollback where relevant.

Use synthetic tenants and disposable infrastructure. Never include credentials, raw tokens, customer data, or sensitive provider configuration in committed evidence.

## 4. Evidence quality and retention rules

A useful evidence record answers:

- **What** was tested or inspected?
- **Why** does it support the claimed control?
- **Which exact SHA** and configuration were tested?
- **Where and when** did it run?
- **Who or what** performed it (owner, automation, or independent assessor)?
- **What was the result**, including totals, skips, failures and limitations?
- **Where is the raw artifact**, and what is its digest?
- **What changed** since the evidence was produced, and is it still applicable?

Prefer machine-readable artifacts plus a concise human-readable report. Store artifacts under the appropriate artifacts/evidence/ or report directory using established naming conventions. Avoid committing secrets, personal data, live customer records, or unredacted operational logs.

Evidence is stale when its source SHA, dependencies, configuration, infrastructure, threat surface, or operating procedure has materially changed. Re-run affected checks; do not copy an old pass to a new SHA.

**Workflow-attempt consistency:** Evidence manifests are bound to both the source SHA and the GitHub Actions `run_attempt`. If a workflow reruns only failed jobs, successful producer jobs may still carry manifests from an earlier attempt; the evidence consolidator must reject that mixed-attempt bundle. After a failed-job-only retry, start a fresh full workflow run (or rerun all producer jobs together) before treating consolidated evidence as a pass. Never edit manifest metadata to make different attempts appear equivalent.

## 5. Owner-led review model and independent-assurance boundary

This is a solo-developer project. The implementation owner may perform code review, threat analysis, test design, CI verification, and operational rehearsals. Record these as owner-led/internal evidence, even when rigorous and reproducible.

- Independent PR approval is not a default workflow requirement.
- Do not invent or imply a second reviewer, external assessor, or peer approval.
- Do not label owner self-review as independent assurance.
- Issues #14 and #25 remain NOT PERFORMED for independent assessment unless their defined independent criteria are actually completed and accepted.
- The absence of an independent reviewer does not itself block ordinary development; it does not waive objective production controls or turn an incomplete assessment into a pass.
- Do not populate an independent-review evidence contract with owner-generated test output.

## 6. Current known gates and follow-up

Statuses below reflect project context recorded for this reference date; verify live issue state and exact current-main SHA before making a new release decision.

| Gate | Known status | What must change before it can be called complete |
|---|---|---|
| #14 — independent tenant/site review | OPEN / NOT PERFORMED | Its independent assessment criteria are completed and accepted; do not substitute maintainer evidence. |
| #25 — independent platform assessment | OPEN / NOT PERFORMED | Its independent assessment criteria are completed and accepted; do not substitute maintainer evidence. |
| #23 — dependency/license/distribution governance | OPEN / PARTIAL; exact-main lockfile/SBOM attestation passed in workflow #48952447902; current SBOM is 200 components / 201 dependency records with license metadata, but qualified human review remains outstanding | Review license texts/notices, GPL/LGPL distribution compatibility, optional Sharp platform packaging, source correspondence and dependency-risk dispositions; preserve exact-SHA attestation artifacts. |
| #13 — 0.6.2 scope/provider decision | OPEN | Authorized scope/provider decision and supporting qualification evidence are recorded. |
| #24 — load/soak, fault injection, backup/restore | OPEN; CI integration checks passed, but no qualification exercise was run | Approved workload/SLO contract, measured non-production load/soak and fault-injection exercises, isolated full restore, and RPO/RTO evidence satisfy agreed criteria. |
| #26 — operating/release ownership and operational rehearsals | OPEN | Ownership is explicit and deployment, migration, rollback and recovery rehearsals are evidenced. |

Other governance or funding controls remain governed by their own issues and approvals. This register is not authorization to hire an assessor, engage a vendor, spend funds, use production data, deploy, publish, or certify.

## 7. Candidate evidence-record template

Copy this template into the relevant issue, report, or evidence manifest:

~~~yaml
evidence_id: "<stable-id>"
control_area: "<tenant-isolation|supply-chain|backup-restore|...>"
claim: "<specific claim this evidence supports>"
status: "NOT_RUN"
evidence_type: "OWNER_VERIFIED" # or AUTOMATED_CI_PASS / TARGETED_REGRESSION_PASS
repository: "GoldenObsidianLLC/VirgoScorpio-Hub"
commit_sha: "<full-40-character-sha>"
branch_or_tag: "<ref>"
environment: "<local|CI|disposable-staging; include relevant configuration>"
operator: "<owner|automation; identify workflow>"
executed_at: "<ISO-8601 timestamp>"
command_or_workflow: "<exact command and/or URL>"
result:
  passed: 0
  failed: 0
  skipped: 0
  total: 0
limitations:
  - "<known coverage or environment limitation>"
artifact_paths:
  - "<repository-relative path or durable artifact URL>"
artifact_sha256: "<digest, if available>"
follow_up_issue: "<issue URL or null>"
~~~

Do not use INDEPENDENT_REVIEW_PASS unless a genuinely independent assessment has been performed, reviewer independence and scope are documented, and the authorized gate owner has accepted its result.

## 8. Related project references

- [Maintainer-Led Security Assurance](./MAINTAINER-LED-SECURITY-ASSURANCE.md) — internal assurance workflow, terminology and explicit production boundary.
- [Tenant Isolation Independent Review Matrix](./TENANT-ISOLATION-INDEPENDENT-REVIEW-MATRIX-2026-11-10.md) — detailed tenant route/flow challenge matrix and independent-review worksheet.
- [Tenant Isolation Route Capability Map](./TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md) — maintainer-declared route/capability coverage map.
- [Tenant Isolation Route Inventory](../../artifacts/security/tenant-isolation-route-inventory.json) — generated source-anchored inventory; not proof of exhaustive coverage.
- [Issue #14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14), [Issue #25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25), [Issue #23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23), [Issue #24](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/24), [Issue #26](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/26), [Issue #462](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/462) (closed discovery/sequence record), [Issue #486](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/486) (Stripe timeout/idempotency engineering follow-up).

---

**Decision rule:** If a claim cannot be tied to current, exact-SHA, reproducible objective evidence, record it as unverified or missing. Do not promote a development-preview result into a production-readiness or certification claim.
