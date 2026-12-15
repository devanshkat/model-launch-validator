"""Fixed argv bridge to compiled TypeScript engine. Demo-only, no credentials passed."""
import json
import os
from pathlib import Path
import subprocess
from uuid import UUID, uuid5
from .models import RunConfig, Result, Metrics, CheckStatus

REPO = Path(__file__).resolve().parents[3]
BRIDGE = REPO / 'dashboard' / 'engine' / 'adapter.mjs'


class AdapterError(Exception):
    pass


class EngineAdapter:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def invoke(self, payload: dict, timeout: float) -> dict:
        env = {
            'PATH': os.environ.get('PATH', os.defpath),
            'DASHBOARD_ARTIFACT_ROOT': str(self.root),
            'NODE_ENV': 'production'
        }
        if os.name == 'nt' and 'SystemRoot' in os.environ:
            env['SystemRoot'] = os.environ['SystemRoot']
        try:
            process = subprocess.run(
                ['node', str(BRIDGE)],
                cwd=REPO,
                input=json.dumps(payload),
                text=True,
                encoding='utf-8',
                capture_output=True,
                timeout=timeout,
                env=env,
                shell=False,
                check=False
            )
        except subprocess.TimeoutExpired as exc:
            raise AdapterError('Evaluation exceeded execution deadline') from exc
        except OSError as exc:
            raise AdapterError('Evaluation engine unavailable') from exc
        if process.returncode or len(process.stdout.encode()) > 512_000:
            raise AdapterError('Evaluation engine failed or returned oversized evidence')
        try:
            data = json.loads(process.stdout)
            if not isinstance(data, dict) or data.get('schemaVersion') != 1:
                raise ValueError('Invalid schema version')
            return data
        except (ValueError, TypeError) as exc:
            raise AdapterError('Invalid evaluation evidence') from exc

    def evaluate(self, run_id: UUID, config: RunConfig, timeout: float) -> tuple[dict, list[Result]]:
        data = self.invoke(
            {
                'action': 'run',
                'id': str(run_id),
                'model': config.model,
                'scenario': config.scenario,
                'request_budget': config.request_budget
            },
            timeout
        )
        if data['requests'] > config.request_budget or data['plannedRequests'] > config.request_budget:
            raise AdapterError('Engine exceeded request budget')
        rows = []
        for a in data['attempts']:
            key = a['attemptId']
            assertions = a['assertions']
            expected = a['expected']
            if isinstance(expected, str):
                expected_text = expected
            elif expected is not None:
                expected_text = json.dumps(expected, ensure_ascii=False)
            else:
                expected_text = '; '.join(
                    x['detail'] for x in assertions if x['id'] != 'literal_diagnostic'
                )
            observed = a['responseText'] if a['responseText'] is not None else a['reasonCode'] or a['status']
            rows.append(Result(
                id=uuid5(run_id, key),
                run_id=run_id,
                case_key=key,
                check=a['checkId'],
                category=a['phase'],
                status=a['status'],
                expected=expected_text or 'Engine contract check',
                observed=observed,
                failure_category=a['reasonCode'],
                evidence=[f"{x['id']}: {'PASS' if x['passed'] else 'FAIL'} — {x['detail']}" for x in assertions],
                elapsed_ms=a['elapsedMs'],
                ttft_ms=a['ttftMs'],
                timing_source='virtual' if a['elapsedMs'] is not None else 'not_measured'
            ))
        return data, rows

    def compare(self, baseline: UUID, candidate: UUID) -> dict:
        return self.invoke({'action': 'compare', 'baseline': str(baseline), 'candidate': str(candidate)}, 5)


def summarize(data: dict, rows: list[Result]) -> Metrics:
    counts = {s: sum(r.status == s for r in rows) for s in CheckStatus}
    defense = [r for r in rows if r.category == 'defensive']
    return Metrics(
        passed=counts[CheckStatus.PASS],
        failed=counts[CheckStatus.FAIL],
        errors=counts[CheckStatus.ERROR],
        skipped=counts[CheckStatus.SKIP],
        total=len(rows),
        requests=data.get('requests', 0),
        planned_requests=data.get('plannedRequests', 0),
        estimated_cost_usd=data.get('estimatedCostUsd', '0'),
        simulated_cost_usd=data.get('simulatedCostUsd', '0'),
        unknown_cost_count=data.get('unknownCostCount', 0),
        p95_latency_ms=data.get('p95LatencyMs'),
        p95_ttft_ms=data.get('p95TtftMs'),
        quality_rate=data.get('qualityRate'),
        performance_success_rate=data.get('performanceSuccessRate'),
        defensive_passed=sum(r.status == CheckStatus.PASS for r in defense),
        defensive_total=len(defense)
    )
