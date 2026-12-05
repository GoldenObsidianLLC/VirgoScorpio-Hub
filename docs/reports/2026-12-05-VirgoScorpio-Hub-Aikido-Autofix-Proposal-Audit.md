# Aikido Autofix Proposal Audit — 5 December 2026

**Repository:** [GoldenObsidianLLC/VirgoScorpio-Hub](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub)  
**Audit source baseline (main before PR #436):** `7e542ea50e40ae02cd9660a94a79afb35fdc4c96`
**Post-audit exact-main CI:** [workflow #47535823374](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47535823374) — **7/7 jobs passed**

**Vendor evidence baseline:** Aikido Security report generated 20 November 2026; see the [historical aggregate triage report](2026-11-20-AIKIDO-SECURITY-AUDIT-TRIAGE-REPORT.md).  
**Disposition:** PR-proposal inventory and successor review completed; vendor-finding correlation remains incomplete. This report does not mark any Aikido finding resolved.

## 1. Executive result

The complete Aikido-generated proposal range [#237–#276](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/277) has terminal GitHub state:

- **27 merged** as submitted.
- **13 closed without merge**, each superseded by a merged implementation listed below.
- **0 open** in this 40-PR range.

The 20 November Aikido report separately records 12 open SAST findings (3 High, 5 Medium, 4 Low), one Low secret-history finding, and four dependency findings (3 Medium, 1 Low). The PDF supplies aggregate counts, not individual scanner records. The 40 repository proposals cannot be assumed to map one-to-one to the 13 currently open SAST/secret-history records or to the report's three-month activity totals.

This audit reconciles proposal state and selected code-level successor evidence. It is **not** a full re-review of every historical patch, an independent security assessment, or evidence of an Aikido rescan.

## 2. Proposal disposition

### Merged proposals

The following 27 PRs are merged to main:  
[#237](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/237), [#239](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/239), [#240](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/240), [#242](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/242), [#243](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/243), [#245](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/245), [#248](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/248), [#249](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/249), [#250](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/250), [#251](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/251), [#252](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/252), [#253](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/253), [#254](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/254), [#256](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/256), [#257](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/257), [#258](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/258), [#260](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/260), [#261](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/261), [#262](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/262), [#263](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/263), [#264](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/264), [#265](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/265), [#266](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/266), [#267](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/267), [#269](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/269), [#270](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/270), and [#275](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/275).

A merged PR confirms that its code proposal reached main. It does not independently identify an Aikido scanner record or prove that a vendor finding is closed.

### Closed proposals and merged successors

| Closed proposal | Merged successor | Reconciled proposal scope |
|---|---|---|
| [#238](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/238) | [#260](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/260) | Account-wide MFA retry budget and challenge-retention policy consolidated together. |
| [#241](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/241) | [#286](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/286) | Page/custom-record content-type isolation rebuilt with transaction-time predicates and regression coverage. |
| [#244](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/244) | [#288](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/288) | Community moderation authorization revalidation and PostgreSQL race coverage. |
| [#246](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/246) | [#304](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/304) | Per-site retained-library quotas and reservation/derivative lifecycle. |
| [#247](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/247) | [#293](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/293) | Public media variants bound to the source asset version. |
| [#255](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/255) | [#289](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/289) | Server-enforced confidential classification for external AI. |
| [#259](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/259) | [#290](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/290) | Final document authorization revalidation after asynchronous WebSocket sync. |
| [#268](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/268) | [#257](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/257) | Firewall rule quotas consolidated with tenant-scoped policy/cache controls. |
| [#271](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/271) | [#257](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/257) | Firewall policy load state and fail-closed refresh behavior consolidated. |
| [#272](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/272) | [#283](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/283) | Scheduler abort-listener cleanup against the production helper. |
| [#273](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/273) | [#296](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/296) | Constant-cost password verification for unknown/malformed accounts. |
| [#274](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/274) | [#306](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/306) | Durable PostgreSQL-backed password-reset queue; the original proposal's parse-time and in-memory handoff defects were not merged. |
| [#276](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/276) | [#257](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/257) | Firewall cache-generation race consolidated with quota and fail-closed handling. |

These successor links establish the engineering disposition of the proposal PRs. They do not establish scanner-fingerprint identity.

## 3. Targeted current-main source verification

The former #246 storage-quota proposal is not an unimplemented open gap in current main: its replacement F1.73 / [PR #304](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/304) merged at `b08fee39332d11fef40115d3d5eb3fb6ec4b878e`. Current source configures per-site byte/object limits in `apps/api/src/server.js`, serializes quota accounting with a site-scoped PostgreSQL advisory lock in `packages/library/src/file-store.js`, fails closed when quota checks cannot be verified, and has focused unit plus hosted integration coverage in `test/library-quota-enforcement.test.js` and `test/integration/library-storage-quota.integration.test.js`. This verifies implementation presence, not the corresponding Aikido fingerprint or rescan disposition.

The firewall successors #257/#268/#271/#276 were consolidated into one implementation rather than merged independently. Likewise, the other closed proposals have explicit merged successors in the table above. Preserve those relationships; do not reopen stale bot branches or merge their superseded patches.

## 4. Scanner correlation remains unresolved

The material currently accessible for this project contains the 20 November aggregate Aikido PDF and repository PR/issue records, but not the per-finding SAST or secret-history export. PR description/discussion review confirms the gap:

- [PR #253](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/253) explicitly records that the aggregate snapshot lacks individual finding IDs/fingerprints, rule/CWE and source lines.
- [PR #257](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/257) explicitly says each proposal still needs mapping to a concrete scanner fingerprint, rule and source revision.
- The word “fingerprint” in [PR #263](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/263) refers to generated tenant-isolation test-inventory metadata, not an Aikido SAST finding fingerprint.
- [PR #270](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/270) describes a pentest observation but does not provide a vendor finding identifier, rule or CWE.
- [PR #237](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/237) concerns application bootstrap-secret replay; its title does not identify the separate Aikido secret-history record.

No exact Aikido issue/group/fingerprint-to-PR/source mapping is established by these records. The published Aikido [issue export API](https://apidocs.aikido.dev/reference/exportissues) supports exact repository filtering and all-status JSON/CSV pagination; its documented fields include issue ID, group ID, type, rule ID, severity, status, repository/branch, affected file, line range, CWE classes and detection/actionable/closure timestamps, but do **not** list an explicit fingerprint field. Use issue ID and group ID as vendor identifiers, retain the rule/source tuple, and use the documented [single-issue detail](https://apidocs.aikido.dev/reference/getissuedetail) and [issue-group detail](https://apidocs.aikido.dev/reference/getissuegroupdetails) routes for deeper context. For proposal linkage, correlate [AutoFix history](https://apidocs.aikido.dev/reference/listautofixhistory) with the [activity log](https://apidocs.aikido.dev/reference/listactivitylog), retaining task IDs, issue/group IDs, “autofix_pr_created” events and resulting PR URLs. A distinct scanner fingerprint should be recorded only if an individual detail record or workspace UI actually exposes one. No Aikido API credentials were available in this task, so no export or rescan was executed. No High finding is assigned to a particular proposal, and no secret-history record is declared remediated. Do not infer severity, duplicate relationships, false positives, or closure from PR titles or merge status.

## 5. Required next evidence

Use the [Aikido evidence export and reconciliation runbook](../security/AIKIDO-EVIDENCE-EXPORT-AND-RECONCILIATION-RUNBOOK.md) for endpoint parameters, credential handling, pagination, AutoFix/activity correlation, and domain-scan safety boundaries.

1. Export all 12 open SAST records and the one Low secret-history record from Aikido for the exact repository. Preserve Aikido issue ID and group ID, type, rule ID/CWE, severity, status, repository/branch, affected path and line range, first-detected/actionable/closed timestamps, evidence/data-flow excerpt and remediation guidance. Record a separate scanner fingerprint only when the individual issue detail exposes one. Redact secret values.
2. Retrieve each issue/group detail; map vendor identifiers to exact current source and the proposal/successor matrix above. Correlate Aikido AutoFix task history and activity-log “autofix_pr_created” events to GitHub PR URLs. Reproduce where practical; assign a technical owner and one of: confirmed, false positive, accepted risk, duplicate, or stale/not present. False-positive and accepted-risk decisions require a rationale and authorized reviewer.
3. Prioritize the three reported High SAST records. Verify source-to-sink path and security boundary before implementing a narrow shared fix and regression test. Rescan the exact remediation revision.
4. Investigate the Low secret-history record without publishing the secret. Establish whether it is active or was previously valid; revoke/rotate promptly if active and verify consumers before any history rewrite.
5. Preserve an exact-revision Aikido rescan run ID, timestamp, coverage and final disposition. Keep the four dependency findings under [#23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23), not folded into this SAST inventory.
6. For domain scan freshness [#235](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/235), first confirm the authorized asset identity and integration access; then inspect scan history and timestamp semantics. No new domain scan or scope expansion is evidenced by this audit.

Independent tenant/site review [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14), independent platform assessment [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25), and qualified dependency/license acceptance [#23](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/23) remain separate assurance gates.

## 6. Release and implementation boundary

This is a documentation and proposal-inventory audit only. No runtime code, tests, dependencies, lockfiles, schema, migrations, API contracts, or architecture behavior were changed. Package `virgoscorpio-hub@0.6.2` remains private and unreleased; no SemVer increment, tag, publication, deployment or production promotion is authorized.

The audit's pre-merge source baseline was `7e542ea50e40ae02cd9660a94a79afb35fdc4c96`. Aikido audit PR #436 then merged documentation-only at `5f1ac384e361dabfba28d2795641f780afd01ade`; exact-main [workflow #47535823374](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47535823374) passed **7/7 jobs** on that post-audit mainline. The exact-source readiness artifact [#15938613945](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47535823374/artifacts/15938613945) remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**, `readyForProduction=false`, **NOT_PRODUCTION_CERTIFIED / NO-GO**.

**Tracking:** [#234 SAST/secret-history](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/234), [#235 domain scan freshness](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/235), [#277 proposal batch](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/277), [#124 parent security tracker](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124).
