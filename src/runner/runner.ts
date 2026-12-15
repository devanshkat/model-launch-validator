import type { Client } from '../api/client.js';
import { ApiError, fatalCodes } from '../api/errors.js';
import type { Config } from '../config.js';
import { score, passed } from '../checks/registry.js';
import { Money } from '../metrics/cost.js';
import { Budget } from '../planning/budget.js';
import { bodyFor, promptBound, type Item, type Plan, type TargetPlan } from '../planning/planner.js';
import { createStore, readRun, type Manifest } from '../storage/run-store.js';
import { redact, sanitize } from '../storage/redact.js';
import { emptyUsage, type Attempt, type Discovery, type ToolCall } from '../types.js';
import { Scheduler, pool } from './scheduler.js';
export const attemptId = (targetIndex: number, i: Item) => `${targetIndex + 1}:${i.checkId}:${i.sampleIndex ?? 0}`;
export function emptyAttempt(t: TargetPlan, i: Item, index: number): Attempt {
    return {
        schemaVersion: 1,
        attemptId: attemptId(index, i),
        target: t.target,
        checkId: i.checkId,
        phase: i.phase,
        sampleIndex: i.sampleIndex,
        status: 'SKIP',
        reasonCode: null,
        message: null,
        startedAt: null,
        completedAt: null,
        dispatched: false,
        httpStatus: null,
        generationId: null,
        actualModel: null,
        actualProvider: null,
        attribution: 'not_applicable',
        finishReason: null,
        elapsedMs: null,
        ttftMs: null,
        lastTextMs: null,
        ...emptyUsage(),
        costSource: 'not_applicable',
        estimatedCostUsd: i.estimatedCostUsd,
        assertions: []
    };
}
export async function run(c: Config, d: Discovery, p: Plan, client: Client, mode: Manifest['mode'], signal: AbortSignal, progress: (s: string) => void = () => { }) {
    const store = createStore(c.outDir, c, d, p, mode);
    const budget = new Budget(Money.from(c.maxEstimatedCostUsd), c.maxRequests);
    const scheduler = new Scheduler(client.clock, c.requestsPerMinute);
    let stopped: string | null = null;
    const save = (a: Attempt) => {
        store.append(sanitize(a));
        progress(`${a.target.providerTag ?? 'gateway'} ${a.checkId} ${a.sampleIndex ?? ''}: ${a.status}`);
    };
    try {
        for (const [index, t] of p.targets.entries()) {
            let call: ToolCall | undefined;
            const execute = async (i: Item) => {
                const a = emptyAttempt(t, i, index);
                if (i.skip) {
                    a.reasonCode = i.skip;
                    if (i.blocking)
                        a.status = 'FAIL';
                    save(a);
                    return;
                }
                if (signal.aborted || stopped) {
                    a.reasonCode = signal.aborted ? 'interrupted' : stopped;
                    save(a);
                    return;
                }
                if (i.phase === 'metadata') {
                    a.status = 'PASS';
                    a.assertions = [{ id: 'catalog', passed: true, detail: 'Exact text model, endpoint mapping, context and price metadata validated during plan' }];
                    save(a);
                    return;
                }
                if (i.checkId === 'tools.roundtrip' && !call) {
                    a.reasonCode = 'dependency_failed';
                    save(a);
                    return;
                }
                const b = bodyFor(c, t, i, call);
                if (promptBound(b) > c.maxEstimatedPromptTokens) {
                    a.reasonCode = 'budget';
                    stopped = 'budget';
                    save(a);
                    return;
                }
                if (!await scheduler.start(signal, () => !stopped)) {
                    a.reasonCode = signal.aborted ? 'interrupted' : stopped ?? 'stopped';
                    save(a);
                    return;
                }
                if (signal.aborted || stopped) {
                    a.reasonCode = signal.aborted ? 'interrupted' : stopped;
                    save(a);
                    return;
                }
                if (!budget.reserve(a.attemptId, i.estimatedCostUsd!)) {
                    stopped = 'budget';
                    a.reasonCode = 'budget';
                    save(a);
                    return;
                }
                a.startedAt = new Date().toISOString();
                a.dispatched = true;
                a.costSource = 'unknown';
                try {
                    const r = await client.complete(b, signal);
                    const { text, tools, warning, ...evidence } = r;
                    Object.assign(a, evidence);
                    a.message = warning;
                    a.attribution = t.target.mode === 'gateway' ? 'gateway' : !r.actualProvider ? 'unverified' : t.endpoints.some(e => e.provider_name === r.actualProvider || e.tag === r.actualProvider) ? 'verified' : 'mismatch';
                    a.assertions = score(i.checkId, r, i.fixture);
                    const modelOK = r.actualModel === t.target.modelId;
                    const ok = passed(a.assertions) && modelOK && a.attribution !== 'mismatch';
                    a.status = ok ? 'PASS' : 'FAIL';
                    a.reasonCode = ok ? null : !modelOK || a.attribution === 'mismatch' ? 'mismatched_target' : 'assertion_failed';
                    if (i.checkId === 'tools.call' && ok)
                        call = tools[0];
                    if (c.storeResponseText)
                        a.responseText = Buffer.from(redact(text)).subarray(0, 8190).toString('utf8');
                }
                catch (e) {
                    const err = e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected inference failure');
                    const { text: unusedText, tools: unusedTools, warning, ...partial } = err.partial;
                    void unusedText;
                    void unusedTools;
                    Object.assign(a, partial);
                    a.status = 'ERROR';
                    a.reasonCode = err.code;
                    a.message = warning ? `${err.message}; ${warning}` : err.message;
                    a.httpStatus = err.status;
                    if (fatalCodes.has(err.code))
                        stopped = 'environment';
                    if (err.code === 'rate_limit') {
                        const wait = err.retryAfterMs ?? 1000;
                        if (wait > 30000)
                            stopped = 'rate_limit';
                        else
                            scheduler.defer(wait);
                    }
                }
                finally {
                    a.completedAt = new Date().toISOString();
                    budget.settle(a.attemptId, a.costUsd);
                    if (budget.exceeded())
                        stopped = 'budget';
                    save(a);
                }
            };
            for (const phase of ['metadata', 'compatibility', 'quality', 'warmup', 'performance'] as const) {
                const items = t.items.filter(i => i.phase === phase);
                await pool(items, phase === 'quality' || phase === 'performance' ? c.concurrency : 1, execute);
            }
        }
        store.finish(signal.aborted ? 'interrupted' : stopped ? 'incomplete' : 'completed');
    }
    catch (e) {
        store.finish(signal.aborted ? 'interrupted' : 'incomplete');
        throw e;
    }
    return readRun(store.dir);
}
