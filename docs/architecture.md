# Architecture

The tool separates public metadata discovery, capability-aware planning, inference, orchestration and launch operations. It is a local CLI, not an inference gateway or an official provider onboarding system.

```mermaid
flowchart TD
    CLI[Commander CLI] --> Config[Validate config and dataset]
    Config --> Discovery[Catalog and endpoint discovery]
    Discovery --> Planner[Capability and budget planner]
    Planner --> Runner[Ordered runner / shared rate limiter]
    Runner --> Budget[Atomic request and decimal cost reservations]
    Runner --> Registry[Probe builder and pure assertions]
    Registry --> Client[HTTP / SSE client]
    Client --> Transport{Injected transport}
    Transport -->|Explicit live flag and key| API[OpenRouter public API]
    Transport -->|Offline demo and tests| Mock[Synthetic responses and virtual clock]
    Runner --> Store[Append-only JSONL evidence]
    Planner --> Store
    Store --> Aggregate[Offline aggregation and advisory policy]
    Aggregate --> Reports[Report / checklist / release notes]
    Store --> Compare[Offline comparison and metadata diff]
```

## Boundaries

- `config.ts` validates known keys and ranges, precedence, model identifier syntax, fixture matcher semantics and canonical SHA-256 hashes. `types.ts` owns shared contracts and runtime validation primitives.
- `discovery/catalog.ts` pages the model catalog, projects metadata, resolves exact IDs and maps provider tags to eligible endpoints. Capability support is a conservative intersection. A single completion-cap parameter must be supported by every eligible endpoint: use `max_tokens` when uniformly advertised (preserves the historical method), otherwise `max_completion_tokens` when uniformly advertised. Alternative parameters are explicitly persisted in the plan; older plans without the field mean `max_tokens`. Mixed incompatible endpoints require a narrower target. Unknown endpoint parameters cannot establish safe cap support. Optional tool and schema probes are skipped only when the conservative target does not advertise them; required unsupported features create a blocker. Gateway targets are not attributed to a particular provider.
- `api/client.ts` is the transport boundary. Native fetch is used only by the CLI for public GETs and explicitly opted-in inference. A transport accepts the same URL and RequestInit as fetch. `api/sse.ts` parses incrementally, bounds buffering and ignores reasoning content; `api/schemas.ts` validates selected response fields. An injected clock controls elapsed measurements, retry and scheduling waits. GETs may retry twice; POSTs never retry.
- `checks/registry.ts` owns prompts, request construction and pure assertions. The planner expands check categories into versioned, ordered instances, with conditional tool roundtrip and independent quality/performance instances. A future modality would require its own input/output contract, cap enforcement, scorer and pricing logic, not just another prompt.
- `planning/planner.ts` constructs a conservative envelope from maximum known eligible prices and a serialized-byte-plus-overhead prompt estimate. Unsupported nonzero fee categories refuse the plan. `metrics/cost.ts` uses exact scaled BigInt for decimal addition, multiplication and comparison; only means are rounded (at least 12 decimal places).
- `runner/scheduler.ts` serializes admission decisions, keeps a rolling 60-second start history, and bounds parallel work in quality and performance phases. `planning/budget.ts` reserves estimated cost and one request slot before dispatch. Known actual cost replaces a reservation; unknown cost keeps it. A fatal error, interruption or budget stop prevents future work; in-flight requests may still incur charges.
- `storage/run-store.ts` creates unique timestamp/UUID directories, writes metadata atomically and appends each completed attempt synchronously. Offline readers validate versioned inputs, recompute the plan from the embedded dataset, compare hashes, and verify attempts correspond to planned IDs. A truncated trailing JSONL record on incomplete runs can be ignored; missing planned attempts become explicit skips during aggregation. The system is not a tamper-proof audit log or transactional database.
- `reports/aggregate.ts` derives quality, timing, cost, findings and verdict from canonical evidence. `markdown.ts` and `release.ts` render operator-facing artifacts. `compare.ts` pairs like targets, guards methodology compatibility and compares measurements and projected metadata; it never calls the network.

## Evidence flow

`manifest.json`, `config.json`, `discovery.json`, `plan.json` and `attempts.jsonl` are canonical. `summary.json`, `report.md`, `launch-checklist.md` and `release-notes.md` are derived. `report` regenerates derived artifacts without changing raw attempts. The plan embeds the validated synthetic dataset so report regeneration does not require the original dataset file. Relative links within each report point to its evidence. Comparison writes a new uniquely named directory and does not mutate runs.

## Security and portability

The API origin is fixed; model path components are separately encoded; redirects are refused. Headers, raw errors, reasoning traces and raw response text are not persisted by default. Sanitization removes common key patterns and bounds output. Only synthetic/nonconfidential prompts are appropriate. No tool is actually executed. Run IDs do not contain model IDs or arbitrary user path segments. The CLI is intended for Node 24 LTS; Node 22.16 was available for local validation. All filesystem paths are built with Node path utilities; Native Windows and macOS execution are not verified; Docker Desktop on Windows has been used for the live workflow.

## Dashboard extension

The offline dashboard invokes the same planner, runner and comparison logic via a fixed JSON adapter, without changing the CLI contracts. See [dashboard architecture](../dashboard/docs/architecture.md).
