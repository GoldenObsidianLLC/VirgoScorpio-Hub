# AI provider pricing evidence and cost reconciliation

The API and durable worker can optionally load one deployment-owned pricing document through `AI_PROVIDER_PRICING_JSON`. Set `AI_PROVIDER_PRICING_REQUIRED=true` to require a fresh exact entry for every external provider in that process scope. The default is optional; when a document is supplied, it is always validated strictly. The strict schema is [ai-provider-pricing.schema.json](../../config/ai-provider-pricing.schema.json).

## Version 1 document

The document has `version: 1`, a `maxAgeDays` freshness window (1–365), and at most 128 entries. Each entry pins:
- scope: `api` or `worker` (`api` uses the fixed profile ID `api-default`);
- exact profile ID, provider, model ID and protocol;
- ISO 4217 uppercase currency;
- input and output price strings per one million tokens, with optional cached-input price;
- an HTTPS provider pricing/documentation source and verification date.

Rates are decimal **strings**, not JSON numbers, and support at most six fractional digits. No provider price, model ID, cache discount, currency, or effective rate is bundled or guessed by the Hub. Deployment owners must copy exact rates from current authoritative provider documentation and re-verify them within the configured freshness window. The catalog is separate from the model capability catalog so pricing changes remain an explicit deployment decision.

## Estimate semantics

Cost is estimated only when the provider reports both input and output token counts and an exact pricing entry matches the active profile/provider/model/protocol. Cached input, when reported, is treated as a subset of input tokens and priced separately only when a cached-input rate is explicitly supplied. Reasoning and tool-use counters are not added because providers commonly report them as subsets of input/output usage. The estimator uses integer arithmetic and rounds each component up to the nearest micro-unit (one millionth of the currency unit).

Per-execution estimates are stored on `ai_run_audit`; daily estimates are aggregated by site, date and currency in `ai_usage_cost_daily`. Each execution retains the source profile, HTTPS source URL, exact applied input/output/cached-input rates (in microcurrency per million tokens), currency and pricing verification date. Bounded cost/currency/verification fields are available in structured logs and OTLP. Task-attempt idempotency prevents duplicate cost aggregation. Unknown usage, incomplete counters, mismatched provider identity, absent pricing or unsafe arithmetic produces **unknown cost**, never a synthetic zero.

These figures are reconciled estimates, not invoices or guarantees of provider billing. They do not include taxes, credits, discounts, minimum charges, non-token modalities, or provider-specific fees unless those are explicitly represented by the configured token rates. Do not compare currencies without an explicit exchange-rate source. The Hub does not fetch pricing pages or call providers to validate rates.

## Operational boundary

This catalog does not yet impose a hard monetary budget or reserve worst-case request spend. Existing site request-count and input-character quotas remain the admission controls. Provider-reported usage and cost are recorded after execution, so an aggregate spend ceiling based only on those observations can be exceeded by an in-flight request. Do not describe the estimates as hard spend caps. A future budget gate must define a verified worst-case reservation model and reconciliation/overshoot policy before it can deny or reserve provider spend safely.

No pricing document is required for mock-only deployments. Pricing enforcement is opt-in and does not activate providers, change routing, enable retries, or imply production approval.
