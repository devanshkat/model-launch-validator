import type { Clock, Dataset, Transport } from '../types.js';
import { obj } from '../types.js';
import { PERF_PROMPT, TOOL_PROMPT } from '../checks/registry.js';
export class VirtualClock implements Clock {
    private t = 0;
    now() {
        return this.t;
    }
    async sleep(ms: number, signal?: AbortSignal) {
        signal?.throwIfAborted();
        this.t += ms;
    }
}
export const MODEL = 'example/launch-model', PROVIDER = 'example-provider', NAME = 'Example Provider';
const params = ['max_tokens', 'temperature', 'tools', 'tool_choice', 'response_format', 'structured_outputs'];
const pricing = { prompt: '0.000001', completion: '0.000002', request: '0' };
export const syntheticModel = {
    id: MODEL,
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    context_length: 16384,
    top_provider: { max_completion_tokens: 4096 },
    supported_parameters: params,
    pricing
};
export const syntheticEndpoint = {
    tag: PROVIDER,
    provider_name: NAME,
    context_length: 16384,
    max_completion_tokens: 4096,
    max_prompt_tokens: 12000,
    supported_parameters: params,
    pricing
};
export function fixtureTransport(ds: Dataset, clock: VirtualClock, regression = false): Transport {
    let n = 0;
    return async (url, init) => {
        init.signal?.throwIfAborted();
        const path = new URL(url).pathname;
        if (init.method === 'GET') {
            if (path.endsWith('/models'))
                return Response.json({ data: [syntheticModel], total_count: 1 });
            if (path.endsWith('/endpoints'))
                return Response.json({ data: { id: MODEL, endpoints: [syntheticEndpoint] } });
            if (path.endsWith('/generation'))
                return Response.json({ data: {
                        id: new URL(url).searchParams.get('id'),
                        model: MODEL,
                        provider_name: NAME,
                        tokens_prompt: 40,
                        tokens_completion: 12,
                        total_cost: 0.000064
                    } });
            throw new Error('Unexpected fixture GET');
        }
        if (path !== '/api/v1/chat/completions' || init.method !== 'POST')
            throw new Error('Unexpected fixture request');
        const b = obj(JSON.parse(String(init.body)));
        if (b.model !== MODEL)
            throw new Error('Unexpected synthetic model');
        const messages = b.messages as {
            role: string;
            content: string;
        }[];
        const prompt = messages[0].content;
        let text = 'LAUNCH_OK';
        let reason = 'stop';
        let tool: unknown[] | undefined;
        if (messages.some(m => m.role === 'tool'))
            text = '17 C';
        else if (prompt === TOOL_PROMPT) {
            text = '';
            reason = 'tool_calls';
            tool = [{ id: 'call_synthetic_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } }];
        }
        else if (b.response_format)
            text = '{"status":"ok","count":3}';
        else if (prompt === PERF_PROMPT)
            text = Array.from({ length: 12 }, (_, i) => `${i + 1}. Review documentation alongside each code change.`).join('\n');
        else {
            const f = ds.cases.find(f => f.prompt === prompt);
            if (f)
                text = typeof f.expected === 'string' ? f.expected : JSON.stringify(f.expected);
        }
        const id = 'gen-synthetic-' + (++n), u = {
            prompt_tokens: 40,
            completion_tokens: prompt === PERF_PROMPT ? 120 : 12,
            total_tokens: prompt === PERF_PROMPT ? 160 : 52,
            cost: prompt === PERF_PROMPT ? 0.00028 : 0.000064,
            prompt_tokens_details: { cached_tokens: 0 }
        };
        const base = { id, model: MODEL, provider: NAME };
        if (!b.stream) {
            await clock.sleep(220, init.signal ?? undefined);
            return Response.json({
                ...base,
                choices: [{ index: 0, message: { role: 'assistant', content: text, tool_calls: tool }, finish_reason: reason }],
                usage: u
            });
        }
        const perf = prompt === PERF_PROMPT, first = perf && regression ? 4000 : 400, last = perf && regression ? 13000 : 800;
        const chunks = [
            { ...base, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] },
            { ...base, choices: [{ index: 0, delta: { content: text.slice(0, Math.ceil(text.length / 2)) }, finish_reason: null }] },
            { ...base, choices: [{ index: 0, delta: { content: text.slice(Math.ceil(text.length / 2)) }, finish_reason: null }] },
            { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
            { ...base, choices: [], usage: u }
        ];
        let pos = 0;
        const encoder = new TextEncoder();
        return new Response(new ReadableStream<Uint8Array>({ async pull(controller) {
                init.signal?.throwIfAborted();
                if (pos === 1)
                    await clock.sleep(first, init.signal ?? undefined);
                if (pos === 2)
                    await clock.sleep(last, init.signal ?? undefined);
                if (pos === 5) {
                    controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                    controller.close();
                    pos++;
                    return;
                }
                controller.enqueue(encoder.encode('data: ' + JSON.stringify(chunks[pos++]) + '\n\n'));
            } }, { highWaterMark: 0 }), { headers: { 'content-type': 'text/event-stream' } });
    };
}
