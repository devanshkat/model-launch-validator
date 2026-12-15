import { mkdirSync, writeFileSync, appendFileSync, renameSync, readFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { obj, arr, str, int, version, strings, optionalInt, nullableString, type Attempt, type Discovery } from '../types.js';
import { parseConfig, parseDataset, readJson, hash, canonical, type Config } from '../config.js';
import { makePlan, type Plan } from '../planning/planner.js';
import { prices, pricingOverrides } from '../discovery/catalog.js';
import { sanitize } from './redact.js';
import { Money } from '../metrics/cost.js';
export interface Manifest {
    schemaVersion: 1;
    runId: string;
    mode: 'live' | 'demo';
    startedAt: string;
    completedAt: string | null;
    status: 'running' | 'completed' | 'incomplete' | 'interrupted';
    toolVersion: string;
    nodeVersion: string;
    os: string;
    configHash: string;
    datasetHash: string;
    fixtureVersion: string;
    notice: string | null;
}
export const NOTICE = 'SYNTHETIC DEMO — NOT LIVE BENCHMARK DATA';
export function uniqueDir(root: string) {
    mkdirSync(root, { recursive: true });
    const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
    const dir = join(root, id);
    mkdirSync(dir);
    return dir;
}
export function atomicJson(path: string, value: unknown) {
    const tmp = path + '.' + randomUUID() + '.tmp';
    writeFileSync(tmp, JSON.stringify(sanitize(value), null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, path);
}
export function atomicText(path: string, value: string) {
    const tmp = path + '.' + randomUUID() + '.tmp';
    writeFileSync(tmp, value, { mode: 0o600 });
    renameSync(tmp, path);
}
export function createStore(root: string, c: Config, d: Discovery, p: Plan, mode: Manifest['mode']) {
    const dir = uniqueDir(root);
    const m: Manifest = {
        schemaVersion: 1,
        runId: dir.split(/[\\/]/).at(-1)!,
        mode,
        startedAt: new Date().toISOString(),
        completedAt: null,
        status: 'running',
        toolVersion: '1.0.0',
        nodeVersion: process.version,
        os: process.platform,
        configHash: p.configHash,
        datasetHash: p.datasetHash,
        fixtureVersion: p.fixtureVersion,
        notice: mode === 'demo' ? NOTICE : null
    };
    atomicJson(join(dir, 'manifest.json'), m);
    atomicJson(join(dir, 'config.json'), c);
    atomicJson(join(dir, 'discovery.json'), d);
    atomicJson(join(dir, 'plan.json'), p);
    writeFileSync(join(dir, 'attempts.jsonl'), '', { mode: 0o600 });
    return {
        dir,
        manifest: m,
        append: (a: Attempt) => appendFileSync(join(dir, 'attempts.jsonl'), JSON.stringify(sanitize(a)) + '\n'),
        finish: (status: Manifest['status']) => {
            m.status = status;
            m.completedAt = new Date().toISOString();
            atomicJson(join(dir, 'manifest.json'), m);
        }
    };
}
const enumVal = (v: unknown, allowed: string[]) => {
    if (typeof v !== 'string' || !allowed.includes(v))
        throw new Error('Invalid artifact enum');
};
export function validateAttempt(raw: unknown): Attempt {
    const a = obj(raw);
    version(a);
    for (const k of ['attemptId', 'checkId'])
        str(a[k], k);
    enumVal(a.status, ['PASS', 'FAIL', 'ERROR', 'SKIP']);
    enumVal(a.phase, ['metadata', 'compatibility', 'quality', 'warmup', 'performance']);
    enumVal(a.attribution, ['verified', 'unverified', 'mismatch', 'gateway', 'not_applicable']);
    enumVal(a.costSource, ['usage', 'generation', 'unknown', 'not_applicable']);
    const t = obj(a.target);
    str(t.modelId);
    enumVal(t.mode, ['gateway', 'pinned']);
    if (t.providerTag !== null)
        str(t.providerTag);
    if ((t.mode === 'gateway') !== (t.providerTag === null))
        throw new Error('Invalid target');
    if (typeof a.dispatched !== 'boolean')
        throw new Error('Invalid dispatched');
    for (const k of ['sampleIndex', 'httpStatus', 'promptTokens', 'completionTokens', 'totalTokens', 'cachedTokens'])
        if (a[k] !== null)
            int(a[k], k);
    for (const k of ['elapsedMs', 'ttftMs', 'lastTextMs'])
        if (a[k] !== null && (typeof a[k] !== 'number' || !Number.isFinite(a[k]) || a[k] < 0))
            throw new Error('Invalid duration');
    for (const k of ['costUsd', 'estimatedCostUsd'])
        if (a[k] !== null)
            Money.from(str(a[k], k));
    for (const k of ['reasonCode', 'message', 'startedAt', 'completedAt', 'generationId', 'actualModel', 'actualProvider', 'finishReason'])
        if (a[k] !== null && typeof a[k] !== 'string')
            throw new Error('Invalid nullable string');
    for (const v of arr(a.assertions)) {
        const x = obj(v);
        str(x.id);
        if (typeof x.passed !== 'boolean' || typeof x.detail !== 'string')
            throw new Error('Invalid assertion');
    }
    if (a.responseText !== undefined && (typeof a.responseText !== 'string' || Buffer.byteLength(a.responseText) > 8192))
        throw new Error('Invalid responseText');
    const attempt = a as unknown as Attempt;
    const { status, phase, dispatched, assertions, reasonCode } = attempt;
    const requiredIds = phase === 'metadata' ? ['catalog'] : attempt.checkId === 'tools.call' ? ['tool_contract'] : [
        'terminal',
        'text',
        ...(attempt.checkId === 'tools.roundtrip' ? ['tool_roundtrip'] : attempt.checkId === 'structured.schema' ? ['schema', 'count'] : phase === 'quality' ? ['quality'] : [])
    ];
    const ids = new Set(assertions.map(x => x.id));
    const assertPassed = assertions.filter(x => x.id !== 'literal_diagnostic').every(x => x.passed);
    if (ids.size !== assertions.length || assertions.some(x => !requiredIds.includes(x.id) && !(x.id === 'literal_diagnostic' && ['chat.basic', 'stream.basic'].includes(attempt.checkId))))
        throw new Error('Invalid artifact assertion IDs');
    if (status === 'PASS' || (status === 'FAIL' && dispatched)) {
        if (!requiredIds.every(id => ids.has(id)))
            throw new Error('Missing required assertion evidence');
        if (status === 'PASS' && (!assertPassed || reasonCode !== null))
            throw new Error('PASS contradicts assertion evidence');
        if (status === 'FAIL' && reasonCode === 'assertion_failed' && assertPassed)
            throw new Error('FAIL contradicts assertion evidence');
        if (status === 'FAIL' && !['assertion_failed', 'mismatched_target'].includes(reasonCode ?? ''))
            throw new Error('Invalid dispatched failure reason');
    }
    if (status !== 'PASS' && !reasonCode)
        throw new Error('Missing failure or skip reason');
    if (dispatched) {
        if (phase === 'metadata' || status === 'SKIP' || attempt.estimatedCostUsd === null || attempt.costSource === 'not_applicable')
            throw new Error('Invalid dispatched evidence');
        if (attempt.startedAt === null || attempt.completedAt === null || !Number.isFinite(Date.parse(attempt.startedAt)) || !Number.isFinite(Date.parse(attempt.completedAt)) || Date.parse(attempt.completedAt) < Date.parse(attempt.startedAt))
            throw new Error('Invalid attempt timestamps');
        if (status !== 'ERROR' && (attempt.elapsedMs === null || attempt.httpStatus === null || attempt.httpStatus < 200 || attempt.httpStatus >= 300 || !attempt.generationId || !attempt.actualModel || !attempt.finishReason || attempt.attribution === 'not_applicable'))
            throw new Error('Missing successful-response evidence');
    }
    else {
        if (status === 'ERROR' || (status === 'PASS' && phase !== 'metadata') || (status === 'FAIL' && reasonCode !== 'required_unsupported') || attempt.attribution !== 'not_applicable' || attempt.costSource !== 'not_applicable' || [
            attempt.startedAt,
            attempt.completedAt,
            attempt.httpStatus,
            attempt.generationId,
            attempt.actualModel,
            attempt.actualProvider,
            attempt.finishReason,
            attempt.elapsedMs,
            attempt.ttftMs,
            attempt.lastTextMs,
            attempt.promptTokens,
            attempt.completionTokens,
            attempt.totalTokens,
            attempt.cachedTokens,
            attempt.costUsd
        ].some(x => x !== null) || attempt.responseText !== undefined)
            throw new Error('Invalid undispatched evidence');
    }
    if ((attempt.costUsd !== null) !== ['usage', 'generation'].includes(attempt.costSource))
        throw new Error('Cost source contradicts cost evidence');
    if (attempt.promptTokens !== null && attempt.completionTokens !== null && attempt.totalTokens !== null && attempt.promptTokens + attempt.completionTokens !== attempt.totalTokens)
        throw new Error('Inconsistent stored token counts');
    if (attempt.cachedTokens !== null && attempt.promptTokens !== null && attempt.cachedTokens > attempt.promptTokens)
        throw new Error('Invalid stored cached tokens');
    if ((attempt.ttftMs === null) !== (attempt.lastTextMs === null) || (attempt.ttftMs !== null && (attempt.elapsedMs === null || attempt.lastTextMs! < attempt.ttftMs || attempt.lastTextMs! > attempt.elapsedMs)))
        throw new Error('Inconsistent stream timing');
    if (attempt.httpStatus !== null && (attempt.httpStatus < 100 || attempt.httpStatus > 599))
        throw new Error('Invalid HTTP status');
    if ((attempt.attribution === 'verified' && (attempt.target.mode !== 'pinned' || !attempt.actualProvider)) || (attempt.attribution === 'gateway' && attempt.target.mode !== 'gateway') || (attempt.attribution === 'unverified' && (attempt.target.mode !== 'pinned' || attempt.actualProvider !== null)))
        throw new Error('Invalid provider attribution');
    if (status === 'PASS' && dispatched && (attempt.actualModel !== attempt.target.modelId || attempt.attribution === 'mismatch' || attempt.finishReason !== (attempt.checkId === 'tools.call' ? 'tool_calls' : 'stop')))
        throw new Error('PASS contradicts target or terminal evidence');
    return attempt;
}
export function readRun(dir: string) {
    const m = obj(readJson(join(dir, 'manifest.json')));
    version(m);
    enumVal(m.mode, ['live', 'demo']);
    enumVal(m.status, ['running', 'completed', 'incomplete', 'interrupted']);
    str(m.runId);
    str(m.startedAt);
    str(m.toolVersion);
    str(m.nodeVersion);
    str(m.os);
    str(m.fixtureVersion);
    if (!Number.isFinite(Date.parse(String(m.startedAt))) || (m.completedAt !== null && (typeof m.completedAt !== 'string' || !Number.isFinite(Date.parse(m.completedAt)))))
        throw new Error('Invalid manifest timestamp');
    if (m.mode === 'demo' ? m.notice !== NOTICE : m.notice !== null)
        throw new Error('Invalid run provenance notice');
    const config = parseConfig(readJson(join(dir, 'config.json')));
    const discovery = obj(readJson(join(dir, 'discovery.json')));
    version(discovery);
    const model = obj(discovery.model);
    str(model.id);
    strings(model.input);
    strings(model.output);
    strings(model.supported_parameters);
    optionalInt(model.context_length, 'context', 1);
    optionalInt(model.max_completion_tokens, 'completion cap', 1);
    prices(model.pricing);
    pricingOverrides(model.pricingOverrides);
    str(discovery.observedAt);
    for (const rawEndpoint of arr(discovery.endpoints)) {
        const e = obj(rawEndpoint);
        nullableString(e.tag);
        nullableString(e.provider_name);
        strings(e.supported_parameters);
        prices(e.pricing);
        pricingOverrides(e.pricingOverrides);
        optionalInt(e.context_length, 'endpoint context', 1);
        optionalInt(e.max_completion_tokens, 'endpoint output cap', 1);
        optionalInt(e.max_prompt_tokens, 'endpoint prompt cap', 1);
    }
    const p = obj(readJson(join(dir, 'plan.json')));
    version(p);
    if (p.configHash !== hash(config) || m.configHash !== p.configHash || m.datasetHash !== p.datasetHash || m.fixtureVersion !== p.fixtureVersion)
        throw new Error('Artifact hash mismatch');
    const ds = parseDataset(p.dataset, config.maxCompletionTokens);
    if (hash(ds) !== p.datasetHash)
        throw new Error('Dataset hash mismatch');
    const expectedPlan = makePlan(config, discovery as unknown as Discovery, ds);
    if (canonical(expectedPlan) !== canonical(p))
        throw new Error('Stored plan does not match validated discovery/config/dataset');
    const planned = new Map(expectedPlan.targets.flatMap((t, index) => t.items.map(i => [`${index + 1}:${i.checkId}:${i.sampleIndex ?? 0}`, { target: t.target, item: i }] as const)));
    const raw = readFileSync(join(dir, 'attempts.jsonl'), 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    const attempts: Attempt[] = [];
    for (let i = 0; i < lines.length; i++) {
        let parsed: unknown;
        try {
            parsed = JSON.parse(lines[i]);
        }
        catch (e) {
            if (i === lines.length - 1 && !raw.endsWith('\n') && m.status !== 'completed')
                break;
            throw e;
        }
        attempts.push(validateAttempt(parsed));
    }
    if (new Set(attempts.map(a => a.attemptId)).size !== attempts.length)
        throw new Error('Duplicate attempt IDs');
    for (const a of attempts) {
        const expected = planned.get(a.attemptId as `${number}:${string}:${number}`);
        if (!expected || canonical(expected.target) !== canonical(a.target) || a.checkId !== expected.item.checkId || a.phase !== expected.item.phase || a.sampleIndex !== expected.item.sampleIndex || a.estimatedCostUsd !== expected.item.estimatedCostUsd)
            throw new Error('Attempt does not match stored plan');
        if (a.dispatched && (expected.item.estimatedCostUsd === null || a.status === 'SKIP'))
            throw new Error('Invalid dispatched attempt');
        const t = expectedPlan.targets.find(t => canonical(t.target) === canonical(a.target))!;
        if (a.attribution === 'verified' && !t.endpoints.some(e => e.provider_name === a.actualProvider || e.tag === a.actualProvider))
            throw new Error('Verified attribution contradicts planned endpoints');
        if (expected.item.skip && (a.status !== (expected.item.blocking ? 'FAIL' : 'SKIP') || a.reasonCode !== expected.item.skip))
            throw new Error('Attempt contradicts planned skip');
    }
    return {
        dir,
        manifest: m as unknown as Manifest,
        config,
        discovery: discovery as unknown as Discovery,
        plan: expectedPlan as Plan,
        attempts
    };
}
export type RunData = ReturnType<typeof readRun>;
export function hasRun(dir: string): boolean {
    return existsSync(join(dir, 'manifest.json'));
}
