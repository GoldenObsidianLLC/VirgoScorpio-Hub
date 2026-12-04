# Plugin Registration Authorization Revocation — 4 December 2026

**Status:** Maintainer implementation candidate in [PR #418](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/418), linked to [issue #417](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/417) under parent [#124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124). PR #418 is open, unmerged and awaiting human review. This report is not an independent assessment or production approval.

## Finding and scope

On mainline baseline `f4ee5e00ddb89d4723f69d641cfb7c9c12e7e70a`, authenticated `POST /api/v1/plugins/register` checked `plugins:manage` before entering the PostgreSQL transaction. The transaction then serialized the per-site registration quota, upserted `plugin_installs`, and wrote the correlated `plugin.registered` audit event, but did not revalidate the effective capability before those protected operations.

This left a time-of-check/time-of-use window: role capability revocation could commit after request-time authorization while the upload/registration request continued using its stale preflight result. The finding is limited to plugin registration. The distinct plugin-listing read race was already addressed by PR #379 / issue #378. This candidate does not assert that every plugin lifecycle or invocation path has received independent review.

## Pre-fix reproduction

Test-only commit `2c0ea78143c795746e9982815acf51d8ca1676c7` was based on the original mainline source and added a deterministic hosted PostgreSQL characterization to the existing two-site plugin-registry integration fixture.

The test pauses a real authenticated registration request immediately after its successful `plugins:manage` preflight. An independent transaction locks the corresponding role row and removes the capability without committing. Resuming the request demonstrates the vulnerable behavior: the route returns HTTP 201 before the revocation commits, and both the tenant-scoped `plugin_installs` row and correlated `plugin.registered` audit record persist.

Hosted push workflow [#47360414952](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47360414952) passed the PostgreSQL/Memgraph integration suite: 272/272 tests across 47 serialized files, zero skips. This is the pre-fix reproduction evidence; it is not a post-fix result.

## Remediation

PR #418 reuses the existing `assertSiteCapabilityInTransaction` helper on the active registration transaction queryable. The definitive `plugins:manage` check executes before acquiring the per-site advisory quota lock and before quota reads, registry upsert, or audit insertion.

This preserves the repository's site-first authorization lock order and reuses existing transaction/audit patterns. It adds no authorization or transaction abstraction. Existing request validation, per-site quota behavior, upsert semantics, tenant predicates, audit atomicity, HTTP status/error/response shape, and plugin lifecycle behavior remain unchanged.

## Regression and validation

The two-site PostgreSQL fixture retains an active registration positive control and adds the post-preflight revocation barrier. On the fixed route, the registration must wait on the role authorization lock, then return the generic 403 without a `plugin` response field. The test also snapshots the existing registry row and `plugin.registered` audit history to prove the denied request changes neither.

Exact candidate head: `e79c0e45d4b044e163bbaff0bec2341c5bcb910e`.

- Push workflow [#47379891094](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47379891094) passed all applicable candidate jobs.
- PR-context workflow [#47385346858](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/47385346858) passed all applicable jobs on the same exact head.
- Both candidate contexts passed Node.js 22 and 24 (1,184/1,184 tests each), hosted PostgreSQL/Memgraph (272/272 across 47 serialized files, zero skips), browser/accessibility smoke, CodeQL, dependency audits with zero reported vulnerabilities, and candidate evidence consolidation.
- The feature-branch signed lockfile/SBOM attestation job was skipped by repository policy. Signed exact-main attestations and canonical readiness remain post-merge gates.
- Local `scripts/verify.js`, tenant-inventory freshness and `git diff --check` passed.

## Architectural and compatibility constraints

The remediation extends the established point-of-use authorization pattern: recheck the effective site capability inside the same short transaction that guards the protected database operation. The check precedes the plugin quota lock, maintaining the existing site-first ordering. The correlated audit write remains on the same transaction client. No database transaction is held across plugin runner or other external I/O.

No schema, migration, dependency, lockfile, public API, package-version or SemVer change is included. The private package remains `virgoscorpio-hub@0.6.2`.

## Assurance and release boundary

PR #418 remains open and unmerged; no human review submission is recorded. Candidate CI is maintainer/automation evidence only. The exact-main signed provenance/SBOM and canonical readiness checks must be re-run after merge.

Independent tenant/site review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED. Dependency/license review #23 remains PARTIAL. Parent #124 remains open. Production remains **NO-GO / NOT_PRODUCTION_CERTIFIED**. No tag, publication, deployment or production promotion is authorized.
