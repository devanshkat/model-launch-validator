import { mandatory } from '../config.js';
import { stats } from '../metrics/statistics.js';
import { sumMoney } from '../metrics/cost.js';
import { attemptId, emptyAttempt } from '../runner/runner.js';
import type { RunData } from '../storage/run-store.js';
import type { Attempt, Target, Verdict } from '../types.js';
export interface Finding {
    code: string;
    severity: 'blocker' | 'review' | 'info';
    target: Target;
    check: string | null;
    evidence: string | null;
    observed: unknown;
    threshold: unknown;
    action: string;
}
const valid = (a: Attempt) => a.status === 'PASS' && ['verified', 'gateway'].includes(a.attribution);
const env = new Set(['auth', 'credits', 'forbidden', 'network', 'cancelled', 'environment', 'budget', 'interrupted', 'rate_limit']);
export const environmental = (a: Attempt) => env.has(a.reasonCode ?? '');
// A comparison cannot attribute a failed request to a model without reliable routing evidence.
export const comparableAttempt = (a: Attempt) => a.dispatched && !environmental(a) && ['verified', 'gateway'].includes(a.attribution) && ['PASS', 'FAIL'].includes(a.status);
function countBy<T>(values: T[], key: (v: T) => string) {
    const counts: Record<string, number> = Object.create(null);
    for (const a of values) {
        const k = key(a);
        counts[k] = (counts[k] ?? 0) + 1;
    }
    return counts;
}
export function aggregate(run: RunData) {
    const c = run.config;
    const targets = run.plan.targets.map((t, index) => {
        const actual = new Map(run.attempts.map(a => [a.attemptId, a]));
        const attempts = t.items.map(i => {
            const id = attemptId(index, i);
            const a = actual.get(id);
            if (a)
                return a;
            const missing = emptyAttempt(t, i, index);
            missing.reasonCode = run.manifest.status === 'interrupted' ? 'interrupted' : 'missing_evidence';
            return missing;
        });
        const findings: Finding[] = [];
        const add = (severity: Finding['severity'], code: string, action: string, a?: Attempt, observed: unknown = null, threshold: unknown = null) => findings.push({
            severity,
            code,
            target: t.target,
            check: a?.checkId ?? null,
            evidence: a?.attemptId ?? null,
            observed,
            threshold,
            action
        });
        for (const reason of run.plan.review)
            add('review', 'plan_review', reason);
        for (const k of mandatory)
            if (!c.checks.includes(k))
                add('review', 'mandatory_disabled', `Enable ${k}`);
        if (run.manifest.status !== 'completed')
            add('review', 'incomplete', 'Complete evaluation before launch');
        for (const a of attempts) {
            if (a.reasonCode === 'required_unsupported')
                add('blocker', 'required_unsupported', 'Choose target advertising required capability', a);
            else if (a.reasonCode === 'unknown_capability' || a.reasonCode === 'missing_evidence' || a.reasonCode === 'interrupted')
                add('review', a.reasonCode, 'Resolve missing evidence', a);
            if (a.attribution === 'mismatch' || a.reasonCode === 'mismatched_target')
                add('blocker', 'target_mismatch', 'Investigate unexpected model/provider', a);
            if (a.attribution === 'unverified')
                add('review', 'provider_unverified', 'Reconcile provider identity', a);
            if (a.status === 'ERROR' && env.has(a.reasonCode ?? ''))
                add('review', 'environment', 'Investigate run environment before repeating', a);
            else if ((a.phase === 'compatibility' || a.phase === 'metadata') && ['FAIL', 'ERROR'].includes(a.status))
                add('blocker', 'compatibility_failure', 'Investigate failed contract', a);
            if (a.phase === 'warmup' && a.status !== 'PASS' && a.reasonCode !== 'disabled')
                add('review', 'warmup_failure', 'Investigate warmup failure or missing warmup evidence; excluded from measured samples', a);
            if (a.dispatched && (a.costUsd === null || (a.status === 'PASS' && (a.promptTokens === null || a.completionTokens === null || a.totalTokens === null))))
                add('review', 'missing_telemetry', 'Reconcile billing and token evidence', a);
            if (a.status === 'SKIP' && !['not_advertised', 'disabled', 'dependency_failed', 'required_unsupported'].includes(a.reasonCode ?? ''))
                add('review', 'unexecuted', 'Complete planned check', a);
            if (a.message && a.status === 'PASS')
                add('info', 'telemetry_warning', a.message, a);
        }
        const q = attempts.filter(a => a.phase === 'quality'), qp = q.filter(valid).length, qCompleted = q.filter(a => a.dispatched && a.assertions.some(x => x.id === 'text' && x.passed) && a.finishReason === 'stop' && ['verified', 'gateway'].includes(a.attribution)).length;
        const qualityRate = q.length ? qp / q.length : null;
        const perf = attempts.filter(a => a.phase === 'performance'), executed = perf.filter(a => a.dispatched), good = executed.filter(valid), successRate = executed.length ? good.length / executed.length : null;
        const latency = stats(good.flatMap(a => a.elapsedMs === null ? [] : [a.elapsedMs])), ttft = stats(good.flatMap(a => a.ttftMs === null ? [] : [a.ttftMs])), throughput = stats(good.flatMap(a => a.completionTokens !== null && a.elapsedMs !== null && a.elapsedMs > 0 ? [1000 * a.completionTokens / a.elapsedMs] : []));
        const all = attempts.filter(a => a.dispatched), known = all.flatMap(a => a.costUsd === null ? [] : [a.costUsd]), pc = executed.flatMap(a => a.costUsd === null ? [] : [a.costUsd]);
        const cost = {
            knownUsd: sumMoney(known).toString(),
            unknownCount: all.length - known.length,
            reservedUnknownUsd: sumMoney(all.filter(a => a.costUsd === null).flatMap(a => a.estimatedCostUsd === null ? [] : [a.estimatedCostUsd])).toString(),
            meanPerformanceUsd: executed.length && pc.length === executed.length ? sumMoney(pc).mean(executed.length) : null,
            perSuccessfulPerformanceUsd: good.length && pc.length === executed.length ? sumMoney(pc).mean(good.length) : null
        };
        const th = c.thresholds, complete = run.manifest.status === 'completed';
        const gate = (code: string, value: number | null, threshold: number, min: boolean, eligible: boolean, evidence?: Attempt) => {
            if (value === null || !eligible)
                add('review', code + '_unavailable', 'Collect sufficient valid samples', evidence, value, threshold);
            else if (min ? value < threshold : value > threshold)
                add('blocker', code, 'Investigate threshold failure', evidence, value, threshold);
        };
        gate('quality_rate', qualityRate, th.minQualityPassRate, true, complete && q.every(a => a.dispatched) && !q.some(a => environmental(a) || a.attribution === 'unverified'), q.find(a => !valid(a)));
        gate('performance_success', successRate, th.minPerformanceSuccessRate, true, complete && executed.length === perf.length && !executed.some(a => env.has(a.reasonCode ?? '') || a.attribution === 'unverified'), perf.find(a => !valid(a)));
        gate('p95_latency', latency.p95, th.maxP95LatencyMs, false, latency.n >= th.minPerformanceSamples, good.find(a => a.elapsedMs === latency.p95));
        gate('p95_ttft', ttft.p95, th.maxP95TtftMs, false, ttft.n >= th.minPerformanceSamples, good.find(a => a.ttftMs === ttft.p95));
        if (throughput.n < good.length || good.length < th.minPerformanceSamples || executed.length !== perf.length)
            add('review', 'insufficient_samples', 'Collect complete attributed performance samples');
        if (latency.n < 20)
            add('info', 'small_sample', 'Nearest-rank p95 unstable with fewer than 20 samples');
        if (good.length && ttft.n < good.length)
            add('review', 'missing_ttft', 'Investigate missing stream timing');
        const verdict: Verdict = findings.some(f => f.severity === 'blocker') ? 'BLOCKED' : findings.some(f => f.severity === 'review') ? 'REVIEW_REQUIRED' : 'READY';
        return {
            target: t.target,
            verdict,
            findings,
            attempts,
            counts: countBy(attempts, a => a.status),
            requests: all.length,
            quality: {
                planned: q.length,
                passed: qp,
                completedValid: qCompleted,
                rate: qualityRate,
                completedAccuracy: qCompleted ? qp / qCompleted : null
            },
            performance: {
                planned: perf.length,
                executed: executed.length,
                passed: good.length,
                successRate,
                coverage: perf.length ? executed.length / perf.length : null,
                counts: countBy(perf, a => a.status),
                latency,
                ttft,
                throughput,
                completionTokens: stats(good.flatMap(a => a.completionTokens === null ? [] : [a.completionTokens])),
                cachedTokens: stats(good.flatMap(a => a.cachedTokens === null ? [] : [a.cachedTokens]))
            },
            cost,
            observedProviders: countBy(all, a => a.actualProvider ?? 'unknown'),
            finishReasons: countBy(all, a => a.finishReason ?? 'unknown'),
            errors: countBy(all.filter(a => a.status === 'ERROR'), a => a.reasonCode ?? 'unknown')
        };
    });
    const verdict: Verdict = targets.some(t => t.verdict === 'BLOCKED') ? 'BLOCKED' : targets.some(t => t.verdict === 'REVIEW_REQUIRED') || run.manifest.status !== 'completed' ? 'REVIEW_REQUIRED' : 'READY';
    return {
        schemaVersion: 1 as const,
        notice: run.manifest.notice,
        runId: run.manifest.runId,
        verdict,
        mode: run.manifest.mode,
        status: run.manifest.status,
        thresholds: c.thresholds,
        plannedRequests: run.plan.maxRequests,
        estimatedCostUsd: run.plan.estimatedCostUsd,
        requests: targets.reduce((n, t) => n + t.requests, 0),
        targets
    };
}
export type Summary = ReturnType<typeof aggregate>;
