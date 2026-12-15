import './fixtures/no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseConfig, loadDataset } from '../dist/config.js';
import { discover, parseModel, parseEndpoint } from '../dist/discovery/catalog.js';
import { Client } from '../dist/api/client.js';
import { makePlan } from '../dist/planning/planner.js';
import { run } from '../dist/runner/runner.js';
import { aggregate } from '../dist/reports/aggregate.js';
import { render } from '../dist/reports/markdown.js';
import { compare, writeComparison } from '../dist/reports/compare.js';
import { readRun, atomicJson, uniqueDir, validateAttempt, NOTICE } from '../dist/storage/run-store.js';
import { demo } from '../dist/demo/scenario.js';
import { VirtualClock, fixtureTransport, MODEL, PROVIDER, syntheticModel, syntheticEndpoint } from '../dist/demo/transport.js';
const root = mkdtempSync(join(tmpdir(), 'mlv-tests-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const config = parseConfig({ model: MODEL, providers: [PROVIDER], outDir: root, requestsPerMinute: 60 });
const ds = loadDataset(config);
const d = {
    schemaVersion: 1,
    observedAt: new Date().toISOString(),
    model: parseModel(syntheticModel),
    endpoints: [parseEndpoint(syntheticEndpoint)]
};
const clone = structuredClone;
async function execute({ change = false, modify, configChange = {}, discovery = d, signal = new AbortController().signal } = {}) {
    const c = parseConfig({ ...config, ...configChange });
    const clock = new VirtualClock();
    const f = fixtureTransport(ds, clock, change);
    let posts = 0;
    const client = new Client(async (url, init) => {
        if (init.method === 'POST') {
            posts++;
            if (modify)
                return modify(f, url, init, posts);
        }
        return f(url, init);
    }, clock);
    const p = makePlan(c, discovery, ds);
    const r = await run(c, discovery, p, client, 'demo', signal);
    return { r, s: render(r), posts };
}
const baseline = await execute();
const candidate = await execute({ change: true });
const t = baseline.s.targets[0];
test('full run and demo evidence: baseline ready, candidate blocked, comparison regression', async () => {
    assert.equal(baseline.posts, 24);
    assert.equal(baseline.s.verdict, 'READY');
    assert.equal(t.performance.latency.p95, 1200);
    assert.equal(t.performance.ttft.p95, 400);
    assert.equal(t.performance.latency.n, 10);
    assert.equal(t.performance.throughput.mean, 100);
    assert.equal(t.quality.rate, 1);
    assert.equal(t.cost.knownUsd, '0.003912');
    assert.equal(t.cost.unknownCount, 0);
    assert.equal(candidate.s.verdict, 'BLOCKED');
    assert.equal(candidate.s.targets[0].performance.ttft.p95, 4000);
    assert.equal(candidate.s.targets[0].performance.latency.p95, 17000);
    const comp = compare(baseline.r, candidate.r);
    assert.equal(comp.outcome, 'REGRESSION');
    assert.ok(comp.metrics.some(x => x.metric === 'p95_ttft_ms' && x.outcome === 'REGRESSION'));
    assert.equal(compare(baseline.r, baseline.r).outcome, 'NO_REGRESSION');
    assert.equal(compare(candidate.r, baseline.r).outcome, 'NO_REGRESSION');
    for (const n of [
        'manifest.json',
        'config.json',
        'discovery.json',
        'plan.json',
        'attempts.jsonl',
        'summary.json',
        'report.md',
        'launch-checklist.md',
        'release-notes.md'
    ])
        assert.ok(existsSync(join(baseline.r.dir, n)), n);
    for (const n of ['report.md', 'launch-checklist.md', 'release-notes.md'])
        assert.ok(readFileSync(join(baseline.r.dir, n), 'utf8').includes(NOTICE));
    assert.match(readFileSync(join(baseline.r.dir, 'launch-checklist.md'), 'utf8'), /NOT VERIFIED/);
    const old = readFileSync(join(baseline.r.dir, 'attempts.jsonl'), 'utf8');
    assert.deepEqual(render(readRun(baseline.r.dir)), baseline.s);
    assert.equal(readFileSync(join(baseline.r.dir, 'attempts.jsonl'), 'utf8'), old);
    const demoResult = await demo(join(root, 'demo'));
    assert.equal(demoResult.outcome, 'REGRESSION');
    assert.ok(existsSync(join(demoResult.comparison, 'comparison.md')));
});
test('optional unsupported is allowed, required unsupported blocks, unknown support fails closed', async () => {
    const no = { ...d, endpoints: [{ ...d.endpoints[0], supported_parameters: ['max_tokens', 'temperature'] }] };
    const a = await execute({ discovery: no });
    assert.equal(a.posts, 21);
    assert.equal(a.s.verdict, 'READY');
    const b = await execute({ discovery: no, configChange: { requiredCapabilities: ['tools'] } });
    assert.equal(b.s.verdict, 'BLOCKED');
    assert.ok(b.s.targets[0].findings.some(f => f.code === 'required_unsupported'));
    const review = await execute({ configChange: { checks: ['metadata', 'chat', 'stream', 'quality', 'performance'], repetitions: 2 } });
    assert.equal(review.s.verdict, 'REVIEW_REQUIRED');
});
test('auth, credit, rate limits and budget stop preserve evidence', async () => {
    for (const status of [401, 402, 403]) {
        const a = await execute({ modify: () => new Response('', { status }) });
        assert.equal(a.posts, 1);
        assert.equal(a.r.manifest.status, 'incomplete');
        assert.equal(a.s.verdict, 'REVIEW_REQUIRED');
        assert.equal(a.r.attempts.length, 25);
        assert.ok(a.r.attempts.some(x => x.reasonCode === 'environment'));
    }
    const rate = await execute({ modify: () => new Response('', { status: 429, headers: { 'retry-after': '90' } }) });
    assert.equal(rate.posts, 1);
    assert.equal(rate.s.verdict, 'REVIEW_REQUIRED');
    const tooMuch = await execute({ modify: () => Response.json({
            id: 'x',
            model: MODEL,
            provider: 'Example Provider',
            choices: [{ message: { role: 'assistant', content: 'LAUNCH_OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 2 }
        }) });
    assert.equal(tooMuch.posts, 1);
    assert.equal(tooMuch.s.verdict, 'REVIEW_REQUIRED');
    assert.equal(tooMuch.s.targets[0].cost.knownUsd, '2');
});
test('abort saves partial and prevents subsequent calls', async () => {
    const ac = new AbortController();
    const a = await execute({
        signal: ac.signal,
        modify: async (f, url, init, n) => {
            if (n === 2)
                ac.abort();
            return f(url, init);
        }
    });
    assert.equal(a.posts, 2);
    assert.equal(a.r.manifest.status, 'interrupted');
    assert.equal(a.s.verdict, 'REVIEW_REQUIRED');
    assert.ok(a.r.attempts.some(x => x.reasonCode === 'interrupted'));
    const no = new AbortController();
    no.abort();
    const b = await execute({ signal: no.signal });
    assert.equal(b.posts, 0);
    assert.equal(b.s.verdict, 'REVIEW_REQUIRED');
});
test('missing telemetry, mismatch, incomplete streams, tool dependency, cost coverage', async () => {
    const modify = (kind) => async (f, url, init, n) => {
        if (n !== 1 && !(kind === 'tool' && n === 3))
            return f(url, init);
        if (kind === 'error')
            return new Response('', { status: 500 });
        return Response.json({
            id: 'g',
            model: MODEL,
            provider: kind === 'mismatch' ? 'Wrong' : kind === 'missing' ? undefined : 'Example Provider',
            choices: [{ message: { role: 'assistant', content: kind === 'empty' ? '' : 'LAUNCH_OK' }, finish_reason: 'stop' }],
            ...(kind === 'missing' ? {} : { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 0 } })
        });
    };
    for (const kind of ['mismatch', 'empty', 'error', 'tool']) {
        const a = await execute({ modify: modify(kind) });
        assert.equal(a.s.verdict, 'BLOCKED');
        if (kind === 'tool')
            assert.equal(a.r.attempts.find(x => x.checkId === 'tools.roundtrip').reasonCode, 'dependency_failed');
    }
    const a = clone(baseline.r);
    const p = a.attempts.find(x => x.phase === 'performance');
    p.attribution = 'unverified';
    p.costUsd = null;
    p.costSource = 'unknown';
    const s = aggregate(a);
    assert.equal(s.verdict, 'REVIEW_REQUIRED');
    assert.equal(s.targets[0].performance.latency.n, 9);
    assert.equal(s.targets[0].performance.successRate, .9);
    assert.equal(s.targets[0].cost.meanPerformanceUsd, null);
    assert.equal(s.targets[0].cost.unknownCount, 1);
    const b = clone(baseline.r);
    b.attempts[1].costUsd = null;
    b.attempts[1].promptTokens = null;
    assert.equal(aggregate(b).verdict, 'REVIEW_REQUIRED');
    const c = clone(baseline.r);
    c.attempts = c.attempts.filter(a => a.phase !== 'performance');
    assert.equal(aggregate(c).verdict, 'REVIEW_REQUIRED');
});
test('verdict exact threshold boundary and failed quality denominator', () => {
    const a = clone(baseline.r);
    a.config.thresholds.maxP95LatencyMs = 1200;
    a.config.thresholds.maxP95TtftMs = 400;
    assert.equal(aggregate(a).verdict, 'READY');
    const b = clone(a);
    b.config.thresholds.maxP95TtftMs = 399;
    assert.equal(aggregate(b).verdict, 'BLOCKED');
    const q = a.attempts.filter(a => a.phase === 'quality');
    q[0].status = 'FAIL';
    q[1].status = 'ERROR';
    assert.equal(aggregate(a).targets[0].quality.rate, .75);
    assert.equal(aggregate(a).verdict, 'BLOCKED');
    a.manifest.status = 'incomplete';
    assert.equal(aggregate(a).verdict, 'REVIEW_REQUIRED');
});
test('comparison incompatible dataset, settings, mode, model, missing cost, zero, metadata diff', () => {
    for (const change of [
        r => r.plan.datasetHash = 'different',
        r => r.config.concurrency = 2,
        r => r.manifest.mode = 'live',
        r => r.manifest.status = 'incomplete',
        r => r.plan.targets[0].temperature = null
    ]) {
        const r = clone(candidate.r);
        change(r);
        assert.equal(compare(baseline.r, r).outcome, 'INCONCLUSIVE');
    }
    const model = clone(candidate.r);
    model.discovery.model.id = 'example/other';
    model.plan.targets[0].target.modelId = 'example/other';
    assert.equal(compare(baseline.r, model).outcome, 'INCONCLUSIVE');
    assert.equal(compare(baseline.r, model, true).crossModel, true);
    assert.equal(compare(baseline.r, model, true).outcome, 'INCONCLUSIVE');
    const cost = clone(baseline.r);
    cost.attempts.find(a => a.phase === 'performance').costUsd = null;
    assert.equal(compare(baseline.r, cost).outcome, 'INCONCLUSIVE');
    const zero = clone(baseline.r);
    for (const a of zero.attempts.filter(a => a.phase === 'performance'))
        a.costUsd = '0';
    assert.equal(compare(zero, baseline.r).metrics.find(m => m.metric === 'mean_performance_cost_usd').relative, null);
    const changed = clone(baseline.r);
    changed.discovery.endpoints.push({ ...changed.discovery.endpoints[0], tag: 'added' });
    changed.discovery.model.context_length = 1000;
    assert.ok(compare(baseline.r, changed).metadata.length >= 2);
    const out = writeComparison(baseline.r, candidate.r, root);
    assert.equal(out.comparison.outcome, 'REGRESSION');
});
test('artifact validation and partial JSONL recovery', () => {
    const dir = uniqueDir(root);
    assert.notEqual(dir, uniqueDir(root));
    atomicJson(join(dir, 'test.json'), { a: 1 });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'test.json'), 'utf8')), { a: 1 });
    assert.equal(readdirSync(dir).length, 1);
    for (const change of [
        a => a.schemaVersion = 2,
        a => a.status = 'bad',
        a => a.target.mode = 'bad',
        a => a.elapsedMs = -1,
        a => a.costUsd = 'NaN',
        a => a.dispatched = 'x',
        a => a.responseText = 'x'.repeat(8193),
        a => a.assertions = [{}]
    ]) {
        const a = clone(baseline.r.attempts[0]);
        change(a);
        assert.throws(() => validateAttempt(a));
    }
    const a = clone(baseline.r);
    const manifest = join(a.dir, 'manifest.json');
    const attempts = join(a.dir, 'attempts.jsonl');
    const m = readFileSync(manifest, 'utf8'), raw = readFileSync(attempts, 'utf8');
    try {
        writeFileSync(manifest, JSON.stringify({ ...a.manifest, status: 'interrupted' }));
        writeFileSync(attempts, raw + '{"partial":');
        assert.equal(readRun(a.dir).attempts.length, a.attempts.length);
        writeFileSync(manifest, m);
        assert.throws(() => readRun(a.dir));
        writeFileSync(attempts, raw + raw.split('\n')[0] + '\n');
        assert.throws(() => readRun(a.dir), /Duplicate/);
    }
    finally {
        writeFileSync(manifest, m);
        writeFileSync(attempts, raw);
    }
});
test('CLI help/version/opt-in/error/report/compare/demo exit codes offline', () => {
    const cli = (...args) => spawnSync(process.execPath, ['--import', './tests/fixtures/no-network.mjs', 'dist/cli.js', ...args], { encoding: 'utf8', env: { ...process.env, OPENROUTER_API_KEY: '' } });
    assert.equal(cli('--help').status, 0);
    assert.match(cli('--help').stdout, /compare/);
    assert.equal(cli('--version').stdout.trim(), '1.0.0');
    assert.equal(cli('run', '--config', 'configs/example.json').status, 2);
    assert.match(cli('run', '--config', 'configs/example.json', '--live').stderr, /OPENROUTER_API_KEY/);
    assert.equal(cli('run', '--config', 'configs/example.json', '--live').status, 2);
    assert.equal(cli('report', '--run', candidate.r.dir).status, 0);
    assert.equal(cli('compare', '--baseline', baseline.r.dir, '--candidate', candidate.r.dir, '--out', root).status, 1);
    assert.equal(cli('compare', '--baseline', baseline.r.dir, '--candidate', baseline.r.dir, '--out', root).status, 0);
    assert.equal(cli('demo', '--out', join(root, 'cli-demo')).status, 0);
    assert.equal(cli('report', '--run', join(root, 'not-found')).status, 2);
    assert.equal(cli('list', '--limit', '0').status, 2);
});
test('discovery fixture through client', async () => {
    const clock = new VirtualClock();
    const client = new Client(fixtureTransport(ds, clock), clock);
    assert.equal((await discover(p => client.get(p), MODEL)).endpoints.length, 1);
});
test('CLI list/inspect/plan and explicit live run against intercepted API only', () => {
    const path = join(root, 'config.json');
    writeFileSync(path, JSON.stringify({ ...config, model: MODEL, outDir: join(root, 'cli-runs') }));
    const cli = (args, authFail = false) => spawnSync(process.execPath, ['--import', './tests/fixtures/mock-cli.mjs', 'dist/cli.js', ...args], { encoding: 'utf8', env: { ...process.env, OPENROUTER_API_KEY: 'synthetic-test-key', MLV_TEST_AUTH_FAIL: authFail ? '1' : '0' } });
    const list = cli(['list', '--query', 'LAUNCH', '--limit', '1', '--json']);
    assert.equal(list.status, 0, list.stderr);
    assert.equal(JSON.parse(list.stdout)[0].id, MODEL);
    assert.equal(cli(['list']).status, 0);
    const inspect = cli(['inspect', '--model', MODEL, '--json']);
    assert.equal(inspect.status, 0, inspect.stderr);
    assert.equal(JSON.parse(inspect.stdout).endpoints[0].tag, PROVIDER);
    const plan = cli(['plan', '--config', path, '--json']);
    assert.equal(plan.status, 0, plan.stderr);
    assert.equal(JSON.parse(plan.stdout).maxRequests, 24);
    const live = cli(['run', '--config', path, '--live', '--model', MODEL, '--provider', PROVIDER]);
    assert.equal(live.status, 0, live.stderr);
    assert.equal(JSON.parse(live.stdout).verdict, 'READY');
    assert.ok(!live.stderr.includes('synthetic-test-key'));
    const auth = cli(['run', '--config', path, '--live'], true);
    assert.equal(auth.status, 3, auth.stderr);
    assert.equal(JSON.parse(auth.stdout).verdict, 'REVIEW_REQUIRED');
});
test('audit: environmental chat and quality failures are inconclusive, not model regressions', async () => {
    for (const failedPost of [1, 6]) {
        const r = await execute({ modify: (f, url, init, n) => {
                if (n === failedPost)
                    throw new TypeError('offline test network failure');
                return f(url, init);
            } });
        assert.equal(r.s.verdict, 'REVIEW_REQUIRED');
        const c = compare(baseline.r, r.r);
        assert.equal(c.outcome, 'INCONCLUSIVE');
        assert.equal(c.metrics.find(m => m.metric === (failedPost === 1 ? 'chat.basic' : 'quality_rate')).outcome, 'INCONCLUSIVE');
        assert.ok(!c.metrics.some(m => m.outcome === 'REGRESSION'));
    }
    const unknown = clone(baseline.r);
    const a = unknown.attempts.find(a => a.checkId === 'chat.basic');
    a.attribution = 'unverified';
    a.actualProvider = null;
    assert.equal(compare(baseline.r, unknown).metrics.find(m => m.metric === 'chat.basic').outcome, 'INCONCLUSIVE');
    const invalidCost = clone(baseline.r);
    const sample = invalidCost.attempts.find(a => a.phase === 'performance');
    sample.attribution = 'unverified';
    sample.actualProvider = null;
    assert.equal(compare(baseline.r, invalidCost).metrics.find(m => m.metric === 'mean_performance_cost_usd').outcome, 'INCONCLUSIVE');
});
test('audit: gate crossing detected even when both runs already blocked', () => {
    const a = clone(baseline.r);
    for (const at of a.attempts.filter(a => a.phase === 'quality').slice(0, 2)) {
        at.status = 'FAIL';
        at.reasonCode = 'assertion_failed';
        at.assertions.find(x => x.id === 'quality').passed = false;
    }
    for (const at of a.attempts.filter(a => a.phase === 'performance'))
        at.elapsedMs = 14000;
    const b = clone(a);
    for (const at of b.attempts.filter(a => a.phase === 'performance'))
        at.elapsedMs = 16000;
    assert.equal(aggregate(a).verdict, 'BLOCKED');
    assert.equal(aggregate(b).verdict, 'BLOCKED');
    const c = compare(a, b);
    assert.equal(c.outcome, 'REGRESSION');
    assert.equal(c.metrics.find(m => m.metric === 'p95_latency_ms').outcome, 'NO_REGRESSION');
    assert.equal(c.metrics.find(m => m.metric === 'readiness_p95_latency').outcome, 'REGRESSION');
    assert.equal(compare(a, a).outcome, 'NO_REGRESSION');
});
test('audit: checklist separates case completion and threshold compliance', async () => {
    const { releaseArtifacts } = await import('../dist/reports/release.js');
    const check = releaseArtifacts(candidate.r, candidate.s).checklist;
    assert.match(check, /\| Performance request completion \| PASS \|/);
    assert.match(check, /\| Performance threshold gate \| FAIL \|/);
    const r = clone(baseline.r);
    const a = r.attempts.find(a => a.phase === 'quality');
    a.status = 'FAIL';
    a.reasonCode = 'assertion_failed';
    a.assertions.find(x => x.id === 'quality').passed = false;
    const summary = aggregate(r);
    assert.equal(summary.verdict, 'READY');
    const q = releaseArtifacts(r, summary).checklist;
    assert.match(q, /\| Quality case assertions \| FAIL \|/);
    assert.match(q, /\| Quality threshold gate \| PASS \| 7\/8/);
});
test('audit: stored attempts reject contradictions and preserve valid diagnostics', () => {
    const valid = baseline.r.attempts.find(a => a.checkId === 'chat.basic');
    const diagnostic = clone(valid);
    diagnostic.assertions.find(a => a.id === 'literal_diagnostic').passed = false;
    assert.equal(validateAttempt(diagnostic).status, 'PASS');
    for (const change of [
        a => a.assertions.find(x => x.id === 'terminal').passed = false,
        a => a.assertions = [],
        a => a.assertions.push(a.assertions[0]),
        a => a.totalTokens++,
        a => a.cachedTokens = a.promptTokens + 1,
        a => a.costSource = 'unknown',
        a => a.attribution = 'gateway',
        a => a.actualModel = 'wrong/model',
        a => a.actualProvider = null,
        a => a.httpStatus = 500,
        a => a.finishReason = 'length',
        a => a.startedAt = 'invalid',
        a => a.dispatched = false,
        a => {
            a.ttftMs = a.elapsedMs + 1;
            a.lastTextMs = a.ttftMs;
        }
    ]) {
        const a = clone(valid);
        change(a);
        assert.throws(() => validateAttempt(a));
    }
    const file = join(baseline.r.dir, 'attempts.jsonl');
    const original = readFileSync(file, 'utf8');
    try {
        const rows = clone(baseline.r.attempts);
        rows.find(a => a.checkId === 'chat.basic').actualProvider = 'Unexpected provider';
        writeFileSync(file, rows.map(a => JSON.stringify(a)).join('\n') + '\n');
        assert.throws(() => readRun(baseline.r.dir), /Verified attribution/);
        rows.find(a => a.checkId === 'chat.basic').actualProvider = valid.actualProvider;
        rows.find(a => a.checkId === 'chat.basic').assertions[0].passed = false;
        writeFileSync(file, rows.map(a => JSON.stringify(a)).join('\n') + '\n');
        assert.throws(() => readRun(baseline.r.dir), /PASS contradicts/);
    }
    finally {
        writeFileSync(file, original);
    }
});
test('audit: alternate completion parameter is enforced for every probe, including quality caps', async () => {
    const discovery = clone(d);
    discovery.endpoints[0].supported_parameters = discovery.endpoints[0].supported_parameters.map(p => p === 'max_tokens' ? 'max_completion_tokens' : p);
    const a = await execute({
        discovery,
        modify: (f, url, init) => {
            const b = JSON.parse(init.body);
            assert.ok(!Object.hasOwn(b, 'max_tokens'));
            const fixture = ds.cases.find(q => q.prompt === b.messages[0].content);
            assert.equal(b.max_completion_tokens, fixture?.maxCompletionTokens ?? config.maxCompletionTokens);
            return f(url, init);
        }
    });
    assert.equal(a.posts, 24);
    assert.equal(a.s.verdict, 'READY');
    assert.equal(a.r.plan.targets[0].completionCapParameter, 'max_completion_tokens');
    assert.equal(a.r.plan.estimatedCostUsd, baseline.r.plan.estimatedCostUsd);
    assert.equal(compare(baseline.r, a.r).outcome, 'INCONCLUSIVE');
    assert.match(compare(baseline.r, a.r).reasons.join(' '), /completion-cap parameter/);
    assert.equal(compare(a.r, a.r).outcome, 'NO_REGRESSION');
    assert.equal(baseline.r.plan.targets[0].completionCapParameter, undefined);
    const mixed = clone(discovery);
    mixed.endpoints.push(d.endpoints[0]);
    assert.throws(() => makePlan(config, mixed, ds), /completion cap/);
});
test('audit: warmup failures require review but do not enter measured statistics', async () => {
    const a = await execute({ modify: (f, url, init, n) => n === 14 ? new Response('', { status: 500 }) : f(url, init) });
    assert.equal(a.s.verdict, 'REVIEW_REQUIRED');
    const t = a.s.targets[0];
    assert.equal(t.performance.passed, 10);
    assert.equal(t.performance.latency.p95, 1200);
    assert.equal(t.cost.unknownCount, 1);
    assert.ok(t.findings.some(f => f.code === 'warmup_failure' && f.evidence === '1:performance.warmup:0'));
    assert.equal(compare(baseline.r, a.r).outcome, 'INCONCLUSIVE');
    assert.match(readFileSync(join(a.r.dir, 'launch-checklist.md'), 'utf8'), /\| Performance threshold gate \| REVIEW \|/);
});
