import { md } from '../storage/redact.js';
import type { RunData } from '../storage/run-store.js';
import type { Summary } from './aggregate.js';
const manual = [
    'Provider contact and approval',
    'Contract, privacy and data retention',
    'Production quotas and capacity',
    'Billing and invoicing',
    'Rollout approval and date',
    'Production monitoring and rollback ownership',
    'Versioning, migration and deprecation communication',
    'Announcement review'
];
export function releaseArtifacts(r: RunData, s: Summary) {
    const notice = s.notice ? `**${s.notice}**\n\n` : '';
    let checklist = `# Launch checklist\n\n${notice}Advisory public-API proxy: **${s.verdict}**. Owner: TBD. Date: TBD.\n\nEvidence: [report](report.md) · [attempts](attempts.jsonl) · [discovery](discovery.json)\n\n`;
    for (const t of s.targets) {
        checklist += `## ${md(t.target.providerTag ?? 'gateway')}\n\n| Automated gate | Status | Evidence |\n|---|---|---|\n`;
        for (const [name, prefix] of [
            ['Catalog identity and pricing', 'metadata'],
            ['Base chat', 'chat.'],
            ['Streaming', 'stream.'],
            ['Tools', 'tools.'],
            ['Structured schema', 'structured.'],
            ['Quality case assertions', 'quality.'],
            ['Performance request completion', 'performance.sample'],
            ['Performance warmups', 'performance.warmup']
        ]) {
            const a = t.attempts.filter(x => x.checkId.startsWith(prefix));
            const status = !a.length ? 'N/A' : a.some(x => x.status === 'FAIL' || x.status === 'ERROR') ? 'FAIL' : a.every(x => x.status === 'PASS') ? 'PASS' : a.every(x => x.reasonCode === 'not_advertised') ? 'N/A' : 'REVIEW';
            checklist += `| ${name} | ${status} | ${md(a.map(x => x.attemptId).join(', '))} |\n`;
        }
        const gateStatus = (codes: string[], extraReview: boolean) => t.findings.some(f => f.severity === 'blocker' && codes.includes(f.code)) ? 'FAIL' : extraReview || t.findings.some(f => f.severity === 'review' && codes.some(code => f.code === code || f.code === code + '_unavailable')) ? 'REVIEW' : 'PASS';
        const qStatus = gateStatus(['quality_rate'], t.quality.planned === 0 || !r.config.checks.includes('quality'));
        const pStatus = gateStatus(['performance_success', 'p95_latency', 'p95_ttft', 'insufficient_samples', 'missing_ttft', 'warmup_failure'], !r.config.checks.includes('performance'));
        checklist += `| Quality threshold gate | ${qStatus} | ${t.quality.passed}/${t.quality.planned} planned cases; summary.json |\n| Performance threshold gate | ${pStatus} | Success rate, p95 elapsed/first text, sample sufficiency; summary.json |\n`;
        checklist += `| Usage and error telemetry | ${t.cost.unknownCount || t.findings.some(f => f.code === 'missing_telemetry') ? 'REVIEW' : 'PASS'} | summary.json |\n| Threshold gates | ${t.verdict === 'READY' ? 'PASS' : t.verdict === 'BLOCKED' ? 'FAIL' : 'REVIEW'} | summary.json |\n| Regression review | REVIEW | Compare against validated baseline manually |\n\n`;
    }
    checklist += '## Manual gates — NOT VERIFIED\n\n' + manual.map(x => `- [ ] ${x} — Owner TBD / Date TBD`).join('\n') + '\n\n## Proposed human-owned rollout / rollback\n\n- Review evidence, resolve blockers and obtain manual approvals before a canary.\n- Monitor error rates, latency, costs and routing against approved thresholds.\n- Stop rollout and revert to the approved prior configuration if gates fail; notify owners and record incident evidence.\n';
    let notes = `# Release notes — DRAFT / UNPUBLISHED\n\n${notice}Model: ${md(r.discovery.model.id)}. Snapshot: ${md(r.discovery.observedAt)}. Advisory verdict: ${s.verdict}. No actual launch or provider onboarding is implied.\n\n`;
    for (const [i, t] of s.targets.entries()) {
        const p = r.plan.targets[i];
        notes += `## ${md(t.target.providerTag ?? 'gateway')}\n\nAdvertised tools: ${p.tools}; strict schema: ${p.structured}. Tool mode: ${p.forced ? 'forced' : 'auto'}. Tested checks: ${md(t.attempts.filter(a => a.status === 'PASS').map(a => a.checkId).filter((x, i, a) => a.indexOf(x) === i).join(', '))}.\n\nPrice snapshot (USD/token prompt/completion; request fee USD/request):\n\n${p.endpoints.map(e => `- ${md(e.tag)}: ${md(JSON.stringify({ ...e.pricing, ...(e.pricingOverrides ? { overrides: e.pricingOverrides } : {}) }))}`).join('\n')}\n\nObserved p95 elapsed: ${md(t.performance.latency.p95)} ms, n=${t.performance.latency.n}; p95 first text: ${md(t.performance.ttft.p95)} ms. Small synthetic task suite and gateway timing do not establish production performance.\n\nUnresolved: ${md(t.findings.filter(f => f.severity !== 'info').map(f => f.action).join('; ') || 'Manual approvals remain outstanding')}. Breaking changes: not assessed here; see comparison if available.\n\n`;
    }
    return { checklist, notes };
}
