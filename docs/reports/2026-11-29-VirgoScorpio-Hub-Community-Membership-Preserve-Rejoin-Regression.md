# VirgoScorpio Hub 0.6.2 — Community Membership Preserve-and-Rejoin Regression

**Report date:** 29 November 2026 (America/Chicago)

**Parent tracking:** [issue #124](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124), remains OPEN

**Approved contract:** preserve conversation membership, message history, and notification rows across temporary site-membership removal; rejoin restores access

**Candidate branch:** `test/community-membership-preserve-rejoin-2026-11-29`

**Base:** current GitHub main after documentation-only PR #360, `c162bb9d930987d960d222c2f19eaa5b71445cfa`

**Application/readiness evidence baseline:** PR #359 merge `1d576793e4d00037cfef9b014a97ee06771a5a42`

## Executive summary

The user approved the preserve-and-restore contract for issue #124. The current implementation already follows that contract: site membership is separate from `social_conversation_members`; message recipient fan-out includes non-left conversation members; message notifications are persisted with the message; and the conversation/message/notification read paths independently require active site membership.

This increment adds a focused PostgreSQL integration regression and updates the F1.75 threat model, roadmap, changelog, README release-status pointer, and source-bound release documentation. It does not modify runtime behavior, schema, migrations, dependencies, lockfile, routes, or response contracts.

## Approved contract

1. Site-member removal immediately revokes access to that site, including conversation lists, message reads, and notification inbox reads.
2. Removal does not mark the user's conversation-member row as left and does not delete or rewrite message history, read markers, or notification rows.
3. An authorized sender may continue a conversation with its remaining active site members. The message notification fan-out continues to include the absent user if they remain a non-left conversation participant.
4. Re-adding the user restores access to the same conversation, message history, and all persisted notifications created during the absence. Existing notification read state is preserved.
5. The operation is site-scoped; Site B state remains unchanged.

This keeps the access-control invariant intact: retained conversation membership and notifications are data retention, not authorization. A user without active site membership remains unable to read those rows.

## Source mapping

- `packages/auth/src/service.js`: `removeMember` deletes the site's `site_memberships` row and records the audit event. `addMember` and invitation acceptance recreate site membership without mutating conversation membership.
- `packages/community/src/workflows.js`: `createMessage` verifies the sender's active site membership inside its transaction, then selects recipients from `social_conversation_members` where `left_at IS NULL`. The message and `community.message.new` notification rows are written in the same transaction.
- `packages/community/src/workflows.js`: conversation/message and notification read paths revalidate active site membership, so preserved rows do not permit reads during the membership gap.
- `database/migrations/0007_release_hardening.sql`: `social_conversation_members` has an independent `left_at` lifecycle and is not coupled to `site_memberships` by a foreign key.

No production source change was needed or made.

## Regression coverage

A dedicated test was added to `test/integration/community-workflows.integration.test.js`:

`site membership removal preserves conversation history and message notifications until rejoin`

It uses the real identity-service member removal/re-add operations and the existing API-context/invoke test helpers. It establishes direct conversations in Site A and Site B, snapshots Site B, removes the Site A recipient, creates a message while they are absent, and asserts:

- the non-left conversation-member record remains with its original join time and read marker;
- a Site A message notification marked read before removal retains its exact original `read_at` timestamp;
- attempts to mark that retained notification as read while site membership is absent are denied;
- exactly one `community.message.new` notification is persisted for the absent recipient and references the new message; it remains unread after rejoin;
- Site A conversation, message, and notification inbox reads are denied while the recipient is absent;
- the recipient retains Site B conversation access;
- after re-add, the original Site A conversation, message, and exact persisted unread notification are accessible again;
- the Site B membership, conversation, participant, message, notification, and audit snapshots are unchanged.

## Validation

- `node --check test/integration/community-workflows.integration.test.js`: **PASS**.
- `node scripts/verify.js`: **PASS** — 241 required paths verified and 319 JavaScript files syntax-checked.
- `node --test --test-concurrency=1 test/*.test.js`: **1,162 tests; 1,159 passed; 0 failed; 3 platform-specific skips** on Node.js 26.12.1 (97,107.7 ms; follow-up run after the additional assertions).
- `node --test --test-concurrency=1 test/community-workflows.test.js`: **21/21 passed**.
- The regression asserts that the original conversation-member row's `joined_at`, `left_at`, and `last_read_at` remain unchanged after rejoin.
- `node --test --test-concurrency=1 test/integration/community-workflows.integration.test.js`: **2 database-backed tests skipped by the file's existing live-PostgreSQL opt-in guard**; 0 failures. This is not a live database pass.
- `node scripts/generate-tenant-isolation-route-inventory.js` completed and `node scripts/generate-tenant-isolation-route-inventory.js --check` passed — 28 families, 80 route patterns, 22 source files and 61 referenced test files.
- Original PR validation checked **202 links across 10 changed Markdown files; 0 broken targets**. The 30 November follow-up rechecked **81 relative links across the seven currently changed Markdown files; 0 broken targets**.
- `git diff --check`: **PASS**.
- The `npm` executable was blocked by the connected computer's local command policy (`COMMAND_NOT_ALLOWED`). The underlying verification and unit-test commands from `npm run check` were executed directly with `node`; no permission settings were changed.
- Local `DATABASE_URL`, `TEST_DATABASE_URL`, and `VIRGOSCORPIO_HUB_RUN_POSTGRES_INTEGRATION=true` are not configured in this environment. The live integration file is therefore skipped locally; no local live-database pass is claimed.
- Corrected code-bearing candidate commit: `0755885aa1a33df9862695314b6dec5c4ac82508`. The first hosted candidate run identified a fixture-only issue (spaces in generated e-mail local-parts); the fixture now normalizes labels to lowercase alphanumeric/hyphen local-parts. No runtime behavior changed.
- Historical exact-head push workflow [#46341158569](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46341158569) and PR-context workflow [#46341164758](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46341164758) passed all applicable jobs on the original code-bearing SHA `0755885aa1a33df9862695314b6dec5c4ac82508`. Those runs validate the original preserve/rejoin assertions only (2/2 community tests; 219/219 PostgreSQL/Memgraph tests, zero skips); they predate the read-state follow-up.
- **Expanded read-state follow-up — exact-head hosted validation:** workflow [#46467155403](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46467155403) passed on code-bearing commit `4832dbbcbecc390a8cfabbf9814cb14d064de115`. The community integration file passed 2/2 tests with zero skips, including the expanded pre-read timestamp preservation and denied read-mutation assertions. The hosted PostgreSQL/Memgraph producer passed 219/219 tests across 39 serialized files with zero skips. Node 22 passed 1,162/1,162 Hub tests with zero skips; Node 24's unit/security/dependency job passed; browser smoke passed 9/9; CodeQL and candidate evidence consolidation passed. The lockfile/SBOM attestation job was skipped as designed on a non-main candidate event; exact-main attestation remains required after merge. This evidence is bound to the code-bearing commit above, not to any later docs-only commit.
- Both Node 22.23.4 and Node 24.22.1 unit/security/dependency jobs passed; Node 22 reported 1,162/1,162 tests with zero skips. Browser/editor/accessibility smoke, CodeQL, and candidate evidence consolidation passed. Branch/PR dependency-lockfile/SBOM attestation was skipped as designed for non-mainline events; this is not mainline attestation evidence.
- The base mainline's exact-source workflow [#46317875132](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46317875132) remains the separate 7/7 evidence for docs-only main PR #360. The application/readiness evidence for PR #359 remains bound to [#46315551998](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/46315551998).

## Documentation and release continuity

- The F1.75 threat model now records the approved distinction between access revocation and conversation retention.
- The roadmap records the product decision and the regression as the active #124 continuation.
- The changelog records the unreleased 0.6.2 test/documentation increment without implying production certification.
- README, RELEASE_READINESS, and RELEASE-EVIDENCE distinguish current docs-only main PR #360 / SHA `c162bb9` from the application/readiness baseline PR #359 / SHA `1d576793`.
- Tenant route inventory was regenerated because the referenced integration-test file's content hash changed. Generated counts remain 28 families / 80 declared route patterns / 22 implementation source files / 61 referenced test files; no new route or referenced test file was added. The generator's freshness check is included in final verification.
- Package `0.6.2` remains private and unreleased. No SemVer increment, tag, release, publication, deployment, or production promotion is authorized.

Independent tenant review #14 and platform security assessment #25 remain OPEN / NOT PERFORMED. Maintainer-authored tests and CI do not satisfy those independent assurance requirements. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
