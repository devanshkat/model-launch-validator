import { obj, arr, str, strings, optionalInt, nullableString, type Model, type Endpoint, type Discovery, type PricingOverride } from '../types.js';
import { modelParts } from '../config.js';
import { Money } from '../metrics/cost.js';
export type Getter = (path: string) => Promise<unknown>;
export function prices(v: unknown): Record<string, string> {
    const p = obj(v, 'pricing');
    const result: Record<string, string> = {};
    for (const [k, x] of Object.entries(p)) {
        if (k === 'overrides' || x == null)
            continue;
        // Endpoint metadata includes a numeric discount fraction, not a USD fee.
        // Do not reduce the advertised rates or treat it as a charge.
        if (k === 'discount') {
            if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 1)
                throw new Error('Invalid pricing discount fraction');
            continue;
        }
        const s = str(x, `price ${k}`);
        try {
            Money.from(s);
        }
        catch {
            throw new Error(`Invalid nonnegative decimal for price ${k}`);
        }
        result[k] = s;
    }
    for (const k of ['prompt', 'completion'])
        if (!Object.hasOwn(result, k))
            throw new Error(`Missing ${k} pricing`);
    return result;
}
// Conditions are preserved for inspection; the planner uses a conservative maximum
// over every tier instead of predicting which condition will apply at request time.
export function pricingOverrides(v: unknown): PricingOverride[] | undefined {
    if (v == null)
        return undefined;
    return arr(v).map(raw => {
        const result: PricingOverride = {};
        for (const [key, value] of Object.entries(obj(raw, 'pricing override'))) {
            if (key === 'min_prompt_tokens') {
                const n = optionalInt(value, key, 0);
                if (n === null)
                    throw new Error('Invalid pricing override threshold');
                result[key] = n;
            }
            else if (key === 'utc_start' || key === 'utc_end') {
                const n = optionalInt(value, key, 0);
                if (n === null || n > 2359 || n % 100 >= 60)
                    throw new Error('Invalid pricing override UTC time');
                result[key] = n;
            }
            else if (key === 'utc_days') {
                const days = strings(value);
                if (!days?.length || days.some(day => !['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].includes(day)))
                    throw new Error('Invalid pricing override UTC days');
                result[key] = days;
            }
            else {
                const price = str(value, `override price ${key}`);
                Money.from(price);
                result[key] = price;
            }
        }
        return result;
    });
}
function overrideFields(v: unknown): {
    pricingOverrides?: PricingOverride[];
} {
    const overrides = pricingOverrides(obj(v, 'pricing').overrides);
    return overrides?.length ? { pricingOverrides: overrides } : {};
}
export function parseModel(v: unknown): Model {
    const o = obj(v);
    const a = obj(o.architecture ?? {});
    const top = obj(o.top_provider ?? {});
    return {
        id: str(o.id),
        input: strings(a.input_modalities),
        output: strings(a.output_modalities),
        context_length: optionalInt(o.context_length, 'context', 1),
        max_completion_tokens: optionalInt(top.max_completion_tokens, 'completion cap', 1),
        supported_parameters: strings(o.supported_parameters),
        pricing: prices(o.pricing),
        ...overrideFields(o.pricing)
    };
}
export function parseEndpoint(v: unknown): Endpoint {
    const o = obj(v);
    return {
        tag: nullableString(o.tag),
        provider_name: nullableString(o.provider_name),
        supported_parameters: strings(o.supported_parameters),
        pricing: prices(o.pricing),
        ...overrideFields(o.pricing),
        context_length: optionalInt(o.context_length, 'endpoint context', 1),
        max_completion_tokens: optionalInt(o.max_completion_tokens, 'endpoint output cap', 1),
        max_prompt_tokens: optionalInt(o.max_prompt_tokens, 'endpoint prompt cap', 1)
    };
}
export const textModel = (m: Model) => m.input?.includes('text') === true && m.output?.includes('text') === true;
// Keep raw pagination separate from validation so unrelated entries cannot
// prevent exact target resolution. Listing diagnoses malformed records on stderr.
async function* catalogEntries(get: Getter): AsyncGenerator<unknown> {
    let offset = 0;
    for (let page = 0; page < 100; page++) {
        const o = obj(await get(`/models?limit=100&offset=${offset}`));
        const data = arr(o.data);
        yield* data;
        offset += data.length;
        const total = typeof o.total_count === 'number' ? o.total_count : null;
        if (total !== null ? offset >= total : data.length < 100)
            return;
        if (!data.length)
            throw new Error('Catalog pagination incomplete');
    }
    throw new Error('Catalog pagination safety limit');
}
function targetModel(raw: unknown): Model | null {
    const m = obj(raw);
    const a = obj(m.architecture ?? {});
    try {
        modelParts(str(m.id));
    }
    catch {
        return null;
    }
    if (m.alias_target != null || a.tokenizer === 'Router')
        return null;
    if (!strings(a.input_modalities)?.includes('text') || !strings(a.output_modalities)?.includes('text'))
        return null;
    // Exclude batch-only and other non-chat variants when the API advertises paths.
    if (m.endpoints != null && !strings(m.endpoints)?.includes('/api/v1/chat/completions'))
        return null;
    const pricing = obj(m.pricing, 'pricing');
    if (pricing.prompt === '-1' || pricing.completion === '-1')
        return null;
    return parseModel(m);
}
export async function catalog(get: Getter, warn: (message: string) => void = () => { }): Promise<Model[]> {
    const result: Model[] = [];
    for await (const raw of catalogEntries(get)) {
        try {
            const model = targetModel(raw);
            if (model)
                result.push(model);
        }
        catch (error) {
            const id = raw && typeof raw === 'object' && 'id' in raw && typeof raw.id === 'string' ? raw.id : '(unknown ID)';
            warn(`Skipping catalog entry ${id}: ${error instanceof Error ? error.message : 'invalid metadata'}`);
        }
    }
    return result;
}
export async function discover(get: Getter, id: string): Promise<Discovery> {
    const [author, slug] = modelParts(id);
    let model: Model | null = null;
    for await (const raw of catalogEntries(get)) {
        if (raw && typeof raw === 'object' && 'id' in raw && raw.id === id) {
            try {
                model = targetModel(raw);
            }
            catch (error) {
                throw new Error(`Invalid catalog metadata for ${id}: ${error instanceof Error ? error.message : 'invalid metadata'}`);
            }
            if (!model)
                throw new Error(`Model ${id} is not an eligible stable text chat target (router, alias, unsupported API or unknown pricing)`);
            break;
        }
    }
    if (!model)
        throw new Error('Exact text model not found: ' + id);
    const data = obj(obj(await get(`/models/${encodeURIComponent(author)}/${encodeURIComponent(slug)}/endpoints`)).data);
    if (data.id !== undefined && data.id !== id)
        throw new Error('Endpoint model mismatch');
    const endpoints = arr(data.endpoints).map(parseEndpoint);
    if (!endpoints.length)
        throw new Error('No endpoints discovered');
    return { schemaVersion: 1, observedAt: new Date().toISOString(), model, endpoints };
}
export function eligible(d: Discovery, tag: string | null): Endpoint[] {
    const es = tag === null ? d.endpoints : d.endpoints.filter(e => e.tag === tag || e.tag?.startsWith(tag + '/'));
    if (!es.length)
        throw new Error(`Unknown provider tag ${tag}; available: ${d.endpoints.map(e => e.tag ?? 'unknown').join(', ')}`);
    return es;
}
export type Support = 'yes' | 'no' | 'unknown';
export function support(es: Endpoint[], param: string): Support {
    if (es.some(e => e.supported_parameters === null))
        return 'unknown';
    return es.every(e => e.supported_parameters?.includes(param)) ? 'yes' : 'no';
}
