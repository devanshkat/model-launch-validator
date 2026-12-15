<script lang="ts">
  import { onDestroy } from 'svelte';
  import { submitRun, getStatus, getRun } from '$lib/api';
  import { describeError, shortId } from '$lib/format';
  import type { Run, RunConfig, Category } from '$lib/types';
  import Badge from '$lib/Badge.svelte';
  import Notice from '$lib/Notice.svelte';

  let core = $state(true);
  let defensive = $state(true);
  let scenario = $state<'baseline' | 'regressed'>('baseline');
  let model = $state<'example/launch-model'>('example/launch-model');
  let budget = $state(30);
  let seconds = $state(15);
  let running = $state(false);
  let error = $state('');
  let run = $state<Run | null>(null);

  let active = true;
  let pending: ReturnType<typeof setTimeout> | undefined;

  let categories = $derived([
    ...(core ? ['core' as Category] : []),
    ...(defensive ? ['defensive' as Category] : [])
  ]);

  let invalid = $derived(
    !categories.length ||
    !Number.isInteger(budget) ||
    budget < 0 ||
    budget > 60 ||
    (core && budget < 24) ||
    !Number.isInteger(seconds) ||
    seconds < 2 ||
    seconds > 60
  );

  async function poll(id: string, remaining = 400) {
    if (!active) return;

    try {
      const s = await getStatus(id);

      if (!active) return;
      if (run) run = { ...run, state: s.state, error: s.error };

      if (s.state === 'completed' || s.state === 'failed') {
        run = await getRun(id);
        running = false;

        return;
      }

      if (remaining <= 0) {
        running = false;
        error = 'Job is still pending; check Overview.';

        return;
      }

      pending = setTimeout(
        () => {
          void poll(id, remaining - 1);
        },
        500
      );
    } catch (e) {
      if (active) {
        running = false;
        error = describeError(e);
      }
    }
  }

  async function start(e: SubmitEvent) {
    e.preventDefault();

    if (running || invalid) return;

    error = '';
    run = null;
    running = true;

    const config: RunConfig = {
      model,
      mode: 'demo',
      scenario,
      categories,
      request_budget: budget,
      max_duration_seconds: seconds
    };

    try {
      const r = await submitRun(config);

      if (!active) return;

      run = r;
      void poll(r.id);
    } catch (e) {
      if (active) {
        running = false;
        error = describeError(e);
      }
    }
  }

  onDestroy(() => {
    active = false;

    if (pending) clearTimeout(pending);
  });
</script>

<div class="page-heading">
  <div>
    <p class="eyebrow">NEW EVALUATION</p>
    <h1>Configure a run</h1>
    <p class="subtitle">
      A bounded, credential-free job using the existing evaluation engine.
    </p>
  </div>
</div>

<Notice
  message="Only the synthetic model and local mock checks are enabled. The original CLI remains available for explicitly authorized live inference outside the dashboard."
/>

<div class="config-grid">
  <form class="panel form" onsubmit={start}>
    <div class="panel-head">
      <h2>Evaluation configuration</h2><span class="badge neutral">Local only</span>
    </div>

    <label>
      Model
      <select bind:value={model} disabled={running}>
        <option value="example/launch-model">example/launch-model (synthetic)</option>
      </select>
    </label>

    <label>
      Fixture profile
      <select bind:value={scenario} disabled={running}>
        <option value="baseline">Baseline — expected behavior</option>
        <option value="regressed">Regressed — intentional fixture failures</option>
      </select>
    </label>

    <fieldset>
      <legend>Evaluation suites</legend>
      <label class="check-option">
        <input
          type="checkbox"
          bind:checked={core}
          disabled={running}
        />
        <span>
          <strong>Core engine</strong>
          <small>
            Metadata, chat, streaming, tools, schema, quality and performance. 24 simulated requests.
          </small>
        </span>
      </label>
      <label class="check-option">
        <input
          type="checkbox"
          bind:checked={defensive}
          disabled={running}
        />
        <span>
          <strong>Defensive contracts</strong>
          <small>
            Seven deterministic checks with inert tools and synthetic data.
          </small>
        </span>
      </label>
    </fieldset>

    <div class="two-fields">
      <label>
        Request budget
        <input
          type="number"
          min={core ? 24 : 0}
          max="60"
          step="1"
          bind:value={budget}
          disabled={running}
          required
        />
      </label>
      <label>
        Execution limit (seconds)
        <input
          type="number"
          min="2"
          max="60"
          step="1"
          bind:value={seconds}
          disabled={running}
          required
        />
      </label>
    </div>

    {#if invalid}
      <p class="form-error" role="alert">
        Select at least one suite and provide valid limits. Core requires at least 24 requests.
      </p>
    {/if}

    {#if error}
      <Notice kind="error" message={error} />
    {/if}

    <button
      class="primary"
      type="submit"
      disabled={invalid || running}
    >
      {running ? 'Evaluation in progress…' : 'Start demonstration run'}
    </button>
  </form>

  <div class="stack">
    <section class="panel">
      <p class="eyebrow">EXECUTION POLICY</p>
      <h2>Preflight summary</h2>
      <dl class="key-values">
        <dt>Mode</dt>
        <dd>Offline / synthetic</dd>
        <dt>Planned inference</dt>
        <dd>{core ? 24 : 0}</dd>
        <dt>Local contract checks</dt>
        <dd>{defensive ? 7 : 0}</dd>
        <dt>Actual API spend</dt>
        <dd>$0</dd>
        <dt>Worker concurrency</dt>
        <dd>1</dd>
        <dt>Execution limit</dt>
        <dd>{seconds ?? '—'} seconds</dd>
      </dl>
      <p class="muted">
        The engine enforces the request budget, and the backend enforces a wall-clock execution timeout. Queue waiting time is separate.
      </p>
    </section>

    <section class="panel" aria-live="polite">
      <p class="eyebrow">JOB STATUS</p>{#if run}
        <div class="label-line">
          <strong>Run {shortId(run.id)}</strong><Badge value={run.state} />
        </div>
        {#if run.error}
          <Notice kind="error" message={run.error} />
        {/if}
        {#if run.metrics}
          <p>
            {run.metrics.passed}/{run.metrics.total} checks passed.
          </p>
          <a
            class="button secondary"
            href={'/failures?run=' + run.id + '&status=all'}
          >
            View evaluation results
          </a>
        {:else if running}
          <p class="muted">Waiting for bounded worker…</p>
        {/if}
      {:else}
        <p class="muted">Start a run to see execution status here.</p>
      {/if}
    </section>
  </div>
</div>
