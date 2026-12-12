# Outbound Destination Policy — Design Proposal

> **Status:** PROPOSAL ONLY / NO RUNTIME ENFORCEMENT. Tracked under issue #445. Last reviewed against runtime-bearing main SHA `c981ae5107d5af509bcf09f15929b7d70b9b4dfc` (PR #478); current repository main is `fd68562abea85e4971d0ecdd3a3b389e4a022cea` after docs-only PRs #479/#480. Exact-main workflow #48938328903 passed 7/7. This records a design direction and unresolved deployment inputs; it approves no endpoint, network target, credential, or provider exception.

## 1. Objective and boundary

Establish an auditable server-side outbound destination policy that prevents request-controlled destination selection, SSRF to local/private/metadata services, redirect-based bypass, and DNS-rebinding gaps while preserving explicitly approved provider connectivity.

This is not a browser fetch policy, active asset scanner, firewall replacement, or proof of tenant isolation. Retain existing provider-specific controls and CodeQL. Do not change runtime behavior until the provider/deployment contract is approved.

## 2. Current call-site inventory

| Integration | Existing destination source and controls | Remaining decision |
| --- | --- | --- |
| OIDC (packages/auth/src/oidc.js) | OIDC_ISSUER is configuration-controlled; production requires HTTPS; discovery fetch rejects redirects and has a timeout; discovered authorization/token/JWKS URLs are parsed and checked for HTTPS when issuer is HTTPS. | No resolved-address private/metadata denial or explicit endpoint-authority policy observed. Decide whether metadata endpoints may use distinct authorities and how CDN/key rotation works. |
| Remote plugin runner (packages/plugins/src/remote-runner.js) | Configured URL; HTTPS except explicit internal-HTTP setting; rejects credentials, query and fragment; timeout and bounded response. | No resolved-address private/metadata denial observed. Private endpoints must be exact approved exceptions, not a general private-network bypass. |
| Cloud storage (packages/cloud/src/storage-adapters.js) | Exact raw-authority allowlist in all environments; no wildcards; HTTPS in production. | Preserve this stricter allowlist; decide where DNS/IP enforcement belongs. |
| AI providers (packages/ai/src/providers/) | Configuration-controlled base URLs; OpenAI-compatible adapter requires HTTPS when credentials go to non-loopback hosts; shared HTTP utility applies timeout/cancellation. | No universal host/IP allowlist observed. Define provider authorities, self-hosted endpoints, ports and development-only loopback exceptions. |
| Mail (packages/notifications/src/mailer.js) | Resend and SendGrid fixed provider URLs with bounded timeouts. | Keep fixed destinations and include in network egress inventory. |
| Stripe (packages/billing/src/stripe.js) | Fixed api.stripe.com URLs; fetchImpl is a test seam, not a configurable destination. | Keep fixed production destination; preserve idempotency and unknown-outcome behavior. |
| CI evidence collector | GitHub Actions destinations are runner/API configuration for maintenance tooling, not request-derived application destinations. | Scope separately to CI runner egress. |

The existing source map found no direct request-parameter-to-covered-server-fetch flow in reviewed call sites. That does not prove configured endpoints are safe or that every HTTP client/SDK is covered.

## 3. Proposed policy contract

1. **Default deny by exact authority.** Each integration declares scheme, hostname, port, purpose, environment scope and owner. No wildcard suffixes, URL user-info, fragments or unreviewed destinations.
2. **Separate provider profiles.** OIDC, plugin runner, AI, cloud, mail and Stripe each receive a narrow profile. Preserve cloud's exact-authority allowlist.
3. **Private-address denial by default.** Reject loopback, unspecified, private, link-local, multicast, reserved, IPv4-mapped IPv6 and metadata destinations after resolution. Internal exceptions require exact hostname/port, service identity, environment, network zone, owner and justification.
4. **Close DNS rebinding/TOCTOU.** Do not validate DNS then let an unrelated transport resolve again. Pin validated resolution to the connection while preserving TLS hostname verification/SNI, or enforce at connect time through an egress proxy/firewall. Mixed public/private answers fail closed unless a specific approved contract says otherwise.
5. **Redirects cannot widen authority.** Prefer redirects disabled. If required, validate every hop against the same profile, re-resolve/re-check, cap hops and never forward credentials across authority changes.
6. **Bound transport behavior.** Keep explicit timeouts, response-byte limits, cancellation, concurrency limits and bounded retries. Respect provider idempotency; never retry an unknown payment outcome with a new idempotency key.
7. **Defense in depth.** Pair application checks with deployment-level egress policy that denies unapproved destinations even if an SDK or redirect bypasses application checks.
8. **Safe evidence.** Record profile, normalized authority, address classification, decision and outcome. Never log credentials, authorization headers, sensitive full URLs, tokens or request/response bodies.

## 4. Required deployment inputs before implementation

- Production, staging, development and test topology, including egress proxy/service-mesh behavior and DNS resolver configuration.
- Approved OIDC issuer and all discovery, authorization, token and JWKS authorities; CDN/key-rotation behavior.
- Remote runner hostname, port, network zone, service identity and whether any private address is required.
- AI provider list, exact base authorities/ports, credential behavior and approved self-hosted endpoints.
- Cloud endpoint allowlist and region behavior; mail and Stripe egress requirements.
- Required local-development loopback behavior and how it is prevented from leaking into production.
- Network enforcement owner, deployment mechanism, exception process and evidence retention.

No private CIDR, internal hostname, provider, or endpoint is approved by this proposal. Do not invent allowlist entries.

## 5. Acceptance tests and rollout gates

Before runtime enforcement, test malformed URLs, user-info, unexpected schemes/ports, IP literals, IPv4/IPv6 loopback/private/link-local/metadata ranges, mixed DNS answers, DNS changes between validation and connection, redirects to private destinations, credential forwarding across redirects, exact approved internal exceptions, timeouts, response limits and cancellation. Add integration tests against the actual supported transport/proxy; mocks alone do not prove connect-time enforcement.

Roll out through inventory and dry-run evidence, provider-by-provider allowlist validation, non-production enforcement with observed traffic, explicit maintainer acceptance, then production only after network evidence and rollback are available. Do not make this a required CI gate until precision and compatibility are demonstrated.

## 6. Explicit non-claims

- No endpoint, provider, internal service, private CIDR, or production topology has been approved.
- No DNS/IP enforcement, redirect policy change, or network firewall change has been implemented.
- This proposal does not close #445, independent assessments #14/#25, dependency governance #23, load/recovery #24, or operational ownership #26.
