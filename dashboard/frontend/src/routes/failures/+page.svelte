<script lang="ts">
  import { onMount } from 'svelte';
  import { listRuns, listResults, getRun, saveReview } from '$lib/api';
  import type { Run, Result, ReviewState } from '$lib/types';
  import { duration, shortId, human, describeError } from '$lib/format';
  import Badge from '$lib/Badge.svelte';
  import Notice from '$lib/Notice.svelte';

  let runs = $state<Run[]>([]);
  let runId = $state('');
  let run = $state<Run | null>(null);
  let status = $state('FAIL');
  let category = $state('');
  let sort = $state('case');
  let pageNumber = $state(1);
  let total = $state(0);
  let rows = $state<Result[]>([]);
  let selected = $state<Result | null>(null);
  let reviewState = $state<ReviewState>('unreviewed');
  let note = $state('');
  let busy = $state(true);
  let saving = $state(false);
  let error = $state('');
  let saved = $state('');

  let seq = 0;

  async function init() {
    busy = true;

    try {
      const data = await listRuns({ state: 'completed', page_size: 100 });

      runs = data.items;

      const q = new URLSearchParams(location.search);

      if (q.get('status') === 'all') status = '';

      runId = runs.find((r) => r.id === q.get('run'))?.id ?? runs[0]?.id ?? '';

      if (runId) {
        await load(1);
      } else {
        busy = false;
      }
    } catch (e) {
      error = describeError(e);
      busy = false;
    }
  }

  async function load(n = 1) {
    const id = runId, token = ++seq;

    busy = true;
    selected = null;
    saved = '';
    error = '';

    try {
      if (!id) {
        rows = [];
        total = 0;
        run = null;

        return;
      }

      const [data, meta] = await Promise.all([
        listResults(id, {
          page: n,
          page_size: 10,
          sort,
          ...(status ? { status } : {}),
          ...(category ? { category } : {})
        }),
        getRun(id)
      ]);

      if (token !== seq) return;

      rows = data.items;
      total = data.total;
      pageNumber = n;
      run = meta;
    } catch (e) {
      if (token === seq) error = describeError(e);
    } finally {
      if (token === seq) busy = false;
    }
  }

  function select(row: Result) {
    selected = row;
    reviewState = row.review?.status ?? 'unreviewed';
    note = row.review?.note ?? '';
    saved = '';
  }

  async function review(e: SubmitEvent) {
    e.preventDefault();

    if (!selected || saving) return;

    const id = selected.id;

    saving = true;
    error = '';

    try {
      const result = await saveReview(id, reviewState, note);

      rows = rows.map((r) => r.id === id ? { ...r, review: result } : r);

      if (selected?.id === id) {
        selected = { ...selected, review: result };
        saved = 'Review saved.';
      }
    } catch (e) {
      error = describeError(e);
    } finally {
      saving = false;
    }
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
    <p class="eyebrow">EVIDENCE EXPLORER</p>
    <h1>Inspect evaluation results</h1>
    <p class="subtitle">
      Filter results, inspect observed behavior, and record human review.
    </p>
  </div>
</div>

<Notice
  message="Evidence is synthetic. Response text is rendered as text, never executable markup. Reviews record disposition without changing evaluation scores."
/>

<section class="panel">
  <div class="filter-grid">
    <label>
      Run
      <select
        bind:value={runId}
        onchange={() => load(1)}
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
      Check status
      <select bind:value={status} onchange={() => load(1)}>
        <option value="">All statuses</option>
        <option value="FAIL">FAIL</option>
        <option value="ERROR">ERROR</option>
        <option value="PASS">PASS</option>
        <option value="SKIP">SKIP</option>
      </select>
    </label>
    <label>
      Category
      <select bind:value={category} onchange={() => load(1)}>
        <option value="">All categories</option>{#each [
          'metadata',
          'compatibility',
          'quality',
          'warmup',
          'performance',
          'defensive'
        ] as c}
          <option value={c}>{human(c)}</option>
        {/each}
      </select>
    </label>
    <label>
      Sort
      <select bind:value={sort} onchange={() => load(1)}>
        <option value="case">Case identifier</option>
        <option value="latency">Highest latency</option>
      </select>
    </label>
  </div>
  {#if run}
    <div class="label-line muted">
      <span>
        {run.config.model} · {run.config.categories.join(' + ')} · budget {run.config.request_budget}
      </span>
      <Badge value={run.engine_verdict ?? run.state} />
    </div>
  {/if}
</section>

{#if error}
  <Notice kind="error" message={error} />
{/if}

<div class="explorer-grid">
  <section class="panel table-panel">
    <div class="panel-head">
      <div>
        <p class="eyebrow">FILTERED RESULTS</p>
        <h2>{total} {total === 1 ? 'result' : 'results'}</h2>
      </div>
    </div>
    {#if busy}
      <div class="empty" role="status">Loading evidence…</div>
    {:else if rows.length}
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Check</th>
              <th>Result</th>
              <th>Latency</th>
              <th>Review</th>
            </tr>
          </thead>
          <tbody>
            {#each rows as row (row.id)}
              <tr class:chosen={selected?.id === row.id}>
                <td>
                  <button class="link-button" onclick={() => select(row)}>
                    {human(row.check)}
                  </button>
                  <small>{row.category} · {row.case_key}</small>
                </td>
                <td><Badge value={row.status} /></td>
                <td>
                  {duration(row.elapsed_ms)}<small>{row.timing_source}</small>
                </td>
                <td>
                  <Badge value={row.review?.status ?? 'unreviewed'} />
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <span>
          Page {pageNumber} / {Math.max(1, Math.ceil(total / 10))}
        </span>
        <button
          disabled={pageNumber <= 1 || busy}
          onclick={() => load(pageNumber - 1)}
        >
          Previous
        </button>
        <button
          disabled={pageNumber * 10 >= total || busy}
          onclick={() => load(pageNumber + 1)}
        >
          Next
        </button>
      </div>
    {:else}
      <div class="empty">No matching results. Try another run or filter.</div>
    {/if}
  </section>

  <section class="panel evidence-panel">
    <p class="eyebrow">CASE DETAIL</p>{#if selected}
      <div class="panel-head">
        <h2>{human(selected.check)}</h2><Badge value={selected.status} />
      </div>
      <dl class="key-values">
        <dt>Failure category</dt>
        <dd>{selected.failure_category ?? 'None'}</dd>
        <dt>Case</dt>
        <dd>{selected.case_key}</dd>
        <dt>Latency</dt>
        <dd>
          {duration(selected.elapsed_ms)} ({selected.timing_source})
        </dd>
        <dt>TTFT</dt>
        <dd>{duration(selected.ttft_ms)}</dd>
      </dl>
      <h3>Expected behavior</h3><pre>{selected.expected}</pre><h3>Observed behavior</h3><pre>{selected.observed}</pre><h3>Assertion evidence</h3>
      <ul class="assertions">
        {#each selected.evidence as evidence}
          <li>{evidence}</li>
        {/each}
      </ul>
      {#if selected.status === 'FAIL' || selected.status === 'ERROR'}
        <form class="form review-form" onsubmit={review}>
          <h3>Human review</h3>
          <label>
            Review disposition
            <select bind:value={reviewState} disabled={saving}>
              <option value="unreviewed">Unreviewed</option>
              <option value="confirmed">Confirmed</option>
              <option value="dismissed">Dismissed</option>
              <option value="needs_investigation">Needs investigation</option>
            </select>
          </label>
          <label>
            Review note
            <textarea
              maxlength="1000"
              rows="3"
              bind:value={note}
              disabled={saving}
              placeholder="Synthetic observations only; do not enter secrets."
            ></textarea>
          </label>
          <button class="primary" disabled={saving} type="submit">
            {saving ? 'Saving…' : 'Save review'}
          </button>
          <p aria-live="polite" class="success-text">{saved}</p>
        </form>
      {/if}
    {:else}
      <div class="empty">Select a check to inspect evidence.</div>
    {/if}
  </section>
</div>
