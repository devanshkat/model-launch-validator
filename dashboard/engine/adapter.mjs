// Narrow offline bridge. No user-controlled command, path, URL, prompt or transport.
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { Client } from '../../dist/api/client.js';
import { parseConfig, loadDataset } from '../../dist/config.js';
import { discover } from '../../dist/discovery/catalog.js';
import { makePlan } from '../../dist/planning/planner.js';
import { run } from '../../dist/runner/runner.js';
import { render } from '../../dist/reports/markdown.js';
import { compare } from '../../dist/reports/compare.js';
import { readRun } from '../../dist/storage/run-store.js';
import { MODEL, PROVIDER, VirtualClock, fixtureTransport } from '../../dist/demo/transport.js';

globalThis.fetch = async () => {
    throw new Error('Network disabled in dashboard bridge');
};
const root = resolve(process.env.DASHBOARD_ARTIFACT_ROOT ?? 'dashboard-artifacts');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function pathFor(id) {
    if (typeof id !== 'string' || !uuid.test(id))
        throw new Error('Invalid run ID');
    return join(root, id);
}

function exactKeys(input, keys) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !keys.includes(k)))
        throw new Error('Invalid bridge input');
}

function locate(id) {
    const dir = pathFor(id);
    const child = readFileSync(join(dir, 'engine-run.txt'), 'utf8').trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}$/.test(child))
        throw new Error('Invalid stored run locator');
    return readRun(join(dir, child));
}

async function main(input) {
    if (input.action === 'compare') {
        exactKeys(input, ['action', 'baseline', 'candidate']);
        return compare(locate(input.baseline), locate(input.candidate));
    }
    exactKeys(input, ['action', 'id', 'model', 'scenario', 'request_budget']);
    if (input.action !== 'run' || input.model !== MODEL || !['baseline', 'regressed'].includes(input.scenario) || !Number.isInteger(input.request_budget) || input.request_budget < 24 || input.request_budget > 60)
        throw new Error('Invalid offline run configuration');
    const dir = pathFor(input.id);
    mkdirSync(root, { recursive: true });
    if (existsSync(dir))
        throw new Error('Run artifact already exists');
    const c = parseConfig({
        model: MODEL,
        providers: [PROVIDER],
        requiredCapabilities: ['tools', 'structured'],
        outDir: dir,
        requestsPerMinute: 60,
        maxRequests: input.request_budget,
        maxEstimatedCostUsd: 1,
        storeResponseText: true
    });
    const ds = loadDataset(c);
    const clock = new VirtualClock();
    const client = new Client(fixtureTransport(ds, clock, input.scenario === 'regressed'), clock);
    const d = await discover(p => client.get(p), c.model);
    const p = makePlan(c, d, ds);
    const data = await run(c, d, p, client, 'demo', new AbortController().signal);
    const summary = render(data);
    if (data.manifest.status !== 'completed')
        throw new Error('Engine did not complete');
    writeFileSync(join(dir, 'engine-run.tmp'), data.manifest.runId, { mode: 0o600 });
    renameSync(join(dir, 'engine-run.tmp'), join(dir, 'engine-run.txt'));
    // Only fixed synthetic evidence is returned. Generation IDs are not projected.
    const attempts = data.attempts.map(a => ({
        attemptId: a.attemptId,
        checkId: a.checkId,
        phase: a.phase,
        sampleIndex: a.sampleIndex,
        status: a.status,
        reasonCode: a.reasonCode,
        attribution: a.attribution,
        elapsedMs: a.elapsedMs,
        ttftMs: a.ttftMs,
        dispatched: a.dispatched,
        costUsd: a.costUsd,
        assertions: a.assertions,
        responseText: a.responseText ?? null,
        expected: ds.cases.find(f => 'quality.' + f.id === a.checkId)?.expected ?? null,
        prompt: ds.cases.find(f => 'quality.' + f.id === a.checkId)?.prompt ?? null
    }));
    const t = summary.targets[0];
    return {
        schemaVersion: 1,
        engineRunId: data.manifest.runId,
        verdict: summary.verdict,
        requests: summary.requests,
        plannedRequests: summary.plannedRequests,
        estimatedCostUsd: summary.estimatedCostUsd,
        simulatedCostUsd: t.cost.knownUsd,
        unknownCostCount: t.cost.unknownCount,
        p95LatencyMs: t.performance.latency.p95,
        p95TtftMs: t.performance.ttft.p95,
        qualityRate: t.quality.rate,
        performanceSuccessRate: t.performance.successRate,
        findings: t.findings,
        attempts
    };
}

try {
    const raw = readFileSync(0, 'utf8');
    if (Buffer.byteLength(raw) > 4096)
        throw new Error('Bridge input too large');
    console.log(JSON.stringify(await main(JSON.parse(raw))));
}
catch (e) {
    console.error(e instanceof Error ? e.message : 'Bridge failed');
    process.exitCode = 2;
}
