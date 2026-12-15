# Official API contract review

Reviewed the official references for the OpenRouter API on December 13, 2026 (Pacific time). The following are implementation decisions, not independent guarantees of upstream behavior.

| Contract | Implementation |
|---|---|
| [Model catalog](https://openrouter.ai/docs/api/api-reference/models/get-models) | GET `/models` with `limit` and `offset`; `total_count` when returned; architecture input/output modality arrays, pricing strings, top-provider completion cap and supported parameters. Exact ID resolution, not display-name resolution. |
| [Model endpoints](https://openrouter.ai/docs/api/api-reference/endpoints/list-endpoints) | GET `/models/{author}/{slug}/endpoints`; `data.endpoints` uses `tag`, `provider_name`, supported parameters, pricing and nullable limits. |
| [Chat completions](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request) | POST `/chat/completions`; `max_tokens` or `max_completion_tokens`, `stream`, `stream_options.include_usage`, `messages`, `tools`, `tool_choice` and `response_format`. |
| [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection) / [examples](https://learn.openrouter.ai/courses/control-routing/provider-selection) | Singleton `only` for pinned targets, no fallback, `require_parameters:true`; base slug may cover variants. |
| [Streaming](https://learn.openrouter.ai/courses/first-request/stream-it) | SSE choice deltas, terminal finish reason and `[DONE]`; midstream error handling; usage-only events accepted. |
| [Response fields](https://learn.openrouter.ai/courses/first-request/read-the-response) / [generation metadata](https://openrouter.ai/docs/api/api-reference/generations/get-generation) | `usage` cost and token fields, returned provider; fallback GET `/generation?id=...` uses `tokens_prompt`, `tokens_completion`, `total_cost`, `provider_name`. |
| [Tool calling](https://openrouter.ai/blog/tutorials/tool-calling/) / [structured output](https://openrouter.ai/blog/tutorials/structured-output-llm/) | Named client function calls, matching tool message IDs, JSON-schema response format; no server tool execution. |
| [Provider onboarding](https://openrouter.ai/providers/apply), [performance](https://openrouter.ai/blog/insights/evaluate-llm-provider-performance/), [cost tracking](https://openrouter.ai/blog/tutorials/llm-cost-per-customer/) | Public API evaluation is a proxy only; capacity, actual contracts, invoices and production approval remain manual. |

Several API reference URLs redirect to updated page names. Initial contract checks used synthetic fixtures with documented field shapes. A later bounded live evaluation is documented in the root README. Parameter and price handling fail closed when support or fee bounds cannot be established. The implementation is intentionally stricter than the API's default routing behavior.

### Conditional pricing compatibility update (2026-12-14)

The model and endpoint pricing parsers now preserve optional `pricing.overrides` entries separately as `pricingOverrides`, following https://openrouter.ai/docs/guides/overview/models#pricing-overrides. Base prices remain unchanged. For preflight spend estimates, the planner takes the maximum advertised value of each fee across every tier (including catalog-level tiers if provided), regardless of token or time conditions. This may overestimate spend and reject some otherwise affordable plans. Unknown nonzero fee types still cause a preflight refusal. The resulting estimate is not a hard billing cap.

The fix was tested offline with synthetic long-context and time-window pricing, malformed overrides, unbounded fees, and a budget refusal. No live inference or Docker build was performed in the initial offline verification.

### Catalog isolation and router pricing compatibility

Public catalog responses inspected on 2026-12-14 include dynamic routers (e.g. `nvidia/switchyard`) with `architecture.tokenizer: "Router"` and `pricing.prompt/completion: "-1"`. These are not fixed prices. List excludes router/alias entries, variable-price sentinel entries, and explicitly non-chat variants. Ordinary zero-priced concrete models remain eligible. Catalog pagination works on raw entries; `list` reports malformed entries to stderr and continues, while `inspect`, `plan`, and `run` resolve the exact raw ID and reject invalid selected metadata rather than relying on other rows parsing correctly. Negative USD rates remain invalid in the money type and planner.

The public `openai/gpt-4o-mini` endpoint response also includes numeric `pricing.discount`. The parser validates it as a fraction in [0,1] and omits it from the projected USD fee map; no additional discount is applied to estimates. This avoids confusing a fraction with a fee or reducing the reservation. This projection does not retain the discount field itself. Relevant public sources: https://openrouter.ai/api/v1/models and https://openrouter.ai/api/v1/models/openai/gpt-4o-mini/endpoints . Tests use synthetic equivalents, not live inference.

### Final audit: completion-cap selection

The [Chat Completions reference](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request) documents both fields (and deprecates `max_tokens`). For reproducibility, existing targets that uniformly advertise `max_tokens` continue using it; otherwise the planner uses `max_completion_tokens` only when every eligible endpoint advertises it. Emit exactly one field and apply per-fixture caps under either name. The alternate route is covered by offline fixtures, not a new paid Azure evaluation.
