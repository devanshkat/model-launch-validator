import { obj, arr, int, str, nullableString, emptyUsage, type Clock, type ToolCall } from '../types.js';
import { ApiError } from './errors.js';
import { detectError, usage } from './schemas.js';
export const MAX_BODY = 2 * 1024 * 1024, MAX_EVENT = 256 * 1024;
export async function* readChunks(body: ReadableStream<Uint8Array> | null, signal?: AbortSignal, max = MAX_BODY): AsyncGenerator<Uint8Array> {
    if (!body)
        throw new ApiError('malformed', 'Missing body');
    const reader = body.getReader();
    let size = 0, finished = false;
    const abort = () => {
        void reader.cancel().catch(() => { });
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
        for (;;) {
            signal?.throwIfAborted();
            const { done, value } = await reader.read();
            signal?.throwIfAborted();
            if (done) {
                finished = true;
                break;
            }
            size += value.byteLength;
            if (size > max)
                throw new ApiError('size_limit', 'Response body too large');
            yield value;
        }
    }
    finally {
        signal?.removeEventListener('abort', abort);
        if (!finished)
            void reader.cancel().catch(() => { });
        reader.releaseLock();
    }
}
export async function readJsonBody(body: ReadableStream<Uint8Array> | null, signal?: AbortSignal): Promise<unknown> {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let s = '';
    for await (const c of readChunks(body, signal))
        s += decoder.decode(c, { stream: true });
    s += decoder.decode();
    try {
        return JSON.parse(s);
    }
    catch {
        throw new ApiError('malformed_json', 'Invalid JSON body');
    }
}
export async function* events(body: ReadableStream<Uint8Array> | null, signal?: AbortSignal): AsyncGenerator<string> {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffer = '', data: string[] = [], size = 0;
    for await (const chunk of readChunks(body, signal)) {
        buffer += decoder.decode(chunk, { stream: true });
        let i: number;
        while ((i = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, i).replace(/\r$/, '');
            buffer = buffer.slice(i + 1);
            if (!line) {
                if (data.length)
                    yield data.join('\n');
                data = [];
                size = 0;
            }
            else if (line === 'data' || line.startsWith('data:')) {
                const v = line === 'data' ? '' : line.slice(5).replace(/^ /, '');
                size += Buffer.byteLength(v) + 1;
                if (size > MAX_EVENT)
                    throw new ApiError('size_limit', 'SSE event too large');
                data.push(v);
            }
        }
        if (Buffer.byteLength(buffer) > MAX_EVENT)
            throw new ApiError('size_limit', 'SSE line too large');
    }
    buffer += decoder.decode();
    if (buffer.trim() || data.length)
        throw new ApiError('truncated', 'Unterminated SSE event');
}
export async function stream(body: ReadableStream<Uint8Array> | null, clock: Clock, start: number, signal?: AbortSignal) {
    let generationId: string | null = null, actualModel: string | null = null, actualProvider: string | null = null, finishReason: string | null = null, text = '', ttftMs: number | null = null, lastTextMs: number | null = null, done = false, u = emptyUsage();
    const tools = new Map<number, ToolCall>();
    try {
        for await (const e of events(body, signal)) {
            if (e === '[DONE]') {
                done = true;
                break;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(e);
            }
            catch {
                throw new ApiError('malformed_sse', 'Invalid SSE JSON');
            }
            const o = obj(parsed);
            detectError(o);
            const id = nullableString(o.id), model = nullableString(o.model), provider = nullableString(o.provider);
            if ((generationId && id && id !== generationId) || (actualModel && model && model !== actualModel) || (actualProvider && provider && provider !== actualProvider))
                throw new ApiError('malformed_sse', 'Inconsistent stream identity');
            generationId ??= id;
            actualModel ??= model;
            actualProvider ??= provider;
            if (o.usage != null)
                u = usage(o.usage);
            for (const raw of arr(o.choices ?? [])) {
                const c = obj(raw);
                detectError(c);
                if (c.index !== undefined && c.index !== 0)
                    throw new Error('Unexpected choice index');
                if (c.finish_reason != null) {
                    finishReason = str(c.finish_reason);
                    if (finishReason === 'error')
                        throw new ApiError('midstream_error', 'Error finish reason');
                }
                const d = obj(c.delta ?? {});
                if (d.content != null) {
                    if (typeof d.content !== 'string')
                        throw new Error('Invalid text delta');
                    text += d.content;
                    if (d.content.trim()) {
                        ttftMs ??= clock.now() - start;
                        lastTextMs = clock.now() - start;
                    }
                    else if (d.content.length && ttftMs !== null)
                        lastTextMs = clock.now() - start;
                }
                for (const rawTool of arr(d.tool_calls ?? [])) {
                    const t = obj(rawTool), i = int(t.index);
                    if (i > 100)
                        throw new Error('Tool index limit');
                    const call = tools.get(i) ?? { id: '', type: 'function' as const, function: { name: '', arguments: '' } };
                    const f = obj(t.function ?? {});
                    if (t.id != null)
                        call.id += str(t.id);
                    if (t.type != null && t.type !== 'function')
                        throw new Error('Invalid tool type');
                    if (f.name != null)
                        call.function.name += str(f.name);
                    if (f.arguments != null) {
                        if (typeof f.arguments !== 'string')
                            throw new Error('Invalid arguments delta');
                        call.function.arguments += f.arguments;
                    }
                    tools.set(i, call);
                }
            }
        }
        if (!done || !finishReason || !generationId || !actualModel)
            throw new ApiError('truncated', 'Missing stream terminal evidence');
        return {
            generationId,
            actualModel,
            actualProvider,
            finishReason,
            text,
            tools: [...tools.entries()].sort(([a], [b]) => a - b).map(([, v]) => v),
            ttftMs,
            lastTextMs,
            ...u
        };
    }
    catch (e) {
        const error = e instanceof ApiError ? e : new ApiError('malformed_sse', 'Invalid stream event');
        throw new ApiError(error.code === 'response_error' ? 'midstream_error' : error.code, error.message, 200, null, {
            generationId,
            actualModel,
            actualProvider,
            finishReason,
            ttftMs,
            lastTextMs,
            ...u
        });
    }
}
