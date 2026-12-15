from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from time import monotonic
from uuid import uuid4
import logging
from .adapter import AdapterError, summarize
from .defensive import run_defensive
from .models import (Run, RunConfig, State, Category, Comparison, Delta, MetricDelta, CheckStatus, now)

log = logging.getLogger('dashboard.jobs')


class QueueFull(Exception):
    pass


class JobService:
    def __init__(self, store, adapter):
        self.store, self.adapter = store, adapter
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='evaluation')
        self.slots = BoundedSemaphore(3)  # one worker, at most two waiting jobs
        self.comparison_slots = BoundedSemaphore(2)

    def submit(self, config):
        if not self.slots.acquire(blocking=False):
            raise QueueFull()
        try:
            run = Run(id=uuid4(), config=config, created_at=now())
            self.store.put_run(run)
            receipt = run.model_copy(deep=True)
            self.pool.submit(self._worker, run)
            return receipt
        except Exception:
            self.slots.release()
            raise

    def _worker(self, run):
        try:
            self.execute(run)
        finally:
            self.slots.release()

    def execute(self, run):
        try:
            run.state = State.RUNNING
            run.started_at = now()
            self.store.put_run(run)
            deadline = monotonic() + run.config.max_duration_seconds
            data, rows = {}, []
            if Category.CORE in run.config.categories:
                data, rows = self.adapter.evaluate(run.id, run.config, max(0.001, deadline - monotonic()))
                run.engine_run_id = data['engineRunId']
                run.engine_verdict = data['verdict']
            if Category.DEFENSIVE in run.config.categories:
                rows += run_defensive(run.id, run.config.scenario)
            if monotonic() > deadline:
                raise AdapterError('Evaluation exceeded execution deadline')
            run.metrics = summarize(data, rows)
            self.store.put_results(run.id, rows)
            run.state = State.COMPLETED
        except Exception as exc:
            # Log exception class only; never subprocess stderr, request data or credentials.
            log.warning('job_failed run=%s error_class=%s', run.id, type(exc).__name__)
            run.state = State.FAILED
            run.error = str(exc) if isinstance(exc, AdapterError) else 'Evaluation failed; inspect local service logs'
            run.metrics = None
        finally:
            run.completed_at = now()
            self.store.put_run(run)
            log.info('job_finished run=%s state=%s', run.id, run.state.value)

    def seed(self):
        if self.store.list_runs(1, 1)[1]:
            return
        for scenario in ('baseline', 'regressed'):
            run = Run(id=uuid4(), config=RunConfig(scenario=scenario), created_at=now())
            self.execute(run)
            if run.state != State.COMPLETED:
                raise RuntimeError('Offline seed failed; build engine before starting dashboard')

    def close(self):
        self.pool.shutdown(wait=True, cancel_futures=False)

    def compare(self, a, b):
        reasons = []
        if a.state != State.COMPLETED or b.state != State.COMPLETED:
            reasons.append('Both runs must be completed')
        if a.id == b.id:
            reasons.append('Select two distinct runs')
        if a.source != b.source:
            reasons.append('Evidence provenance differs')
        if a.config.model != b.config.model or a.config.categories != b.config.categories:
            reasons.append('Model or selected suites differ')
        if a.suite_version != b.suite_version:
            reasons.append('Defensive methodology differs')
        if reasons:
            return Comparison(baseline=a.id, candidate=b.id, outcome='INCONCLUSIVE', reasons=reasons)
        if not self.comparison_slots.acquire(blocking=False):
            raise QueueFull()
        try:
            return self._compare(a, b)
        finally:
            self.comparison_slots.release()

    def _compare(self, a, b):
        left = {r.case_key: r for r in self.store.list_results(a.id, 1, 100)[0]}
        right = {r.case_key: r for r in self.store.list_results(b.id, 1, 100)[0]}
        if set(left) != set(right) or not left or len(left) != a.metrics.total or len(right) != b.metrics.total:
            return Comparison(
                baseline=a.id,
                candidate=b.id,
                outcome='INCONCLUSIVE',
                reasons=['Case evidence is incomplete or differs']
            )
        # Reuse the authoritative engine comparison. Cases are descriptive; do not classify
        # raw flips as regression if the engine marks them inconclusive.
        metrics = []
        reasons = []
        outcome = 'NO_REGRESSION'
        if Category.CORE in a.config.categories:
            try:
                result = self.adapter.compare(a.id, b.id)
            except AdapterError:
                return Comparison(
                    baseline=a.id,
                    candidate=b.id,
                    outcome='INCONCLUSIVE',
                    reasons=['Engine comparison evidence unavailable']
                )
            reasons = list(result['reasons'])
            if reasons:
                return Comparison(baseline=a.id, candidate=b.id, outcome='INCONCLUSIVE', reasons=reasons)
            outcome = result['outcome']
            metrics = [MetricDelta(
                metric=m['metric'],
                baseline=m['baseline'],
                candidate=m['candidate'],
                outcome=m['outcome'],
                reason=m['reason']
            ) for m in result['metrics']]
        changes = [Delta(
            case_key=k,
            check=right[k].check,
            baseline=left[k].status,
            candidate=right[k].status,
            baseline_ms=left[k].elapsed_ms,
            candidate_ms=right[k].elapsed_ms
        ) for k in sorted(left) if left[k].status != right[k].status]
        # Defensive suite uses fixed deterministic ground truth, not latency regression.
        defensive = [k for k, r in left.items() if r.category == 'defensive']
        for k in defensive:
            before, after = left[k].status, right[k].status
            if before not in (CheckStatus.PASS, CheckStatus.FAIL) or after not in (CheckStatus.PASS, CheckStatus.FAIL):
                state = 'INCONCLUSIVE'
            else:
                state = 'REGRESSION' if before == CheckStatus.PASS and after == CheckStatus.FAIL else 'NO_REGRESSION'
            metrics.append(MetricDelta(
                metric=k,
                baseline=float(before == CheckStatus.PASS),
                candidate=float(after == CheckStatus.PASS),
                outcome=state,
                reason='Deterministic mock contract (not live model safety)'
            ))
        if any(m.outcome == 'REGRESSION' for m in metrics):
            outcome = 'REGRESSION'
        elif any(m.outcome == 'INCONCLUSIVE' for m in metrics):
            outcome = 'INCONCLUSIVE'
        return Comparison(
            baseline=a.id,
            candidate=b.id,
            outcome=outcome,
            reasons=reasons,
            changes=changes,
            metrics=metrics
        )
