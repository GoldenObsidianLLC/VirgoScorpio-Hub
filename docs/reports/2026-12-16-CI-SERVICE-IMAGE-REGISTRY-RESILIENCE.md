# CI service image registry resilience

**Date:** 16 December 2026  
**Scope:** GitHub Actions disposable service containers; no application runtime change.

## Observed failures

PR workflow attempts #49894744572 (PR #517) and #49895246459 (PR #516) failed before checkout while GitHub Actions initialized Docker Hub service containers. The Docker daemon reported invalid/blocked authentication and too many failed login attempts for the runner username/IP while pulling official `postgres:18-alpine`, `redis:7.4-alpine`, and later `memgraph/memgraph:3.13.1` images.

An ECR Public mirror experiment moved PostgreSQL/Redis to `public.ecr.aws/docker/library/*`. It demonstrated that the Memgraph pull can succeed after checkout with an isolated empty Docker configuration, but the browser job then received `toomanyrequests: Rate exceeded` from ECR Public while pulling Redis. The mirror was therefore reverted; ECR Public is not a reliable replacement for this repository's CI pull volume.

The first successful post-checkout Memgraph pull also proved that the runner's inherited Docker credentials can be bypassed by setting a temporary empty `DOCKER_CONFIG`. PostgreSQL and Redis should use the same method.

## Final mitigation in this PR

- Remove GitHub Actions pre-checkout `services:` containers from the PostgreSQL/Memgraph integration and browser jobs.
- Add the shared, fixed-allowlist `scripts/ci/docker-test-services.js` start/stop helper. It pulls only the approved upstream images with a per-step empty Docker config and bounded retries; starts named host-network containers; verifies full container IDs and exact image names; records repository digests and IDs in the job evidence; and removes only those exact containers.
- Start PostgreSQL, Redis and Memgraph after checkout in the integration job, with explicit PostgreSQL/Redis readiness checks and the existing Memgraph Bolt readiness check.
- Start Redis after checkout in the browser job and wait for readiness.
- Keep the Redis outage helper's approved target at the upstream `redis:7.4-alpine` image. No ECR mirror or arbitrary image override is used.

This moves any remaining Docker Hub IP-level throttling into a visible post-checkout step, where evidence staging and independent PostgreSQL checks can still execute. It does not claim to bypass an IP-level registry block.

## Validation required

Hosted PR CI must prove all three upstream image pulls, exact digest/identity capture, PostgreSQL/Redis/Memgraph readiness, fresh/idempotent migrations, the full live PostgreSQL/Memgraph integration suite with zero skips, Redis outage/recovery, Memgraph outage/recovery, browser/accessibility smoke tests, and exact-container cleanup.

If Docker Hub continues to block anonymous pulls by IP, retain the failed gate and use a verified authenticated registry path or approved mirror; do not skip integration coverage or mark the gate complete based on YAML/static checks alone.

## Release classification

CI workflow, helper, tests and documentation only. No product SemVer bump, package publication, release tag, deployment or production promotion is warranted.
