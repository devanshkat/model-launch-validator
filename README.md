# Model Launch Validator

Automate evidence-driven model-launch checks through the public OpenRouter API with a bounded, reproducible TypeScript CLI.

**SYNTHETIC DEMO — NOT LIVE BENCHMARK DATA** (actual generated report excerpt)

| Measurement | Baseline | Candidate |
|---|---:|---:|
| Advisory verdict | READY | BLOCKED |
| Requests | 24 | 24 |
| p95 elapsed (ms) | 1200 | 17000 |
| p95 first visible text (ms) | 400 | 4000 |
| Quality | 8/8 | 8/8 |
| Known synthetic cost (USD) | 0.003912 | 0.003912 |

**Comparison: REGRESSION** — intentionally slower synthetic candidate; not a real benchmark or cost.

```sh
npm ci && npm run build && npm run demo
```

[Baseline report](examples/demo/2026-12-14T01-57-04-885Z-cc673c44/runs/2026-12-14T01-57-04-920Z-537e138a/report.md) · [Candidate report](examples/demo/2026-12-14T01-57-04-885Z-cc673c44/runs/2026-12-14T01-57-04-951Z-aa2ee255/report.md) · [Regression comparison](examples/demo/2026-12-14T01-57-04-885Z-cc673c44/comparisons/2026-12-14T01-57-04-971Z-9518bb2b/comparison.md) · [Demo index](examples/demo/2026-12-14T01-57-04-885Z-cc673c44/demo-index.json)

Independent portfolio project, not affiliated with OpenRouter. READY is an advisory public-API launch-readiness proxy, not provider certification or rollout approval.

## Live evaluation: capability support is not output reliability

On December 14, 2026, a live evaluation of `openai/gpt-4o-mini` pinned to the `openai` provider through OpenRouter completed all 24 planned inference requests (plus one local metadata check). The run used temperature 0, sequential execution, one warmup, and ten measured performance samples. Unlike the synthetic demo above, these are actual API observations.

| Measurement | Observed | Readiness gate |
|---|---:|---|
| HTTP success / verified provider attribution | 24/24 | Pass |
| API compatibility (chat, streaming, tools, tool roundtrip, JSON Schema) | 5/5 | Pass |
| Strict quality checks | 6/8 (75%) | **Fail** (minimum 80%) |
| Performance sample success | 10/10 (100%) | Pass (minimum 95%) |
| p95 end-to-end latency | 6,976.58 ms | Pass (maximum 15,000 ms) |
| p95 time to first visible text | 993.085 ms | Pass (maximum 3,000 ms) |
| Mean usage-based output throughput | 37.242 tokens/s | Descriptive |
| Estimated / API-reported cost (USD) | $0.0082944 / $0.00146955 | All 24 costs known |
| Advisory verdict | **BLOCKED** | Quality threshold not met |

### Investigating the quality failures

Rather than repeating the entire benchmark, two targeted diagnostic requests reused the original prompts, pinned provider, generation settings, and strict scoring functions. Both reproduced the failed assertions while returning semantically correct information.

**q07 — prompt-only JSON formatting.** The expected response was the raw JSON object `{"id":42,"status":"shipped"}`. The observed diagnostic response was:

````text
```json
{
  "id": 42,
  "status": "shipped"
}
```
````

The Markdown fences make the response invalid as standalone JSON. The diagnostic output hash matched the original failed attempt. Notably, the separate explicit JSON Schema compatibility probe passed in the full evaluation.

**q08 — exact fraction formatting.** The expected response was `2/5`. The observed diagnostic response was:

```text
The probability of drawing a red ball is \( \frac{2}{5} \).
```

The fraction is mathematically correct, but the additional prose and LaTeX violate the requested exact output format. The diagnostic output hash differed from the original failure, so its exact original response remains unknown. The variation also illustrates that temperature 0 does not guarantee identical output.

**Engineering takeaway:** advertised capabilities, protocol compatibility, semantic correctness, and output-format reliability are distinct. A model can satisfy a formal structured-output contract while failing a natural-language formatting instruction. Downstream consumers that expect machine-readable data may reject otherwise correct answers. The validator therefore deliberately preserves strict scoring and the original readiness threshold instead of stripping formatting or lowering the gate after observing a failure.

The two diagnostic requests cost $0.0000336 in API-reported usage, approximately 97.7% less than the original full evaluation. They were run separately using the existing client and scoring functions, not as a full CLI evaluation or regression comparison. Total reported inference cost for the full run and diagnostics was $0.00150315.

**Limitations:** this is one small live run and two follow-up probes, not a general model-quality benchmark, statistical reliability claim, or official OpenRouter launch decision. The nearest-rank p95 is the maximum of ten samples. Latency includes the public gateway and client network. The original run retained response hashes rather than raw text; the examples above are from the diagnostic requests. Costs are API-reported, not independently invoiced charges. The synthetic comparison remains a separate, controlled demonstration of regression detection. [Curated live observations](examples/live/README.md) include an export of the original attempt metrics without generation IDs or raw responses.

## Docker Desktop quickstart (Windows PowerShell)

Docker Desktop must be running in Linux-container mode. No host Node.js or npm installation is needed. The Dockerfile uses Node 24, installs the committed lockfile, and runs type checking, lint, formatting, build, coverage tests, and a synthetic demo with networking disabled during verification. It runs as the non-root `node` user. Initial image pull and dependency installation require internet access.

```powershell
docker build -t model-launch-validator .
docker run --rm model-launch-validator node --version
docker run --rm --network none model-launch-validator
New-Item -ItemType Directory -Force examples/demo | Out-Null
docker run --rm --network none --mount "type=bind,source=$($PWD.Path)/examples/demo,target=/app/examples/demo" model-launch-validator node dist/cli.js demo --out examples/demo
```

The demo should produce READY, BLOCKED, and REGRESSION, with exit code 0. Its artifacts remain in `examples/demo` on the host. Use `docker run --rm --network none model-launch-validator npm run test:coverage` to rerun the test suite. Rebuild after source changes. The image's default command prints help; it does not make inference calls.

For public discovery (network required, no API key):

```powershell
docker run --rm model-launch-validator node dist/cli.js list --limit 10
```

For an optional live run, copy `configs/example.json` to `configs/live.json`, select a real model/provider using discovery, and keep `outDir` as `runs`. Mount the configuration, review the plan, then explicitly opt in to inference using a dedicated spending-limited key in a local `.env` file. Never bake credentials into an image.

```powershell
docker run --rm --mount "type=bind,source=$($PWD.Path)/configs,target=/app/configs,readonly" model-launch-validator node dist/cli.js plan --config configs/live.json --json
New-Item -ItemType Directory -Force runs | Out-Null
docker run --rm --init --env-file .env --mount "type=bind,source=$($PWD.Path)/configs,target=/app/configs,readonly" --mount "type=bind,source=$($PWD.Path)/runs,target=/app/runs" model-launch-validator node dist/cli.js run --config configs/live.json --live
```

Live inference may incur charges; plan estimates are not hard billing caps. The Docker image was successfully built on Windows using Docker Desktop, and public discovery, planning and the live evaluation above were executed in the container. The authoring sandbox itself had no Docker engine. Docker does not change the project's substitute dependency stack.

## Installation

Recommended Node 24 LTS and npm. Node 22.16 was used for local verification due to the available environment. The repository includes a lockfile. Network access to npm is required on first install. The original sandbox could not verify a clean install because of DNS restrictions; the subsequent Docker build succeeded on Windows. See [verification](docs/verification.md) for the original audit and tooling deviations.

```sh
npm ci
npm run build
node dist/cli.js --help
node dist/cli.js --version
# Optional local CLI registration:
npm link
mlv --help
```

Run commands from the repository root so relative dataset paths resolve correctly. `npm run dev -- <args>` builds and invokes the CLI. All paths are standard filesystem paths; the same commands are intended for Linux, macOS and Windows. Native execution was tested in Linux; Windows Docker Desktop was also used for the live workflow.

## Offline workflow (no key, no network)

```sh
node dist/cli.js demo --out examples/demo
```

Each demo creates a fresh timestamped directory with two runs and a comparison. It uses the actual planner, runner, parser, assertion, persistence and reporting pipeline through a synthetic transport and a virtual clock. The baseline must be READY, the candidate BLOCKED and the comparison REGRESSION; otherwise the command fails. The deliberately failing candidate does not make a successful demo return nonzero.

```sh
node dist/cli.js report --run examples/demo/2026-12-14T01-57-04-885Z-cc673c44/runs/2026-12-14T01-57-04-920Z-537e138a
node dist/cli.js compare --baseline examples/demo/2026-12-14T01-57-04-885Z-cc673c44/runs/2026-12-14T01-57-04-920Z-537e138a --candidate examples/demo/2026-12-14T01-57-04-885Z-cc673c44/runs/2026-12-14T01-57-04-951Z-aa2ee255 --out comparisons
```

The second command exits 1 because the sample intentionally regresses. It is not a failed CLI operation. `report` regenerates derived artifacts from local canonical evidence and never changes raw JSONL.

## Opt-in live workflow

The following commands are examples, **not a live result or authorization to spend**. The model ID in `configs/example.json` is illustrative and may no longer be available. Public discovery requests do not require an inference key.

```sh
node dist/cli.js list --query openai --limit 20
node dist/cli.js list --json
node dist/cli.js inspect --model author/model --json
```

Replace `author/model` with an exact text model ID returned by `list`. Inspect endpoint routing tags, capabilities, limits and prices. Choose a specific available provider tag if controlled attribution is desired; do not use the provider display name. Edit `configs/example.json` with that model and provider, or leave `providers: []` for gateway routing. A base provider tag can cover multiple variants.

Copy `.env.example` to `.env` (or set `OPENROUTER_API_KEY` in your shell). Use a dedicated low-limit key, never paste it in the config, source, command history or reports. The `.env` is ignored by git, and an exported value takes precedence. Plan before authorizing spend:

```sh
node dist/cli.js plan --config configs/example.json --json
# Review every estimated request, cap and upper-envelope cost.
# Run ONLY when you explicitly authorize paid inference:
node dist/cli.js run --config configs/example.json --live
# Overrides replace the model/provider only if explicitly supplied:
node dist/cli.js run --config configs/example.json --live --model author/model --provider provider-tag
```

The run repeats preflight validation, requires both `--live` and a key, logs progress on stderr, and prints the run directory and advisory verdict on stdout. No interactive prompts. Stop with Ctrl+C; the runner attempts to persist evidence and mark the manifest interrupted. Reconciliation and in-flight charges may still occur. Never use confidential prompts or employer data.

## Configuration

All keys and thresholds are documented in [example config](configs/example.json) and [specification](docs/specification.md). Unknown keys, invalid ranges and duplicate providers/checks are rejected. Defaults are 10 repetitions, 1 warmup, concurrency 1, 20 request starts/minute, 45-second request timeout, 256 completion tokens, 1024 estimated prompt tokens, 100 requests and a USD 1 estimated budget. Check caps and available price metadata before increasing a bound. The planner conservatively uses endpoint intersection for supported settings and refuses unknown cap support or unbounded fees. The estimated prompt bound uses serialized UTF-8 bytes plus 128 overhead; this is not a guaranteed billing/tokenization bound. The cost estimate reserves each request and retains unknown costs. **It is not a hard spending cap.**

Optional tool and structured capabilities are tested if advertised and safe. Explicitly required but unsupported capabilities block without paying for those probes. Mandatory categories for READY are metadata, chat, streaming, quality and performance. Disabled mandatory categories, insufficient samples, unknown telemetry or incomplete runs require review. `storeResponseText` defaults false; if enabled, only bounded sanitized response text is saved. Always use synthetic/nonconfidential input.

### Dataset format

The default `datasets/text-quality.v1.json` has eight fixtures. A custom JSON file contains `version`, `description` and `cases`. Each case has a unique `id` (letters, numbers, `_`, `-`), `category`, `prompt`, `matcher` (`exact` or `json`), `expected` and positive integer `maxCompletionTokens` at most the configured cap. `exact` expects a string, trimming outer whitespace and normalizing CRLF; `json` compares JSON values including types and extra keys but ignoring object-key order. No model-generated code is executed. The suite is capped at 100 cases and the planner validates prompt bounds. Preserve the dataset hash and fixture version for strict comparisons.

## Commands and exit codes

| Command | Purpose | Network |
|---|---|---|
| `list [--query ...] [--limit 20] [--json]` | Find exact catalog IDs | Public GET |
| `inspect --model ID [--json]` | Project metadata and endpoints | Public GET |
| `plan --config FILE [--json]` | Show validated plan, estimates and skips | Public GET |
| `run --config FILE --live [--model ID] [--provider TAG]` | Evaluate, persist, render | Paid POST opt-in + GET |
| `report --run DIR` | Regenerate derived evidence | None |
| `compare --baseline DIR --candidate DIR [--allow-model-change] [--out ROOT]` | Regression and metadata comparison | None |
| `demo [--out ROOT]` | Synthetic two-run demonstration | None |

`0`: successful command, READY, no comparable regression; `1`: BLOCKED or confirmed regression; `2`: invalid arguments/config, missing auth, fatal infrastructure or storage error; `3`: REVIEW_REQUIRED or inconclusive comparison; `130`: interrupted run. `report` succeeds regardless of stored verdict, and `demo` succeeds when expected synthetic outcomes are verified. A rejected API credential during a started run is an environment review, not a declaration that the model failed. `inspect` and `plan` render JSON by default as well as with `--json`.

## Test and verification

The final audit patch distinguishes environment failures from confirmed regressions, evaluates individual readiness gates, separates completion from threshold compliance, validates saved attempt consistency, supports either advertised completion-cap field, and flags failed warmups for review. The existing strict quality scoring and thresholds are unchanged.

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npm run test:coverage
npm run build
npm run demo
```

Native tests intercept all fetch calls; even CLI live-path tests use synthetic fixtures, not OpenRouter. The coverage command enforces at least 80% emitted-JavaScript line and 75% branch coverage. CI uses Node 24 and runs the offline workflow without secrets. Latest recorded sandbox verification after the final audit fixes: 38 passing tests; 97.31% line and 92.61% branch coverage (Node 22.16; emitted JavaScript). See [final audit verification](docs/verification.md) and [coverage log](verification/final-audit-coverage.log). The final patch still needs a fresh Node 24 Docker build. The requested Zod, decimal.js, Vitest, ESLint and Prettier packages could not be installed in this sandbox; see the [verification audit](docs/verification.md) for the substitutes and unverified criteria.

## Repository guide

- `src/api/` — HTTP, response schema validation, SSE parsing and errors
- `src/discovery/`, `src/planning/` — catalog, capability-aware targets and spend planning
- `src/checks/`, `src/runner/` — deterministic scoring, dependency ordering, rate limiter and evidence
- `src/metrics/`, `src/reports/` — measurement, verdict, comparison and launch artifacts
- `src/storage/`, `src/demo/` — versioned local artifacts and deterministic synthetic transport
- `tests/` — unit, integration and CLI tests; `examples/demo/` — generated evidence
- `docs/` — [architecture](docs/architecture.md), [methodology](docs/methodology.md), [limitations](docs/limitations.md), [API contract review](docs/api-contracts.md), [verification](docs/verification.md)

## Presenting the project

Lead with the synthetic comparison and explain how the same pipeline handles a known good run and deliberate latency regression. Show the request envelope, raw JSONL, comparison policy, manual launch gates and CI configuration. Do not describe synthetic timings as actual performance. Use the live evaluation above to illustrate the distinction between structured-output capability and prompt-based format reliability. For further experiments, use one affordable supported text model, one provider, a dedicated low-limit key and a reviewed plan. Publish only sanitized evidence and identify sample sizes, dates, and limitations. Do not imply actual provider onboarding or official OpenRouter approval.
