import './fixtures/no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig, defaults, canonical, hash, parseDataset, loadDataset, modelParts } from '../dist/config.js';
import { Money, sumMoney } from '../dist/metrics/cost.js';
import { stats, percentile } from '../dist/metrics/statistics.js';
import { prices, parseModel, parseEndpoint, support, eligible, discover, catalog } from '../dist/discovery/catalog.js';
import { makePlan, bodyFor, promptBound, estimate } from '../dist/planning/planner.js';
import { Budget } from '../dist/planning/budget.js';
import { Scheduler, pool } from '../dist/runner/scheduler.js';
import { VirtualClock, fixtureTransport, MODEL, PROVIDER, syntheticModel, syntheticEndpoint } from '../dist/demo/transport.js';
import { Client } from '../dist/api/client.js';
import { matches, score, passed, validateTool, probe } from '../dist/checks/registry.js';
import { emptyUsage } from '../dist/types.js';
import { md, redact, sanitize } from '../dist/storage/redact.js';
const c = parseConfig({ model: MODEL, providers: [PROVIDER] });
const ds = loadDataset(c);
const d = {
    schemaVersion: 1,
    observedAt: '2026-01-01T00:00:00Z',
    model: parseModel(syntheticModel),
    endpoints: [parseEndpoint(syntheticEndpoint)]
};
test('config defaults, strict keys, caps, overrides, canonical hash', () => {
    assert.deepEqual(parseConfig({}), defaults);
    for (const v of [
        { schemaVersion: 2 },
        { unknown: 1 },
        { thresholds: { bad: 1 } },
        { repetitions: 0 },
        { warmups: 6 },
        { concurrency: 5 },
        { requestsPerMinute: 0 },
        { maxRequests: 501 },
        { maxEstimatedCostUsd: 0 },
        { temperature: 3 },
        { thresholds: { minQualityPassRate: 1.1 } },
        { thresholds: { maxP95TtftMs: 0 } },
        { providers: ['a', 'a'] },
        { checks: ['bad'] },
        { requiredCapabilities: ['bad'] },
        { providers: ['../x'] },
        { storeResponseText: 'yes' },
        { dataset: 3 }
    ])
        assert.throws(() => parseConfig(v));
    assert.deepEqual(parseConfig({ model: MODEL, providers: ['a'] }, { model: 'x/y', provider: 'b' }).providers, ['b']);
    assert.equal(parseConfig({ model: MODEL }, { model: 'x/y' }).model, 'x/y');
    assert.equal(hash({ a: 1, b: 2 }), hash({ b: 2, a: 1 }));
    assert.equal(canonical({ b: [2], a: null }), '\{"a":null,"b":[2]}');
    for (const id of ['x', 'x/../y', '../x', 'x/y?z', 'openrouter/auto', 'x/y:latest'])
        assert.throws(() => modelParts(id));
    assert.deepEqual(modelParts('x/y:free'), ['x', 'y:free']);
});
test('dataset validation and all quality fixtures', () => {
    assert.equal(ds.cases.length, 8);
    for (const f of ds.cases) {
        assert.equal(matches(typeof f.expected === 'string' ? ' ' + f.expected + ' ' : JSON.stringify(f.expected), f), true);
        assert.equal(matches('wrong', f), false);
    }
    const f = ds.cases[6];
    assert.equal(matches('{"status":"shipped","id":42}', f), true);
    for (const s of ['{"id":"42","status":"shipped"}', '{"id":42,"status":"shipped","extra":1}', '```json\n{}\n```'])
        assert.equal(matches(s, f), false);
    for (const v of [
        { ...ds, cases: [] },
        { ...ds, cases: [ds.cases[0], ds.cases[0]] },
        { ...ds, cases: [{ ...ds.cases[0], matcher: 'regex' }] },
        { ...ds, cases: [{ ...ds.cases[0], expected: 3 }] }
    ])
        assert.throws(() => parseDataset(v, 256));
    assert.throws(() => parseDataset(ds, 5));
});
test('decimal arithmetic and nearest-rank percentiles', () => {
    assert.equal(Money.from('0.1').add(Money.from('0.2')).toString(), '0.3');
    assert.equal(Money.from('1e-6').times(12).toString(), '0.000012');
    assert.equal(Money.from('1.2e2').toString(), '120');
    assert.equal(Money.from(0).toString(), '0');
    assert.equal(Money.from('0.000').toString(), '0');
    assert.equal(Money.from('1').mean(3), '0.333333333333');
    assert.equal(Money.from(1).mean(0), null);
    assert.equal(sumMoney(['0.1', '0.01']).compare(Money.from('.1'.replace('.', '0.'))), 1);
    for (const s of ['-1', 'NaN', 'Infinity', '1e999', 'x'])
        assert.throws(() => Money.from(s));
    assert.throws(() => Money.from(1).times(-1));
    assert.equal(percentile([], 0.95), null);
    assert.equal(percentile([5], .95), 5);
    assert.equal(percentile([4, 1, 3, 2], .5), 2);
    assert.equal(percentile([2, 2, 2], 1), 2);
    assert.throws(() => percentile([1], 0));
    assert.deepEqual(stats([3, 1, 2]), {
        n: 3,
        min: 1,
        max: 3,
        mean: 2,
        p50: 2,
        p95: 3
    });
    assert.equal(stats([]).mean, null);
});
test('catalog exact lookup, paging, metadata and capabilities', async () => {
    const paths = [];
    const get = async (path) => {
        paths.push(path);
        return path.includes('endpoints') ? { data: { id: MODEL, endpoints: [syntheticEndpoint] } } : {
            data: [
                syntheticModel,
                { ...syntheticModel, id: 'x/image', architecture: { input_modalities: ['image'], output_modalities: ['image'] } }
            ],
            total_count: 2
        };
    };
    assert.equal((await catalog(get)).length, 1);
    assert.equal((await discover(get, MODEL)).model.id, MODEL);
    await assert.rejects(() => discover(get, 'example/launch'), /Exact/);
    assert.ok(paths.includes('/models/example/launch-model/endpoints'));
    const colon = { ...syntheticModel, id: 'x/y:free' };
    await discover(async (p) => p.includes('endpoints') ? (assert.equal(p, '/models/x/y%3Afree/endpoints'), { data: { id: colon.id, endpoints: [syntheticEndpoint] } }) : { data: [colon] }, colon.id);
    assert.deepEqual(prices({ prompt: '0', completion: '0.1', optional: null }), { prompt: '0', completion: '0.1' });
    for (const p of [{ prompt: '0' }, { prompt: '-1', completion: '0' }, { prompt: 'NaN', completion: '0' }, { prompt: 0, completion: '0' }])
        assert.throws(() => prices(p));
    assert.equal(support(d.endpoints, 'tools'), 'yes');
    assert.equal(support([...d.endpoints, { ...d.endpoints[0], supported_parameters: [] }], 'tools'), 'no');
    assert.equal(support([{ ...d.endpoints[0], supported_parameters: null }], 'tools'), 'unknown');
    assert.throws(() => eligible(d, 'wrong'), /available/);
    assert.equal(eligible({ ...d, endpoints: [{ ...d.endpoints[0], tag: PROVIDER + '/variant' }] }, PROVIDER).length, 1);
    const all = await catalog(async (p) => p.includes('offset=0') ? { data: [syntheticModel], total_count: 2 } : { data: [{ ...syntheticModel, id: 'x/y' }], total_count: 2 });
    assert.equal(all.length, 2);
    await assert.rejects(() => catalog(async () => ({ data: [], total_count: 1 })), /incomplete/);
    await assert.rejects(() => discover(async (p) => p.includes('endpoints') ? { data: { id: MODEL, endpoints: [] } } : { data: [syntheticModel] }, MODEL), /No endpoints/);
    assert.equal(parseModel({ ...syntheticModel, architecture: {}, top_provider: {}, supported_parameters: null }).input, null);
    assert.equal(parseEndpoint({ ...syntheticEndpoint, tag: null, supported_parameters: null }).tag, null);
});
test('catalog pricing overrides are preserved and bounded conservatively', async () => {
    const pricing = {
        prompt: '0.001',
        completion: '0.002',
        overrides: [
            { min_prompt_tokens: 200000, prompt: '0.004', completion: '0.003' },
            {
                utc_start: 1630,
                utc_end: 30,
                utc_days: ['monday'],
                prompt: '0.0005',
                request: '0.02'
            }
        ]
    };
    const rawModel = { ...syntheticModel, pricing };
    const rawEndpoint = { ...syntheticEndpoint, pricing };
    const found = await discover(async (path) => path.includes('endpoints') ? { data: { id: MODEL, endpoints: [rawEndpoint] } } : { data: [rawModel, syntheticModel] }, MODEL);
    assert.deepEqual(found.model.pricing, { prompt: '0.001', completion: '0.002' });
    assert.deepEqual(found.model.pricingOverrides, pricing.overrides);
    assert.deepEqual(found.endpoints[0].pricingOverrides, pricing.overrides);
    assert.equal(estimate(found.endpoints, 10, 10).toString(), '0.09');
    assert.equal(estimate([parseEndpoint({ ...rawEndpoint, pricing: { ...pricing, overrides: [] } })], 10, 10).toString(), '0.03');
    assert.throws(() => makePlan(c, found, ds), /exceeds configured budget/);
    for (const overrides of [
        {},
        [{ prompt: '-1' }],
        [{ utc_start: 1260 }],
        [{ min_prompt_tokens: -1 }],
        [{ utc_days: ['invalid'] }],
        [{ utc_end: null }],
        [{ min_prompt_tokens: null }]
    ])
        assert.throws(() => parseModel({ ...rawModel, pricing: { ...pricing, overrides } }));
    assert.throws(() => estimate([parseEndpoint({ ...rawEndpoint, pricing: { ...pricing, overrides: [{ web_search: '0.1' }] } })], 10, 10), /Cannot bound/);
});
test('plan preflight, pinned settings, known and unknown support', () => {
    const p = makePlan(c, d, ds), t = p.targets[0];
    assert.equal(p.maxRequests, 24);
    assert.equal(t.forced, true);
    assert.equal(t.target.mode, 'pinned');
    assert.deepEqual(bodyFor(c, t, t.items[1]).provider, { require_parameters: true, only: [PROVIDER], allow_fallbacks: false });
    assert.equal(makePlan(parseConfig({ model: MODEL }), d, ds).targets[0].target.mode, 'gateway');
    const no = { ...d, endpoints: [{ ...d.endpoints[0], supported_parameters: ['max_tokens'] }] };
    const pn = makePlan(c, no, ds);
    assert.equal(pn.maxRequests, 21);
    assert.equal(pn.targets[0].temperature, null);
    assert.equal(pn.targets[0].items.find(x => x.checkId === 'tools.call').skip, 'not_advertised');
    const req = makePlan(parseConfig({ ...c, requiredCapabilities: ['tools'] }), no, ds);
    assert.equal(req.targets[0].items.find(x => x.checkId === 'tools.call').blocking, true);
    for (const cfg of [
        { ...c, maxRequests: 1 },
        { ...c, maxEstimatedCostUsd: .00001 },
        { ...c, maxEstimatedPromptTokens: 100 },
        { ...c, maxCompletionTokens: 1024, maxEstimatedPromptTokens: 8192 }
    ]) {
        if (cfg.maxCompletionTokens === 1024) {
            assert.throws(() => makePlan(cfg, { ...d, model: { ...d.model, max_completion_tokens: 50 } }, ds));
        }
        else
            assert.throws(() => makePlan(cfg, d, ds));
    }
    assert.throws(() => makePlan(c, { ...d, endpoints: [{ ...d.endpoints[0], supported_parameters: null }] }, ds), /completion cap/);
    assert.throws(() => makePlan(c, { ...d, endpoints: [{ ...d.endpoints[0], max_completion_tokens: 20 }] }, ds), /cap/);
    assert.throws(() => makePlan(c, { ...d, endpoints: [{ ...d.endpoints[0], max_prompt_tokens: 10 }] }, ds), /Prompt/);
    assert.throws(() => makePlan(c, { ...d, endpoints: [{ ...d.endpoints[0], context_length: 100 }] }, ds), /Context/);
    assert.throws(() => makePlan(c, { ...d, model: { ...d.model, input: null } }, ds), /modality/);
    assert.throws(() => estimate([{ ...d.endpoints[0], pricing: { prompt: '0', completion: '0', web_search: '0.01' } }], 10, 10));
    assert.equal(estimate([{ ...d.endpoints[0], pricing: { prompt: '0.01', completion: '0.02', request: '0.1', input_cache_read: '0.005' } }], 10, 10).toString(), '0.45');
    assert.ok(promptBound(probe('structured.schema')) > 128);
    assert.throws(() => probe('tools.roundtrip'));
    assert.throws(() => probe('quality.q01'));
    assert.ok(makePlan({ ...c, checks: ['chat'], repetitions: 1 }, d, ds).review.length > 0);
});
test('budget reservation and scheduler rolling window, bounded pool', async () => {
    const b = new Budget(Money.from('1'), 3);
    assert.equal(b.reserve('a', '0.6'), true);
    assert.equal(b.reserve('b', '0.5'), false);
    b.settle('a', null);
    assert.equal(b.committed().toString(), '0.6');
    assert.throws(() => b.reserve('a', '0.1'));
    assert.equal(b.reserve('b', '0.4'), true);
    b.settle('b', '0.5');
    assert.equal(b.exceeded(), true);
    assert.throws(() => b.settle('missing', '0'));
    const c = new Budget(Money.from(1), 1);
    assert.ok(c.reserve('x', '1'));
    c.settle('x', '0');
    assert.equal(c.reserve('y', '0'), false);
    const clock = new VirtualClock(), s = new Scheduler(clock, 2), sig = new AbortController();
    assert.equal(await s.start(sig.signal, () => true), true);
    await s.start(sig.signal, () => true);
    await s.start(sig.signal, () => true);
    assert.equal(clock.now(), 60000);
    s.defer(2000);
    await s.start(sig.signal, () => true);
    assert.equal(clock.now(), 62000);
    assert.equal(await s.start(sig.signal, () => false), false);
    sig.abort();
    assert.equal(await s.start(sig.signal, () => true), false);
    let active = 0, max = 0;
    await pool([1, 2, 3, 4, 5], 2, async () => {
        active++;
        max = Math.max(max, active);
        await new Promise(r => setImmediate(r));
        active--;
    });
    assert.equal(max, 2);
    await assert.rejects(() => pool([1], 1, async () => {
        throw Error('failure');
    }));
});
test('compatibility assertions distinguish diagnostic and semantic checks', () => {
    const r = {
        ...emptyUsage(),
        generationId: 'g',
        actualModel: MODEL,
        actualProvider: 'Example Provider',
        finishReason: 'stop',
        text: 'something else',
        tools: [],
        elapsedMs: 5,
        ttftMs: null,
        lastTextMs: null,
        httpStatus: 200,
        warning: null
    };
    assert.equal(passed(score('chat.basic', r)), true);
    assert.equal(passed(score('chat.basic', { ...r, text: '' })), false);
    assert.equal(passed(score('chat.basic', { ...r, finishReason: 'length' })), false);
    const tool = { id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } };
    const tr = { ...r, finishReason: 'tool_calls', tools: [tool] };
    assert.ok(validateTool(tr));
    for (const x of [
        { ...tr, finishReason: 'stop' },
        { ...tr, tools: [] },
        { ...tr, tools: [{ ...tool, id: '' }] },
        { ...tr, tools: [{ ...tool, function: { name: 'get_weather', arguments: '{"city":"Paris","x":1}' } }] },
        { ...tr, tools: [{ ...tool, function: { name: 'get_weather', arguments: 'bad' } }] }
    ])
        assert.equal(validateTool(x), false);
    assert.ok(passed(score('tools.roundtrip', { ...r, text: '17 C' })));
    assert.equal(passed(score('tools.roundtrip', r)), false);
    assert.equal(probe('tools.roundtrip', undefined, tool).messages[2].tool_call_id, 'call_1');
    assert.ok(passed(score('structured.schema', { ...r, text: '{"count":3,"status":"ok"}' })));
    for (const text of ['{"count":"3","status":"ok"}', '{"count":3,"status":"ok","x":1}', '```{} ```', '{"count":4,"status":"ok"}'])
        assert.equal(passed(score('structured.schema', { ...r, text })), false);
    assert.equal(passed(score('quality.q01', { ...r, text: '391' }, ds.cases[0])), true);
});
test('secrets and markdown escaping', () => {
    assert.equal(redact('key=abc Bearer xyz sk-or-v1-abcdef', 'abc'), 'key=[REDACTED] Bearer [REDACTED] [REDACTED]');
    assert.deepEqual(sanitize({ authorization: 'secret', nested: { reasoning: 'secret', value: 'Bearer abc' } }), { nested: { value: 'Bearer [REDACTED]' } });
    assert.match(md('a|b\n<script>'), /a\\\|b &lt;script&gt;/);
    assert.equal(md(null), 'N/A');
    assert.equal(redact('x'.repeat(10000)).length, 8192);
});
test('fixture transport discovery is independent of network', async () => {
    const clock = new VirtualClock();
    const client = new Client(fixtureTransport(ds, clock), clock);
    assert.equal((await discover(p => client.get(p), MODEL)).model.id, MODEL);
});
test('mixed catalog excludes dynamic routers and isolates malformed unrelated records', async () => {
    const router = {
        ...syntheticModel,
        id: 'nvidia/switchyard',
        architecture: { ...syntheticModel.architecture, tokenizer: 'Router' },
        pricing: { prompt: '-1', completion: '-1' }
    };
    const variable = { ...syntheticModel, id: 'example/variable', pricing: { prompt: '-1', completion: '-1' } };
    const zeroRouter = { ...router, id: 'example/free-router', pricing: { prompt: '0', completion: '0' } };
    const alias = { ...syntheticModel, id: 'example/latest', alias_target: { slug: MODEL } };
    const batch = { ...syntheticModel, id: 'example/batch', endpoints: ['/api/v1/batches'] };
    const malformed = { ...syntheticModel, id: 'example/bad', pricing: { prompt: '-2', completion: '0' } };
    const good = { ...syntheticModel, endpoints: ['/api/v1/chat/completions'] };
    const free = { ...good, id: 'example/real:free', pricing: { prompt: '0', completion: '0' } };
    const rows = [router, variable, zeroRouter, alias, batch, malformed, null, good, free];
    const get = async (path) => path.includes('endpoints') ? { data: { id: MODEL, endpoints: [{ ...syntheticEndpoint, pricing: { ...syntheticEndpoint.pricing, discount: 0 } }] } } : { data: rows, total_count: rows.length };
    const warnings = [];
    assert.deepEqual((await catalog(get, w => warnings.push(w))).map(x => x.id), [MODEL, free.id]);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /example\/bad.*price prompt/);
    assert.equal((await discover(get, MODEL)).model.id, MODEL);
    for (const id of [router.id, variable.id, zeroRouter.id, alias.id, batch.id])
        await assert.rejects(() => discover(get, id), /not an eligible/);
    await assert.rejects(() => discover(get, malformed.id), /example\/bad.*price prompt/);
    assert.throws(() => Money.from('-1'));
    assert.throws(() => estimate([{ pricing: variable.pricing }], 10, 10));
});
test('numeric endpoint discount metadata is not a USD fee or a budget reduction', () => {
    for (const discount of [0, .25, 1]) {
        const endpoint = parseEndpoint({ ...syntheticEndpoint, pricing: { ...syntheticEndpoint.pricing, discount } });
        assert.deepEqual(endpoint.pricing, syntheticEndpoint.pricing);
        assert.equal(estimate([endpoint], 10, 10).toString(), '0.00003');
    }
    for (const discount of [-1, 1.1, NaN, 'bad'])
        assert.throws(() => prices({ ...syntheticEndpoint.pricing, discount }), /discount/);
    assert.throws(() => parseEndpoint({ ...syntheticEndpoint, pricing: { prompt: '-1', completion: '0', discount: 0 } }));
});
