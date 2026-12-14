import { join } from 'node:path';
import { atomicJson, atomicText, type RunData } from '../storage/run-store.js';
import { capParameter } from '../planning/planner.js';
import { md } from '../storage/redact.js';
import { aggregate, type Summary } from './aggregate.js';
import { releaseArtifacts } from './release.js';
const fmt = (v: number | null) => v === null ? 'N/A (unavailable)' : Number(v.toFixed(3)).toString();
export function markdown(r: RunData, s: Summary) {
    let out = `# Model launch-readiness report\n\n${s.notice ? `**${s.notice}**\n\n` : ''}**${s.verdict}** — independent public-API launch-readiness proxy, not official approval.\n\nModel: ${md(r.discovery.model.id)} · mode: ${s.mode} · measured ${md(r.manifest.startedAt)} · state: ${s.status}.\n\nRequests dispatched: ${s.requests}/${s.plannedRequests}; planned upper-envelope estimate: $${s.estimatedCostUsd}.\n\n[Manifest](manifest.json) · [Plan](plan.json) · [Discovery](discovery.json) · [Raw attempts](attempts.jsonl) · [Summary](summary.json) · [Checklist](launch-checklist.md) · [Release notes](release-notes.md)\n\n## Threshold policy\n\n${Object.entries(s.thresholds).map(([k, v]) => `- ${md(k)}: ${v}`).join('\n')}\n\n`;
    for (const [i, t] of s.targets.entries()) {
        const p = r.plan.targets[i];
        out += `## ${md(t.target.providerTag ?? 'gateway')} — ${t.verdict}\n\n${t.findings.length ? t.findings.map(f => `- **${f.severity.toUpperCase()}** ${md(f.code)}: ${md(f.action)}${f.evidence ? ` (evidence ${md(f.evidence)})` : ''}${f.observed !== null ? `; observed ${md(f.observed)}, threshold ${md(f.threshold)}` : ''}`).join('\n') : 'No automated findings.'}\n\nEffective temperature: ${p.temperature ?? 'omitted'}; cap ${r.config.maxCompletionTokens} (${md(capParameter(p))}); concurrency ${r.config.concurrency}; starts/minute ${r.config.requestsPerMinute}.\n\n${p.warnings.map(w => `- ${md(w)}`).join('\n')}\n\n### Metadata\n\n| Tag | Provider | Context | Output cap | Pricing USD/token (prompt/output) | Parameters |\n|---|---|---:|---:|---|---|\n${p.endpoints.map(e => `| ${md(e.tag)} | ${md(e.provider_name)} | ${md(e.context_length)} | ${md(e.max_completion_tokens)} | ${md(e.pricing.prompt)} / ${md(e.pricing.completion)} | ${md(e.supported_parameters?.join(', '))} |`).join('\n')}\n\n### Measurements\n\n| Metric | Value | Denominator / notes |\n|---|---:|---|\n| Quality pass rate | ${fmt(t.quality.rate)} | ${t.quality.passed}/${t.quality.planned} planned |\n| Completed quality accuracy | ${fmt(t.quality.completedAccuracy)} | ${t.quality.completedValid} valid |\n| Performance success | ${fmt(t.performance.successRate)} | ${t.performance.passed}/${t.performance.executed} dispatched |\n| Sample coverage | ${fmt(t.performance.coverage)} | ${t.performance.executed}/${t.performance.planned} planned |\n| Elapsed p50 / p95 (ms) | ${fmt(t.performance.latency.p50)} / ${fmt(t.performance.latency.p95)} | n=${t.performance.latency.n} |\n| First text p50 / p95 (ms) | ${fmt(t.performance.ttft.p50)} / ${fmt(t.performance.ttft.p95)} | n=${t.performance.ttft.n} |\n| Mean usage-based output tokens/sec | ${fmt(t.performance.throughput.mean)} | n=${t.performance.throughput.n} |\n| Known charged cost USD | ${t.cost.knownUsd} | ${t.cost.unknownCount} unknown (${t.cost.unknownCount ? 'incomplete' : 'complete'}) |\n| Unknown reservations USD | ${t.cost.reservedUnknownUsd} | estimate, not bill |\n| Mean performance request cost USD | ${md(t.cost.meanPerformanceUsd)} | complete costs only |\n| Cost per successful performance sample USD | ${md(t.cost.perSuccessfulPerformanceUsd)} | complete costs only |\n\nObserved providers: ${md(JSON.stringify(t.observedProviders))}. Finish reasons: ${md(JSON.stringify(t.finishReasons))}. Errors: ${md(JSON.stringify(t.errors))}.\n\n### Check evidence\n\n| Attempt | Check | Status | Reason | Elapsed ms |\n|---|---|---|---|---:|\n${t.attempts.map(a => `| ${md(a.attemptId)} | ${md(a.checkId)} | ${a.status} | ${md(a.reasonCode ?? a.message ?? '—')} | ${fmt(a.elapsedMs)} |`).join('\n')}\n\n`;
    }
    return out + '## Limitations\n\nGateway-observed timings include routing and network. Nearest-rank p95 is unstable at small n. Cache, output lengths, model randomness and provider variants may affect results. Budget estimates are not billing caps. No production SLA, capacity, private onboarding, or official launch approval is assessed.\n';
}
export function render(r: RunData) {
    const s = aggregate(r);
    const release = releaseArtifacts(r, s);
    atomicJson(join(r.dir, 'summary.json'), s);
    atomicText(join(r.dir, 'report.md'), markdown(r, s));
    atomicText(join(r.dir, 'launch-checklist.md'), release.checklist);
    atomicText(join(r.dir, 'release-notes.md'), release.notes);
    return s;
}
