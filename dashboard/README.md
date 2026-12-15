# AI Security Evaluation Dashboard

An independent, local-only full-stack extension to Model Launch Validator. Not affiliated with OpenRouter or any AI security vendor. The dashboard uses the existing TypeScript evaluation engine and runs a small deterministic defensive contract suite. It does not perform live red teaming, call paid models, or execute external actions.

## Start on a clean machine

Prerequisites: Docker Desktop or Docker Engine with Compose v2, and access to the public package registries for the initial image build. No API key is required. From the repository root:

The frontend image uses the checked-in `dashboard/frontend/package-lock.json` with `npm ci`. No separate host installation is required for Docker Compose.

```sh
docker compose up --build -d --wait --wait-timeout 180
docker compose ps
```

Open **http://127.0.0.1:4173**. The database seeds two synthetic runs on its first empty startup. Use Overview, Configure, Failure explorer and Compare. Start a new baseline or intentionally regressed evaluation. Stop the service with `docker compose down`; named database and artifact volumes persist. `docker compose down -v` removes ALL dashboard data and should only be used to reset this disposable local demo. Do not expose this application to other machines.

The dashboard has been exercised on Docker Desktop with real MongoDB and Playwright. Use the canonical address above for browser writes; the Compose `ORIGIN` setting and proxy checks reject cross-origin submissions. Initial image builds need registry access, but evaluation itself is offline.

The frontend pins direct dependencies and records their transitive resolutions in `package-lock.json`. Use `npm ci` for clean installations; update the lockfile only when dependencies change.

## Local workflow

- Run configuration accepts one allowlisted synthetic model, a fixture profile, one or both suites, simulated request budget and wall-clock execution timeout. No arbitrary prompts, models, code or command strings.
- Core checks call the original engine via a narrow JSON stdin bridge; defensive checks exercise local policy contracts with mock data/tools. Seeded baseline: 32 passes; regressed: 30 passes, two deliberate failures. All inference costs and timings are virtual. Real API spend is zero.
- Failure explorer shows expected versus observed evidence, filtering, pagination, sorting and mutable human review. A review cannot change the underlying result.
- Compare two completed runs: core regression classification comes from the original engine; incompatible or incomplete evidence is inconclusive.

## Verification

Recorded local results: 38 CLI, 34 backend (including MongoDB), 7 Vitest and 6 Playwright tests passed (85 total). The final lockfile-based image rebuild and dashboard CI result remain unrecorded. See the [verification record](docs/verification.md) for scope, evidence and limitations.

The following commands assume a repository-root PowerShell session and Docker Desktop in Linux-container mode. The existing CLI can also be tested using native Node.js (`npm ci`, `npm test`, `npm run test:coverage`).

### Frontend build and unit tests

Use `npm ci` with the version-controlled lockfile. With a local Node 24 installation, use `npm` or `npm.cmd` on Windows if script execution is restricted. The container equivalents are:

```powershell
$frontend = "type=bind,source=$($PWD.Path)/dashboard/frontend,target=/app"
# Reproducible install and checks:
docker run --rm --mount $frontend -w /app node:24-bookworm-slim sh -c "npm ci && npm run check && npm test && npm run build"
```

### MongoDB query plan

```powershell
docker compose exec -T api python -m app.index_report
```

The expected winning plan contains `IXSCAN` and `results_run_status_case`. The real integration test also verifies this plan, review persistence across application instances and regression comparison. Index selection is not a throughput benchmark.

### Backend suite with an isolated database

```powershell
docker network create mlv-test-network
docker run --rm -d --name mlv-test-mongo --network mlv-test-network mongo:8.0.16
docker exec mlv-test-mongo mongosh --quiet --eval "db.adminCommand('ping')"
```

Wait for the ping to report `{ ok: 1 }`. With the Compose API image built:

```powershell
$apiImage = docker compose images -q api
docker run --rm `
  --network mlv-test-network `
  --user 0:0 `
  --mount "type=bind,source=$($PWD.Path)/dashboard/backend,target=/app/dashboard/backend,readonly" `
  -e TEST_MONGO_URI=mongodb://mlv-test-mongo:27017 `
  -w /app/dashboard/backend `
  $apiImage `
  sh -c "python -m pip install --no-cache-dir -r requirements-dev.txt && python -m pytest -v -s -p no:cacheprovider && python -m ruff check --no-cache app tests"
docker stop mlv-test-mongo
docker network rm mlv-test-network
```

The test database is disposable. Never configure `TEST_MONGO_URI` to point to a production database.

### Browser tests

With all Compose services healthy and frontend dependencies installed, run Playwright in the web container's network namespace. This preserves the canonical loopback URL instead of exposing extra ports. Retrieve the container ID again after any recreation.

```powershell
$webContainer = docker compose ps -q web
$frontend = "type=bind,source=$($PWD.Path)/dashboard/frontend,target=/app"
docker run --rm `
  --network "container:$webContainer" `
  --mount $frontend `
  -w /app `
  mcr.microsoft.com/playwright:v1.57.0-noble `
  npm run test:e2e
```

Native alternative (with dependencies and Chromium installed): `npm --prefix dashboard/frontend run test:e2e`. To install Chromium: `cd dashboard/frontend` and `npx playwright install chromium`.

CI runs the CLI workflow separately from the dashboard MongoDB and browser jobs. See [verification](docs/verification.md) for recorded outcomes and remaining checks.

## Documentation

[Architecture and security boundaries](docs/architecture.md) · [API reference](docs/api.md) · [Verification and limitations](docs/verification.md) · [Synthetic evidence](docs/verified-evaluation.json) · [Demo walkthrough](docs/demo-script.md)

Component preview screenshots: [Overview](docs/screenshots/01-overview.png), [Failure review](docs/screenshots/02-failure-review.png), [Compare](docs/screenshots/03-comparison.png), [Configure](docs/screenshots/04-configuration.png). They predate the full Compose verification.
