export type Json = null | boolean | number | string | Json[] | {
    [key: string]: Json;
};
export type Obj = Record<string, unknown>;
export type Status = 'PASS' | 'FAIL' | 'SKIP' | 'ERROR';
export type Verdict = 'READY' | 'BLOCKED' | 'REVIEW_REQUIRED';
export type Capability = 'tools' | 'structured';
export type Check = 'metadata' | 'chat' | 'stream' | 'tools' | 'structured' | 'quality' | 'performance';
export type Phase = 'metadata' | 'compatibility' | 'quality' | 'warmup' | 'performance';
export interface Target {
    modelId: string;
    providerTag: string | null;
    mode: 'gateway' | 'pinned';
}
export type PricingOverride = Record<string, string | number | string[]>;
export interface Endpoint {
    tag: string | null;
    provider_name: string | null;
    supported_parameters: string[] | null;
    pricing: Record<string, string>;
    pricingOverrides?: PricingOverride[];
    context_length: number | null;
    max_completion_tokens: number | null;
    max_prompt_tokens: number | null;
}
export interface Model {
    id: string;
    input: string[] | null;
    output: string[] | null;
    context_length: number | null;
    max_completion_tokens: number | null;
    supported_parameters: string[] | null;
    pricing: Record<string, string>;
    pricingOverrides?: PricingOverride[];
}
export interface Discovery {
    schemaVersion: 1;
    observedAt: string;
    model: Model;
    endpoints: Endpoint[];
}
export interface Fixture {
    id: string;
    category: string;
    prompt: string;
    matcher: 'exact' | 'json';
    expected: Json;
    maxCompletionTokens: number;
}
export interface Dataset {
    version: string;
    description: string;
    cases: Fixture[];
}
export interface Usage {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
    cachedTokens: number | null;
    costUsd: string | null;
    costSource: 'usage' | 'generation' | 'unknown' | 'not_applicable';
}
export interface ToolCall {
    id: string;
    type: 'function';
    function: {
        name: string;
        arguments: string;
    };
}
export interface Completion extends Usage {
    generationId: string | null;
    actualModel: string | null;
    actualProvider: string | null;
    finishReason: string | null;
    text: string;
    tools: ToolCall[];
    elapsedMs: number;
    ttftMs: number | null;
    lastTextMs: number | null;
    httpStatus: number;
    warning: string | null;
}
export interface Attempt extends Usage {
    schemaVersion: 1;
    attemptId: string;
    target: Target;
    checkId: string;
    phase: Phase;
    sampleIndex: number | null;
    status: Status;
    reasonCode: string | null;
    message: string | null;
    startedAt: string | null;
    completedAt: string | null;
    dispatched: boolean;
    httpStatus: number | null;
    generationId: string | null;
    actualModel: string | null;
    actualProvider: string | null;
    attribution: 'verified' | 'unverified' | 'mismatch' | 'gateway' | 'not_applicable';
    finishReason: string | null;
    elapsedMs: number | null;
    ttftMs: number | null;
    lastTextMs: number | null;
    estimatedCostUsd: string | null;
    assertions: {
        id: string;
        passed: boolean;
        detail: string;
    }[];
    responseText?: string;
}
export interface Clock {
    now(): number;
    sleep(ms: number, signal?: AbortSignal): Promise<void>;
}
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export const emptyUsage = (): Usage => ({
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    cachedTokens: null,
    costUsd: null,
    costSource: 'unknown'
});
export const systemClock: Clock = {
    now: () => performance.now(),
    sleep: (ms, signal) => new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const t = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
        }, ms);
        function abort() {
            clearTimeout(t);
            reject(signal?.reason);
        }
        signal?.addEventListener('abort', abort, { once: true });
    })
};
export function obj(value: unknown, label = 'object'): Obj {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error(`Invalid ${label}: expected object`);
    return value as Obj;
}
export function str(value: unknown, label = 'string'): string {
    if (typeof value !== 'string' || !value.trim())
        throw new Error(`Invalid ${label}: expected nonempty string`);
    return value;
}
export function arr(value: unknown, label = 'array'): unknown[] {
    if (!Array.isArray(value))
        throw new Error(`Invalid ${label}: expected array`);
    return value as unknown[];
}
export function strings(value: unknown): string[] | null {
    return value == null ? null : arr(value).map(x => str(x));
}
export function int(value: unknown, label = 'integer', min = 0): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
        throw new Error(`Invalid ${label}`);
    return value;
}
export function optionalInt(value: unknown, label = 'integer', min = 0): number | null {
    return value == null ? null : int(value, label, min);
}
export function nullableString(value: unknown): string | null {
    return value == null ? null : str(value);
}
export function version(value: Obj): void {
    if (value.schemaVersion !== 1)
        throw new Error('Unsupported schema version (expected 1)');
}
