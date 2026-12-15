import { join } from 'node:path';
import { Client } from '../api/client.js';
import { parseConfig, loadDataset } from '../config.js';
import { discover } from '../discovery/catalog.js';
import { makePlan } from '../planning/planner.js';
import { run } from '../runner/runner.js';
import { render } from '../reports/markdown.js';
import { writeComparison } from '../reports/compare.js';
import { atomicJson, uniqueDir, NOTICE } from '../storage/run-store.js';
import { MODEL, PROVIDER, VirtualClock, fixtureTransport } from './transport.js';
export async function demo(root: string, progress: (s: string) => void = () => { }) {
    const dir = uniqueDir(root);
    const c = parseConfig({ model: MODEL, providers: [PROVIDER], outDir: join(dir, 'runs'), requestsPerMinute: 60 });
    const ds = loadDataset(c);
    const execute = async (regression: boolean) => {
        const clock = new VirtualClock();
        const client = new Client(fixtureTransport(ds, clock, regression), clock);
        const d = await discover(path => client.get(path), c.model);
        const p = makePlan(c, d, ds);
        const data = await run(c, d, p, client, 'demo', new AbortController().signal, progress);
        return { data, summary: render(data) };
    };
    const baseline = await execute(false), candidate = await execute(true);
    const comparison = writeComparison(baseline.data, candidate.data, join(dir, 'comparisons'));
    if (baseline.summary.verdict !== 'READY' || candidate.summary.verdict !== 'BLOCKED' || comparison.comparison.outcome !== 'REGRESSION')
        throw new Error('Synthetic demo did not produce expected outcomes');
    const result = {
        notice: NOTICE,
        dir,
        baseline: baseline.data.dir,
        baselineVerdict: baseline.summary.verdict,
        candidate: candidate.data.dir,
        candidateVerdict: candidate.summary.verdict,
        comparison: comparison.dir,
        outcome: comparison.comparison.outcome
    };
    atomicJson(join(dir, 'demo-index.json'), result);
    return result;
}
