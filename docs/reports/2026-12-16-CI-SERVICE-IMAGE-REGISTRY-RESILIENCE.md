# CI service image registry resilience

**Date:** 16 December 2026  
**Scope:** GitHub Actions service-container image pulls; no application runtime change.

## Observed failure

PR workflow attempts #49894744572 (PR #517) and #49895246459 (PR #516) failed during the runner's **Initialize containers** phase, before checkout, dependency installation, database setup or test execution. The captured Docker daemon errors reported Docker Hub authentication rejection / too many failed login attempts while pulling the official `postgres:18-alpine` and `redis:7.4-alpine` service images. Downstream F1.103 and evidence-staging steps consequently failed or were skipped because the repository had not been checked out; those are not test assertions failing.

A contemporaneous mainline workflow #49894239763 completed successfully with the original image references, confirming that the failure was intermittent runner/registry access rather than a deterministic application test regression. Repeated PR attempts nevertheless blocked required integration and browser jobs.

## Mitigation

- Use Docker Official Images' ECR Public mirrors for PostgreSQL and Redis while preserving the upstream major/minor Alpine tags: `public.ecr.aws/docker/library/postgres:18-alpine` and `public.ecr.aws/docker/library/redis:7.4-alpine`.
- Update Redis container discovery and exact-image assertions to use the new fully qualified image reference.
- Keep Memgraph at `memgraph/memgraph:3.13.1`: no verified official mirror was identified in this review, and the captured failing pulls were PostgreSQL/Redis. Revisit if evidence shows Docker Hub throttling affects Memgraph as well.

The Redis ECR Public Gallery identifies the repository as a Docker Official Image and lists the 7.4 Alpine tag family. ECR Public is still a shared service with its own data-transfer and request limits; the first hosted runs must verify availability and reliability. This change reduces reliance on Docker Hub authentication for the two affected services but does not claim a universal registry SLA.

## Validation and release classification

Hosted PR CI must prove the ECR image references can be pulled and that PostgreSQL/Memgraph integration plus browser Redis-outage checks execute. If ECR pulls fail, revert the mirror change or use a verified authenticated registry path; do not mark the CI gate complete based on YAML validation alone.

CI/workflow/documentation-only change. No product SemVer bump, package publication, release tag, deployment or production promotion is warranted.
