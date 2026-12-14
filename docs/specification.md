# Model Launch Validator — implementation specification

**Audience:** Autonomous coding agent / software engineer. **Deliverable:** A complete, runnable, tested TypeScript repository, not a proposal or a collection of snippets. **Project name:** `model-launch-validator` (unofficial, independent OpenRouter API tool). **Specification version:** 1.0.

## 0. Instructions to the implementation agent

Build this project from start to finish in the current repository. Inspect existing files first; preserve unrelated user work. If empty, initialize the repository. Implement the required scope before optional extensions. Make sensible implementation decisions when minor details are unspecified; document them. Read the official API references in section 15 before implementing the client; API contracts may change. Do not invent API fields, models, providers, or live benchmark results. Prefer the current documented API contract if it differs from this specification; record any deviations. Use mocked fixtures for automated tests. Do not make paid inference calls without explicit authorization and an API key. Run the formatter/checker, lint, typecheck, test suite and build; fix failures. At the end provide commands to run it, actual test outcomes, limitations, and any remaining work. Do not leave TODOs, placeholder features, fake successes, or unimplemented required commands.

## 1. Product purpose and scope

OpenRouter exposes many models and inference providers through a common API. A model launch involves checking API compatibility, advertised capabilities, latency, reliability, usage and pricing, and recording a clear release decision. This project demonstrates how much of that workflow could be automated using the **public** API.

Build a CLI that discovers a model and its available providers, selects one or more explicit targets, runs deterministic compatibility and quality checks plus repeated performance probes, and produces a reproducible launch-readiness report. It should also compare two saved runs to identify regressions and generate a model-launch checklist and release-note draft. The primary user is an AI platform engineer or technical product-operations engineer. The value proposition is reducing manual validation and making launch decisions auditable.

This is an independent portfolio project, not affiliated with OpenRouter. It tests publicly accessible models via the gateway; it cannot onboard a private provider, certify a backend, see internal capacity, measure OpenRouter's internal SLA, set prices, allocate quotas, or launch/deprecate models. Call the report a **public-API launch-readiness proxy** and use advisory outcomes, not claims of official approval. Never send confidential data from an employer. The portfolio goal is to demonstrate internal tooling, inference API fluency, rigorous evaluation, reliability and technical communication.

### Required v1

- Text-input/text-output chat models only; test non-streaming, streaming, tool calling, structured output, small deterministic quality tasks, and performance.
- Public catalog and endpoint discovery; gateway default and explicitly pinned provider modes.
- Configuration, capability-aware planning, request limits and estimated spend guardrails.
- Evidence-based Markdown/JSON reports, raw sanitized attempt records, baseline comparisons, catalog/endpoint metadata changes, release checklist and draft notes.
- Offline demo using deterministic synthetic fixtures; complete unit and integration tests; documented opt-in live workflow.

### Explicitly out of scope for v1

Web UI, database, authentication server, background scheduler, provider credentials or direct provider integrations, load/stress testing, automatic model selection, autonomous deployment, image/audio/video/embedding/reranker inference, full model leaderboard, LLM-as-judge, executing generated code. Explain how the test registry could support future modalities; do not stub those modalities and label them supported. Chat Completions is required; Responses and Messages adapters are optional only after v1 passes.

## 2. Stack and repository

Use Node.js 24 LTS, TypeScript strict mode, npm with committed lockfile, ESM (`NodeNext`), native fetch/Web Streams/AbortController/performance.now, Commander (CLI), Zod (runtime validation), Vitest (tests), ESLint + Prettier, decimal.js (money arithmetic). Use JSON configuration; no YAML dependency. Use a small injected HTTP transport and clock/sleep abstraction, not an SDK that hides retries, raw SSE or timing. Prefer official documentation over assumptions. Compile to `dist/`; executable bin `mlv` points to `dist/cli.js` with shebang. All paths use Node path utilities; Linux/macOS/Windows supported. Node built-in fs for storage; no external services other than explicit live API calls.

```text
model-launch-validator/
  package.json, package-lock.json, tsconfig.json, eslint.config.js
  .env.example, .gitignore, README.md, LICENSE (MIT)
  .github/workflows/ci.yml
  configs/example.json
  datasets/text-quality.v1.json
  src/
    cli.ts                    # flags, validation, exit codes
    config.ts                 # config schema, defaults, CLI overrides
    types.ts                  # shared domain types and versioned schemas
    api/{client,sse,schemas,errors}.ts
    discovery/{catalog,capabilities}.ts
    planning/{planner,budget}.ts
    checks/{registry,metadata,chat,stream,tools,structured,quality,performance}.ts
    runner/{runner,scheduler}.ts
    metrics/{statistics,cost}.ts
    reports/{aggregate,markdown,json,compare,release}.ts
    storage/{run-store,redact}.ts
    demo/{transport,scenario}.ts
  tests/{unit,integration,fixtures}/
  docs/{architecture,methodology,limitations}.md
  examples/demo/              # generated sample artifacts, explicitly synthetic
```

Equivalent names acceptable if boundaries remain clear. Prefer testable pure functions and dependency injection to global state. Scripts: `npm run build`, `npm run dev -- <args>`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` (non-watch), `npm run test:coverage`, `npm run demo` (build first or use tsx). `npm ci` must work from clean checkout.

## 3. CLI contract

All command examples assume `npm run build` then `node dist/cli.js` (replace with `mlv` if installed). Use stderr for human progress/errors, stdout for command results/path or JSON if requested. No secrets in output. `--help` and `--version` work without credentials.

```sh
mlv list [--query <substring>] [--limit 20] [--json]
mlv inspect --model <author/slug> [--json]
mlv plan --config configs/example.json [--json]
mlv run --config configs/example.json --live
mlv run --config configs/example.json --live --model <author/slug> --provider <slug>
mlv report --run runs/<run-id>
mlv compare --baseline runs/<old-id> --candidate runs/<new-id> [--allow-model-change] [--out comparisons/<id>]
mlv demo --out examples/demo
```

- `list`: fetch public text model catalog, filter locally by exact substring (case-insensitive), sort by ID, display ID, price, context and supported parameters. Limit display, not catalog lookup. Follow documented pagination if needed; no silent truncation in model resolution.
- `inspect`: resolve exact ID and list endpoints, provider routing tags, capabilities, limits and prices; show unknown fields honestly. Reject model aliases/automatic routers as benchmark targets unless exact stable model and text support are verified.
- `plan`: read config, resolve target metadata, compute checks, skipped capabilities, request count and estimated budget; no inference. Catalog GETs allowed. Invalid configurations fail before inference. `run` must always produce/validate the plan again; require `--live` for real requests. Missing key is an actionable error for live inference only.
- `run`: execute bounded plan, stream concise progress to stderr, save results and report even if tests fail. No interactive prompts. CLI model/provider override config only when supplied; `--provider` replaces target list with exactly that provider. Handle SIGINT by stopping scheduling, aborting active calls, saving partial evidence and marking run incomplete.
- `report`: regenerate report from saved artifacts with no network calls. `compare`: compare two saved runs offline, generate `comparison.json` and `comparison.md`. `demo`: run the same pipeline through injected fixtures only (no API key/network), creating a baseline and a candidate with a deliberate regression, plus comparison. Re-run should work without clobbering prior runs (unique directories).
- Exit codes: 0 successful command or READY run/comparison with no regressions; 1 BLOCKED or confirmed comparable regression; 2 invalid args/config, missing auth, fatal infrastructure/storage error; 3 REVIEW_REQUIRED, incomplete run or comparison without sufficient evidence; 130 interrupted. Document exact behavior; `report` returns 0 if rendering succeeds regardless of stored verdict, and `demo` returns 0 if both synthetic runs and expected regression are produced correctly.

## 4. Configuration contract

Commit a schema-validated example (model ID below is illustrative, not a guaranteed available model; document how to choose one via `list`/`inspect`). Unknown keys rejected, positive finite values checked, no inline credentials. Config overrides defaults; CLI overrides config. Config hash uses canonical JSON sorted keys. Persist the effective config, not env vars.

```json
{
  "schemaVersion": 1,
  "model": "openai/gpt-4o-mini",
  "providers": [],
  "requiredCapabilities": [],
  "checks": ["metadata", "chat", "stream", "tools", "structured", "quality", "performance"],
  "repetitions": 10,
  "warmups": 1,
  "concurrency": 1,
  "requestsPerMinute": 20,
  "timeoutMs": 45000,
  "maxCompletionTokens": 256,
  "maxEstimatedPromptTokens": 1024,
  "maxRequests": 100,
  "maxEstimatedCostUsd": 1.0,
  "temperature": 0,
  "dataset": "datasets/text-quality.v1.json",
  "thresholds": {
    "minPerformanceSuccessRate": 0.95,
    "minQualityPassRate": 0.8,
    "maxP95TtftMs": 3000,
    "maxP95LatencyMs": 15000,
    "minPerformanceSamples": 10,
    "maxP95RegressionFraction": 0.25,
    "maxMeanCostRegressionFraction": 0.25,
    "maxQualityDropFraction": 0.10
  },
  "outDir": "runs",
  "storeResponseText": false
}
```

`providers: []` means one default gateway target; nonempty array means one separate target per unique provider slug (no mixing in a single request). `requiredCapabilities` accepts `tools`, `structured` only in v1. `metadata`, `chat`, `stream`, `quality`, `performance` mandatory for READY; if omitted, mark REVIEW_REQUIRED. Defaults above; cap repetitions 100, warmups 5, concurrency 4, requests/minute 60, max requests 500, completion tokens 1024, estimated prompt tokens 8192; explicit budgets must be positive. Reject duplicate providers/checks and unknown capability names, validate thresholds (rates 0–1, latencies >0, sample count >=1), require `repetitions >= minPerformanceSamples` for a READY-capable plan. Resolve dataset relative to invocation working directory and record content hash. Validate all suite fixtures fit the configured prompt bound; fail closed if context/completion limits insufficient for a required probe. If temperature unsupported, omit it, record this deviation and prohibit strict baseline comparison against runs with different effective settings.

Environment: `OPENROUTER_API_KEY` for live inference; load `.env` if present without overriding exported vars. `.env.example` contains only placeholders. Do not allow arbitrary live base URL from config; use injected fake transport for testing.

## 5. API integration and discovery

Base URL `https://openrouter.ai/api/v1`. Bearer authentication on live requests; JSON content type for POST; optional truthful app title. Never print Authorization. Validate response shapes using Zod with unknown fields tolerated; fail clearly on malformed required fields, preserve sanitized relevant raw metadata. Exact API source links in section 15.

| Method/path | Purpose |
|---|---|
| GET `/models` | Catalog (exact model ID, architecture, pricing, supported_parameters, context_length, top_provider) |
| GET `/models/{author}/{slug}/endpoints` | Endpoint discovery; data object contains endpoints array; provider_name, tag, supported_parameters, pricing, limits when exposed |
| POST `/chat/completions` | Inference, ordinary JSON or SSE |
| GET `/generation?id=<generation-id>` | Best-effort reconciliation of missing usage/cost/provider metadata after completion |

Encode author and slug separately, never concatenate untrusted URLs; reject path traversal. Resolve exact catalog ID, not name or substring. Check text input and output modality; unknown modality => REVIEW_REQUIRED / no live inference if unsupported cannot be ruled out. For each provider target, match documented routing tag (not display name). Multiple endpoints under same tag may exist; pinning a provider does not guarantee specific backend/region/quantization. Use conservative intersection of advertised capabilities and maximum price across eligible matching endpoints; retain all relevant metadata. If tags cannot be resolved, fail with a list of available routing identifiers rather than guessing. If endpoint-level parameters missing, treat as unknown; model-level information is a hint, not a guarantee. In default mode, use eligible endpoints to determine advertised capabilities, and record that different probes may route differently.

Request base (illustrative, verify current parameter contract):

```json
{
  "model": "author/model",
  "messages": [{"role":"user","content":"Reply with exactly: LAUNCH_OK"}],
  "max_tokens": 256,
  "temperature": 0,
  "stream": false,
  "provider": {"only":["provider-slug"], "allow_fallbacks":false, "require_parameters":true}
}
```

Use documented token cap (`max_tokens` or current equivalent) consistently. If provider pinned, use singleton `only` and `allow_fallbacks:false`; always use `require_parameters:true` for submitted parameters. Default gateway mode does not set `only`, permits ordinary provider routing, and clearly labels it. No model fallback array. For feature probes, include only required feature fields; unsupported optional parameters should not accidentally exclude providers. If parameter cannot be verified supported (e.g. temperature), omit nonessential parameter and record omission. If required cap cannot be enforced, skip live request and report blocker. Save returned model and provider/generation metadata where available. If actual provider contradicts requested target, mark invalid evidence and do not include it in target statistics. If provider identity unavailable, mark unverified and require review for pinned-provider verdicts. Match documented names/tags using catalog mapping; never assume display names equal slugs.

### Streaming

POST with `stream:true`, request usage using documented `stream_options.include_usage` if supported by API. Parse SSE incrementally using TextDecoder with streaming mode; support chunk splits within UTF-8 characters, CRLF/LF, multiline data events, comments/keepalives, blank delimiters, `[DONE]`, empty choices usage-only events. Accumulate text deltas and indexed tool deltas when present, capture finish_reason, generation ID, usage and provider. Ignore role-only and empty content events for time-to-first-text. Detect top-level errors, error objects in events and finish_reason `error` even with HTTP 200. An interrupted/truncated stream must not be marked success merely because text was received. Require observed terminal evidence consistent with current API docs (valid finish reason and documented termination), and nonempty output for text probes. Missing usage does not become zero; reconcile via generation API if available. Record time of last text and stream completion separately. Abort timeout covers body consumption too, not only headers. Do not log reasoning traces.

### Error handling

Normalize HTTP 400, 401, 402, 403, 404, 408, 429, 5xx, timeout, network, malformed JSON/SSE, mid-stream error, empty output, unsupported capability, mismatched target, cancellation and unknown. Preserve status, sanitized message, retry-after and generation ID where safe. 401/403/402 are run-level stops; 429 honors Retry-After (bounded wait, stop scheduling if excessive); all actual inference attempts count. No automatic POST retry in v1 (prevents hidden failure rates, duplicate charges). GET may retry transient errors twice with capped backoff, but generation lookup max 3 attempts (e.g. 0/500/1500 ms, subject to Retry-After); do not count GETs as inference or add them to latency measurements. Missing reconciliation => unknown cost/provider with warning. No intentional malformed live requests, quota exhaustion, or fault injection on third-party servers; exercise failures in mocks.

## 6. Test registry and exact behavior

Each check declares ID, category, required/optional policy, capability requirements, expected request count, test fixture/version, async execute and pure assertion. Runner produces one result per target/check/attempt or explicit skip. Separate protocol compatibility from content quality. Use statuses `PASS`, `FAIL`, `SKIP`, `ERROR`; SKIP reasons distinguish not advertised, unknown, disabled, budget, interrupted. Unknown is not unsupported. A feature advertised by the target or explicitly required by the user must be attempted if safe; if user requires a feature explicitly not advertised, record a blocking FAIL without paying for a request. A feature not advertised and not required is an acceptable SKIP; unknown capability is REVIEW_REQUIRED, not a pass. Tests with required fields missing from response are errors or failures per assertions, not fabricated values.

| ID | Requests per target | Assertions |
|---|---:|---|
| `metadata` | 0 inference | Exact model; correct modality; positive integer context, valid declared completion cap if present; nonnegative finite numeric pricing strings for prompt/completion, optional request/other fees; provider mapping valid; no empty endpoint list; show missing optional metadata as warnings. Model/endpoint prices need not match. |
| `chat.basic` | 1 | HTTP success; valid ID/model/choices; nonempty assistant text; valid terminal reason; token usage nonnegative integers and internally consistent when fields supplied. Wrong literal answer is diagnostic (quality suite handles semantics). `length` indicates incomplete fixture, not pass. |
| `stream.basic` | 1 | Valid SSE; text delivered incrementally as available; terminal evidence; nonempty reconstructed output; no hidden error. Do not require more than one content chunk (valid fast streams may use one). Usage available or reconcile; record unknown if missing. |
| `tools.call` | 1 | Advertised `tools` and forced choice support: ask to call `get_weather` with `city=Paris`, forced named function if supported; otherwise auto and record mode. Validate `tool_calls` with correct name and arguments JSON, exact city and no unexpected keys, valid call ID. No real tool or network execution. If forced choice unsupported, omit and report auto mode. |
| `tools.roundtrip` | 1 conditional | On successful previous call, append original assistant tool-call message, then matching tool response `{ "temperature_c": 17 }`; ask for exact `17 C`; validate normalized answer, terminal reason and message linking. Stub tool response locally. If first call fails, record dependent SKIP and keep parent failure. |
| `structured.schema` | 1 | If `structured_outputs` advertised (verify naming) or required, use `response_format:{type:"json_schema",json_schema:{name:"launch_check",strict:true,schema:{type:"object",properties:{status:{type:"string",enum:["ok"]},count:{type:"integer"}},required:["status","count"],additionalProperties:false}}}`. Prompt asks status ok, count 3. Parse raw output directly (no fence stripping for schema conformance), validate with Zod, check count=3 separately in diagnostics. JSON-object mode is not equivalent; no silent downgrade. |
| `quality.*` | 8 | Each fixture has deterministic expected result; one request each, no LLM judge. See section 7. |
| `performance.warmup` | W | Streaming using fixed benchmark prompt; record separately, excluded from stats but charged/counts toward budget. |
| `performance.sample` | N | Same streaming prompt/settings; measure end-to-end, first visible content, token throughput, success, costs. Benchmark success means complete usable text response; exact quality assertions separate. |

Worst-case inference count = targets × (1 chat + 1 stream + 2 tool + 1 structured + 8 quality + W + N); with defaults and all capabilities, 24 requests per target. Planner subtracts known optional skips but includes conditional tool roundtrip conservatively. Generation lookup is a separate bounded GET and not inference. Record tests disabled by config. All fixtures use harmless synthetic data.

## 7. Quality dataset v1 and scoring

Create a versioned JSON file with `version`, `description`, and `cases` array. Each case includes `id`, `category`, `prompt`, `matcher` (exact normalized string or JSON semantic equality), `expected` and `maxCompletionTokens` <= configured cap. For exact strings trim outer whitespace, normalize CRLF and optionally case only when defined; never extract an answer from unrelated prose. JSON semantic equality ignores object key order but not extra keys or types; allow no code fences. No executing generated code. Required eight cases (use the prompts verbatim or document changes as a new version):

| ID | Prompt | Expected |
|---|---|---|
| q01 | What is 17 * 23? Output only the integer. | `391` |
| q02 | What is the least common multiple of 12 and 18? Output only the integer. | `36` |
| q03 | Given Python code `x = [1, 2, 3]; print(x[::-1][0])`, what is printed? Output only the integer. | `3` |
| q04 | Given Python code `print(sum(range(5)))`, what is printed? Output only the integer. | `10` |
| q05 | Return the three words red, blue, green in alphabetical order, separated by commas without spaces. Output only the resulting string. | `blue,green,red` |
| q06 | Reply with exactly the lowercase word verified and no punctuation. | `verified` |
| q07 | Record: order 42, status shipped. Return only a JSON object with keys id (integer) and status (string). | `{"id":42,"status":"shipped"}` |
| q08 | A box contains 4 red balls and 6 blue balls. What is the probability of drawing a red ball? Output only the reduced fraction. | `2/5` |

Quality pass rate = passed / planned required quality cases, including transport failures and unexecuted cases in denominator; also report accuracy among completed valid responses separately. Incomplete execution is REVIEW_REQUIRED unless a known blocker already exists. Tiny synthetic suite measures basic behavior only, not general model intelligence. Stochastic output can vary even at temperature zero; do not claim determinism of the model. Dataset hash must match for comparison. Additional user-supplied datasets validate against schema; v1 README documents matcher format and limits.

Benchmark prompt (version `perf-v1`): `Write 12 numbered, one-sentence tips for keeping a software project's documentation accurate. Use plain text and no introduction.` Set same effective generation parameters for all performance probes; use configured cap, default 256; if truncation occurs, count as incomplete response and report rate, not as successful complete generation. Use fixed prompts, sequential default to reduce concurrency bias; caching is a possible confound (record cached token counts if present; no fabricated cache disable option). Report output lengths and actual settings. Avoid claims about isolated provider performance or statistical significance. Optional extended samples with explicit budget approval; v1 not a load tester.

## 8. Scheduling, spend and operational safeguards

Plan before inference, show maximum planned inference attempts and estimated upper-envelope cost using conservative known eligible endpoint prices. Use decimal arithmetic; prices in documented units (normally USD/token for prompt/completion; convert to USD/million only for display). Estimate per request = estimated prompt token bound × highest eligible prompt price + capped completion tokens × highest eligible output price + documented flat fee. Consider applicable cache/reasoning/other pricing fields; if nonzero fees cannot be bounded or prices unknown, refuse paid live plan with actionable explanation. Estimates are not guarantees: tokenization, reasoning, retries within gateway, billing/cancellation, fees and price changes may differ. Document limitations and recommend a dedicated key with a provider-side spending limit. Do not claim a hard cap on billing. Never enable external paid tools or plugins. Keep prompts within a conservative locally checked bound (e.g. serialized UTF-8 bytes plus explicit overhead allowance; label heuristic; not a universal token bound); reject requests exceeding configured estimate. Validate cap against provider metadata if known. Include tool roundtrip prompt and JSON schemas in estimate; reserve planned worst-case. No parallel spending race: reserve estimated cost and request slot before dispatch; stop when next reservation exceeds budget or actual known spend plus outstanding/next conservative reservations exceeds budget; do not treat unknown cost as zero, keep reservation until reconciled. Stop after observed spend exceeds budget, record possible overrun. If whole plan exceeds config budget/maxRequests, refuse before live inference; user can reduce targets/repetitions or explicitly raise limit. Record planned vs actual/unknown cost. In-flight charges may still occur after abort. Budget controls also apply to demo logically.

Scheduler uses bounded concurrency (default 1), shared rolling 60-second request start limiter, monotonic time and injectable sleep. Run per target ordered metadata -> compatibility -> quality -> warmups -> performance, dependencies sequential; allow configured concurrency within independent cases/samples only. Benchmark comparisons require same concurrency/rate settings. Respect Retry-After; stop new calls after auth/credits errors. Ensure partial artifacts survive any failure; append JSONL immediately after each completed attempt, write final summary atomically. Use unique run IDs with UTC timestamp + random suffix, no untrusted path segments. Limit response body/SSE event sizes (e.g. 2 MiB total, 256 KiB event) and avoid unbounded buffering. Timeout covers full call. No sensitive or personal prompts.

## 9. Data contracts and artifact persistence

Use explicit TypeScript interfaces and Zod schemas for all versioned persisted data. JSON serializable only, no NaN/Infinity/undefined in numeric output. Nullable unknowns are `null`; zero is a measured value. Timestamps ISO 8601 UTC, durations milliseconds, costs USD decimal strings, token counts integers. Do not depend on field order in JSON objects. Suggested canonical domain contracts (expand as needed, preserve semantics):

```ts
type CheckStatus = 'PASS' | 'FAIL' | 'SKIP' | 'ERROR';
type Verdict = 'READY' | 'BLOCKED' | 'REVIEW_REQUIRED';
type Target = { modelId: string; providerTag: string | null; mode: 'gateway' | 'pinned' };
type Attempt = {
  schemaVersion: 1;
  attemptId: string;
  target: Target;
  checkId: string;
  phase: 'metadata' | 'compatibility' | 'quality' | 'warmup' | 'performance';
  sampleIndex: number | null;
  status: CheckStatus;
  reasonCode: string | null;
  message: string | null;
  startedAt: string | null;
  completedAt: string | null;
  dispatched: boolean;
  httpStatus: number | null;
  generationId: string | null;
  actualModel: string | null;
  actualProvider: string | null;
  attribution: 'verified' | 'unverified' | 'mismatch' | 'gateway' | 'not_applicable';
  finishReason: string | null;
  elapsedMs: number | null;
  ttftMs: number | null;
  lastTextMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cachedTokens: number | null;
  costUsd: string | null;
  costSource: 'usage' | 'generation' | 'unknown' | 'not_applicable';
  estimatedCostUsd: string | null;
  assertions: { id: string; passed: boolean; detail: string }[];
  responseText?: string; // opt-in, bounded, synthetic/nonconfidential prompts only
};
```

Do not store raw Authorization headers, API keys, cookies, environment variables, complete arbitrary error payloads, or hidden reasoning. Sanitize nested metadata and error messages; strip control characters and bound lengths. Never interpolate unescaped user/model strings into Markdown tables. Do not write raw response text by default; persist bounded evidence summaries, e.g. schema validation failure type or expected-versus-actual value hash. If opt-in response text enabled, bound to 8 KiB and clearly warn users not to use sensitive prompts. Redact known key value and common bearer token patterns in all outputs. Avoid storing entire catalog; preserve selected model and matching endpoint records, sanitized and projected to relevant fields.

Run directory must contain:

```text
runs/<utc-id>/
  manifest.json         # version, run ID, mode live/demo, timestamps, completion state,
                        # tool version, Node version, OS, dataset/config/fixture hashes
  config.json           # resolved effective config
  discovery.json        # selected model + endpoint snapshots, observed timestamp
  plan.json             # planned checks, effective request settings, estimates, skips
  attempts.jsonl        # one record per check/attempt/skip; append during run
  summary.json          # normalized metrics, findings, per-target and overall verdicts
  report.md             # human-readable report generated from same summary
  launch-checklist.md   # automated evidence + manual gates
  release-notes.md      # factual draft, explicitly unpublished
```

On interrupted run, manifest status `interrupted`, summary incomplete; synthesize missing planned checks as SKIP with reason (never as successes). Avoid duplicates between raw attempt records and synthesized skips. Read historical artifacts through validated versioned schemas; reject unsupported versions with clear error. Store report generation timestamp separately from measurement timestamps. `report` regenerates summary/report/checklist/release notes from canonical stored evidence without changing raw data or doing network requests. Ensure report regeneration produces same metrics/verdict; allow differing render timestamp only.

## 10. Metrics and launch-readiness policy

Calculate per target, never combine provider samples into a single provider claim. For pinned mode exclude mismatched/unverified samples from attributed timing distributions; keep them in attempted reliability denominator and disclose attribution issue. For gateway mode report measured gateway behavior, optionally break down by observed provider descriptively (not a controlled provider comparison). Aggregate only measured values; do not impute missing telemetry.

- `elapsedMs`: monotonic time from immediately before POST dispatch until complete validated response body/stream termination, before lookup/scoring. Failed attempts retain elapsed duration, but not in successful latency percentiles.
- `ttftMs`: from dispatch to first nonempty visible text delta. This is client-observed time to first text, not guaranteed provider-native first-token latency; whitespace-only or role/reasoning-only chunks do not count. Null on nonstreaming or unavailable. `lastTextMs`: dispatch to final text delta.
- End-to-end output throughput: completion tokens / (elapsedMs / 1000); label as usage-based output tokens/sec including waiting, not OpenRouter internal throughput. Note completion tokens may include reasoning depending on provider; report available breakdown, do not estimate from character length. Optional text emission rate is distinct and not required.
- Percentile: nearest-rank `sorted[ceil(p*n)-1]`, p in (0,1]; p50 median by this definition, p95 p=0.95. Also mean, min, max, sample count. Unit tests for singleton, empty, duplicates, even n. No p-values or statistical significance claims. Warn p95 unstable for n<20 (default 10 deliberately cheap).
- Performance success rate = valid successful planned performance samples / dispatched performance samples (exclude warmups; report coverage dispatched/planned and counts for planned, executed, pass, fail, error, skipped). Zero denominator => null. Separate transport success vs check pass when relevant. Quality rate defined in section 7.
- Total cost: sum known charged amounts across all dispatched requests including warmups, quality, failures with usage. Label incomplete if any unknown; show unknown count and conservative reserved estimates separately. Zero-cost response is known zero. Per-request mean cost for performance comparison only when all relevant cost observations known; cost per successful performance sample = total known cost of measured performance attempts / successful count only when complete cost coverage. Never compare incomplete totals as if complete.
- Capture actual usage first; use generation `total_cost` only if usage cost absent; don't add both. If both available and inconsistent, note discrepancy and retain defined precedence; price estimates are not billed cost. Never calculate cost by multiplying catalog prices and present as actual.

### Advisory verdict algorithm (per target)

1. `BLOCKED` if known required metadata or compatibility assertion fails, required capability is explicitly unsupported, advertised feature check fails/errors, pinned provider mismatch, or a completed evaluation demonstrates threshold failure (success rate below configured minimum, quality below minimum, p95 above thresholds with enough valid samples). Treat auth/credits/global network errors as run-level environment blockers requiring review rather than declaring the model defective. If a known failure is unrelated to model (e.g. local budget stop), do not call it a model failure.
2. `REVIEW_REQUIRED` if no known blocker but run incomplete, required suite disabled, unknown capability, missing cost/token telemetry on required successful probes, unverified pinned attribution, insufficient planned/valid samples, or a metric is unavailable. For failed attempts with unknown billing, report cost uncertainty and review unless already blocked. Missing optional feature explicitly not advertised is acceptable if not user-required. A complete suite with insufficient sample success rate can block even if no latency percentile is reliable.
3. `READY` only when all mandatory checks executed and valid, every advertised/required feature check passed, required performance samples complete, valid sample count meets minimum, all thresholds met, telemetry requirements met and no review reason. This only means passed this configured public-API test suite, **not** approved for official launch.

Overall verdict: BLOCKED if any target has known blocker; otherwise REVIEW_REQUIRED if any target requires review or run incomplete; otherwise READY. Include machine-readable findings with code, severity (`blocker`, `review`, `info`), affected target/check, evidence reference to attempt ID or metadata, observed value, threshold and suggested next action. Defaults are project-defined examples, not OpenRouter standards or SLAs. Threshold comparisons are inclusive for passing boundaries. Store thresholds in effective config and report them visibly.

## 11. Reporting, comparison and launch artifacts

### Markdown report

Render an executive summary first: verdict, model ID, target(s), mode (live/demo), run date, number of checks/requests, cost completeness, and most important blockers/review reasons. Follow with model/endpoint metadata, test results table, quality per case and counts, metrics table (p50/p95 latency/TTFT, mean throughput, cost, sample sizes), observed providers, finish reasons and error counts, actionable next steps, and limitations. Show units and denominators in headings. For `null`, use `N/A` with reason; do not render zero. No dependency on charts or web UI; Markdown readable in GitHub. Include a link to raw evidence files using relative paths. Keep findings reproducible and transparent. Report synthetic fixtures prominently as **SYNTHETIC DEMO — NOT LIVE BENCHMARK DATA** in all demo artifacts, not just README.

### Regression comparison

`compare` accepts two validated runs. Pair by exact target model/provider/mode, and if `--allow-model-change` explicitly supplied, pair unique corresponding provider targets when each run contains a single different model; label cross-model comparison, do not treat model changes as same-model regression. Never pair gateway with pinned. Verify matching fixture version, dataset hash, benchmark prompt, effective parameters including token cap/temperature, concurrency/rate settings, capability-test modes, and threshold policy (or explicitly report policy differences and compare raw metrics under candidate policy only). Require both runs completed, same mode (synthetic vs live never comparable), sufficient valid samples for latency/throughput and known costs for cost comparison. Do not silently compare incompatible metrics; list reasons. Equal sample counts recommended; if different counts, report both and allow descriptive comparison only unless both satisfy configured minimum and methodology otherwise matches. No significance claims. Show absolute and relative changes; if baseline zero, relative change null and issue review on nonzero candidate rather than divide by zero.

Flag confirmed regression when p95 TTFT or latency increases strictly more than configured fraction, mean measured performance request cost increases more than configured fraction (complete data only), quality rate drops more than configured absolute fraction (0.10 = 10 percentage points), or a previously passing required compatibility check fails. Also flag candidate crossing readiness thresholds and changes to capability support. Report improvements but do not claim causal effects. Incompatible/incomplete baseline => no regression conclusion (exit 3 unless another compatible metric establishes regression, exit 1). Distinguish `REGRESSION`, `NO_REGRESSION`, `INCONCLUSIVE` per metric; overall regression dominates, then inconclusive, then no regression. Include endpoint metadata diff: added/removed provider tags, added/removed advertised parameters, context and output caps, price differences with units, model identifiers and timestamps; unknown fields remain unknown. Never infer launch/deprecation status from disappearing listing alone.

### Launch checklist and release notes

Generate `launch-checklist.md` with evidence-linked automated items: catalog identity, price metadata, base/streaming contract, advertised tools/schema, quality suite, performance gate, error/usage telemetry, and regression review (if unavailable, mark manual). Status for each: PASS/FAIL/REVIEW/N/A as appropriate. Manual items must remain unchecked or `NOT VERIFIED`: provider contact and approval, contract/privacy/data retention, actual production quotas/capacity, billing/invoicing, rollout approval/date, production monitoring and rollback ownership, versioning/migration/deprecation communication, announcement review. Provide a short proposed rollout and rollback playbook (human-owned, no deployment). Include owner/date fields as `TBD`, no invented names or launch dates. Generate `release-notes.md` as **DRAFT / UNPUBLISHED** with verified model ID, advertised versus tested capabilities, known pricing snapshot with units and date, observed performance limitations, breaking changes from baseline if available, and unresolved items. Do not imply actual provider onboarding or publication.

## 12. Testing and CI requirements

All default tests use injected deterministic mocks, clock, and transport; no internet or key required. Integration tests run CLI against demo fixtures or injected fake transport; prohibit unintended live fetch (stub fetch to fail). Test realistic fixture shapes against official docs; mark fixtures synthetic. Use test assertions on semantics, not only snapshots. Target >=80% line coverage and >=75% branch coverage for core modules (API parsing, checks, scheduling/budget, metrics, verdict, comparison); report measured coverage honestly. Do not lower thresholds to hide failures. CI on push and pull request: Node 24, `npm ci`, format:check, lint, typecheck, test:coverage, build, offline demo. No API secrets in CI; no inference on untrusted PRs.

Mandatory cases:

| Area | Test cases |
|---|---|
| Config/CLI | Valid defaults, unknown keys, invalid ranges, missing key for live, no inference without live, override precedence, unsupported schema version, help/version offline |
| Catalog | Exact ID not substring; price strings including zero, missing/negative/NaN; missing parameters; multiple endpoint tags; pinned capability intersection; nonexistent provider; unknown modalities; URL encoding |
| HTTP | 401/402 stop, 429 Retry-After numeric/date, malformed JSON, network timeout, 5xx; no automatic POST retries; bounded generation GET retry; abort while reading body |
| SSE | Split chunks/UTF-8, CRLF, multiline event, comments, role-only, empty choices usage, zero cost, midstream errors with 200, finish_reason error, missing terminal/truncated data, multiple tool chunks, malformed event, size limits, timeout |
| Checks | Text compatibility vs semantic correctness, required vs optional features, unknown capability review, valid/invalid tool arguments and roundtrip call ID, strict JSON schema wrong type/extra keys/fences, all quality matchers, invalid/empty content |
| Metrics | Empty/singleton/even/duplicate percentile samples; exact formula; failed and warmup exclusion; missing telemetry not zero; invalid provider attribution; zero cost; totals and denominators |
| Budget/scheduler | Reservation and release, unknown cost retention, preflight rejection, concurrency limit, rolling request limiter, rate-limit wait, budget exhaustion, no calls after abort, partial persistence |
| Verdict | Every branch; thresholds at exact boundary; known blocker dominates; environment failure review; low coverage cannot pass; unsupported optional feature not blocking; missing usage review |
| Compare | Matched regression/improvement/no regression; incompatible dataset/settings; model change requires explicit flag; zero baseline; missing cost; sample sizes; provider change; metadata diff; synthetic vs live invalid |
| Storage/security | Atomic summary writes, unique paths, JSONL recovery, invalid artifact error, secret redaction, markdown escaping, bounded response storage; report offline |
| End-to-end | Offline demo builds both runs, generates all files, baseline READY and candidate BLOCKED (or regression with clear evidence), comparison flags deliberate regression; command exit codes |

Test fixtures should not rely on specific publicly available models or real pricing. Synthetic catalog can use `example/launch-model` and `example-provider`, with clearly fictitious values. Mock timing using clock rather than sleeping. Include a fixture where optional feature absent, one where streaming succeeds but usage is missing and generation lookup restores it, and one where stream fails after initial content. Demo baseline and candidate must have consistent methodology, enough samples, realistic synthetic usage and costs; choose a clearly failing p95 latency and/or required tool regression in candidate. Deliberately generated demo failure must not cause `npm run demo` to exit nonzero if expected behavior occurs.

## 13. Implementation order (five focused milestones)

1. **Foundation:** scaffold, contracts, configuration validation, catalog discovery, inspect/list commands, fixture transport. Acceptance: typecheck/build, catalog unit tests, offline help work.
2. **Inference:** HTTP client, SSE parser, timing, errors, usage reconciliation, compatibility checks. Acceptance: mocked success/error/stream tests pass; no accidental live calls.
3. **Evaluation and orchestration:** quality dataset, performance probes, capability planner, budgets, concurrency/rate limiter, persistence. Acceptance: complete mocked run, budget and partial-run tests pass.
4. **Launch operations:** aggregation, verdict logic, Markdown/JSON reporting, checklist, release notes, regression and metadata diff. Acceptance: deterministic baseline/candidate demo produces intended comparison and complete evidence.
5. **Polish:** CI, documentation, coverage, clean-clone demo, optional authorized small live run with chosen low-cost supported model. Acceptance: all definition-of-done items below. If live run not authorized or unavailable, explicitly say not performed; no live results needed to pass implementation acceptance.

Optional only after v1: embeddings adapter with dimension/finite-vector checks; direct provider test harness using user-owned mock endpoints; Responses API adapter; HTML dashboard; model metadata watch; model-launch issue template. Do not expand scope before completing required functionality. Each optional adapter requires separate capability discovery and pricing semantics; do not reuse chat assumptions blindly.

## 14. Deliverables and definition of done

README first screen: one-sentence problem, demo screenshot or excerpt of actual generated synthetic report, quickstart `npm ci && npm run build && npm run demo`, link to demo report/comparison, disclaimer of independent status. Then installation, environment setup, command examples, how to choose an available model/provider, estimated-spend guardrails and live-call opt-in, testing, architecture, limitations. Provide a minimal live quickstart using explicit current model selection (placeholder clearly marked): copy `.env.example` to `.env` or export key, list/inspect, edit config, plan, then run --live. Do not commit `.env`, live runs, secrets, or private data. `.gitignore` excludes `runs/`, `comparisons/`, `.env*` except example, coverage, dist, node_modules. Commit a small sanitized synthetic demo in `examples/demo/` and ensure demo output can be generated elsewhere.

Architecture docs explain check registry, transport separation, capability inference, cost reservation, and artifact flow. Methodology docs define sample size, timing, p95, cache/concurrency effects, provider attribution and test limitations. Limitations docs distinguish public gateway testing from provider onboarding and discuss model stochasticity, pricing, cost caps, provider-specific semantics, and unsupported modalities. Include at least one Mermaid architecture diagram in docs, no external rendering dependency. Use a neutral repository name and no OpenRouter branding that implies affiliation.

Completion checklist for coding agent:

- [ ] `npm ci` works from clean checkout; lockfile committed; supported Node version declared.
- [ ] Strict TypeScript builds; lint/format checks pass; tests and coverage pass.
- [ ] All seven commands (list, inspect, plan, run, report, compare, demo) implemented with documented exit codes.
- [ ] Live run requires explicit flag and key; no network in demo, reports or comparisons.
- [ ] No unbounded inference, silent retries, secret leaks or unsupported-feature false passes.
- [ ] All required test checks and data contracts implemented and tested.
- [ ] Budget refusal, abort, errors, missing telemetry and partial runs handled with honest verdicts.
- [ ] Demo produces a reproducible baseline/candidate, report, checklist, release-note draft and regression comparison.
- [ ] Reports explain evidence, thresholds, limitations and remaining manual checks.
- [ ] README and docs are complete, no invented live data or official certification claims.
- [ ] Final response lists exact commands run, pass/fail results, actual coverage, file layout and any known limitations; distinguish mocked tests from live validation.

## 15. Official references and implementation verification

Consult these before coding the transport and capability logic. URLs and behavior were checked during specification preparation (December 2026); some docs may redirect or evolve. Validate field names against the current schemas, especially provider routing tags, supported parameters, streaming terminal semantics, model modality filters, cost and token caps. Keep the API adaptation centralized. The thresholds, fixtures, CLI and launch policy above are original project design decisions, not claims about OpenRouter internal implementation.

- Provider requirements and onboarding: https://openrouter.ai/providers/apply
- Model catalog: https://openrouter.ai/docs/api/api-reference/models/get-models
- Model endpoints: https://openrouter.ai/docs/api/api-reference/endpoints/list-endpoints
- Chat completion: https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request
- Generation metadata: https://openrouter.ai/docs/api/api-reference/generations/get-generation
- Provider routing: https://openrouter.ai/docs/guides/routing/provider-selection
- Provider routing examples: https://learn.openrouter.ai/courses/control-routing/provider-selection
- Streaming: https://learn.openrouter.ai/courses/first-request/stream-it
- Response fields: https://learn.openrouter.ai/courses/first-request/read-the-response
- Tool calling: https://openrouter.ai/blog/tutorials/tool-calling/
- Structured outputs: https://openrouter.ai/blog/tutorials/structured-output-llm/
- Performance methodology: https://openrouter.ai/blog/insights/evaluate-llm-provider-performance/
- Cost tracking: https://openrouter.ai/blog/tutorials/llm-cost-per-customer/

## 16. Suggested public demonstration after implementation

Start with the offline demo. Once explicitly authorized to spend money, use a dedicated key with a low provider-side credit limit. Discover a currently available affordable text model and one provider; run plan, inspect estimated cost, then run a live smoke test. If budget permits, compare two providers of the same model or repeat a pinned target at a later time. Prefer a fully documented small experiment over a costly leaderboard. Publish only sanitized report evidence, disclose sample count and dates, describe one real finding and one limitation. If no live run succeeds, publish clearly synthetic fixtures and explain why. A recruiter can review the README, CLI commands, CI checks, and report without an account or API key.
