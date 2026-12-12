# Outbound Egress Boundary Inventory

> **Status:** Source-backed engineering inventory and proposed controls; not an approved deployment allowlist or production network policy.
> **Reviewed mainline:** `c74fb4f390bfd074b277f6fb925703329055f55d` (docs-only PR #489); latest runtime-bearing application SHA: `872237ee6809e9dbe3a10473fc05df9ba454ee8d`. PR #484 adds credentialed redirect rejection and aligns media S3 with the shared cloud endpoint policy; PR #488 adds bounded Stripe order-checkout/recovery and refund requests. PR #490 at head `f21424054f699fd339df4878763323d71b4a2acc` proposes shared AI credential-transport validation; it is pending hosted CI and merge.
> **Related gates:** [Issue #443](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/443), [Issue #445](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/445), provider/product decision #13, and operational/release gate #26.

## 1. Scope and decision boundary

This inventory covers server-side outbound connections that can reach external providers or configurable service endpoints. It distinguishes those from browser navigation and internal infrastructure connections. It records the code's current controls and gaps; it does not invent provider selections, hostnames, ports, private-network exceptions, DNS behavior, or deployment topology.

The current mainline controls and the proposed PR #490 increment are deliberately narrow:

- Current mainline credential-bearing requests to the remote plugin runner, AI providers, Resend/SendGrid, and Stripe reject redirects with `redirect: 'error'`.
- OIDC already rejects redirects and retains its bounded timeout.
- Custom cloud/media S3-compatible endpoints use the exact-authority `VIRGOSCORPIO_HUB_CLOUD_ENDPOINT_ALLOWLIST` policy in every environment; HTTPS is additionally required in production.
- PR #490 proposes enforcing HTTPS for all credential-bearing AI provider requests to non-loopback destinations, preserving loopback local inference, and rejecting embedded URL credentials/unsupported schemes at the shared transport boundary.
- No DNS/IP resolution policy, general egress firewall, endpoint allowlist for other providers, SDK redirect override, or provider exception is introduced.

## 2. Server-side destination inventory

| Boundary | Destination source and code | Existing controls | Remaining deployment/security gap |
|---|---|---|---|
| OIDC discovery, token and JWKS | Configured `OIDC_ISSUER`; discovered `token_endpoint` and `jwks_uri` in `packages/auth/src/oidc.js` | HTTPS required in production; issuer equality; HTTPS metadata downgrade rejected; `redirect: 'error'`; 10-second timeout | Discovered token/JWKS hosts are not pinned to an approved host/port set; no DNS resolution/revalidation or private-address policy. The authorization endpoint is a browser redirect, not a server-side fetch. |
| Remote plugin runner | `VIRGOSCORPIO_HUB_PLUGIN_RUNNER_URL` in `packages/plugins/src/remote-runner.js` | HTTPS unless explicit internal-HTTP override; rejects embedded credentials/query/fragment; 8-second abort; bounded response body; rejects redirects | No exact host/port allowlist or resolved-address policy. Internal HTTP exception requires an approved service topology and transport decision. |
| AI providers | Provider base URLs in `packages/ai/src/providers/*`; shared `postJson` in `utils.js` | Current main: bounded timeout, caller cancellation and redirect rejection; OpenAI-compatible adapter requires HTTPS for remote hosts when an API key is present. PR #490 proposes applying credential/TLS validation to every adapter and rejecting embedded URL credentials/unsupported schemes. | Current main's Anthropic, Gemini and OpenAI Responses custom base URLs do not share the OpenAI-compatible HTTPS guard. Custom destinations also lack a common host/port allowlist or DNS/IP policy. PR #490 closes the credentialed cleartext gap, not destination allowlisting. |
| Email | Fixed Resend and SendGrid API URLs in `packages/notifications/src/mailer.js` | HTTPS fixed endpoints; 10-second timeout; this PR rejects redirects | Provider selection and any region/account-specific endpoint changes require an approved configuration contract. |
| Stripe | Fixed `https://api.stripe.com` endpoints in `packages/billing/src/stripe.js` | Fixed destination; bearer credentials and idempotency keys; subscription retrieval has a 5 s timeout; commerce-order checkout/recovery and refunds now use 10 s bounded request/response deadlines; PR #484 rejects redirects for checkout, refund and subscription calls | Membership checkout intentionally has no function-level deadline yet: it creates a fresh idempotency key per request and persists its membership row only after provider response. Durable attempt identity and webhook-before-response race handling remain in [issue #486](https://github.com/GoldenObsidianLLC/VirgoScorpio-Hub/issues/486). No provider host allowlist or DNS/IP policy exists. |
| Cloud library storage | S3-compatible custom endpoint and GCS/Azure SDK clients in `packages/cloud/src/storage-adapters.js` | Custom S3-compatible endpoints require exact raw authority match against `VIRGOSCORPIO_HUB_CLOUD_ENDPOINT_ALLOWLIST` in every environment; HTTPS is additionally required in production; provider SDKs handle GCS/Azure endpoints | Exact authority matching is not DNS/IP pinning and does not protect against a malicious explicitly allowlisted destination. SDK-managed redirects and default provider endpoints require provider-specific review. |
| Media object storage | `S3_ENDPOINT` in `packages/media/src/s3-store.js` | Reuses `cloudEndpointAllowed`; a custom endpoint must exactly match `VIRGOSCORPIO_HUB_CLOUD_ENDPOINT_ALLOWLIST` in every environment and use HTTPS in production | Default SDK endpoint behavior and DNS/IP policy remain infrastructure concerns. The exact allowlist does not itself reject private/link-local addresses if an operator explicitly allowlists them. |
| OTLP traces and logs | `VIRGOSCORPIO_HUB_OTEL_EXPORTER_ENDPOINT` and `VIRGOSCORPIO_HUB_OTEL_LOGS_EXPORTER_ENDPOINT` in `packages/observability/src/tracing.js` and `otel-logs.js` | HTTPS unless explicit insecure-HTTP override; strict `/v1/traces` or `/v1/logs` path; bounded timeout; exporter headers parsed separately | No exact host/port allowlist or resolved-address policy. SDK redirect behavior has not been verified; collector topology and TLS requirements must be approved. |
| PostgreSQL, Memgraph and Redis | Deployment-provided connection strings/service names | Existing application auth, timeouts and recovery boundaries are tracked separately | These are internal infrastructure destinations. Their permitted ports, namespaces, DNS zones and network segmentation must come from the deployment topology; do not apply public-provider rules blindly. |

Browser same-origin fetch/WebSocket traffic and Stripe success/cancel URLs are client navigation/ingress behavior, not server-side egress sinks. They remain subject to their own authentication, redirect and URL-validation controls.

## 3. Existing controls and proposed PR #490 increment

- Set `redirect: 'error'` on the shared AI `postJson` transport, remote plugin runner, both email providers, and all Stripe API requests. This prevents a credential-bearing request from following an unexpected redirect to another destination.
- PR #490 proposes validating shared AI provider destinations before dispatch: credential-bearing requests require HTTPS except for loopback local inference; embedded URL credentials and non-HTTP(S) schemes are rejected.
- Preserve OIDC's existing redirect rejection.
- Reuse the shared cloud storage endpoint policy for media S3 custom endpoints instead of maintaining a weaker HTTPS-only check.
- Existing tests cover redirect policy on AI, plugin runner, email and Stripe requests plus cloud/media endpoint allowlist behavior; PR #490 adds shared AI credential/TLS and embedded-credential regression coverage.
- No new dependencies, lockfile changes, package-version changes, schema/migration changes, API changes or release artifacts.

Redirect rejection is not a complete egress policy. It does not validate DNS answers, prevent DNS rebinding, or constrain SDK-managed network traffic.

## 4. Proposed policy direction — pending owner/deployment approval

1. **Exact destination allowlists:** approve FQDN and port per environment and provider. Avoid broad wildcards. Treat default provider endpoints separately from operator-supplied custom endpoints.
2. **Address classification:** deny loopback, unspecified, link-local, private, multicast, reserved and cloud-metadata destinations by default for public-provider calls. Cover IPv4, IPv6, IPv4-mapped IPv6, and relevant metadata service ranges. Permit an internal endpoint only as an explicit, documented service exception.
3. **DNS and connection binding:** resolve CNAME chains, reject mixed public/private or otherwise prohibited answers, revalidate at connection time, and pin the approved address for the connection to reduce DNS-rebinding risk. URL-string allowlisting alone is insufficient.
4. **Redirect handling:** keep redirects disabled for credential-bearing API requests. Any future redirect exception must revalidate every hop, scheme, host, port and resolved address before forwarding credentials.
5. **SDK transports:** identify provider-specific endpoint, redirect and retry behavior for AWS S3, GCS, Azure Blob and OTLP exporters. Enforce policy through supported SDK transport hooks or an approved egress gateway; do not rely on undocumented internals.
6. **Network-layer enforcement:** complement application validation with deployment-level egress firewall/network policy or a controlled egress proxy. Restrict workloads to required destinations and ports; log denied attempts without secrets.
7. **Operational safeguards:** keep TLS verification enabled, bound connection/request/response times and response sizes, avoid credentials in URLs, redact provider errors, and use idempotency/reconciliation for mutations.

## 5. Required deployment inputs before broader enforcement

The following remain unresolved and must be supplied by the product/deployment owner before production allowlists or private-network exceptions are implemented:

- Hosting platform, environment/region, VPC/VNet/subnets, container/orchestrator namespaces, DNS zones, NAT/egress gateway and firewall/network-policy capabilities.
- PostgreSQL, Memgraph, Redis and plugin-runner service DNS names, ports, TLS/mTLS expectations, and which workloads may reach them.
- OIDC provider, issuer, discovery document, token endpoint and JWKS hostnames/ports, including any legitimate cross-host metadata endpoints.
- AI provider selection, regions and approved custom base URLs.
- Email provider selection and any region-specific API endpoints.
- Storage provider selection (AWS S3, Cloudflare R2, MinIO/S3-compatible, GCS or Azure), region, bucket/account model, custom endpoints, credential source and SDK redirect requirements.
- OTLP collector location, endpoint, port, TLS identity, authentication headers, retention and availability requirements.
- Named network-policy owner, emergency exception process, evidence retention and rollout/rollback plan.

Until these inputs are approved, do not invent an allowlist, blanket-deny all private ranges, enable arbitrary internal exceptions, or claim SSRF/egress protection is complete.

## 6. Evidence and remaining gates

The redirect and media endpoint changes are owner-led engineering hardening, not independent assurance. Tests verify request options and exact allowlist behavior; they do not prove network-layer enforcement, DNS rebinding resistance, provider availability or production topology.

Issue #445 remains OPEN for source-map completeness, false-positive/false-negative review, hosted-runner performance acceptance, destination-policy inputs and maintainer rollout acceptance. Issue #443 remains the parent internal security-assurance program. Dependency/license governance #23 and independent tenant/platform assessments #14/#25 remain separate gates. Production remains `NOT_PRODUCTION_CERTIFIED / NO-GO`; package 0.6.2 remains private/unreleased.
