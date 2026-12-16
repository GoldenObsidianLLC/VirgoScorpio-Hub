# CI service image registry resilience

**Date:** 16 December 2026  
**Scope:** GitHub Actions service-container image pulls; no application runtime change.

## Observed failure

PR workflow attempts #49894744572 (PR #517), #49895246459 (PR #516), and #49896147570 (this PR) exposed intermittent Docker Hub authentication throttling. The first attempts failed before checkout while pulling `postgres:18-alpine` or `redis:7.4-alpine`. After moving those two services to ECR Public, the browser job initialized successfully and the integration job pulled PostgreSQL successfully, but Memgraph still failed with Docker Hub's `too many failed login attempts for username or IP address` response. The integration test commands therefore did not run in that attempt; F1.103/evidence steps were skipped or failed as downstream consequences, not as test assertion failures.

A contemporaneous mainline workflow #49894239763 completed successfully with the original image references, confirming intermittent runner/registry access rather than a deterministic application test regression. The evidence shows ECR Public fixes the two official service-image pulls in the captured run, but does not remove the Memgraph Docker Hub dependency.

## Mitigation

- Use Docker Official Images' ECR Public mirrors for PostgreSQL and Redis while preserving the upstream major/minor Alpine tags: `public.ecr.aws/docker/library/postgres:18-alpine` and `public.ecr.aws/docker/library/redis:7.4-alpine`.
- Update Redis container discovery and exact-image assertions to use the new fully qualified image reference.
- Keep the upstream `memgraph/memgraph:3.13.1` image and move its pull after checkout into a step with an isolated, empty `DOCKER_CONFIG`, avoiding any inherited runner Docker credentials. Start it as a named host-network container, verify its exact image/container identity, record the repository digest, and remove only that verified container in an `if: always()` cleanup step.
- This avoids stale credential-helper/config state but cannot bypass a Docker Hub IP-level block. The integration job must prove the anonymous pull and all Memgraph outage/recovery tests; otherwise use a verified authenticated or mirrored source rather than weakening/skipping the integration gate.

The Redis ECR Public Gallery identifies the repository as a Docker Official Image and lists the 7.4 Alpine tag family. ECR Public is still a shared service with its own data-transfer and request limits; the first hosted runs must verify availability and reliability. This change reduces reliance on Docker Hub authentication for the two affected services but does not claim a universal registry SLA.

## Validation and release classification

Hosted PR CI must prove ECR PostgreSQL/Redis pulls, the isolated anonymous Memgraph pull, PostgreSQL/Memgraph integration, Memgraph outage/recovery, and browser Redis-outage checks execute. If the anonymous pull remains IP-blocked, do not mark the CI gate complete; retain the failure and pursue a verified authenticated or mirrored source.

CI/workflow/documentation-only change. No product SemVer bump, package publication, release tag, deployment or production promotion is warranted.
