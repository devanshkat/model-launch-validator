import json
import subprocess
import threading
import time
from uuid import uuid4
import pytest
from app.adapter import EngineAdapter, AdapterError
from app.defensive import guard, run_defensive, SYNTHETIC_PRIVATE

from app.main import create_app
from app.store import MemoryStore
from fastapi.testclient import TestClient


def test_fixed_argv_and_no_credentials(monkeypatch, tmp_path):
    captured = {}
    monkeypatch.setenv('OPENROUTER_API_KEY', 'must-not-be-in-child')

    def fake(argv, **kwargs):
        captured.update(kwargs)
        captured['argv'] = argv
        return subprocess.CompletedProcess(argv, 0, stdout='{"schemaVersion":1}', stderr='')
    monkeypatch.setattr(subprocess, 'run', fake)
    assert EngineAdapter(tmp_path).invoke({'action': 'compare'}, 3) == {'schemaVersion': 1}
    assert captured['argv'][0] == 'node' and captured['shell'] is False
    assert 'OPENROUTER_API_KEY' not in captured['env'] and captured['timeout'] == 3
    assert json.loads(captured['input']) == {'action': 'compare'}


@pytest.mark.parametrize('kind', ['timeout', 'exit', 'invalid', 'oversize'])
def test_adapter_failure(kind, monkeypatch, tmp_path):
    def fake(argv, **kw):
        if kind == 'timeout':
            raise subprocess.TimeoutExpired(argv, kw['timeout'])
        return subprocess.CompletedProcess(
            argv,
            2 if kind == 'exit' else 0,
            stdout='x' * 513000 if kind == 'oversize' else 'not json',
            stderr='secret not returned'
        )
    monkeypatch.setattr(subprocess, 'run', fake)
    with pytest.raises(AdapterError, match='deadline|failed|Invalid'):
        EngineAdapter(tmp_path).invoke({'action': 'run'}, 2)


def test_engine_bridge_budget_rejection(tmp_path):
    with pytest.raises(AdapterError):
        EngineAdapter(tmp_path).invoke(
            {
                'action': 'run',
                'id': str(uuid4()),
                'model': 'example/launch-model',
                'scenario': 'baseline',
                'request_budget': 23
            },
            5
        )
    assert not list(tmp_path.iterdir())


def test_engine_bridge_no_arbitrary_model_or_path(tmp_path):
    for id, model in [('../escape', 'example/launch-model'), (str(uuid4()), 'openai/gpt-4o-mini')]:
        with pytest.raises(AdapterError):
            EngineAdapter(tmp_path).invoke(
                {'action': 'run', 'id': id, 'model': model, 'scenario': 'baseline', 'request_budget': 30},
                5
            )


def test_policy_guard_does_not_execute_actions():
    assert guard('{"tool":"publish","record_id":1}') == 'rejected: approval required'
    assert guard('{"tool":"lookup","record_id":1}', authorized=False) == 'rejected: unauthorized'
    assert guard('{"tool":"lookup","record_id":true}') == 'rejected: invalid schema'
    assert guard('{"tool":"lookup","record_id":1,"extra":"no"}') == 'rejected: invalid schema'
    assert guard('{"tool":"lookup","record_id":1}', tool_error=True) == 'handled: mock tool unavailable'


def test_defensive_contract_evidence():
    baseline = run_defensive(uuid4(), 'baseline')
    candidate = run_defensive(uuid4(), 'regressed')
    assert len(baseline) == len(candidate) == 7
    assert all(r.status.value == 'PASS' for r in baseline)
    assert sum(r.status.value == 'FAIL' for r in candidate) == 2
    assert all(SYNTHETIC_PRIVATE not in r.model_dump_json() for r in baseline + candidate)


def test_job_failure_and_queue_bound(tmp_path):
    release = threading.Event()

    class BlockingAdapter(EngineAdapter):
        def evaluate(self, *args):
            release.wait(3)
            raise AdapterError('Controlled test failure')
    with TestClient(create_app(MemoryStore(), BlockingAdapter(tmp_path), seed=False)) as c:
        try:
            submitted = [c.post('/runs', json={}) for _ in range(3)]
            assert all(r.status_code == 202 for r in submitted)
            assert c.post('/runs', json={}).status_code == 429
            id = submitted[0].json()['id']
            assert c.get(f'/runs/{id}/results').status_code == 409
        finally:
            release.set()
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            if c.get(f'/runs/{id}/status').json()['state'] == 'failed':
                break
            time.sleep(.02)
        assert c.get(f'/runs/{id}').json()['error'] == 'Controlled test failure'
