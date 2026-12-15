# Verification record and limitations

## Recorded local checks — December 14, 2026 (Pacific time)

| Check | Recorded result |
|---|---|
| Original TypeScript CLI | 38 passed (Node 22.16; [log](verification/engine-tests.log)) |
| FastAPI backend | 34 passed, 0 skipped, 1 dependency deprecation warning; 1.55 s (Python 3.13.18, pytest 9.0.2) |
| Real MongoDB integration | Passed; review persists across application instances; failure pagination and comparison verified |
| MongoDB query plan | Winning plan `LIMIT → FETCH → IXSCAN`, index `results_run_status_case` |
| Ruff | All checks passed |
| SvelteKit build and type check | Completed in the Docker Desktop workflow; frontend image build includes both checks and Vitest |
| Playwright 1.57.0 | 6 passed against the Compose deployment, including cross-origin rejection (local execution result) |
| Vitest 3.2.6 | 7 passed across 2 files; 1.36 s ([terminal excerpt](verification/vitest.log)) |
| Dashboard GitHub Actions | Configured; outcome not recorded |

Aggregate recorded passing tests: **85** (38 CLI + 34 backend + 7 Vitest + 6 browser), with no failed or skipped tests in the recorded successful runs. These are distinct suites, not repeated historical results. The backend deprecation warning concerns Starlette's use of the AnyIO `BlockingPortal` alias; it did not fail a test. See [backend result excerpt](verification/backend-mongodb.log). Browser workflows cover seeded evidence, offline submission and results, failure filtering and persistent review, regression comparison, responsive controls, and cross-origin rejection. The final six passing browser tests were reported from the local Compose run; a complete terminal transcript is not included.

Initial component-level verification compiled seven Svelte components and exercised four component/API workflows before the full Compose run. Preview screenshots come from that earlier harness with actual FastAPI responses and a memory repository. The final Compose verification used the canonical local HTTP origin and real MongoDB; the screenshots are not captures of that later deployment. Earlier verification identified container loopback connectivity, an HTTP origin mismatch and brittle Unicode-dependent selectors. The browser runner now shares the web container network namespace, the Node adapter uses the explicit canonical origin, and the tests use accessible control roles and scenario names. The cross-origin rejection test verifies that the origin correction preserves the tested security boundary. Intermediate development logs are not included in the publication evidence.

## Synthetic results

See `verified-evaluation.json` for machine-readable output captured from a fresh engine-backed FastAPI run. Baseline 32/32; candidate 30/32 (two deliberate local defensive failures). 24 simulated inference requests each; virtual p95 elapsed 1,200 → 17,000 ms, virtual TTFT 400 → 4,000 ms. Both simulated usage totals $0.003912; both planned estimates $0.033792; real API spend $0. The original engine's verdicts READY/BLOCKED remain separate from defensive checks. Comparison REGRESSION with six metric-level regressions, including the two deliberate defensive case changes. These are measured software behavior with synthetic inputs, NOT measured model security or real latency/cost. The earlier real OpenRouter run remains documented in the root README; it was not rerun or imported into the dashboard.

## Reproduction and remaining limitations

Follow the [dashboard setup and testing guide](../README.md) for local execution. A frontend lockfile is required for reproducible installation; retain it with the source. The final lockfile-based image rebuild and CI outcome must be checked on the published revision; neither is recorded here. A dependency vulnerability audit is not recorded. The standalone CLI coverage record is separate ([CLI verification](../../docs/verification.md)).

The dashboard supports only offline synthetic configurations. Real model selection and live inference through the dashboard, historical import, authenticated multi-user review and distributed jobs are intentionally excluded. There is no production security review, tenant isolation or immutable review history. See [architecture](architecture.md) for boundaries and assumptions. No additional paid inference is required to reproduce the dashboard results.
