import { obj, arr, str, optionalInt, nullableString, emptyUsage, type Usage, type ToolCall } from '../types.js';
import { Money } from '../metrics/cost.js';
import { ApiError } from './errors.js';
export function usage(v: unknown): Usage {
    if (v == null)
        return emptyUsage();
    const o = obj(v);
    const p = optionalInt(o.prompt_tokens), c = optionalInt(o.completion_tokens), t = optionalInt(o.total_tokens);
    if (p !== null && c !== null && t !== null && p + c !== t)
        throw new Error('Inconsistent token usage');
    const cached = optionalInt(obj(o.prompt_tokens_details ?? {}).cached_tokens);
    if (cached !== null && p !== null && cached > p)
        throw new Error('Invalid cached usage');
    let cost: string | null = null;
    if (o.cost != null) {
        if (typeof o.cost !== 'number' && typeof o.cost !== 'string')
            throw new Error('Invalid cost');
        cost = Money.from(o.cost).toString();
    }
    return {
        promptTokens: p,
        completionTokens: c,
        totalTokens: t,
        cachedTokens: cached,
        costUsd: cost,
        costSource: cost === null ? 'unknown' : 'usage'
    };
}
export function toolCalls(v: unknown): ToolCall[] {
    if (v == null)
        return [];
    return arr(v).map(x => {
        const o = obj(x), f = obj(o.function);
        if (o.type !== 'function')
            throw new Error('Invalid tool type');
        return { id: str(o.id), type: 'function', function: { name: str(f.name), arguments: str(f.arguments) } };
    });
}
export function detectError(o: Record<string, unknown>): void {
    if (o.error != null)
        throw new ApiError('response_error', 'API error in response body');
}
export function normal(v: unknown) {
    const o = obj(v);
    detectError(o);
    const choices = arr(o.choices);
    if (choices.length !== 1)
        throw new Error('Expected one choice');
    const c = obj(choices[0]);
    detectError(c);
    const m = obj(c.message);
    if (m.role !== 'assistant')
        throw new Error('Expected assistant role');
    const reason = str(c.finish_reason);
    if (reason === 'error')
        throw new ApiError('response_error', 'Error finish reason');
    if (m.content != null && typeof m.content !== 'string')
        throw new Error('Invalid assistant content');
    return {
        generationId: str(o.id),
        actualModel: str(o.model),
        actualProvider: nullableString(o.provider),
        finishReason: reason,
        text: (m.content ?? '') as string,
        tools: toolCalls(m.tool_calls),
        ...usage(o.usage)
    };
}
