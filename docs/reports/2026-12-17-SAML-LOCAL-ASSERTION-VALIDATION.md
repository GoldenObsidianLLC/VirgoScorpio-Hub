# SAML local assertion-validation regression report

**Date:** 17 December 2026  
**Branch:** fix/saml-assertion-validation-2026-12-17  
**Base:** 12f59f1380354024189c6e2f0bb0ced14865aa10 (PR #523 exact-main merge)  
**Scope:** Local synthetic SAML validation hardening; no external identity provider.

## Summary

The SAML adapter already delegated XML signature, audience, request-state and time-window validation to @node-saml/node-saml 5.1.0. Inspection of the installed AuthnResponse path found two gaps relevant to the configured trust policy:

1. The configured idpIssuer was not checked on the authentication assertion path; the package issuer helper was used for logout processing, not the signed authentication assertion.
2. SubjectConfirmationData.Recipient was not checked against the configured assertion consumer service (ACS) URL.
3. The configured rejectReplayedAssertions option was not implemented by the installed package version. Request InResponseTo state alone does not prevent replay of the same signed assertion under a fresh response/request identifier.

The adapter now performs these checks after node-saml returns a cryptographically verified profile. It requires the assertion issuer to equal the configured IdP issuer, a bearer SubjectConfirmation whose recipient equals the configured ACS URL and whose InResponseTo equals the validated response request ID, and a bounded assertion ID. It then atomically records assertion:<ID> through the existing issuer-namespaced PostgreSQL cache using saveIfAbsentAsync. Duplicate assertion IDs are rejected; cache unavailability fails closed. The ineffective package option was removed rather than retained as misleading configuration.

No schema or migration was needed. The existing auth_saml_request_cache table and issuer-scoped cache-key derivation are reused; the SQL INSERT ... ON CONFLICT ... WHERE expires_at <= now() provides the atomic insert-if-absent behavior across API nodes.

## Regression coverage

The new test/auth-saml-assertion-validation.test.js generates an ephemeral RSA key pair in memory, signs both the SAML Assertion and Response, and sends the encoded response through the actual node-saml 5.1.0 validator. No private key or certificate fixture is persisted.

| Case | Expected result |
| --- | --- |
| Valid signed response, issuer, audience, ACS recipient, and request binding | Accept |
| Tampered assertion after signing | Reject signature |
| Unexpected assertion issuer | Reject issuer mismatch |
| Bearer recipient points to another ACS | Reject recipient mismatch |
| SubjectConfirmation request ID differs from Response request ID | Reject request binding |
| Missing validated outstanding request identifier | Reject |
| Unexpected audience | Reject audience |
| Expired Conditions | Reject expiry |
| Expired SubjectConfirmationData | Reject expiry |
| Same assertion ID replayed with a fresh Response/request ID | Reject replay |
| Atomic replay-store capability unavailable | Fail closed |
| Concurrent PostgreSQL cache insert-if-absent | Exactly one insert succeeds |

**Focused local validation:** 12 SAML regression tests plus 4 existing security-boundary tests passed 16/16.  
**Full local validation:** Hub unit/security suite passed 1,416/1,416 with 3 platform-specific skips. Artifact verification passed 246 required paths and 369 JavaScript files syntax-checked. Runtime: Node.js 26.15.0.

## Security and compatibility notes

- Signature verification remains delegated to the declared node-saml/XML-signature implementation, with both wantAssertionsSigned and wantAuthnResponseSigned enabled in production configuration.
- Audience and expiry validation remain enforced by node-saml; the new checks add issuer, recipient, request-binding and assertion-ID replay enforcement after signature validation.
- Assertion IDs are stored only after the verified issuer and recipient checks pass. The cache hashes keys and namespaces them by IdP issuer; raw assertion IDs are not stored as database keys.
- The replay record uses the existing eight-hour cache TTL. This exceeds the configured five-minute maximum assertion age and is shared across API nodes through PostgreSQL.
- No SAML provider was selected or enabled. SAML remains disabled by default; no external provider credentials, provider calls, test tenant, spending, customer data or production changes were used.
- This does not test PostgreSQL-backed identity persistence, real provider metadata/key rotation, email delivery/bounce, MFA enrollment/recovery, tenant/role mapping, logout lifecycle or provider outage/recovery.
- The formal identity-provider-e2e gate remains MISSING_EVIDENCE. Issue #15 remains closed as an engineering tracker; provider selection and release-scope approval remain outstanding under issue #13. This report is not external-provider acceptance or production certification.

## Post-merge exact-main verification

PR #524 merged successfully at dc6024a8300ef1acb8d8133e613293260468afe3. Exact-main workflow #49946114270 passed **7/7 jobs**:

- Hub unit/security tests: **1,419/1,419 passed**.
- EnginEx tests: **94/94 passed**.
- Live PostgreSQL/Memgraph integration: **276/276 passed, zero skips**.
- Fresh database migrations: **24/24 applied**; idempotent second pass: **24/24 skipped as already applied**.
- Browser/accessibility smoke, CodeQL, internal SAST, signed lockfile/SBOM attestations and candidate evidence consolidation: **PASS**.
- CycloneDX SBOM: **201 unique package identities**; full and production dependency audits: **zero advisories**.

The canonical readiness artifact **#17068260513** remains **8 PASS / 2 PARTIAL / 0 BLOCKED / 14 MISSING_EVIDENCE / 0 NOT_RUN**. readyForProduction=false and NOT_PRODUCTION_CERTIFIED; this engineering change does not close the formal identity-provider-e2e gate.

Exact-main SAST artifact **#17065224671** reports scanner 0.6.6 / rules 2026-12-16.1, 815 files enumerated, 152 JS/MJS parsed, 456,998 AST nodes, zero findings, parse errors, unsupported files or analysis-limit hits, and three stable CLEAN measurements (495.47 / 508.36 / 610.74 ms).

## Release governance

This is runtime security hardening, not a release boundary. Package 0.6.2 remains private and unreleased. No SemVer increment, tag, GitHub Release, publication, deployment or production promotion is appropriate before an approved release boundary and completion of the applicable gates.
