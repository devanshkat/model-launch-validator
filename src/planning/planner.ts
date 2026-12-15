import { hash, mandatory, type Config } from '../config.js';
import { eligible, support, textModel, type Support } from '../discovery/catalog.js';
import { Money, sumMoney } from '../metrics/cost.js';
import { FIXTURE_VERSION, PERF_PROMPT, probe } from '../checks/registry.js';
import type { Dataset, Discovery, Endpoint, Fixture, Obj, Phase, Target } from '../types.js';
export interface Item {
    checkId: string;
    phase: Phase;
    sampleIndex: number | null;
    fixture?: Fixture;
    skip: string | null;
    blocking: boolean;
    estimatedCostUsd: string | null;
}
export interface TargetPlan {
    target: Target;
    endpoints: Endpoint[];
    temperature: number | null;
    // Omitted in legacy plans: max_tokens. Explicit for the alternative wire parameter.
    completionCapParameter?: 'max_completion_tokens';
    tools: Support;
    structured: Support;
    forced: boolean;
    items: Item[];
    estimate: string;
    warnings: string[];
}
export interface Plan {
    schemaVersion: 1;
    fixtureVersion: string;
    datasetHash: string;
    dataset: Dataset;
    configHash: string;
    benchmarkPrompt: string;
    targets: TargetPlan[];
    maxRequests: number;
    estimatedCostUsd: string;
    review: string[];
}
export function estimate(es: Pick<Endpoint, 'pricing' | 'pricingOverrides'>[], prompt: number, completion: number): Money {
    let p = Money.from(0), c = Money.from(0), flat = Money.from(0), cache = Money.from(0);
    for (const e of es) {
        const upper = new Map(Object.entries(e.pricing));
        for (const tier of e.pricingOverrides ?? []) {
            for (const [key, value] of Object.entries(tier)) {
                if (key === 'min_prompt_tokens' || key === 'utc_start' || key === 'utc_end' || key === 'utc_days')
                    continue;
                if (typeof value !== 'string')
                    throw new Error(`Invalid override price ${key}`);
                const previous = upper.get(key);
                if (previous === undefined || Money.from(value).compare(Money.from(previous)) > 0)
                    upper.set(key, value);
            }
        }
        for (const [k, v] of upper) {
            const m = Money.from(v);
            if (m.compare(Money.from(0)) === 0)
                continue;
            if (k === 'prompt') {
                if (m.compare(p) > 0)
                    p = m;
            }
            else if (k === 'completion') {
                if (m.compare(c) > 0)
                    c = m;
            }
            else if (k === 'request') {
                if (m.compare(flat) > 0)
                    flat = m;
            }
            else if (k === 'input_cache_read' || k === 'input_cache_write' || k === 'cache_read' || k === 'cache_write') { // Charge conservative sum of each cache fee on top of prompt for every input token.
                cache = cache.add(m);
            }
            else
                throw new Error(`Cannot bound nonzero ${k} fee; choose a different target`);
        }
    }
    return p.add(cache).times(prompt).add(c.times(completion)).add(flat);
}
export function bodyFor(c: Config, t: TargetPlan, i: Item, call?: Parameters<typeof probe>[2]): Obj {
    const fixtureBody = probe(i.checkId, i.fixture, call, t.forced);
    // The fixture may specify a smaller cap; emit exactly one wire parameter.
    const { max_tokens, ...fields } = fixtureBody;
    return {
        model: t.target.modelId,
        [capParameter(t)]: max_tokens ?? c.maxCompletionTokens,
        stream: false,
        ...(t.temperature === null ? {} : { temperature: t.temperature }),
        provider: { require_parameters: true, ...(t.target.providerTag ? { only: [t.target.providerTag], allow_fallbacks: false } : {}) },
        ...fields
    };
}
export const capParameter = (t: TargetPlan) => t.completionCapParameter ?? 'max_tokens';
export const promptBound = (body: Obj) => Buffer.byteLength(JSON.stringify({ messages: body.messages, tools: body.tools, response_format: body.response_format, tool_choice: body.tool_choice }), 'utf8') + 128;
export function makePlan(c: Config, d: Discovery, ds: Dataset): Plan {
    if (d.model.id !== c.model || !textModel(d.model))
        throw new Error('Exact text modality not established');
    const review: string[] = mandatory.filter(x => !c.checks.includes(x)).map(x => `Mandatory ${x} disabled`);
    if (c.repetitions < c.thresholds.minPerformanceSamples)
        review.push('Insufficient planned performance samples');
    const targets: TargetPlan[] = [];
    for (const tag of c.providers.length ? c.providers : [null]) {
        const endpoints = eligible(d, tag);
        if (!d.model.context_length)
            throw new Error('Unknown model context length');
        const legacyCap = support(endpoints, 'max_tokens') === 'yes';
        if (!legacyCap && support(endpoints, 'max_completion_tokens') !== 'yes')
            throw new Error('Cannot verify completion cap support for all eligible endpoints');
        for (const e of endpoints) {
            if (e.max_completion_tokens !== null && c.maxCompletionTokens > e.max_completion_tokens)
                throw new Error('Completion cap exceeds endpoint limit');
            if (e.max_prompt_tokens !== null && c.maxEstimatedPromptTokens > e.max_prompt_tokens)
                throw new Error('Prompt estimate exceeds endpoint limit');
            if (c.maxEstimatedPromptTokens + c.maxCompletionTokens > (e.context_length ?? d.model.context_length))
                throw new Error('Context limit insufficient');
        }
        if (d.model.max_completion_tokens !== null && c.maxCompletionTokens > d.model.max_completion_tokens)
            throw new Error('Model completion cap insufficient');
        const t: TargetPlan = {
            target: { modelId: c.model, providerTag: tag, mode: tag ? 'pinned' : 'gateway' },
            endpoints,
            ...(!legacyCap ? { completionCapParameter: 'max_completion_tokens' as const } : {}),
            temperature: support(endpoints, 'temperature') === 'yes' ? c.temperature : null,
            tools: support(endpoints, 'tools'),
            structured: support(endpoints, 'structured_outputs'),
            forced: support(endpoints, 'tool_choice') === 'yes',
            items: [],
            estimate: '0',
            warnings: []
        };
        const costSources = d.model.pricingOverrides?.length ? [...endpoints, d.model] : endpoints;
        if (costSources.some(e => e.pricingOverrides?.length))
            t.warnings.push('Conditional pricing overrides present: budget uses maximum advertised rate for each fee across all tiers, including catalog tiers if present; not a billing quote');
        if (t.temperature === null)
            t.warnings.push('Temperature omitted: support not established');
        if (tag === null)
            t.warnings.push('Gateway routing may change between probes');
        if (endpoints.some(e => !e.tag || !e.provider_name || !e.context_length || !e.max_completion_tokens))
            t.warnings.push('Some optional endpoint metadata unknown');
        const add = (id: string, phase: Phase, enabled: boolean, cap?: 'tools' | 'structured', sampleIndex: number | null = null, fixture?: Fixture) => {
            const required = cap ? c.requiredCapabilities.includes(cap) : false;
            const s = cap ? t[cap] : 'yes';
            let skip: string | null = null, blocking = false;
            if (cap && s === 'no' && required) {
                skip = 'required_unsupported';
                blocking = true;
            }
            else if (cap && s === 'unknown')
                skip = 'unknown_capability';
            else if (cap && s === 'no')
                skip = 'not_advertised';
            else if (!enabled && !required && !(cap && s === 'yes'))
                skip = 'disabled';
            const item: Item = {
                checkId: id,
                phase,
                sampleIndex,
                skip,
                blocking,
                estimatedCostUsd: null,
                ...(fixture ? { fixture } : {})
            };
            if (!skip && phase !== 'metadata') {
                const call = id === 'tools.roundtrip' ? { id: 'x'.repeat(128), type: 'function' as const, function: { name: 'get_weather', arguments: '{"city":"Paris"}' } } : undefined;
                const b = bodyFor(c, t, item, call);
                if (promptBound(b) > c.maxEstimatedPromptTokens)
                    throw new Error(`Prompt bound exceeded for ${id}; increase maxEstimatedPromptTokens`);
                item.estimatedCostUsd = estimate(costSources, c.maxEstimatedPromptTokens, Number(b[capParameter(t)])).toString();
            }
            t.items.push(item);
        };
        add('metadata', 'metadata', c.checks.includes('metadata'));
        add('chat.basic', 'compatibility', c.checks.includes('chat'));
        add('stream.basic', 'compatibility', c.checks.includes('stream'));
        add('tools.call', 'compatibility', c.checks.includes('tools'), 'tools');
        add('tools.roundtrip', 'compatibility', c.checks.includes('tools'), 'tools');
        add('structured.schema', 'compatibility', c.checks.includes('structured'), 'structured');
        for (const f of ds.cases)
            add('quality.' + f.id, 'quality', c.checks.includes('quality'), undefined, null, f);
        for (let j = 0; j < c.warmups; j++)
            add('performance.warmup', 'warmup', c.checks.includes('performance'), undefined, j);
        for (let j = 0; j < c.repetitions; j++)
            add('performance.sample', 'performance', c.checks.includes('performance'), undefined, j);
        t.estimate = sumMoney(t.items.flatMap(i => i.estimatedCostUsd === null ? [] : [i.estimatedCostUsd])).toString();
        targets.push(t);
    }
    const maxRequests = targets.reduce((n, t) => n + t.items.filter(i => i.estimatedCostUsd !== null).length, 0);
    const cost = sumMoney(targets.map(t => t.estimate));
    if (maxRequests > c.maxRequests)
        throw new Error(`Plan needs ${maxRequests} requests, above maxRequests ${c.maxRequests}`);
    if (cost.compare(Money.from(c.maxEstimatedCostUsd)) > 0)
        throw new Error(`Estimated cost ${cost.toString()} exceeds configured budget`);
    return {
        schemaVersion: 1,
        fixtureVersion: FIXTURE_VERSION,
        datasetHash: hash(ds),
        dataset: ds,
        configHash: hash(c),
        benchmarkPrompt: PERF_PROMPT,
        targets,
        maxRequests,
        estimatedCostUsd: cost.toString(),
        review
    };
}
