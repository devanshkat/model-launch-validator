# REST API reference

FastAPI generates OpenAPI at `/openapi.json` and interactive documentation at `/docs` on the backend. The Compose API is private; inspect OpenAPI without publishing a port:

```sh
docker compose exec -T api python -c 'import urllib.request; print(urllib.request.urlopen("http://127.0.0.1:8000/openapi.json").read().decode())'
```

The UI uses `/api/` prefix via the SvelteKit allowlisted same-origin proxy. For example, `http://127.0.0.1:4173/api/health` is available in the browser.

| Method | Backend route | Parameters / response |
|---|---|---|
| GET | `/health` | 200 status/mode/storage; 503 if DB unavailable |
| GET | `/runs` | page 1–1000, page_size 1–100, optional state; page of run records |
| POST | `/runs` | JSON RunConfig; 202 queued receipt; 429 capacity |
| GET | `/runs/{run_id}` | UUID; complete run config, state, metrics, timestamps |
| GET | `/runs/{run_id}/results` | page, page_size, status, category, sort=case or latency; 409 if not completed |
| GET | `/runs/{run_id}/status` | compact UUID/state/error for polling |
| GET | `/comparisons` | baseline and candidate UUID pair, or latest two completed; null if fewer than two; comparison with metrics, changes, reasons |
| PATCH | `/results/{result_id}/review` | review status and optional note; latest review; 409 on nonfailure/incomplete run |

Run config example (all optional fields have defaults; unknown fields rejected):

```json
{"model":"example/launch-model","mode":"demo","scenario":"regressed","categories":["core","defensive"],"request_budget":30,"max_duration_seconds":15}
```

Scenarios: baseline, regressed. Categories: core, defensive (unique, at least one). Budget strict integer 0–60; core requires >=24. Duration strict integer 2–60 seconds from job execution start (queue wait separate). No user-supplied URL, command, credential, prompt, tool or code. The only supported dashboard model is the existing synthetic fixture model; real discovery and inference remain available in the original CLI outside this interface.

Result filters: `status=PASS|FAIL|ERROR|SKIP`; `category=metadata|compatibility|quality|warmup|performance|defensive`. Review status: unreviewed, confirmed, dismissed, needs_investigation. Notes max 1,000 characters, common credential patterns rejected; never enter real secrets. Reviews cannot modify status or evidence. Result evidence has an explicit timing source (`virtual`, `local`, `not_measured`). Costs are decimal strings; real API cost is always `0` in the dashboard.

Structured errors include `error.code`, `error.message`, `error.request_id` for FastAPI requests, with validation field paths/types where applicable. Proxy errors have code/message. 400 host/body, 403 origin, 404 missing resource, 408 body timeout, 409 state conflict, 413 body cap, 414 query cap, 415 non-JSON, 422 validation, 429 queue full, 500 unexpected error, 502 proxy upstream failure, 503 DB unavailable. Request bodies limited to 8 KiB. Responses include `X-Request-ID` for backend correlation. The API is local-only and unauthenticated. Compose uses `ORIGIN=http://127.0.0.1:4173`; use that exact address for browser writes. The proxy rejects mismatched supplied Origin headers and the server rejects non-loopback Host values.
