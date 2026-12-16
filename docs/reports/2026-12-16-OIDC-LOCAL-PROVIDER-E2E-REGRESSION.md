# Local OIDC provider end-to-end regression slice

**Status:** maintainer-authored automated regression coverage only. This report does not certify an external identity provider or satisfy the formal `identity-provider-e2e` release gate.

## Scope

Added `test/auth-oidc-provider-e2e.test.js`, which drives the production OIDC start/callback route handlers against an ephemeral HTTP identity-provider fixture bound only to `127.0.0.1`. The fixture uses generated RSA keys and a local JWKS; it makes no external network requests and uses no real provider credentials.

The success path exercises:

- OIDC discovery and exact issuer matching.
- Authorization-code request construction, state, nonce, redirect URI and S256 PKCE challenge.
- Token exchange with client ID/secret, redirect URI and code verifier; the local provider verifies the PKCE challenge.
- RS256 ID-token signature validation using the discovered JWKS key.
- Issuer, audience, expiry, nonce, subject and verified-email claims.
- Browser-bound state cookie, one-time state consumption, federated identity handoff, session/CSRF cookie issuance and binding-cookie clearing.

Negative controls verify that issuer mismatch, audience mismatch, nonce mismatch, expired tokens, unverified email, invalid signatures and unknown signing-key IDs fail before session creation.

## Validation

- Focused OIDC provider suite on Node.js 26.15.0: **8/8 passed**, zero failures/skips.
- `node scripts/verify.js`: passed; 246 required paths and 368 JavaScript files syntax-checked.
- `git diff --check`: passed.
- Full local package test command (`node --test --test-concurrency=1 test/*.test.js`) was not clean on Windows in two attempts: first run 1,403 passed / 1 failed / 3 skipped; second run 1,401 passed / 3 failed / 3 skipped. Failures were intermittent `fetch failed: bad port` errors in unrelated ephemeral-port HTTP harnesses (reusable-component audit and Stripe webhook security). Each affected file passed when rerun alone: reusable-component audit 2/2 and Stripe webhook security 14/14. The eight new OIDC tests passed in both full-suite runs. Hosted exact-PR CI remains the merge qualification.

## Assurance boundary and remaining gate work

The identity persistence adapter is a test double. This suite does not exercise a real PostgreSQL identity store, an approved external OIDC tenant, SAML signature/issuer/audience/recipient/expiry/replay, real email delivery/bounce, MFA enrollment/recovery delivery, tenant/role mapping against provider-managed accounts, or complete session expiry/rotation/logout/revocation and outage recovery.

Issue #15 is a closed engineering tracker, but canonical readiness still reports `identity-provider-e2e` as `MISSING_EVIDENCE`. Provider selection and test tenant approval remain prerequisites for live provider testing. No external provider calls, credentials, spending or production changes were made.

No application runtime, API contract, database schema/migration, dependency, lockfile, product version or release artifact changed. Package `0.6.2` remains private/unreleased; this test-only work does not justify a SemVer bump, tag, release or publication.

## Post-merge exact-main validation

- PR #522 merged at 84f65e5f13e5a5ca2acca509d6b876cf0e584dcc. Exact-main workflow #49916892817 passed 7/7 jobs.
- Hub unit/security: 1,407/1,407; EnginEx: 94/94; live PostgreSQL/Memgraph: 276/276 with zero skips; 24/24 fresh migrations and 24/24 idempotent second-pass skips.
- CodeQL, browser/accessibility smoke, internal SAST diagnostics, signed dependency lockfile/SBOM attestations and evidence consolidation passed.
- Exact-source SAST artifact #17054761980: scanner 0.6.6 / rules 2026-12-16.1; 813 files enumerated, 152 JS/MJS parsed, 456,536 AST nodes, zero findings/errors/unsupported files/analysis-limit hits; three stable CLEAN measurements at 481.39 / 491.29 / 550.90 ms.
- Canonical readiness artifact #17053297930 remains 8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN; readyForProduction=false / NOT_PRODUCTION_CERTIFIED. identity-provider-e2e remains MISSING_EVIDENCE.
