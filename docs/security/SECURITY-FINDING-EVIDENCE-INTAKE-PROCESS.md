# Security Finding Evidence Intake and Reconciliation Process

**Status:** Proposed internal operating process; not a certification or historical vendor-data replacement.  
**Prepared:** 18 December 2026

## 1. Purpose and boundaries

This process defines the minimum evidence needed to turn a scanner observation into a reviewed, revision-bound finding and defensible disposition. It applies to internally generated SAST/secret-scanner results and provides a safe intake path if detailed historical records become available.

It does not claim parity with Aikido, CodeQL, or independent security assessment. It does not authorize vendor API access, credential provisioning, external scans, automated remediation, automatic issue closure, risk acceptance, production promotion, or CI-gate changes. The [Aikido evidence runbook](AIKIDO-EVIDENCE-EXPORT-AND-RECONCILIATION-RUNBOOK.md) remains archived, not an active vendor procedure.

## 2. Evidence record requirements

Create one record per distinct finding. Preserve raw output in an access-controlled evidence store and link a redacted record from the issue/PR. Never put secret values, bearer tokens, private keys, unsafe source excerpts or sensitive payloads in GitHub, CI logs, commits or ordinary documentation.

| Field | Requirement |
|---|---|
| Identity | Stable scanner ID/fingerprint; preserve vendor ID/group ID only when actually supplied. Never synthesize vendor identifiers. |
| Classification | Rule ID/name, weakness mapping where supported, severity, confidence, scanner/version/rule-pack. |
| Source | Repository, branch, exact full commit SHA, UTC collection time, scan/run/artifact IDs. |
| Location | Repository-relative path and line range; symbol/callsite only when reliably resolved. |
| Evidence | Redacted source-to-sink/boundary explanation and minimum safe reproduction evidence. |
| Coverage | Enumerated/parsed files, unsupported inputs, exclusions, parser errors, resource-limit hits, truncation and completeness. |
| Lifecycle | First/last observed times, status transitions and linked remediation/test evidence. |
| Ownership | Accountable owner, review date, disposition and rationale. |

A finding without an exact source revision or sufficient location/evidence remains an unverified lead. CLEAN means only that enabled rules did not match within declared coverage.

## 3. Intake and triage

1. **Preserve:** retain raw output, immutable run/artifact identity, collection time and SHA-256 manifest in approved restricted storage.
2. **Normalize:** map to the shared internal finding contract; preserve original identifiers and redact before broad sharing.
3. **Validate scope:** verify repository, branch, source SHA, scanner/rule version, language support and coverage. Never silently map an older finding to current main.
4. **Reproduce:** inspect the exact source revision and trace source, validation/authorization boundary, safe wrapper and sink. A rule-name match alone is not proof of exploitability.
5. **Deduplicate:** merge only on stable identity or reviewed common-root-cause evidence; preserve occurrence locations and revisions.
6. **Prioritize:** consider severity, confidence, reachability, trust boundary and exposure. Record uncertainty explicitly.
7. **Disposition:** use a controlled state below, with owner, date and rationale.
8. **Remediate and verify:** use a narrow issue/PR, regression coverage, relevant tests and scanner evidence on the exact resulting revision. A merged PR alone does not prove resolution.
9. **Close evidence:** update only after required post-change evidence exists; preserve history.

## 4. Controlled dispositions

- **Confirmed:** source-to-sink or policy violation reproduced or supported by direct evidence.
- **False positive:** concrete safe-wrapper, validation, reachability or semantic rationale demonstrates the reported condition is not vulnerable.
- **Accepted risk:** authorized risk owner explicitly accepts a defined residual risk with rationale, compensating controls, expiry/revisit date and accountable owner.
- **Duplicate:** link canonical record and explain common root cause; preserve duplicate identity/location.
- **Stale / not present:** condition is absent from the examined revision; record revision and evidence.
- **Unverified / insufficient evidence:** identity, location, source revision or supporting evidence is missing. This is unresolved intake, not a final disposition.

A clean scan, aggregate count reduction, merged change, expired alert or missing vendor export is not a per-finding disposition.

## 5. Historical aggregate-only baseline

The 20 November 2026 Aikido PDF snapshot referenced by issue #234 reports 12 open SAST findings (3 High, 5 Medium, 4 Low) and one Low secret-history finding. The available report is aggregate-only: no individual IDs/fingerprints, rules, source locations, affected commits or per-finding lifecycle states.

All 13 historical records therefore remain **unverified / insufficient evidence**. No identity, remediation, false-positive, accepted-risk or stale disposition is inferred. Internal scanners and source reviews are forward-looking controls; they do not retroactively reconcile those vendor records. Issue #234 remains open until individual evidence is available or an explicitly authorized governance decision changes its scope.

If a detailed historical export is later supplied through an approved channel, preserve it in restricted storage, validate repository identity and timestamps, redact sensitive content, then apply Sections 2–4 one record at a time. Do not provision vendor credentials as part of this process.

## 6. CI and release safeguards

- Internal SAST and secret scanning remain read-only and report-only/non-blocking unless a separate maintainer-approved rollout decision changes that state.
- CodeQL, dependency audit, SBOM, provenance/attestation, integration, browser/accessibility and existing release evidence controls remain active.
- Partial coverage, parser errors, unsupported inputs, resource limits and output truncation must never be presented as CLEAN.
- No broad suppressions, scanner weakening, auto-closure, auto-merge or automatic risk acceptance.
- This documentation process does not change runtime behavior, dependencies, lockfiles, schema, migrations, package version, release, deployment or production configuration.

## 7. Review cadence

For each active scanner rule pack, retain dated reviews of rule intent, sources/sinks/wrappers, confidence/severity rationale, limitations, fixtures, real-source findings reviewed, deterministic JSON/SARIF, bounded-resource behavior, hosted performance (revision/runtime/runner/raw samples), unresolved gaps and owner.

Synthetic-corpus precision is not field precision/recall. Performance runs on differing revisions are comparable observations, not a controlled benchmark. A clean report is not proof of absence.

## 8. Related tracking

- [#443](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/443) — internal assurance replacement.
- [#445](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/445) — internal JS/TS SAST and rollout evidence.
- [#234](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/234) — historical Aikido reconciliation.
- [#14](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/14) and [#25](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/25) — separate independent assurance gates.
