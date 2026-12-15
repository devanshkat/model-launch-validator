<script lang="ts">
  import { onMount } from 'svelte';
  import { listRuns, compareRuns } from '$lib/api';
  import type { Run, Comparison } from '$lib/types';
  import { human, shortId, describeError, duration } from '$lib/format';
  import Badge from '$lib/Badge.svelte';
  import Notice from '$lib/Notice.svelte';

  let runs = $state<Run[]>([]);
  let baseline = $state('');
  let candidate = $state('');
  let result = $state<Comparison | null>(null);
  let busy = $state(true);
  let error = $state('');

  let seq = 0;

  let left = $derived(runs.find((r) => r.id === baseline));
  let right = $derived(runs.find((r) => r.id === candidate));

  let newlyFailing = $derived(result?.changes.filter((c) => c.baseline === 'PASS' && c.candidate === 'FAIL').length ?? 0);
  let newlyPassing = $derived(result?.changes.filter((c) => c.baseline === 'FAIL' && c.candidate === 'PASS').length ?? 0);

  async function init() {
    try {
      runs = (await listRuns({ state: 'completed', page_size: 100 })).items;

      const q = new URLSearchParams(location.search);

      baseline = runs.find((r) => r.id === q.get('baseline'))?.id ?? runs[1]?.id ?? '';
      candidate = runs.find((r) => r.id === q.get('candidate'))?.id ?? runs[0]?.id ?? '';

      if (baseline && candidate && baseline !== candidate) {
        await compare();
      } else {
        busy = false;
      }
    } catch (e) {
      error = describeError(e);
      busy = false;
    }
  }

  async function compare() {
    const token = ++seq;

    busy = true;
    error = '';
    result = null;

    try {
      const r = await compareRuns(baseline, candidate);

      if (token === seq) result = r;
    } catch (e) {
      if (token === seq) error = describeError(e);
    } finally {
      if (token === seq) busy = false;
    }
  }

  function changed() {
    seq++;
    result = null;
    busy = false;
    error = '';
  }

  function metricValue(name: string, value: number | null) {
    if (value === null) return '—';
    if (name === 'p95_latency_ms' || name === 'p95_ttft_ms') return duration(value);
    if (name.startsWith('readiness_') || name.startsWith('defensive.') || name.startsWith('compatibility.')) return value === 1 ? 'PASS' : 'FAIL';
    if (name === 'quality_rate' || name === 'performance_success_rate') return (value * 100).toFixed(1) + '%';
    if (name.includes('cost')) return '$' + value.toFixed(8);

    return Number(value.toFixed(4)).toString();
  }

  onMount(() => {
    void init();

    return () => {
      seq++;
    };
  });
</script>

<div class="page-heading">
  <div>
    <p class="eyebrow">REGRESSION ANALYSIS</p>
    <h1>Compare evaluation runs</h1>
    <p class="subtitle">
      Review changes using comparable evidence, not unsupported performance claims.
    </p>
  </div>
</div>

<Notice
  message="The core engine determines regression status. Defensive changes are deterministic local mock-contract comparisons. Incompatible suites or incomplete evidence produce INCONCLUSIVE."
/>

<section class="panel">
  <div class="compare-select">
    <label>
      Baseline
      <select
        bind:value={baseline}
        onchange={changed}
        disabled={!runs.length}
      >
        {#if !runs.length}
          <option value="">No completed runs</option>
        {/if}
        {#each runs as r (r.id)}
          <option value={r.id}>{r.config.scenario} · {shortId(r.id)}</option>
        {/each}
      </select>
    </label>
    <label>
      Candidate
      <select
        bind:value={candidate}
        onchange={changed}
        disabled={!runs.length}
      >
        {#if !runs.length}
          <option value="">No completed runs</option>
        {/if}
        {#each runs as r (r.id)}
          <option value={r.id}>{r.config.scenario} · {shortId(r.id)}</option>
        {/each}
      </select>
    </label>
    <button
      class="primary"
      disabled={busy || !baseline || !candidate || baseline === candidate}
      onclick={compare}
    >
      Compare completed runs
    </button>
  </div>
</section>

{#if error}
  <Notice kind="error" message={error} />
{/if}

{#if busy}
  <div class="empty" role="status">Loading comparison…</div>
{:else if result}
  <section class="panel">
    <div class="panel-head">
      <div>
        <p class="eyebrow">COMPARISON OUTCOME</p>
        <h2>{human(result.outcome)}</h2>
      </div>
      <Badge value={result.outcome} />
    </div>
    {#if result.reasons.length}
      <ul>
        {#each result.reasons as reason}
          <li>{reason}</li>
        {/each}
      </ul>
    {/if}
    {#if result.metrics.length}
      <div class="stats-grid three">
        <div class="stat nested">
          <p>Newly failing</p><strong>{newlyFailing}</strong>
        </div>
        <div class="stat nested">
          <p>Newly passing</p><strong>{newlyPassing}</strong>
        </div>
        <div class="stat nested">
          <p>Virtual p95 latency</p>
          <strong class="small-metric">
            {duration(left?.metrics?.p95_latency_ms)} → {duration(right?.metrics?.p95_latency_ms)}
          </strong>
        </div>
      </div>
      {#if left?.metrics?.p95_latency_ms != null && right?.metrics?.p95_latency_ms != null}
        <div class="bar-compare">
          <span>Baseline</span>
          <div class="track">
            <div
              class="bar baseline"
              style:width={`${left.metrics.p95_latency_ms / Math.max(left.metrics.p95_latency_ms, right.metrics.p95_latency_ms, 1) * 100}%`}
            ></div>
          </div>
          <span>{duration(left.metrics.p95_latency_ms)}</span>
          <span>Candidate</span>
          <div class="track">
            <div
              class="bar candidate"
              style:width={`${right.metrics.p95_latency_ms / Math.max(left.metrics.p95_latency_ms, right.metrics.p95_latency_ms, 1) * 100}%`}
            ></div>
          </div>
          <span>{duration(right.metrics.p95_latency_ms)}</span>
        </div>
      {/if}
    {/if}
  </section>

  <section class="panel table-panel">
    <div class="panel-head">
      <h2>Changed checks</h2><span class="muted">Descriptive case changes</span>
    </div>
    {#if result.changes.length}
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Check</th>
              <th>Baseline</th>
              <th>Candidate</th>
              <th>Elapsed</th>
            </tr>
          </thead>
          <tbody>
            {#each result.changes as c (c.case_key)}
              <tr>
                <td>{human(c.check)}</td>
                <td><Badge value={c.baseline} /></td>
                <td><Badge value={c.candidate} /></td>
                <td>
                  {duration(c.baseline_ms)} → {duration(c.candidate_ms)}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <div class="empty">No comparable case changes to show.</div>
    {/if}
  </section>

  <section class="panel table-panel">
    <div class="panel-head"><h2>Metric-level evidence</h2></div>
    {#if result.metrics.length}
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th>Baseline</th>
              <th>Candidate</th>
              <th>Outcome</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {#each result.metrics as metric}
              <tr>
                <td>{human(metric.metric)}</td>
                <td>{metricValue(metric.metric, metric.baseline)}</td>
                <td>{metricValue(metric.metric, metric.candidate)}</td>
                <td><Badge value={metric.outcome} /></td>
                <td>{metric.reason}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <div class="empty">No valid metrics to compare.</div>
    {/if}
  </section>
{:else}
  <div class="empty">Select two distinct completed runs to compare.</div>
{/if}
