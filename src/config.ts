import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { obj, str, arr, int, version, type Capability, type Check, type Dataset, type Json } from './types.js';
export const checks: Check[] = ['metadata', 'chat', 'stream', 'tools', 'structured', 'quality', 'performance'];
export const mandatory: Check[] = ['metadata', 'chat', 'stream', 'quality', 'performance'];
export const defaults = {
    schemaVersion: 1 as const,
    model: 'openai/gpt-4o-mini',
    providers: [] as string[],
    requiredCapabilities: [] as Capability[],
    checks: [...checks],
    repetitions: 10,
    warmups: 1,
    concurrency: 1,
    requestsPerMinute: 20,
    timeoutMs: 45000,
    maxCompletionTokens: 256,
    maxEstimatedPromptTokens: 1024,
    maxRequests: 100,
    maxEstimatedCostUsd: 1,
    temperature: 0,
    dataset: 'datasets/text-quality.v1.json',
    thresholds: {
        minPerformanceSuccessRate: .95,
        minQualityPassRate: .8,
        maxP95TtftMs: 3000,
        maxP95LatencyMs: 15000,
        minPerformanceSamples: 10,
        maxP95RegressionFraction: .25,
        maxMeanCostRegressionFraction: .25,
        maxQualityDropFraction: .10
    },
    outDir: 'runs',
    storeResponseText: false
};
export type Config = typeof defaults;
function keys(o: Record<string, unknown>, allowed: object) {
    for (const k of Object.keys(o))
        if (!Object.hasOwn(allowed, k))
            throw new Error(`Unknown configuration key: ${k}`);
}
function number(v: unknown, k: string, min: number, max: number, integer = false): number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v)))
        throw new Error(`Invalid ${k}: expected ${min}..${max}`);
    return v;
}
export function modelParts(id: string): [
    string,
    string
] {
    const parts = id.split('/');
    if (parts.length !== 2 || parts.some(p => !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(p) || p === '.' || p === '..') || /^openrouter\/(auto|free|bodybuilder)(:|$)/i.test(id) || /:(auto|latest)$/i.test(id))
        throw new Error('Expected exact stable author/model ID');
    return [parts[0], parts[1]];
}
export function parseConfig(raw: unknown, overrides: {
    model?: string;
    provider?: string;
} = {}): Config {
    const o = obj(raw, 'config');
    keys(o, defaults);
    const t = obj(o.thresholds ?? {}, 'thresholds');
    keys(t, defaults.thresholds);
    const c = { ...defaults, ...o, thresholds: { ...defaults.thresholds, ...t } } as Config;
    version(c);
    if (overrides.model !== undefined)
        c.model = overrides.model;
    if (overrides.provider !== undefined)
        c.providers = [overrides.provider];
    modelParts(str(c.model));
    const unique = (v: unknown, label: string, allowed?: string[]) => {
        const a = arr(v, label).map(x => str(x, label));
        if (new Set(a).size !== a.length || a.some(x => allowed && !allowed.includes(x)))
            throw new Error(`Invalid or duplicate ${label}`);
        return a;
    };
    c.providers = unique(c.providers, 'providers');
    if (c.providers.some(p => !/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(p) || p.split('/').some(x => x === '..' || x === '.' || !x)))
        throw new Error('Invalid provider tag');
    c.checks = unique(c.checks, 'checks', checks) as Check[];
    c.requiredCapabilities = unique(c.requiredCapabilities, 'requiredCapabilities', ['tools', 'structured']) as Capability[];
    for (const [k, min, max] of [
        ['repetitions', 1, 100],
        ['warmups', 0, 5],
        ['concurrency', 1, 4],
        ['requestsPerMinute', 1, 60],
        ['timeoutMs', 1, 300000],
        ['maxCompletionTokens', 1, 1024],
        ['maxEstimatedPromptTokens', 1, 8192],
        ['maxRequests', 1, 500]
    ] as const)
        number(c[k], k, min, max, true);
    number(c.maxEstimatedCostUsd, 'maxEstimatedCostUsd', Number.MIN_VALUE, Number.MAX_VALUE);
    number(c.temperature, 'temperature', 0, 2);
    for (const [k, v] of Object.entries(c.thresholds)) {
        if (k === 'minPerformanceSamples')
            number(v, k, 1, 100, true);
        else if (k.startsWith('maxP95') && k.endsWith('Ms'))
            number(v, k, Number.MIN_VALUE, Number.MAX_VALUE);
        else if (k.includes('Rate') || k === 'maxQualityDropFraction')
            number(v, k, 0, 1);
        else
            number(v, k, 0, Number.MAX_VALUE);
    }
    str(c.dataset, 'dataset');
    str(c.outDir, 'outDir');
    if (typeof c.storeResponseText !== 'boolean')
        throw new Error('Invalid storeResponseText');
    return c;
}
export function canonical(v: unknown): string {
    if (Array.isArray(v))
        return '[' + v.map(canonical).join(',') + ']';
    if (v !== null && typeof v === 'object')
        return '{' + Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => JSON.stringify(k) + ':' + canonical(x)).join(',') + '}';
    return JSON.stringify(v);
}
export const hash = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');
export const readJson = (p: string): unknown => JSON.parse(readFileSync(p, 'utf8'));
export function parseDataset(raw: unknown, cap: number): Dataset {
    const o = obj(raw);
    keys(o, { version: 0, description: 0, cases: 0 });
    const cases = arr(o.cases).map(v => {
        const f = obj(v);
        keys(f, {
            id: 0,
            category: 0,
            prompt: 0,
            matcher: 0,
            expected: 0,
            maxCompletionTokens: 0
        });
        const matcher = str(f.matcher);
        if (matcher !== 'exact' && matcher !== 'json')
            throw new Error('Unknown matcher');
        if (!Object.hasOwn(f, 'expected') || (matcher === 'exact' && typeof f.expected !== 'string'))
            throw new Error('Invalid expected value');
        const maxCompletionTokens = int(f.maxCompletionTokens, 'fixture cap', 1);
        if (maxCompletionTokens > cap)
            throw new Error('Fixture exceeds configured completion cap');
        return {
            id: str(f.id),
            category: str(f.category),
            prompt: str(f.prompt),
            matcher: matcher as 'exact' | 'json',
            expected: f.expected as Json,
            maxCompletionTokens
        };
    });
    if (!cases.length || cases.length > 100 || new Set(cases.map(x => x.id)).size !== cases.length || cases.some(x => !/^[A-Za-z0-9_-]+$/.test(x.id)))
        throw new Error('Invalid dataset case IDs/count');
    return { version: str(o.version), description: str(o.description), cases };
}
export const loadDataset = (c: Config) => parseDataset(readJson(resolve(c.dataset)), c.maxCompletionTokens);
