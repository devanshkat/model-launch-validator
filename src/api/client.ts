import { obj, nullableString, optionalInt, systemClock, type Clock, type Completion, type Obj, type Transport } from '../types.js';
import { Money } from '../metrics/cost.js';
import { ApiError, httpError } from './errors.js';
import { readJsonBody, stream } from './sse.js';
import { normal } from './schemas.js';
const BASE = 'https://openrouter.ai/api/v1';
export class Client {
    constructor(private readonly transport: Transport = fetch, readonly clock: Clock = systemClock, private readonly key?: string, private readonly timeout = 45000) { }
    private async request<T>(path: string, body: Obj | null, signal: AbortSignal | undefined, consume: (r: Response, s: AbortSignal) => Promise<T>): Promise<T> {
        const timeout = AbortSignal.timeout(this.timeout), s = signal ? AbortSignal.any([signal, timeout]) : timeout;
        try {
            s.throwIfAborted();
            const r = await this.transport(BASE + path, {
                method: body ? 'POST' : 'GET',
                headers: { ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
                body: body ? JSON.stringify(body) : undefined,
                signal: s,
                redirect: 'error'
            });
            if (!r.ok) {
                void r.body?.cancel().catch(() => { });
                throw httpError(r);
            }
            return await consume(r, s);
        }
        catch (e) {
            if (signal?.aborted)
                throw new ApiError('cancelled', 'Run interrupted', null, null, e instanceof ApiError ? e.partial : {});
            if (timeout.aborted)
                throw new ApiError('timeout', 'Request/body timed out', null, null, e instanceof ApiError ? e.partial : {});
            if (e instanceof ApiError)
                throw e;
            if (e instanceof TypeError)
                throw new ApiError('network', 'Network request failed');
            throw new ApiError('malformed', 'Invalid API response');
        }
    }
    async get(path: string, signal?: AbortSignal, generation = false): Promise<unknown> {
        if (!/^\/(models(?:\?|\/|$)|generation\?)/.test(path))
            throw new Error('Unsupported GET path');
        for (let i = 0;; i++) {
            try {
                return await this.request(path, null, signal, (r, s) => readJsonBody(r.body, s));
            }
            catch (e) {
                if (!(e instanceof ApiError) || i >= 2 || !(['network', 'server', 'rate_limit', 'timeout'].includes(e.code) || (generation && e.code === 'not_found')))
                    throw e;
                const wait = e.retryAfterMs ?? [500, 1500][i];
                if (wait > 30000)
                    throw e;
                await this.clock.sleep(wait, signal);
            }
        }
    }
    async complete(body: Obj, signal?: AbortSignal): Promise<Completion> {
        const start = this.clock.now();
        let result: Completion;
        try {
            result = await this.request('/chat/completions', body, signal, async (r, s) => {
                const data = body.stream ? await stream(r.body, this.clock, start, s) : { ...normal(await readJsonBody(r.body, s)), ttftMs: null, lastTextMs: null };
                return { ...data, elapsedMs: this.clock.now() - start, httpStatus: r.status, warning: null };
            });
        }
        catch (e) {
            if (e instanceof ApiError) {
                // Freeze measurement before any billing lookup; never retry POST or turn a failed stream into success.
                const partial: Partial<Completion> = { ...e.partial, elapsedMs: this.clock.now() - start };
                if (partial.generationId && !signal?.aborted && e.code !== 'cancelled')
                    await this.reconcile(partial, signal);
                throw new ApiError(e.code, e.message, e.status, e.retryAfterMs, partial);
            }
            throw e;
        }
        await this.reconcile(result, signal);
        return result;
    }
    private async reconcile(result: Partial<Completion>, signal?: AbortSignal): Promise<void> {
        if (!result.generationId || (result.costUsd != null && result.promptTokens != null && result.completionTokens != null && result.totalTokens != null && result.actualProvider != null))
            return;
        try {
            const g = obj(obj(await this.get('/generation?id=' + encodeURIComponent(result.generationId), signal, true)).data);
            if (g.id != null && g.id !== result.generationId)
                throw new Error('Generation ID mismatch');
            if (g.model != null && result.actualModel != null && g.model !== result.actualModel)
                throw new Error('Generation model mismatch');
            const cost = g.total_cost == null ? null : Money.from(String(g.total_cost)).toString();
            // Validate a staged merge first. Invalid metadata cannot partially overwrite usage evidence.
            const promptTokens = result.promptTokens ?? optionalInt(g.tokens_prompt);
            const completionTokens = result.completionTokens ?? optionalInt(g.tokens_completion);
            const totalTokens = result.totalTokens ?? (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null);
            if (promptTokens !== null && completionTokens !== null && totalTokens !== null && promptTokens + completionTokens !== totalTokens)
                throw new Error('Inconsistent reconciled token usage');
            if (result.cachedTokens != null && promptTokens !== null && result.cachedTokens > promptTokens)
                throw new Error('Invalid reconciled cached usage');
            const actualProvider = result.actualProvider ?? nullableString(g.provider_name);
            const actualModel = result.actualModel ?? nullableString(g.model);
            if (result.costUsd != null && cost !== null && Money.from(result.costUsd).compare(Money.from(cost)) !== 0)
                result.warning = 'Usage/generation cost discrepancy; usage retained';
            if (result.costUsd == null && cost !== null) {
                result.costUsd = cost;
                result.costSource = 'generation';
            }
            Object.assign(result, {
                promptTokens,
                completionTokens,
                totalTokens,
                actualProvider,
                actualModel
            });
        }
        catch {
            result.warning = 'Generation reconciliation unavailable';
        }
    }
}
