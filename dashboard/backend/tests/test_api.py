import time
from uuid import uuid4
import pytest


def completed(c, id):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        r = c.get(f'/runs/{id}/status')
        assert r.status_code == 200
        if r.json()['state'] in ('completed', 'failed'):
            return c.get(f'/runs/{id}').json()
        time.sleep(.02)
    pytest.fail('Job did not complete')


def ids(c):
    runs = c.get('/runs').json()['items']
    return {r['config']['scenario']: r['id'] for r in runs}


def test_health_and_headers(demo_client):
    r = demo_client.get('/health')
    assert r.json() == {'status': 'ok', 'mode': 'demo-only', 'storage': 'memory'}
    assert len(r.headers['x-request-id']) == 36 and r.headers['cache-control'] == 'no-store'


def test_seed_runs_real_engine_demo(demo_client):
    runs = demo_client.get('/runs').json()['items']
    assert len(runs) == 2
    by = {r['config']['scenario']: r for r in runs}
    a, b = by['baseline'], by['regressed']
    assert a['metrics']['total'] == b['metrics']['total'] == 32
    assert a['metrics']['passed'] == 32 and b['metrics']['failed'] == 2
    assert a['engine_verdict'] == 'READY' and b['engine_verdict'] == 'BLOCKED'
    assert a['metrics']['p95_latency_ms'] == 1200 and b['metrics']['p95_latency_ms'] == 17000
    assert a['metrics']['requests'] == 24 and a['metrics']['real_api_cost_usd'] == '0'


def test_list_pagination(demo_client):
    a = demo_client.get('/runs?page=1&page_size=1&state=completed').json()
    b = demo_client.get('/runs?page=2&page_size=1').json()
    assert a['total'] == b['total'] == 2 and a['items'][0]['id'] != b['items'][0]['id']


@pytest.mark.parametrize('payload', [
    {'model': '../../etc/passwd'}, {'mode': 'live'}, {'command': 'echo forbidden'},
    {'request_budget': 23}, {'request_budget': True}, {'max_duration_seconds': 61},
    {'categories': ['core', 'core']}, {'categories': []}, {'categories': ['shell']},
    {'request_budget': {'$gt': 0}}, {'scenario': '../../anything'},
])
def test_invalid_configuration(empty_client, payload):
    r = empty_client.post('/runs', json=payload)
    assert r.status_code == 422
    assert 'error' in r.json() and 'input' not in str(r.json())


def test_submit_and_status(empty_client):
    r = empty_client.post(
        '/runs',
        json={
            'scenario': 'baseline',
            'categories': ['core', 'defensive'],
            'request_budget': 24,
            'max_duration_seconds': 10
        }
    )
    assert r.status_code == 202
    final = completed(empty_client, r.json()['id'])
    assert final['state'] == 'completed' and final['metrics']['total'] == 32


def test_defensive_only_zero_requests(empty_client):
    r = empty_client.post('/runs', json={'categories': ['defensive'], 'request_budget': 0})
    assert r.status_code == 202
    final = completed(empty_client, r.json()['id'])
    assert final['metrics']['requests'] == 0 and final['metrics']['total'] == 7 and final['engine_verdict'] is None


def test_result_filter_sort_and_pagination(demo_client):
    id = ids(demo_client)['regressed']
    path = f'/runs/{id}/results'
    r = demo_client.get(path + '?status=FAIL&category=defensive')
    assert r.status_code == 200
    assert r.json()['total'] == 2 and all(x['status'] == 'FAIL' and x['category'] == 'defensive' for x in r.json()['items'])
    p = demo_client.get(path + '?page_size=5&sort=latency').json()
    assert p['total'] == 32 and len(p['items']) == 5
    assert p['items'][0]['elapsed_ms'] >= p['items'][-1]['elapsed_ms']
    assert demo_client.get(path + '?status[$ne]=FAIL&status=bad').status_code == 422


def test_review_persists_without_rewriting_score(demo_client):
    id = ids(demo_client)['regressed']
    path = f'/runs/{id}/results?status=FAIL'
    row = demo_client.get(path).json()['items'][0]
    value = '<script>not executable evidence</script>'
    r = demo_client.patch(f"/results/{row['id']}/review", json={'status': 'confirmed', 'note': value})
    assert r.status_code == 200
    after = next(x for x in demo_client.get(path).json()['items'] if x['id'] == row['id'])
    assert after['review']['note'] == value and after['status'] == 'FAIL'
    assert demo_client.get(f'/runs/{id}').json()['metrics']['failed'] == 2


def test_review_validation(demo_client):
    id = ids(demo_client)['baseline']
    row = demo_client.get(f'/runs/{id}/results?status=PASS').json()['items'][0]
    assert demo_client.patch(f"/results/{row['id']}/review", json={'status': 'confirmed'}).status_code == 409
    assert demo_client.patch(f'/results/{uuid4()}/review', json={'status': 'confirmed'}).status_code == 404
    assert demo_client.patch(
        f'/results/{uuid4()}/review',
        json={'status': {'$ne': 'confirmed'}}
    ).status_code == 422


def test_regression_comparison(demo_client):
    d = ids(demo_client)
    r = demo_client.get('/comparisons', params={'baseline': d['baseline'], 'candidate': d['regressed']}).json()
    assert r['outcome'] == 'REGRESSION' and len(r['changes']) == 2
    assert any(m['metric'] == 'p95_latency_ms' and m['outcome'] == 'REGRESSION' for m in r['metrics'])
    reverse = demo_client.get(
        '/comparisons',
        params={'baseline': d['regressed'], 'candidate': d['baseline']}
    ).json()
    assert reverse['outcome'] == 'NO_REGRESSION' and all(c['candidate'] == 'PASS' for c in reverse['changes'])


def test_incompatible_comparison(empty_client):
    a = completed(
        empty_client,
        empty_client.post('/runs', json={'categories': ['defensive'], 'request_budget': 0}).json()['id']
    )
    b = completed(empty_client, empty_client.post('/runs', json={'categories': ['core']}).json()['id'])
    r = empty_client.get('/comparisons', params={'baseline': a['id'], 'candidate': b['id']}).json()
    assert r['outcome'] == 'INCONCLUSIVE' and not r['metrics'] and not r['changes']


def test_missing_and_invalid_paths(empty_client):
    assert empty_client.get(f'/runs/{uuid4()}').status_code == 404
    assert empty_client.get('/runs/not-a-uuid').status_code == 422
    assert empty_client.get('/runs?page_size=101').status_code == 422
    assert empty_client.get('/comparisons').json() is None


def test_body_origin_and_content_type_boundaries(empty_client):
    assert empty_client.post('/runs', json={}, headers={'Origin': 'https://evil.example'}).status_code == 403
    assert empty_client.post('/runs', content='{}', headers={'Content-Type': 'text/plain'}).status_code == 415
    assert empty_client.post('/runs', json={'junk': 'x' * 9000}).status_code == 413
    assert empty_client.get('/health?x=' + 'x' * 2050).status_code == 414
    assert empty_client.get('/health', headers={'Host': 'evil.example'}).status_code == 400
