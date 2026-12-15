import { canonical, hash } from '../config.js';
import type { Completion, Fixture, Obj, ToolCall } from '../types.js';
export const FIXTURE_VERSION = 'launch-fixtures.v1';
export const PERF_PROMPT = "Write 12 numbered, one-sentence tips for keeping a software project's documentation accurate. Use plain text and no introduction.";
export const TOOL_PROMPT = 'Call get_weather with city=Paris. After receiving the tool result, reply with exactly 17 C.';
export const TOOL = {
    type: 'function',
    function: {
        name: 'get_weather',
        description: 'Synthetic weather fixture',
        parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false }
    }
};
export const FORMAT = {
    type: 'json_schema',
    json_schema: {
        name: 'launch_check',
        strict: true,
        schema: {
            type: 'object',
            properties: { status: { type: 'string', enum: ['ok'] }, count: { type: 'integer' } },
            required: ['status', 'count'],
            additionalProperties: false
        }
    }
};
export const textMessages = (prompt: string) => [{ role: 'user', content: prompt }];
export const toolMessages = (call: ToolCall) => [
    ...textMessages(TOOL_PROMPT),
    { role: 'assistant', content: null, tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: '{"temperature_c":17}' }
];
export function probe(id: string, fixture?: Fixture, call?: ToolCall, forced = false): Obj {
    if (id === 'tools.call')
        return {
            messages: textMessages(TOOL_PROMPT),
            tools: [TOOL],
            ...(forced ? { tool_choice: { type: 'function', function: { name: 'get_weather' } } } : {})
        };
    if (id === 'tools.roundtrip') {
        if (!call)
            throw new Error('Missing tool call');
        return { messages: toolMessages(call) };
    }
    if (id === 'structured.schema')
        return { messages: textMessages('Return a JSON object with status ok and count 3.'), response_format: FORMAT };
    if (id.startsWith('quality.')) {
        if (!fixture)
            throw new Error('Missing quality fixture');
        return { messages: textMessages(fixture.prompt), max_tokens: fixture.maxCompletionTokens };
    }
    if (id.startsWith('performance.'))
        return { messages: textMessages(PERF_PROMPT), stream: true, stream_options: { include_usage: true } };
    return {
        messages: textMessages('Reply with exactly: LAUNCH_OK'),
        ...(id === 'stream.basic' ? { stream: true, stream_options: { include_usage: true } } : {})
    };
}
export const normalize = (s: string) => s.replace(/\r\n/g, '\n').trim();
export function matches(text: string, f: Fixture): boolean {
    if (f.matcher === 'exact')
        return normalize(text) === f.expected;
    try {
        return canonical(JSON.parse(text)) === canonical(f.expected);
    }
    catch {
        return false;
    }
}
export function validateTool(r: Completion): boolean {
    if (r.finishReason !== 'tool_calls' || r.tools.length !== 1)
        return false;
    const t = r.tools[0];
    try {
        return /^[A-Za-z0-9_-]{1,128}$/.test(t.id) && t.function.name === 'get_weather' && canonical(JSON.parse(t.function.arguments)) === canonical({ city: 'Paris' });
    }
    catch {
        return false;
    }
}
export function score(id: string, r: Completion, f?: Fixture) {
    const checks: {
        id: string;
        passed: boolean;
        detail: string;
    }[] = [];
    const add = (id: string, passed: boolean, detail: string) => checks.push({ id, passed, detail });
    if (id === 'tools.call') {
        add('tool_contract', validateTool(r), 'Exact function, city, call ID and terminal reason');
        return checks;
    }
    add('terminal', r.finishReason === 'stop', 'Complete stop reason required');
    add('text', !!r.text.trim(), 'Nonempty visible assistant text');
    if (id === 'tools.roundtrip')
        add('tool_roundtrip', normalize(r.text) === '17 C', 'Local tool result linked to original call ID');
    if (id === 'structured.schema') {
        let valid = false, count = false;
        try {
            const v = JSON.parse(r.text);
            valid = v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 2 && v.status === 'ok' && Number.isInteger(v.count);
            count = valid && v.count === 3;
        }
        catch { /* invalid JSON */ }
        add('schema', valid, 'Strict JSON, required fields and types; no extra keys');
        add('count', count, 'Expected count 3');
    }
    if (f)
        add('quality', matches(r.text, f), `Expected hash ${hash(f.expected)}; output hash ${hash(normalize(r.text))}`);
    if (id === 'chat.basic' || id === 'stream.basic')
        add('literal_diagnostic', normalize(r.text) === 'LAUNCH_OK', 'Diagnostic only; excluded from compatibility verdict');
    return checks;
}
export const passed = (checks: ReturnType<typeof score>) => checks.filter(x => x.id !== 'literal_diagnostic').every(x => x.passed);
