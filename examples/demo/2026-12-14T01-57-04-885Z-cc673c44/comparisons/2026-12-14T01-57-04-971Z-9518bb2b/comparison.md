# Regression comparison

**SYNTHETIC DEMO — NOT LIVE BENCHMARK DATA**

**REGRESSION**

Baseline 2026-12-14T01-57-04-920Z-537e138a (2026-12-14T01:57:04.909Z); candidate 2026-12-14T01-57-04-951Z-aa2ee255 (2026-12-14T01:57:04.951Z).



| Target | Metric | Baseline | Candidate | Absolute | Relative fraction | Outcome | Reason |
|---|---|---:|---:|---:|---:|---|---|
| example-provider | p95\_latency\_ms | 1200 | 17000 | 15800 | 13.166666666666666 | REGRESSION | Configured threshold exceeded |
| example-provider | p95\_ttft\_ms | 400 | 4000 | 3600 | 9 | REGRESSION | Configured threshold exceeded |
| example-provider | mean\_performance\_cost\_usd | 0.00028 | 0.00028 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | quality\_rate | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | chat.basic | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | stream.basic | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | tools.call | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | tools.roundtrip | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | structured.schema | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | readiness\_quality\_rate | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | readiness\_performance\_success | 1 | 1 | 0 | 0 | NO_REGRESSION | Within configured threshold |
| example-provider | readiness\_p95\_latency | 1 | 0 | -1 | -1 | REGRESSION | Configured threshold exceeded |
| example-provider | readiness\_p95\_ttft | 1 | 0 | -1 | -1 | REGRESSION | Configured threshold exceeded |

## Metadata differences

No observed differences.

Sample sizes: {"baseline":\[{"target":{"modelId":"example/launch-model","providerTag":"example-provider","mode":"pinned"},"n":10}\],"candidate":\[{"target":{"modelId":"example/launch-model","providerTag":"example-provider","mode":"pinned"},"n":10}\]}. Prices are USD/token or USD/request according to field; listing changes do not imply launch or deprecation. No causal or significance claims.
