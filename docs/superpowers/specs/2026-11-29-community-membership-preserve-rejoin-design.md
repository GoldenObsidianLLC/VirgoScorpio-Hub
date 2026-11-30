# Community Membership Preserve-and-Restore Design

**Date:** 29 November 2026 (America/Chicago)

**Parent issue:** [#124 — maintainer-led tenant isolation hardening](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/124)

**Approved contract:** user approval recorded 29 November 2026

## Intent

Make the approved lifecycle of site membership and community conversation participation explicit and regression-tested. Removing a user from a site revokes access while the site membership is absent; it does not delete or terminate that user's conversation membership, message history, or persisted message notifications. Re-adding the user restores access to retained conversations, history, and notifications, including notifications created during the absence.

## Goals

- Prove, against real PostgreSQL, that a non-left direct-conversation participant remains a message-notification recipient while temporarily absent from the site.
- Prove that the absent user cannot read the site's conversations, messages, or notification inbox during the membership gap.
- Prove that a notification marked read before removal keeps its original `read_at` timestamp after rejoin, while a message notification created during absence remains unread.
- Prove that the absent user cannot invoke the notification-read endpoint during the membership gap.
- Prove that re-adding the user restores access to the same conversation, messages, and persisted notifications.
- Prove that unrelated Site B membership, conversation, message, participant, and notification state remains unchanged.
- Document the policy alongside the existing F1.75 authorization invariants and current development/release status.

## Non-goals

- Do not change runtime behavior, recipient selection, authorization helpers, database schema, migrations, API response shapes, or notification formats unless the regression disproves current behavior.
- Do not mark a conversation participant as left when site membership is removed.
- Do not purge, rewrite, or re-create historical messages or notifications on removal/rejoin.
- Do not claim an independent tenant review or production certification.

## Approved behavior

1. Site membership and conversation membership are distinct records and lifecycles.
2. Site-member removal revokes access to that site. Existing conversation-member rows remain unchanged.
3. Messages created by an authorized sender continue to produce `community.message.new` notification rows for each non-left conversation participant, even if a recipient is temporarily not a site member.
4. While the recipient has no active site membership, conversation, message, and notification inbox reads fail closed through the existing site-membership authorization.
5. Re-adding the user restores access to the retained conversation membership, message history, and all persisted notifications. A notification read before removal retains its original `read_at`; a notification created during absence remains unread until explicitly read after rejoin.
6. While membership is absent, the notification-read endpoint rejects attempts to change a retained notification's read state.
7. The policy is site-scoped. It must not change any other site's state.

## Approaches considered

- **Preserve and restore (approved):** keep existing conversation-membership, message, and notification rows; gate access on active site membership. This matches the current schema and implementation, avoids destructive history changes, and requires no runtime abstraction.
- **Terminate participation on site removal:** mark each conversation membership left and suppress later notifications, then separately define how rejoin handles old conversations. This is substantially more disruptive, requires coordinated multi-row mutation/locking, and is not the approved product contract.

## Architecture and implementation decision

The current implementation already separates site membership from `social_conversation_members`. `createMessage` chooses recipients from non-left conversation members; `listConversations`, `listMessages`, and notification inbox/read paths revalidate active site membership. The identity service removes/re-adds `site_memberships` without mutating conversation membership. Keep those existing interfaces and lock-order patterns.

Add a focused live PostgreSQL integration regression in `test/integration/community-workflows.integration.test.js`, using its existing API context/invoke helpers. Exercise one direct conversation in Site A and a separate positive-control conversation in Site B. Remove and re-add the recipient through the existing membership lifecycle (or its exact persisted membership equivalent if service setup would add unrelated dependencies). Snapshot relevant Site B state before the Site A lifecycle and compare it afterward.

Update `docs/security/F1.75-COMMUNITY-MESSAGE-MEMBERSHIP-REVOCATION-THREAT-MODEL.md`, the roadmap/changelog, and a dated implementation report. Preserve exact-source CI provenance: the latest repository main after documentation-only PR #360 is `c162bb9d930987d960d222c2f19eaa5b71445cfa`; the validated application/readiness baseline remains PR #359 at `1d576793e4d00037cfef9b014a97ee06771a5a42`, with workflow #46315551998. Exact-main workflow #46317875132 passed on the later docs-only main. Do not rebind older artifacts to a source they did not test.

## Constraints

- Keep package version `0.6.2`, private and unreleased. No SemVer increment is warranted.
- Reuse existing PostgreSQL transaction, route, and test helpers; add no production helper for test-only setup.
- Keep Site A/Site B assertions explicit and compare stable, ordered database snapshots.
- Local PostgreSQL is currently not configured in the development environment. A locally skipped integration test is not live evidence; require hosted PostgreSQL CI to execute this regression with zero skips before treating it as validated.
- Maintainer-authored regression evidence does not satisfy independent tenant review #14 or platform security assessment #25. Production remains NO-GO / NOT_PRODUCTION_CERTIFIED.
