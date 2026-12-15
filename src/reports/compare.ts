import { join } from 'node:path';
import { canonical } from '../config.js';
import { aggregate, comparableAttempt } from './aggregate.js';
import { atomicJson, atomicText, uniqueDir, type RunData } from '../storage/run-store.js';
import { capParameter } from '../planning/planner.js';
import { md } from '../storage/redact.js';
type Outcome = 'REGRESSION' | 'NO_REGRESSION' | 'INCONCLUSIVE';
interface Metric {
    target: string;
    metric: string;
    baseline: number | null;
    candidate: number | null;
    absolute: number | null;
    relative: number | null;
    outcome: Outcome;
    reason: string;
}
export function compare(a: RunData, b: RunData, allowModelChange = false) {
    const x = aggregate(a), y = aggregate(b), metrics: Metric[] = [], reasons: string[] = [];
    const modelChange = a.discovery.model.id !== b.discovery.model.id;
    if (modelChange && !allowModelChange)
        reasons.push('Model change requires --allow-model-change');
    if (a.manifest.mode !== b.manifest.mode)
        reasons.push('Synthetic and live runs are incompatible');
    if (a.manifest.status !== 'completed' || b.manifest.status !== 'completed')
        reasons.push('Both runs must be completed');
    for (const k of ['fixtureVersion', 'datasetHash', 'benchmarkPrompt'] as const)
        if (a.plan[k] !== b.plan[k])
            reasons.push(`${k} differs`);
    for (const k of [
        'maxCompletionTokens',
        'concurrency',
        'requestsPerMinute',
        'warmups',
        'timeoutMs',
        'thresholds',
        'checks',
        'requiredCapabilities'
    ] as const)
        if (canonical(a.config[k]) !== canonical(b.config[k]))
            reasons.push(`${k} differs`);
    const metadata: {
        target: string;
        field: string;
        before: unknown;
        after: unknown;
    }[] = [];
    const change = (target: string, field: string, before: unknown, after: unknown) => {
        if (canonical(before) !== canonical(after))
            metadata.push({ target, field, before, after });
    };
    change('model', 'id', a.discovery.model.id, b.discovery.model.id);
    change('model', 'context_length', a.discovery.model.context_length, b.discovery.model.context_length);
    change('model', 'max_completion_tokens', a.discovery.model.max_completion_tokens, b.discovery.model.max_completion_tokens);
    change('model', 'pricing', a.discovery.model.pricing, b.discovery.model.pricing);
    change('model', 'pricing overrides', a.discovery.model.pricingOverrides ?? [], b.discovery.model.pricingOverrides ?? []);
    change('model', 'supported_parameters', a.discovery.model.supported_parameters, b.discovery.model.supported_parameters);
    const tags = (r: RunData) => [...new Set(r.discovery.endpoints.map(e => e.tag))].sort();
    change('catalog', 'provider tags', tags(a), tags(b));
    for (const tag of new Set([...tags(a), ...tags(b)])) {
        const project = (r: RunData) => r.discovery.endpoints.filter(e => e.tag === tag).map(e => ({ ...e, supported_parameters: e.supported_parameters ? [...e.supported_parameters].sort() : null }));
        change(tag ?? 'unknown', 'endpoint metadata', project(a), project(b));
    }
    const seen = new Set<number>();
    const globalReasons = [...reasons];
    for (const [i, t] of y.targets.entries()) {
        const label = t.target.providerTag ?? 'gateway';
        const j = x.targets.findIndex(u => u.target.mode === t.target.mode && u.target.providerTag === t.target.providerTag && (u.target.modelId === t.target.modelId || allowModelChange));
        if (j < 0) {
            reasons.push(`No baseline target for ${label}`);
            continue;
        }
        seen.add(j);
        const old = x.targets[j], pa = a.plan.targets[j], pb = b.plan.targets[i];
        const local = [...globalReasons];
        for (const k of ['temperature', 'forced', 'tools', 'structured'] as const)
            if (pa[k] !== pb[k]) {
                const reason = `${label}: effective ${k} differs`;
                local.push(reason);
                reasons.push(reason);
            }
        if (capParameter(pa) !== capParameter(pb)) {
            const reason = `${label}: effective completion-cap parameter differs`;
            local.push(reason);
            reasons.push(reason);
        }
        const min = b.config.thresholds.minPerformanceSamples, th = b.config.thresholds;
        const record = (metric: string, baseline: number | null, candidate: number | null, limit: number, eligible = true, drop = false, absolute = false) => {
            const abs = baseline !== null && candidate !== null ? candidate - baseline : null, rel = abs !== null && baseline !== 0 && baseline !== null ? abs / baseline : null;
            let outcome: Outcome = 'INCONCLUSIVE', reason = local.join('; ');
            if (!reason && (!eligible || baseline === null || candidate === null))
                reason = 'Insufficient comparable observations';
            if (!reason && baseline === 0 && candidate !== 0 && !absolute)
                reason = 'Zero baseline; relative change undefined';
            if (!reason) {
                const delta = absolute ? abs : rel ?? 0;
                outcome = (drop ? -delta! : delta!) > limit + 1e-12 ? 'REGRESSION' : 'NO_REGRESSION';
                reason = outcome === 'REGRESSION' ? 'Configured threshold exceeded' : 'Within configured threshold';
                if (modelChange) {
                    reason = 'Cross-model descriptive comparison: ' + reason;
                    outcome = 'INCONCLUSIVE';
                }
            }
            metrics.push({
                target: label,
                metric,
                baseline,
                candidate,
                absolute: abs,
                relative: rel,
                outcome,
                reason
            });
        };
        const latencyOK = old.performance.latency.n >= min && t.performance.latency.n >= min;
        const ttftOK = old.performance.ttft.n >= min && t.performance.ttft.n >= min;
        const fullyAttributed = (u: typeof t, phase: 'quality' | 'performance') => {
            const attempts = u.attempts.filter(z => z.phase === phase);
            return attempts.length > 0 && attempts.every(comparableAttempt);
        };
        const qualityOK = fullyAttributed(old, 'quality') && fullyAttributed(t, 'quality');
        const performanceOK = fullyAttributed(old, 'performance') && fullyAttributed(t, 'performance');
        record('p95_latency_ms', old.performance.latency.p95, t.performance.latency.p95, th.maxP95RegressionFraction, latencyOK);
        record('p95_ttft_ms', old.performance.ttft.p95, t.performance.ttft.p95, th.maxP95RegressionFraction, ttftOK);
        record('mean_performance_cost_usd', old.cost.meanPerformanceUsd === null ? null : Number(old.cost.meanPerformanceUsd), t.cost.meanPerformanceUsd === null ? null : Number(t.cost.meanPerformanceUsd), th.maxMeanCostRegressionFraction, performanceOK && latencyOK);
        record('quality_rate', old.quality.rate, t.quality.rate, th.maxQualityDropFraction, qualityOK, true, true);
        for (const at of old.attempts.filter(z => z.phase === 'compatibility' && z.status === 'PASS')) {
            const next = t.attempts.find(z => z.checkId === at.checkId);
            record(at.checkId, 1, next && comparableAttempt(next) ? next.status === 'PASS' ? 1 : 0 : null, 0, comparableAttempt(at), true, true);
        }
        // Compare each absolute readiness gate, even if both runs are already blocked.
        const gate = (name: string, before: number | null, after: number | null, limit: number, minimum: boolean, eligible: boolean) => {
            const state = (v: number | null) => v === null ? null : Number(minimum ? v >= limit : v <= limit);
            record('readiness_' + name, state(before), state(after), 0, eligible, true, true);
        };
        gate('quality_rate', old.quality.rate, t.quality.rate, th.minQualityPassRate, true, qualityOK);
        gate('performance_success', old.performance.successRate, t.performance.successRate, th.minPerformanceSuccessRate, true, performanceOK);
        gate('p95_latency', old.performance.latency.p95, t.performance.latency.p95, th.maxP95LatencyMs, false, latencyOK);
        gate('p95_ttft', old.performance.ttft.p95, t.performance.ttft.p95, th.maxP95TtftMs, false, ttftOK);
        if ([old, t].some(u => u.findings.some(f => f.code === 'warmup_failure')))
            record('warmup_evidence', null, null, 0, false);
    }
    if (seen.size !== x.targets.length)
        reasons.push('Baseline contains unmatched targets');
    const outcome: Outcome = metrics.some(m => m.outcome === 'REGRESSION') ? 'REGRESSION' : reasons.length || !metrics.length || metrics.some(m => m.outcome === 'INCONCLUSIVE') ? 'INCONCLUSIVE' : 'NO_REGRESSION';
    return {
        schemaVersion: 1,
        notice: a.manifest.notice ?? b.manifest.notice,
        baseline: a.manifest.runId,
        candidate: b.manifest.runId,
        baselineTimestamp: a.discovery.observedAt,
        candidateTimestamp: b.discovery.observedAt,
        crossModel: modelChange,
        outcome,
        reasons,
        metrics,
        metadata,
        sampleSizes: {
            baseline: x.targets.map(t => ({ target: t.target, n: t.performance.latency.n })),
            candidate: y.targets.map(t => ({ target: t.target, n: t.performance.latency.n }))
        }
    };
}
export function writeComparison(a: RunData, b: RunData, root: string, allow = false) {
    const c = compare(a, b, allow), dir = uniqueDir(root);
    atomicJson(join(dir, 'comparison.json'), c);
    atomicText(join(dir, 'comparison.md'), `# Regression comparison\n\n${c.notice ? `**${c.notice}**\n\n` : ''}**${c.outcome}**${c.crossModel ? ' — cross-model descriptive comparison' : ''}\n\nBaseline ${md(c.baseline)} (${md(c.baselineTimestamp)}); candidate ${md(c.candidate)} (${md(c.candidateTimestamp)}).\n\n${c.reasons.map(r => `- ${md(r)}`).join('\n')}\n\n| Target | Metric | Baseline | Candidate | Absolute | Relative fraction | Outcome | Reason |\n|---|---|---:|---:|---:|---:|---|---|\n${c.metrics.map(m => `| ${md(m.target)} | ${md(m.metric)} | ${md(m.baseline)} | ${md(m.candidate)} | ${md(m.absolute)} | ${md(m.relative)} | ${m.outcome} | ${md(m.reason)} |`).join('\n')}\n\n## Metadata differences\n\n${c.metadata.length ? c.metadata.map(m => `- ${md(m.target)} / ${md(m.field)}: ${md(JSON.stringify(m.before))} → ${md(JSON.stringify(m.after))}`).join('\n') : 'No observed differences.'}\n\nSample sizes: ${md(JSON.stringify(c.sampleSizes))}. Prices are USD/token or USD/request according to field; listing changes do not imply launch or deprecation. No causal or significance claims.\n`);
    return { dir, comparison: c };
}
