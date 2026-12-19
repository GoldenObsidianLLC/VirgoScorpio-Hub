# Internal SAST SQL and Query-Construction Callsite Review

**Review date:** 19 December 2026  
**Repository baseline:** `ca0624264b33e06c16dfe2092f56e7088a773eb8`  
**Scanner baseline:** `virgoscorpio-internal-js-sast` 0.6.9 / rules 2026-12-18.2  
**Scope:** targeted review of JavaScript PostgreSQL and Cypher/Memgraph query construction candidates surfaced by a repository search for interpolated query fragments, identifiers, limits and predicates.

## Executive result

The reviewed candidates do not establish a request-controlled SQL/Cypher injection path. Interpolated fragments are drawn from fixed literals, bounded numeric values, or explicit allowlists; request and record values in the reviewed PostgreSQL queries remain bound parameters. The source review did not justify a new broad interpolation rule or a scanner suppression.

This is a bounded callsite review, not exhaustive query inventory, general taint analysis, database authorization review, or proof that every query is safe. The internal scanner remains read-only and report-only/non-blocking; CodeQL and existing database tests remain active.

## Candidate dispositions

| Candidate | Dynamic construction | Trust-boundary disposition |
|---|---|---|
| `packages/graph/src/memgraph-store.js` — relationship projection | Cypher relationship type and node labels are interpolated into query syntax. | Relationship types are checked against `ALLOWED_RELATIONSHIPS`; node labels are resolved by `nodeLabel()` from the fixed `NODE_LABELS` set. IDs, site IDs, versions and other data are passed as driver parameters. The related-query limit is converted to a number, truncated and clamped to 1–100 before interpolation. This is a concrete syntax-construction site but not a demonstrated untrusted injection path. Keep the allowlist and bound; do not add a method-name-only rule. |
| `packages/community/src/workflows.js` — participant row locks | `lockClause` is interpolated into two PostgreSQL statements. | It is selected solely by a boolean option as one of two fixed literals, `FOR UPDATE` or `FOR SHARE`. Participant/site/user values remain bound parameters. The option is an internal lock-mode choice, not a SQL fragment accepted from a request. |
| `packages/community/src/workflows.js` — conversation membership lock | An optional lock suffix is interpolated into a query. | The suffix is selected by the internal boolean `lock` option as either the fixed `FOR UPDATE OF c,m` literal or an empty string. Query values remain parameterized. |
| `packages/library/src/file-store.js` — filtered asset listing | WHERE predicates and parameter placeholders are assembled dynamically. | Predicates are appended from fixed source literals. Category values are translated through the fixed `CATEGORY_TO_KIND` map after an own-property check; search text, site scope, limit and offset are bound values. Placeholder positions derive from the local values-array length. No caller-provided SQL identifier or predicate is interpolated. |
| `apps/api/src/server.js` — taxonomy filter | An optional `AND taxonomy=$2` fragment is selected in a template literal. | The fragment is a fixed literal selected by the presence of the taxonomy filter; the taxonomy itself is passed through the values array. Site scope is also parameterized. |
| `apps/worker/src/mail-worker.js` — mail and password-reset queues | Retry counts and lock-timeout minutes are interpolated into PostgreSQL statements. | The interpolated values are module-level numeric constants (`8` and `5`), not environment, request, database-row or provider values. Other row identifiers, batch limits and state values are parameterized. This is a useful negative control for constant interpolation. |
| `packages/security/src/firewall.js` — bounded policy query | The maximum result count is concatenated into SQL. | `MAX_FIREWALL_RULES_TOTAL` is a module-level numeric constant (`20000`). Policy row content is read from the database, not interpolated into the query text. |
| `packages/community/src/workflows.js` and `apps/api/src/platform-routes.js` — generated visibility predicates | Internal helpers compose SQL predicates and aliases into larger statements. | The reviewed construction is internal query composition, not a direct request-string-to-SQL path. It still deserves source review when helper signatures or callsites change; this pass does not prove all alias arguments are constant at every callsite. |

## Rule decision

Do **not** add a generic rule for template literals or string concatenation passed to `query()`. Such a rule would flag legitimate parameterized SQL, fixed lock clauses, allowlisted Cypher identifiers and bounded constants without proving attacker influence. A useful future rule would need to resolve the database client/API, distinguish SQL syntax positions from bound parameters, trace request/database values into interpolated fragments, and recognize narrowly scoped allowlist/constant wrappers. That is materially more than an interpolation regex.

No suppression, rule severity change, scanner behavior change, dependency, lockfile, runtime, schema, migration, or package-version change is proposed.

## Validation and limitations

- Reviewed the current-main source candidates returned by repository searches for `ORDER BY ${`, `LIMIT ${`, `FROM ${`, `WHERE ${` and query-call patterns.
- Inspected the relevant query-construction implementations in the graph, community, library, API, worker and firewall modules.
- The review is source-based and did not execute application queries or probe a live database.
- This review does not assess database roles, tenant isolation, query authorization, timing/resource abuse, Cypher semantics, or arbitrary helper/interprocedural flows.
- A clean source review is not evidence of field precision/recall for the SAST scanner.

## Decision and follow-up

No SQL/Cypher rule is added in this increment. Retain parameter binding, fixed-fragment selection, identifier allowlists and numeric bounds as explicit code-level controls. Revisit this family only when a concrete request- or record-derived value is shown to reach query syntax, or when the query-builder/client boundary changes.

Issue #445 remains OPEN. Field precision/false-negative evidence, historical Aikido finding-level reconciliation, approved deployment/egress inputs, comparable hosted performance evidence and maintainer rollout acceptance remain separate gates.
