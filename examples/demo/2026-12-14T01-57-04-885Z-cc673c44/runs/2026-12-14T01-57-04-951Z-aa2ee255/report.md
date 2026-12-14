# Model launch-readiness report

**SYNTHETIC DEMO — NOT LIVE BENCHMARK DATA**

**BLOCKED** — independent public-API launch-readiness proxy, not official approval.

Model: example/launch-model · mode: demo · measured 2026-12-14T01:57:04.951Z · state: completed.

Requests dispatched: 24/24; planned upper-envelope estimate: $0.033792.

[Manifest](manifest.json) · [Plan](plan.json) · [Discovery](discovery.json) · [Raw attempts](attempts.jsonl) · [Summary](summary.json) · [Checklist](launch-checklist.md) · [Release notes](release-notes.md)

## Threshold policy

- minPerformanceSuccessRate: 0.95
- minQualityPassRate: 0.8
- maxP95TtftMs: 3000
- maxP95LatencyMs: 15000
- minPerformanceSamples: 10
- maxP95RegressionFraction: 0.25
- maxMeanCostRegressionFraction: 0.25
- maxQualityDropFraction: 0.1

## example-provider — BLOCKED

- **BLOCKER** p95\_latency: Investigate threshold failure (evidence 1:performance.sample:0); observed 17000, threshold 15000
- **BLOCKER** p95\_ttft: Investigate threshold failure (evidence 1:performance.sample:0); observed 4000, threshold 3000
- **INFO** small\_sample: Nearest-rank p95 unstable with fewer than 20 samples

Effective temperature: 0; cap 256 (max\_tokens); concurrency 1; starts/minute 60.



### Metadata

| Tag | Provider | Context | Output cap | Pricing USD/token (prompt/output) | Parameters |
|---|---|---:|---:|---|---|
| example-provider | Example Provider | 16384 | 4096 | 0.000001 / 0.000002 | max\_tokens, temperature, tools, tool\_choice, response\_format, structured\_outputs |

### Measurements

| Metric | Value | Denominator / notes |
|---|---:|---|
| Quality pass rate | 1 | 8/8 planned |
| Completed quality accuracy | 1 | 8 valid |
| Performance success | 1 | 10/10 dispatched |
| Sample coverage | 1 | 10/10 planned |
| Elapsed p50 / p95 (ms) | 17000 / 17000 | n=10 |
| First text p50 / p95 (ms) | 4000 / 4000 | n=10 |
| Mean usage-based output tokens/sec | 7.059 | n=10 |
| Known charged cost USD | 0.003912 | 0 unknown (complete) |
| Unknown reservations USD | 0 | estimate, not bill |
| Mean performance request cost USD | 0.00028 | complete costs only |
| Cost per successful performance sample USD | 0.00028 | complete costs only |

Observed providers: {"Example Provider":24}. Finish reasons: {"stop":23,"tool\_calls":1}. Errors: {}.

### Check evidence

| Attempt | Check | Status | Reason | Elapsed ms |
|---|---|---|---|---:|
| 1:metadata:0 | metadata | PASS | — | N/A (unavailable) |
| 1:chat.basic:0 | chat.basic | PASS | — | 220 |
| 1:stream.basic:0 | stream.basic | PASS | — | 1200 |
| 1:tools.call:0 | tools.call | PASS | — | 220 |
| 1:tools.roundtrip:0 | tools.roundtrip | PASS | — | 220 |
| 1:structured.schema:0 | structured.schema | PASS | — | 220 |
| 1:quality.q01:0 | quality.q01 | PASS | — | 220 |
| 1:quality.q02:0 | quality.q02 | PASS | — | 220 |
| 1:quality.q03:0 | quality.q03 | PASS | — | 220 |
| 1:quality.q04:0 | quality.q04 | PASS | — | 220 |
| 1:quality.q05:0 | quality.q05 | PASS | — | 220 |
| 1:quality.q06:0 | quality.q06 | PASS | — | 220 |
| 1:quality.q07:0 | quality.q07 | PASS | — | 220 |
| 1:quality.q08:0 | quality.q08 | PASS | — | 220 |
| 1:performance.warmup:0 | performance.warmup | PASS | — | 17000 |
| 1:performance.sample:0 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:1 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:2 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:3 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:4 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:5 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:6 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:7 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:8 | performance.sample | PASS | — | 17000 |
| 1:performance.sample:9 | performance.sample | PASS | — | 17000 |

## Limitations

Gateway-observed timings include routing and network. Nearest-rank p95 is unstable at small n. Cache, output lengths, model randomness and provider variants may affect results. Budget estimates are not billing caps. No production SLA, capacity, private onboarding, or official launch approval is assessed.
