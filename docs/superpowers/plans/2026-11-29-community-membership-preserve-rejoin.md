# Community Membership Preserve-and-Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Codify the approved preserve-and-restore contract for community conversations with a focused, two-site PostgreSQL regression and synchronized documentation.

**Architecture:** Keep the existing runtime lifecycle and authorization gates unchanged. Add an integration contract test through the existing community workflow test harness, then reconcile the F1.75 threat model, roadmap, changelog, release evidence and a dated report.

**Tech Stack:** Node.js 22, `node:test`, PostgreSQL, existing VirgoScorpio Hub community/auth packages and Markdown documentation.

**Spec:** `docs/superpowers/specs/2026-11-29-community-membership-preserve-rejoin-design.md`

## Global Constraints

- Package version remains `0.6.2`, `private: true`, unreleased.
- Site membership gates access; it does not own or delete conversation membership, messages, or message notifications.
- Reuse existing route/API-context helpers and database transaction patterns; add no production helper, schema, migration, dependency, endpoint, or response contract.
- Site B state must be unchanged by the Site A removal/message/rejoin lifecycle.
- Local PostgreSQL integration is unavailable unless the expected opt-in environment variables are supplied; do not report a skipped local test as a live pass.
- Production remains NO-GO / NOT_PRODUCTION_CERTIFIED; #14 and #25 remain independent open assessments.

## Review Focus

1. **Message fan-out during recipient absence:** only non-left participants in the selected Site A conversation receive the new-message notification; the temporarily removed member is included.
2. **Access denial while absent:** Site A conversation, message, and notification inbox reads are denied, despite retained conversation membership and persisted notifications.
3. **Rejoin restoration:** the same conversation-member row, message, and notification remain available after site membership is restored; no duplicate history or replacement notification is created.
4. **Cross-site isolation:** Site B memberships, conversations, participants, messages, and notifications match the exact pre-scenario snapshot.
5. **Read-state preservation:** a notification read before removal retains its original `read_at` timestamp; attempts to mark it read while absent are denied; a message notification created during absence remains unread after rejoin.

---

### Task 1: PostgreSQL lifecycle contract regression and documentation

**Files:**
- Modify: `test/integration/community-workflows.integration.test.js`
- Modify: `docs/security/F1.75-COMMUNITY-MESSAGE-MEMBERSHIP-REVOCATION-THREAT-MODEL.md`
- Modify: `docs/ROADMAP.md`
- Modify: `CHANGELOG.md`
- Modify: `docs/RELEASE_READINESS.md`
- Modify: `docs/RELEASE-EVIDENCE.md`
- Create: `docs/reports/2026-11-29-VirgoScorpio-Hub-Community-Membership-Preserve-Rejoin-Regression.md`

**Interfaces:**
- Consumes: existing module-level `apiContext(options)` and `invoke(options)` helpers in `test/integration/community-workflows.integration.test.js`; existing routes for direct conversation create, message create, conversation/message reads, and notification inbox; raw pool access only for fixture lifecycle and ordered snapshots.
- Produces: one independently executable top-level PostgreSQL integration test named `site membership removal preserves conversation history and message notifications until rejoin`. No production interface changes.

- [x] **Step 1: Add the regression test first**

Add a new top-level test to `test/integration/community-workflows.integration.test.js` using the file's existing `enabled`, `apiContext`, and `invoke` helpers. Create two isolated sites, an active owner/manager and two active users with the required site memberships, and a direct conversation in each site.

Capture a stable Site B snapshot of `site_memberships`, `social_conversations`, `social_conversation_members`, `social_messages`, and `social_notifications`. On Site A, remove the recipient's site membership while keeping their conversation-member row. Have the other participant send a message. Assert the exact `community.message.new` recipient row exists for the absent user and references the new message; assert the conversation-member row remains present with `left_at IS NULL` and unchanged identity/join timestamp.

While absent, assert Site A conversation-list, message-list, and notification-inbox reads reject with the existing `ERR_VIRGOSCORPIO_HUB_SITE_ACCESS` / 403 preflight result. Assert the user's Site B conversation-list positive control still succeeds. Re-add the Site A membership; assert the original conversation and message are readable and the exact persisted notification is present and still unread. Compare the Site B snapshot byte-for-byte/deep-equal with its initial ordered result.

Before removal, create a Site A message notification for Bob and mark it read through the existing notification-read route. Record its persisted `read_at`; while Bob is absent, assert the same read route is denied and the timestamp is unchanged. After re-add, assert the original timestamp is preserved while the message notification created during absence remains unread. Use a unique slug/email per test and register cleanup with `t.after`. Do not make runtime edits.

- [x] **Step 2: Run the focused integration test to establish current behavior**

Run: `node --test test/integration/community-workflows.integration.test.js`

Expected in an environment without `DATABASE_URL` and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true`: the test is reported as skipped by the file's existing opt-in guard, not passed live. When the opt-in database is available, expect the new regression to pass and have zero skips.

- [x] **Step 3: Verify no runtime change is required**

Inspect the production diff and confirm `packages/community/src/workflows.js`, `packages/auth/src/service.js`, migrations, schemas, dependencies, and API contracts are unchanged. If the new live regression fails against current main, stop before changing runtime and diagnose the specific mismatch against the approved contract.

- [x] **Step 4: Reconcile the security contract and current documentation**

Document the approved policy and regression path in the F1.75 threat model. Update the roadmap to mark the #124 contract decision as approved and the regression as the current maintainer increment. Add an unreleased 0.6.2 changelog entry. Keep the validated application/readiness baseline (#359 / SHA `1d576793e4d00037cfef9b014a97ee06771a5a42`) distinct from current docs-only main (#360 / SHA `c162bb9d930987d960d222c2f19eaa5b71445cfa`) and its exact-main workflow #46317875132. Record all actual test outcomes and the absence of runtime/schema/SemVer changes in the new report.

- [x] **Step 5: Run layered verification**

Run:
- `node --check test/integration/community-workflows.integration.test.js`
- `node --test test/integration/community-workflows.integration.test.js`
- The `npm` executable was denied by the connected computer's local command policy. The equivalent verification/unit commands were run directly with `node`; the full unit suite passed 1,159/1,162 with zero failures and 3 Windows-specific skips. `npm run check` itself was not run.
- `node scripts/verify.js`
- `node scripts/generate-tenant-isolation-route-inventory.js` (refresh generated source/test hashes; route/test-reference counts should remain unchanged)
- `node scripts/generate-tenant-isolation-route-inventory.js --check`
- Markdown relative-link validation for every changed Markdown file: 202 links across 10 Markdown files, zero broken targets.
- `node scripts/verify.js`: passed 241 required paths / 319 JavaScript syntax files.
- `node scripts/generate-tenant-isolation-route-inventory.js --check`: passed; 28 families / 80 patterns / 22 source files / 61 referenced tests.
- `node --test --test-concurrency=1 test/community-workflows.test.js`: 21/21 passed.
- Full unit suite: 1,159 passed, zero failed, three Windows-specific skips.
- Live PostgreSQL integration: skipped locally due missing opt-in environment; hosted CI must run this candidate test with zero skips.
- `git diff --check`

Expected: all executable local checks exit 0. Clearly record that live PostgreSQL has not been exercised locally when the opt-in environment is absent. Do not count a skipped database test as a live pass; require hosted PostgreSQL CI to execute the new test with zero skips.

Hosted verification completed on code-bearing commit `0755885aa1a33df9862695314b6dec5c4ac82508`: push workflow #46341158569 and PR workflow #46341164758 passed all applicable jobs. The PostgreSQL/Memgraph job passed 219/219 tests across 39 serialized files with zero skips; the community workflow file passed 2/2, including the preserve/rejoin regression. Node 22/24, browser/accessibility, CodeQL and evidence consolidation passed. Branch/PR dependency attestation was skipped by design.

- [x] **Step 6: Commit, push, and open a review PR**

Create one focused commit containing the regression and associated documentation. Push branch `test/community-membership-preserve-rejoin-2026-11-29` and open a PR titled `test(community): preserve conversations across site membership rejoin`. In the PR body, explain the approved contract, list validation and the local database limitation, state that runtime behavior is unchanged, and include `Part of #124` rather than a closing keyword because #124 remains the wider hardening parent. Leave the PR open for review; do not merge without the repository's required independent review.

**Commit:**

```bash
git add README.md CHANGELOG.md artifacts/security/tenant-isolation-route-inventory.json docs/RELEASE-EVIDENCE.md docs/RELEASE_READINESS.md docs/ROADMAP.md docs/security/F1.75-COMMUNITY-MESSAGE-MEMBERSHIP-REVOCATION-THREAT-MODEL.md docs/security/TENANT-ISOLATION-ROUTE-CAPABILITY-MAP-2026-11-14.md test/integration/community-workflows.integration.test.js docs/reports/2026-11-29-VirgoScorpio-Hub-Community-Membership-Preserve-Rejoin-Regression.md docs/superpowers/specs/2026-11-29-community-membership-preserve-rejoin-design.md docs/superpowers/plans/2026-11-29-community-membership-preserve-rejoin.md
git commit -m "test(community): cover membership preserve and rejoin"
```
