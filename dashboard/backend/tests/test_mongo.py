import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from app.adapter import EngineAdapter
from app.main import create_app
from app.store import MongoStore


@pytest.mark.mongo
def test_real_mongodb_persistence_and_query_plan(tmp_path):
    uri = os.getenv('TEST_MONGO_URI')
    if not uri:
        pytest.skip('Set TEST_MONGO_URI for real MongoDB integration; never use a production database')
    name = 'mlv_dashboard_test_' + uuid4().hex
    store = MongoStore(uri, name)
    try:
        with TestClient(create_app(store, EngineAdapter(tmp_path), seed=True)) as c:
            runs = c.get('/runs').json()['items']
            assert len(runs) == 2
            candidate = runs[0]
            id = candidate['id']
            rows = c.get(f'/runs/{id}/results?status=FAIL&page_size=1').json()
            assert rows['total'] == 2
            row = rows['items'][0]
            assert c.patch(
                f"/results/{row['id']}/review",
                json={'status': 'confirmed', 'note': 'local test'}
            ).status_code == 200
            explanation = store.explain_failures(id)
            plan = str(explanation['queryPlanner']['winningPlan'])
            assert 'IXSCAN' in plan and 'results_run_status_case' in plan
            print('Mongo explain winningPlan:', plan)
        second = MongoStore(uri, name)
        with TestClient(create_app(second, EngineAdapter(tmp_path), seed=False)) as c:
            row_after = c.get(f'/runs/{id}/results?status=FAIL&page_size=1').json()['items'][0]
            assert row_after['review']['note'] == 'local test'
            assert c.get('/comparisons').json()['outcome'] == 'REGRESSION'
    finally:
        from pymongo import MongoClient
        client = MongoClient(uri, serverSelectionTimeoutMS=3000)
        client.drop_database(name)
        client.close()
