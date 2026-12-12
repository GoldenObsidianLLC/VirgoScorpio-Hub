# Platform Expansion Roadmap

**Status:** Proposed discovery track. [Issue #462](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/462) is CLOSED as a discovery/sequence record only; Gate 0 architecture and provider decisions are not thereby complete. No implementation or architecture decision is approved by this document.
**Updated:** 12 December 2026.

This roadmap records the requested React/TypeScript/Vite and JavaScript runtime work, PostgreSQL/Memgraph/PostGIS work, Omni-modal device and media support, and D3.js/Cesium.js integrations. It is additive to the existing architecture and security roadmaps; it does not replace the accepted decisions in [Architecture Decision Records](ARCHITECTURE-DECISIONS.md), close issue #445, or change the release decision.

## Confirmed request and priority

The requested sequence starts by stabilizing data and runtime operations. “Omni-modal” includes all three requested dimensions:

- Responsive experiences for TV, desktop, tablet, and phone.
- Audio and video workflows.
- Spatial and other multimodal input and output.

## Verified baseline

Architecture facts below are anchored to mainline docs-only commit `30d1f82d5f031614842005687cdaeca821d5c906` after PR #491; the latest runtime-bearing application SHA is `64e847ef77757aa96883b72c2a8063c1eddb155f` after PR #490. Exact-main workflow [#49007152316](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/actions/runs/49007152316) passed 9/9, including Node 22/24, PostgreSQL/Memgraph, browser/accessibility, CodeQL, non-blocking SAST diagnostics, signed lockfile/SBOM attestation and evidence consolidation. PR #490 adds credential-bearing AI transport validation; PR #491 is documentation-only. These security changes do not alter the platform-expansion architecture. The platform baseline remains Node.js/CommonJS JavaScript with static admin HTML/CSS/JS; React/TypeScript/Vite, PostGIS, D3.js and Cesium.js are not installed or integrated.

- Server and application source use Node.js and CommonJS JavaScript. The admin surface is static HTML, CSS, and JavaScript under apps/admin. The repository has no React or TypeScript application modules and no Vite build configuration or dependency.
- PostgreSQL is the authoritative relational store. Memgraph is a rebuildable relationship projection driven through the existing transactional outbox. No PostGIS migration, extension contract, or spatial API exists in the current application baseline.
- D3.js and Cesium.js are not installed or integrated.
- Existing modular boundaries include the PostgreSQL and transaction modules under packages/db, the Memgraph store and rebuild tooling under packages/graph, and the outbox worker under apps/worker.
- Package virgoscorpio-hub@0.6.2 remains private and unreleased. The production decision remains NOT_PRODUCTION_CERTIFIED / NO-GO.

Introducing React, TypeScript, or Vite would be an incremental client migration, not a refactor of an existing React application. Whether TypeScript applies only to the client or also to server/runtime code is intentionally left for the architecture gate.

## Proposed architecture guardrails

- Profile current runtime and database workloads before optimizing. Reuse existing transaction, outbox, projection recovery, authorization, media-library, and API contracts. Refactor only measured bottlenecks or concrete maintainability risks.
- Keep PostgreSQL authoritative. Evaluate PostGIS as a PostgreSQL extension, with deployment-image support, extension versioning, migrations, backup/restore, and rollback confirmed before adoption. Keep canonical geometry in PostgreSQL; do not duplicate it into Memgraph by default.
- Keep Memgraph rebuildable and eventually consistent. Apply any graph projection changes through the durable outbox and idempotent, version-guarded consumers. Do not introduce a cross-database transaction promise.
- Define the React/TypeScript/Vite boundary and server/client build lifecycle before adding a bundler. Browser clients consume bounded, authorized API contracts and never connect directly to PostgreSQL or Memgraph.
- Treat audio, video, spatial inputs, model outputs, and external providers as untrusted. Preserve site authorization, privacy, retention, content limits, and explicit network/provider policy.
- Give each visual subtree one DOM owner. If D3 and React are combined, isolate D3-owned rendering or use D3 for calculations while React owns the output; avoid competing DOM mutation.
- Keep D3 charts usable through keyboard and screen readers, with semantic summaries or data tables. Make Cesium optional and lazy-loaded, with attribution and a useful non-globe fallback when GPU, network, or tile services are unavailable. Never ship provider secrets in browser assets.

## Ordered delivery gates

### Gate 0 — Architecture discovery and contracts

Gate 0 remains incomplete. Issue #462 is closed as a discovery/sequence record only; it did not approve the architecture or satisfy Gate 0. Record user journeys, operators, workloads, supported deployment/database versions, performance budgets, data classification, accessibility needs, provider policies, and recovery expectations. Produce reviewed ADRs for the server/client boundary, TypeScript scope, spatial data ownership, and modality delivery. Product/provider scope remains open under #13. Do not add dependencies or migrations while these decisions are unresolved.

### Gate 1 — Stabilize existing data and runtime operations

Measure representative Node.js and PostgreSQL workloads first. Review connection-pool limits, query plans, transaction duration, migration locking, API timeouts, memory and shutdown behavior, outbox lag, Memgraph outage/replay/rebuild, observability, backup, and restore. Establish bounded targets and deterministic failure/recovery evidence. Preserve current public APIs unless a versioned compatibility plan is accepted.

The first bounded runtime slice is in [PR #465](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/pull/465) and reuses the established raw-body reader for JSON requests, removing a second buffering implementation and applying the existing oversized-body connection-close fallback consistently. This is a maintainability and failure-handling improvement, not a measured performance result or completion of Gate 1; package 0.6.2 and its SemVer remain unchanged.

If the approved use cases require spatial data, define geometry types, coordinate reference systems, precision, tenant/site ownership, query shapes, indexes, data retention, and spatial authorization before a PostGIS migration. Require fresh migration, idempotency, backup/restore, rollback or forward-recovery, and Memgraph projection/rebuild evidence.

### Gate 2 — Incremental client modernization

After Gate 0 defines the boundary, introduce React/TypeScript/Vite by page or capability. Keep the current server operational, serve reviewed build artifacts through an explicit deployment path, preserve API contracts, and provide a rollback to the existing admin pages until each route passes acceptance. Decide whether server-side TypeScript is in scope instead of silently migrating it with the browser client.

### Gate 3 — Omni-modal device and interaction foundation

Define shared design tokens, navigation, layout, focus and input behavior for TV remote, keyboard, touch, and assistive technology across TV, desktop, tablet, and phone. Specify audio/video capture, playback, transcripts/captions, spatial input/output, permission prompts, privacy and retention. Each workflow needs a clear unavailable-device and reduced-capability fallback.

### Gate 4 — D3.js integration

Inventory the approved charting and visualization use cases, then deliver them in reviewed vertical slices. The integration is complete only when every approved use case meets its API, performance, keyboard/screen-reader, and semantic data-table acceptance criteria. Set bundle and rendering budgets, reuse shared formatting, and keep charting optional when data or browser capability is unavailable.

### Gate 5 — Cesium.js integration

Inventory the approved spatial use cases, then deliver them in reviewed vertical slices after spatial data ownership, PostGIS support, API authorization, and provider/tile policy are accepted. The integration is complete only when every approved use case meets its spatial correctness, access-control, attribution, performance, and fallback criteria. Specify coordinate transforms, precision, visible-data bounds, network allowlists, bundle/GPU budgets, and privacy for location data. Provide a list/table or simpler map view when a globe cannot load.

## Change and release gate

Deliver each gate as a small reviewed change with focused tests, supported Node and database CI, security and dependency review, and updated operational documentation. Database work must include migration and recovery evidence; client work must include the agreed device, keyboard, screen-reader, and browser matrix. Keep features behind reversible capability or rollout controls when operationally appropriate.

This proposed roadmap makes no runtime, API, database, dependency, deployment, package-version, or SemVer change. Update the package version only when a reviewed implementation changes the package's compatibility or release contract. Keep current independent security and production-certification gates separate.

## Tracking

- [Issue #462](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/462) tracks architecture discovery and phased delivery.
- [Issue #445](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/445) remains open for SAST precision, source-to-sink coverage, and rollout acceptance.
- [Project Status](PROJECT_STATUS.md), [Strategic Roadmap](ROADMAP.md), and [Implementation Roadmap](IMPLEMENTATION-ROADMAP.md) remain the canonical status and sequencing references.
