# CLI technical contract

The TypeScript CLI provides evidence-driven public-API launch-readiness checks for text Chat Completions models. It does not certify providers or authorize a rollout. The separate [offline dashboard](../dashboard/README.md) uses the same engine with a synthetic transport.

## Interfaces

| Command | Contract |
|---|---|
| `list` | Discover concrete text model IDs via public catalog requests. |
| `inspect --model ID` | Project model and endpoint metadata and supported parameters. |
| `plan --config FILE` | Validate configuration, resolve targets and estimate the bounded request envelope. |
| `run --config FILE --live` | Explicitly authorized inference with a configured API key; persist evidence and derive verdict. |
| `report --run DIR` | Regenerate derived reports from saved canonical evidence. |
| `compare --baseline DIR --candidate DIR` | Compare like configurations; classify regressions or inconclusive evidence. |
| `demo` | Deterministic offline baseline, candidate and regression artifacts. |

See the [README](../README.md#commands-and-exit-codes) for exit codes and examples. Configuration is versioned JSON, with unknown fields rejected. The [example configuration](../configs/example.json) shows supported fields; `src/config.ts` and `src/types.ts` define validation and data contracts.

## Evaluation and evidence

The registry evaluates metadata, basic chat, streaming, advertised tool and structured-output support, eight deterministic text-quality fixtures and repeated performance samples. Unsupported capabilities are skipped or block mandatory gates. Plans bound request count, rate, concurrency, timeout and estimated spend. The estimate is not a hard billing cap. The client does not retry inference POSTs or execute model-generated code.

Canonical artifacts consist of manifest, configuration, discovery snapshot, plan and append-only attempt records. Reports, checklists, draft release notes and comparison files are derived from validated evidence. Comparisons require compatible methodology and complete evidence. See [methodology](methodology.md), [architecture](architecture.md), [API contracts](api-contracts.md) and [limitations](limitations.md).

## Implementation and verification

Node 24 LTS, TypeScript, Commander, native fetch and streams, explicit runtime validators, scaled BigInt cost arithmetic, native node:test and V8 coverage. The root lockfile pins npm dependencies. The CLI runs without credentials in demo mode. Verification results and reproduction commands are recorded in [verification](verification.md) and the root README. Dashboard interfaces are documented in the [REST API reference](../dashboard/docs/api.md).
