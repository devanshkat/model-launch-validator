<script lang="ts">
  import { onMount } from 'svelte';
  import { listRuns, compareRuns, health } from '$lib/api';
  import { duration, money, percent, shortId, dateTime, describeError } from '$lib/format';
  import type { Run, Comparison } from '$lib/types';
  import Badge from '$lib/Badge.svelte';
  import Notice from '$lib/Notice.svelte';

  let runs = $state<Run[]>([]);
  let comparison = $state<Comparison | null>(null);
  let total = $state(0);
  let pageNumber = $state(1);
  let busy = $state(true);
  let error = $state('');
  let storage = $state('checking');

  let latest = $derived(runs.find((r) => r.state === 'completed'));
  let m = $derived(latest?.metrics);
  let requestSeq = 0;

  async function load(n = 1) {
    const seq = ++requestSeq;

    busy = true;
    error = '';

    try {
      const result = await listRuns({ page: n, page_size: 10 });

      if (seq !== requestSeq) return;

      runs = result.items;
      total = result.total;
      pageNumber = n;

      const h = await health();

      if (seq === requestSeq) storage = h.storage;

      try {
        const c = await compareRuns();

        if (seq === requestSeq) comparison = c;
      } catch {
        if (seq === requestSeq) comparison = null;
      }
    } catch (e) {
      if (seq === requestSeq) error = describeError(e);
    } finally {
      if (seq === requestSeq) busy = false;
    }
  }

  onMount(() => {
    void load();

    return () => {
      requestSeq++;
    };
  });
</script>

<div class="page-heading">
  <div>
    <p class="eyebrow">EVALUATION OVERVIEW</p>
    <h1>Evaluation workspace</h1>
    <p class="subtitle">
      Inspect model contracts, performance evidence and defensive checks.
    </p>
  </div>
  <a class="button primary" href="/configure">＋ New evaluation</a>
</div>

<Notice
  message="Synthetic demonstration only. Inference timings and costs are virtual fixture data; no paid calls or live security claims."
/>

{#if error}
  <Notice kind="error" message={error} /><button onclick={() => load(pageNumber)}>Retry</button>
{:else if busy && !runs.length}
  <div class="empty" role="status">Loading evaluation runs…</div>
{:else}
  <div class="stats-grid">
    <div class="stat">
      <p>Saved runs</p><strong>{total}</strong><small>Storage: {storage}</small>
    </div>

    <div class="stat">
      <p>Latest check results</p>
      <strong>
        {m?.passed ?? '—'}
        <span class="muted">/ {m?.total ?? '—'}</span>
      </strong>
      <small>
        {m
          ? `${m.failed} failed · ${m.errors} errors`
          : 'No completed runs on page'}
      </small>
    </div>

    <div class="stat">
      <p>Latest p95 latency</p><strong>{duration(m?.p95_latency_ms)}</strong><small>Virtual TTFT {duration(m?.p95_ttft_ms)}</small>
    </div>

    <div class="stat">
      <p>Planned simulated cost</p><strong class="cost">{money(m?.estimated_cost_usd)}</strong>
      <small>Actual API spend $0</small>
    </div>
  </div>

  <div class="overview-grid">
    <section class="panel">
      <div class="panel-head">
        <div>
          <p class="eyebrow">RUN SIGNAL</p>
          <h2>Latest completed run</h2>
        </div>
        {#if latest}
          <div>
            <small class="muted">Core verdict</small><Badge value={latest.engine_verdict ?? latest.state} />
          </div>
        {/if}
      </div>

      {#if m && latest}
        <div class="label-line">
          <strong>{latest.config.model}</strong><span class="muted">{latest.config.scenario}</span>
        </div>
        <div
          class="meter"
          aria-label={`${m.passed} of ${m.total} checks passed`}
        >
          <div
            class="meter-pass"
            style:width={`${m.total ? m.passed / m.total * 100 : 0}%`}
          ></div>
          <div
            class="meter-fail"
            style:width={`${m.total ? m.failed / m.total * 100 : 0}%`}
          ></div>
        </div>
        <div class="detail-grid">
          <div>
            <small>Quality</small><b>{percent(m.quality_rate)}</b>
          </div>
          <div>
            <small>Request success</small><b>{percent(m.performance_success_rate)}</b>
          </div>
          <div>
            <small>Defensive contracts</small><b>{m.defensive_passed}/{m.defensive_total}</b>
          </div>
        </div>
        <a
          class="text-link"
          href={'/failures?run=' + latest.id + '&status=all'}
        >
          Inspect evidence →
        </a>
      {:else}
        <p class="muted">Run a demonstration to populate metrics.</p>
      {/if}
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <p class="eyebrow">CHANGE SIGNAL</p>
          <h2>Recent comparison</h2>
        </div>
        {#if comparison}
          <Badge value={comparison.outcome} />
        {/if}
      </div>
      {#if comparison}
        <p class="muted">
          {shortId(comparison.baseline)} → {shortId(comparison.candidate)}
        </p>
        <div class="detail-grid">
          <div>
            <small>Changed checks</small><b>{comparison.changes.length}</b>
          </div>
          <div>
            <small>Regressed metrics</small>
            <b>
              {comparison.metrics.filter((x) => x.outcome === 'REGRESSION').length}
            </b>
          </div>
        </div>
        {#if comparison.reasons.length}
          <p>{comparison.reasons[0]}</p>
        {/if}
        <a
          class="text-link"
          href={'/compare?baseline=' + comparison.baseline + '&candidate=' + comparison.candidate}
        >
          Open comparison →
        </a>
      {:else}
        <p class="muted">At least two completed runs are needed.</p>
      {/if}
    </section>
  </div>

  <section class="panel table-panel">
    <div class="panel-head">
      <div>
        <p class="eyebrow">RUN HISTORY</p>
        <h2>Evaluations</h2>
      </div>
      <button
        class="secondary"
        onclick={() => load(pageNumber)}
        disabled={busy}
      >
        Refresh
      </button>
    </div>

    {#if runs.length}
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Run / model</th>
              <th>Suites</th>
              <th>State</th>
              <th>Passed / total</th>
              <th>p95 latency</th>
              <th>Created</th>
              <th><span class="sr-only">Evidence</span></th>
            </tr>
          </thead>
          <tbody>
            {#each runs as run (run.id)}
              <tr>
                <td>
                  <strong>{run.config.model}</strong><small>{run.config.scenario} · {shortId(run.id)}</small>
                </td>
                <td>{run.config.categories.join(' + ')}</td>
                <td>
                  <Badge value={run.state} />{#if run.engine_verdict}
                    <small>Core: {run.engine_verdict}</small>
                  {/if}
                </td>
                <td>
                  {run.metrics ? `${run.metrics.passed}/${run.metrics.total}` : '—'}
                </td>
                <td>{duration(run.metrics?.p95_latency_ms)}</td>
                <td>{dateTime(run.created_at)}</td>
                <td>
                  {#if run.state === 'completed'}
                    <a
                      class="text-link"
                      href={'/failures?run=' + run.id + '&status=all'}
                    >
                      View →
                    </a>
                  {:else}
                    {run.error ?? 'Pending'}
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <span>
          Page {pageNumber} of {Math.max(1, Math.ceil(total / 10))}
        </span>
        <button
          disabled={busy || pageNumber === 1}
          onclick={() => load(pageNumber - 1)}
        >
          Previous
        </button>
        <button
          disabled={busy || pageNumber * 10 >= total}
          onclick={() => load(pageNumber + 1)}
        >
          Next
        </button>
      </div>
    {:else}
      <div class="empty">
        No runs yet.
        <a href="/configure">Configure a demonstration.</a>
      </div>
    {/if}
  </section>
{/if}
