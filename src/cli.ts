#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { Command, CommanderError } from 'commander';
import { Client } from './api/client.js';
import { parseConfig, readJson, loadDataset } from './config.js';
import { catalog, discover } from './discovery/catalog.js';
import { makePlan } from './planning/planner.js';
import { run } from './runner/runner.js';
import { render } from './reports/markdown.js';
import { writeComparison } from './reports/compare.js';
import { readRun } from './storage/run-store.js';
import { redact, sanitize } from './storage/redact.js';
import { demo } from './demo/scenario.js';
import type { Verdict } from './types.js';
const print = (v: unknown) => console.log(JSON.stringify(sanitize(v), null, 2));
const progress = (s: string) => console.error(redact(s));
const code = (v: Verdict) => v === 'READY' ? 0 : v === 'BLOCKED' ? 1 : 3;
function getKey() {
    if (existsSync('.env'))
        process.loadEnvFile('.env');
    return process.env.OPENROUTER_API_KEY?.trim() || undefined;
}
const program = new Command().name('mlv').description('Independent public-API launch-readiness proxy').version('1.0.0').exitOverride().configureOutput({ writeErr: s => process.stderr.write(redact(s)) });
program.command('list').option('--query <substring>').option('--limit <n>', 'display limit', '20').option('--json').action(async (o) => {
    const limit = Number(o.limit);
    if (!Number.isSafeInteger(limit) || limit < 1)
        throw new Error('Invalid --limit');
    const client = new Client();
    const rows = (await catalog(p => client.get(p), progress)).filter(m => m.id.toLowerCase().includes((o.query ?? '').toLowerCase())).sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit);
    if (o.json)
        print(rows);
    else
        for (const m of rows)
            console.log(redact(`${m.id}\tUSD/token ${m.pricing.prompt}/${m.pricing.completion}\tcontext ${m.context_length ?? 'unknown'}\t${m.supported_parameters?.join(',') ?? 'unknown'}`));
});
program.command('inspect').requiredOption('--model <id>').option('--json').action(async (o) => {
    const c = new Client();
    const d = await discover(p => c.get(p), o.model);
    print(d);
});
program.command('plan').requiredOption('--config <path>').option('--json').action(async (o) => {
    const c = parseConfig(readJson(o.config));
    const ds = loadDataset(c);
    const client = new Client(undefined, undefined, undefined, c.timeoutMs);
    const d = await discover(p => client.get(p), c.model);
    print(makePlan(c, d, ds));
});
program.command('run').requiredOption('--config <path>').option('--live').option('--model <id>').option('--provider <tag>').action(async (o) => {
    if (!o.live)
        throw new Error('Real inference requires explicit --live; use demo for offline execution');
    const key = getKey();
    if (!key)
        throw new Error('Set OPENROUTER_API_KEY or .env before live inference');
    const c = parseConfig(readJson(o.config), { model: o.model, provider: o.provider });
    const ds = loadDataset(c);
    const client = new Client(undefined, undefined, key, c.timeoutMs);
    const controller = new AbortController();
    const interrupt = () => controller.abort(new Error('SIGINT'));
    process.once('SIGINT', interrupt);
    try {
        const d = await discover(p => client.get(p, controller.signal), c.model);
        const p = makePlan(c, d, ds);
        progress(`Planned ${p.maxRequests} attempts; estimated USD ${p.estimatedCostUsd} (not a billing cap)`);
        const data = await run(c, d, p, client, 'live', controller.signal, progress);
        const s = render(data);
        print({ run: data.dir, verdict: s.verdict });
        process.exitCode = controller.signal.aborted ? 130 : code(s.verdict);
    }
    catch (e) {
        if (controller.signal.aborted) {
            process.exitCode = 130;
            progress('Interrupted before run evidence could be completed');
        }
        else
            throw e;
    }
    finally {
        process.removeListener('SIGINT', interrupt);
    }
});
program.command('report').requiredOption('--run <path>').action(o => {
    const d = readRun(o.run);
    const s = render(d);
    print({ run: d.dir, verdict: s.verdict });
});
program.command('compare').requiredOption('--baseline <path>').requiredOption('--candidate <path>').option('--allow-model-change').option('--out <path>', 'output root', 'comparisons').action(o => {
    const { dir, comparison } = writeComparison(readRun(o.baseline), readRun(o.candidate), o.out, !!o.allowModelChange);
    print({ comparison: dir, outcome: comparison.outcome });
    process.exitCode = comparison.outcome === 'REGRESSION' ? 1 : comparison.outcome === 'INCONCLUSIVE' ? 3 : 0;
});
program.command('demo').option('--out <path>', 'output root', 'examples/demo').action(async (o) => print(await demo(o.out, progress)));
try {
    await program.parseAsync();
}
catch (e) {
    if (e instanceof CommanderError) {
        process.exitCode = e.exitCode === 0 ? 0 : 2;
    }
    else {
        progress(e instanceof Error ? e.message : 'Unexpected failure');
        process.exitCode = 2;
    }
}
