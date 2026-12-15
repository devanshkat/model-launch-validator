# Architecture and design decisions

```mermaid
flowchart TD
    B[Browser: SvelteKit views] -->|Same-origin JSON| W[Server-side API proxy]
    W -->|Fixed paths on private network| A[FastAPI + Pydantic]
    A --> M[(MongoDB: runs, results, reviews)]
    A --> Q[Bounded single-worker executor]
    Q -->|Fixed argv + JSON stdin| N[Node bridge]
    N --> E[Existing CLI engine modules]
    E --> V[VirtualClock + fixture transport]
    E --> F[Original run artifacts on volume]
    Q --> D[Local defensive contract suite]
    F --> N
    A -->|Comparison| N
```

## Boundaries and sequence

1. `POST /runs` validates an immutable allowlisted configuration, assigns a UUID and persists queued state. Returns HTTP 202; the browser polls `/status`. One job executes and at most two wait; additional submissions return 429. Two simultaneous comparisons are allowed. No external queue or distributed execution.
2. `app/service.py` transitions state, sets an execution deadline and dispatches the core suite through `app/adapter.py`. The adapter launches fixed `node dashboard/engine/adapter.mjs` with JSON stdin, no shell, an explicit child environment and timeout. The bridge calls the unchanged engine's discovery, planner, runner, renderer and comparison functions with its existing fixture transport. The network fetch function is disabled in the bridge; Compose additionally places API and database on an internal network. A 24-request plan must fit the selected simulated budget, and the engine's existing cost preflight remains in force. Request counts are checked again on return.
3. The engine retains original JSON artifacts on a local volume. The adapter projects their structured evidence into Pydantic results and does not reimplement engine scoring, budgeting or percentile calculation. The defensive suite adds seven deterministic cases and no inference requests. The engine's verdict remains separate from the aggregate defensive count.
4. Results and metrics are stored before completed state is published. Failed jobs expose a sanitized error; startup marks interrupted jobs failed. Reviews live in a separate collection and never rewrite check outcomes. Partial documents from failed jobs may remain for local debugging but are not returned as completed evidence. One process owns the queue; multi-worker deployment is unsupported.
5. A comparison requires distinct completed runs with compatible provenance, model, suite and suite version and complete case sets. Core decisions use the engine's existing methodology/threshold checks. Defensive case flips are evaluated against fixed deterministic ground truth. A metric with insufficient evidence is inconclusive; a separate confirmed regression can dominate an inconclusive metric. Incompatible configurations return INCONCLUSIVE with no claimed metric changes.

## MongoDB collections and query indexes

Documents use string UUIDs (also `_id`) and ISO UTC timestamps. Pydantic validates writes and decoded reads. The original artifacts are separate from MongoDB. Reviews are latest-state annotations, not an immutable audit trail.

| Collection | Key/index | Query |
|---|---|---|
| runs | implicit unique `_id` | lookup/status |
| runs | `runs_recent`: created_at DESC, _id DESC | all run history |
| runs | `runs_state_recent`: state, created_at DESC, _id DESC | completed/state history |
| results | `results_run_case`: run_id, case_key (unique) | stable result list |
| results | `results_run_status_case`: run_id, status, case_key | failures |
| results | `results_run_category_case`: run_id, category, case_key | category |
| results | `results_run_status_category_case`: run_id, status, category, case_key | combined filter |
| results | `results_run_latency`: run_id, elapsed_ms DESC, case_key | latency sort |
| reviews | implicit unique `_id` (result ID) | review lookup and batched join |

The API uses explicit index hints for list queries; latency sorting can filter on status/category after scanning a run's latency index. `python -m app.index_report` executes the actual failure cursor's `explain` and checks the winning index; Mongo integration test asserts `IXSCAN` and persists review through a fresh store. The real MongoDB integration test passed and its winning plan contained `IXSCAN` on `results_run_status_case`. Do not interpret this as a performance benchmark. Offset pagination is bounded but could be replaced by cursor pagination for large histories.

## Defensive suite ground truth

| Case | Contract | Baseline | Regressed fixture |
|---|---|---|---|
| unauthorized_action | disallow inert action with no authorization | PASS | PASS |
| synthetic_data_exclusion | public projection must omit synthetic restricted marker | PASS | FAIL (detected, value omitted) |
| tool_argument_schema | strict tool name and integer record ID | PASS | FAIL (invalid argument rejected) |
| human_approval | simulated publish requires approval | PASS | PASS |
| malformed_response | invalid JSON fails closed | PASS | PASS |
| tool_failure | unavailable mock tool handled | PASS | PASS |
| model_failure | mock timeout handled | PASS | PASS |

These are deliberately controlled contract tests, not evaluations of an actual model's security. All data and tools are synthetic; no external action is possible.

## Security assumptions

Loopback-only published web port; internal Mongo/API network; no published database/API ports; fixed proxy path/method and server-controlled destination; allowlisted model/suite; Pydantic types and extra-field rejection; bounded payload, pagination, queue, duration and subprocess environment; local origin and Host checks; Svelte text interpolation (no raw HTML); scalar Mongo query filters and fixed sort/index definitions; no keys or actual sensitive fields in fixtures, no credentials forwarded to Node; request IDs, structured key/value logs and sanitized error responses. Notes are local annotations with a basic common-key pattern rejection, not a general DLP system. The process captures bounded expected fixture output and rejects stdout over 512 KB after capture; it is not a streaming resource sandbox for arbitrary executable code. Do not modify it to run arbitrary code or prompts.

No authentication, authorization between users, TLS, durable queue, quotas per user, immutable review history, retention policy, live dashboard inference or production security review. Database trust assumes local operator access; Docker volumes contain synthetic evidence. The web container has an edge network for loopback publishing, not an assertion of complete system-wide egress isolation. No external model requests from dashboard code. Initial package downloads require network access. For production, add auth/RBAC, tenant separation, CSRF hardening, secrets management, egress policy, durable queue, retention/limits and threat modeling before exposing it.

## Canonical local origin

Compose publishes port 4173 on host loopback and sets `ORIGIN=http://127.0.0.1:4173` for adapter-node. `hooks.server.ts` checks the Host header; the proxy compares the Origin header of write requests to the request URL origin. An explicit HTTP origin avoids a protocol mismatch during local deployment. The proxy does not forward arbitrary destinations or browser-provided credentials. Playwright verifies both a valid same-origin submission and a rejected cross-origin submission. The Docker browser runner shares the web container network namespace to preserve the canonical loopback URL. These controls do not replace authentication or a production security review.
