import './fixtures/no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '../dist/api/client.js';
import { ApiError, retryAfter, httpError } from '../dist/api/errors.js';
import { usage, normal, toolCalls } from '../dist/api/schemas.js';
import { stream, events, readJsonBody, readChunks, MAX_EVENT } from '../dist/api/sse.js';
import { VirtualClock } from '../dist/demo/transport.js';
const base = { id: 'gen-1', model: 'example/model', provider: 'Example' };
const u = { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5, cost: 0 };
const frame = (delta, finish_reason = null) => ({ ...base, choices: [{ index: 0, delta, finish_reason }] });
const data = (x) => `data: ${JSON.stringify(x)}\n\n`;
const encode = new TextEncoder();
function body(s, split = 100000) {
    const bytes = encode.encode(s);
    let i = 0;
    return new ReadableStream({ pull(c) {
            if (i >= bytes.length)
                c.close();
            else {
                c.enqueue(bytes.slice(i, i + split));
                i += split;
            }
        } }, { highWaterMark: 0 });
}
const good = data(frame({ role: 'assistant' })) + data(frame({ content: ' ' })) + data(frame({ content: 'Café' })) + data(frame({}, 'stop')) + data({ ...base, choices: [], usage: u }) + 'data: [DONE]\n\n';
test('SSE split UTF-8, CRLF, comments, multiline data, usage-only and zero cost', async () => {
    const clock = new VirtualClock();
    const s = ': keepalive\r\n\r\n' + good.replace(/\n/g, '\r\n').replace('"choices":[', '"choices":\r\ndata: [');
    const r = await stream(body(s, 1), clock, 0);
    assert.equal(r.text, ' Café');
    assert.equal(r.finishReason, 'stop');
    assert.equal(r.costUsd, '0');
    assert.equal(r.totalTokens, 5);
    assert.equal(r.ttftMs, 0);
});
test('SSE tool delta assembly', async () => {
    const s = data(frame({ tool_calls: [{ index: 0, id: 'call_', type: 'function', function: { name: 'get_', arguments: '{"city":' } }] })) + data(frame({ tool_calls: [{ index: 0, id: '1', function: { name: 'weather', arguments: '"Paris"}' } }] })) + data(frame({}, 'tool_calls')) + 'data: [DONE]\n\n';
    const r = await stream(body(s), new VirtualClock(), 0);
    assert.deepEqual(r.tools, [{ id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } }]);
    assert.equal(r.ttftMs, null);
});
test('SSE truncated, malformed, midstream errors and limits', async () => {
    for (const [s, code] of [
        [data(frame({ content: 'hi' })), 'truncated'],
        [data(frame({}, 'stop')), 'truncated'],
        ['data: bad\n\n', 'malformed_sse'],
        [data(frame({ content: 'hi' })) + data({ error: { message: 'secret' } }), 'midstream_error'],
        [data(frame({}, 'error')), 'midstream_error'],
        [
            data({ ...frame({ content: 'x' }), id: 'one' }) + data({ ...frame({}, 'stop'), id: 'two' }) + 'data: [DONE]\n\n',
            'malformed_sse'
        ],
        ['data: ' + 'x'.repeat(MAX_EVENT + 1) + '\n\n', 'size_limit'],
        ['data: {}', 'truncated']
    ])
        await assert.rejects(() => stream(body(s), new VirtualClock(), 0), e => e.code === code);
    await assert.rejects(async () => {
        for await (const x of readChunks(body('abcd'), undefined, 2))
            void x;
    }, e => e.code === 'size_limit');
    await assert.rejects(() => readJsonBody(null));
    await assert.rejects(() => readJsonBody(body('bad')), e => e.code === 'malformed_json');
    const arr = [];
    for await (const x of events(body('event: foo\ndata:  a\ndata: b\n\n')))
        arr.push(x);
    assert.deepEqual(arr, [' a\nb']);
});
test('ordinary JSON and usage shapes', () => {
    assert.equal(normal({ ...base, choices: [{ message: { role: 'assistant', content: 'x' }, finish_reason: 'stop' }], usage: u }).costUsd, '0');
    assert.equal(usage(null).costUsd, null);
    assert.equal(usage({ ...u, prompt_tokens_details: { cached_tokens: 1 } }).cachedTokens, 1);
    for (const v of [
        { ...u, total_tokens: 9 },
        { ...u, cost: -1 },
        { ...u, prompt_tokens: -1 },
        { ...u, prompt_tokens_details: { cached_tokens: 5 } },
        { ...u, cost: {} }
    ])
        assert.throws(() => usage(v));
    assert.throws(() => normal({ ...base, choices: [] }));
    assert.throws(() => normal({ ...base, choices: [{ message: { role: 'user' }, finish_reason: 'stop' }] }));
    assert.throws(() => normal({ ...base, choices: [{ message: { role: 'assistant' }, finish_reason: 'error' }] }));
    assert.throws(() => toolCalls([{ type: 'other' }]));
    assert.deepEqual(toolCalls(null), []);
});
test('HTTP errors, numeric/date retry-after, no POST retry, bounded GET retry', async () => {
    assert.equal(retryAfter('2'), 2000);
    assert.equal(retryAfter('Thu, 01 Jan 1970 00:00:02 GMT', 0), 2000);
    assert.equal(retryAfter('invalid'), null);
    assert.equal(retryAfter(null), null);
    for (const [status, code] of [
        [400, 'bad_request'],
        [401, 'auth'],
        [402, 'credits'],
        [403, 'forbidden'],
        [404, 'not_found'],
        [408, 'timeout'],
        [429, 'rate_limit'],
        [500, 'server'],
        [418, 'http']
    ]) {
        let count = 0;
        const client = new Client(async () => {
            count++;
            return new Response('', { status });
        }, new VirtualClock());
        await assert.rejects(() => client.complete({}), e => e instanceof ApiError && e.code === code);
        assert.equal(count, 1);
        assert.equal(httpError(new Response('', { status })).status, status);
    }
    let count = 0;
    const clock = new VirtualClock();
    const cl = new Client(async () => {
        count++;
        return count < 3 ? new Response('', { status: 500 }) : Response.json({ data: [] });
    }, clock);
    assert.deepEqual(await cl.get('/models'), { data: [] });
    assert.equal(count, 3);
    assert.equal(clock.now(), 2000);
    const bad = new Client(async () => new Response('', { status: 429, headers: { 'retry-after': '100' } }), clock);
    await assert.rejects(() => bad.get('/models'), e => e.code === 'rate_limit');
    await assert.rejects(() => bad.get('/bad'));
    const net = new Client(async () => {
        throw new TypeError('secret');
    }, clock);
    await assert.rejects(() => net.complete({}), e => e.code === 'network');
    const malformed = new Client(async () => new Response('abc'), clock);
    await assert.rejects(() => malformed.complete({}), e => e.code === 'malformed_json');
});
test('generation reconciliation uses usage precedence and bounded retries', async () => {
    let calls = 0;
    const clock = new VirtualClock();
    const client = new Client(async (url, init) => {
        if (init.method === 'POST') {
            assert.equal(init.headers.Authorization, 'Bearer fake-key');
            return new Response(data(frame({ content: 'ok' })) + data(frame({}, 'stop')) + 'data: [DONE]\n\n');
        }
        calls++;
        assert.ok(url.endsWith('generation?id=gen-1'));
        if (calls === 1)
            return new Response('', { status: 404 });
        return Response.json({ data: {
                id: 'gen-1',
                model: 'example/model',
                provider_name: 'Example',
                tokens_prompt: 4,
                tokens_completion: 2,
                total_cost: 0
            } });
    }, clock, 'fake-key');
    const r = await client.complete({ stream: true });
    assert.equal(calls, 2);
    assert.equal(r.costSource, 'generation');
    assert.equal(r.costUsd, '0');
    assert.equal(r.totalTokens, 6);
    assert.equal(r.elapsedMs, 0);
    assert.equal(clock.now(), 500);
    const cl = new Client(async (url) => url.includes('/generation') ? Response.json({ data: { id: 'wrong' } }) : Response.json({ ...base, choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }), clock);
    assert.equal((await cl.complete({})).warning, 'Generation reconciliation unavailable');
    const prec = new Client(async (url) => url.includes('/generation') ? Response.json({ data: { total_cost: 2, tokens_prompt: 2, tokens_completion: 3 } }) : Response.json({ ...base, choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { cost: 0 } }), clock);
    const a = await prec.complete({});
    assert.equal(a.costUsd, '0');
    assert.match(a.warning, /discrepancy/);
});
test('abort and timeout during response body, not just headers', async () => {
    const make = () => new Response(new ReadableStream({ start() { } }));
    const client = new Client(async () => make(), new VirtualClock(), undefined, 10);
    const keep = setInterval(() => { }, 100);
    try {
        await assert.rejects(() => client.complete({}), e => e.code === 'timeout');
        const ac = new AbortController();
        const pending = client.complete({}, ac.signal);
        setTimeout(() => ac.abort(), 1);
        await assert.rejects(() => pending, e => e.code === 'cancelled');
    }
    finally {
        clearInterval(keep);
    }
});
test('audit: failed stream reconciliation preserves failure and measured duration, never retries POST', async () => {
    let posts = 0, gets = 0;
    const clock = new VirtualClock();
    const client = new Client(async (url, init) => {
        if (init.method === 'POST') {
            posts++;
            await clock.sleep(12);
            return new Response(data(frame({ content: 'partial' })) + data({ error: { message: 'synthetic failure' } }));
        }
        gets++;
        assert.match(url, /generation\?id=gen-1$/);
        if (gets === 1)
            return new Response('', { status: 404 });
        return Response.json({ data: {
                id: 'gen-1',
                model: base.model,
                provider_name: base.provider,
                total_cost: '0.0001',
                tokens_prompt: 3,
                tokens_completion: 2
            } });
    }, clock);
    await assert.rejects(() => client.complete({ stream: true }), e => e.code === 'midstream_error' && e.partial.elapsedMs === 12 && e.partial.costUsd === '0.0001' && e.partial.costSource === 'generation' && e.partial.totalTokens === 5);
    assert.equal(posts, 1);
    assert.equal(gets, 2);
    assert.equal(clock.now(), 512);
});
test('audit: inconsistent generation metadata does not partially mutate successful usage', async () => {
    const client = new Client(async (url) => url.includes('/generation') ? Response.json({ data: {
            id: base.id,
            model: base.model,
            total_cost: '1',
            tokens_prompt: 4,
            tokens_completion: 2
        } }) : Response.json({ ...base, choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { total_tokens: 5 } }), new VirtualClock());
    const r = await client.complete({});
    assert.equal(r.totalTokens, 5);
    assert.equal(r.promptTokens, null);
    assert.equal(r.completionTokens, null);
    assert.equal(r.costUsd, null);
    assert.equal(r.warning, 'Generation reconciliation unavailable');
});
