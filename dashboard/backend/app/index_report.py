"""Inspect the real Mongo query plan after starting the local Compose demo."""
import json
import os
from .store import MongoStore
from .models import State


def main():
    store = MongoStore(
        os.getenv('MONGO_URI', 'mongodb://localhost:27017'),
        os.getenv('MONGO_DATABASE', 'mlv_dashboard')
    )
    try:
        store.ping()
        runs, _ = store.list_runs(1, 100, State.COMPLETED)
        run = next((r for r in runs if r.config.scenario == 'regressed' and r.metrics.failed), None)
        if run is None:
            raise SystemExit('Create a completed regressed demonstration first.')
        plan = store.explain_failures(run.id)
        winning = plan['queryPlanner']['winningPlan']
        stats = plan.get('executionStats', {})
        print(json.dumps(
            {
                'winningPlan': winning,
                'nReturned': stats.get('nReturned'),
                'totalKeysExamined': stats.get('totalKeysExamined'),
                'totalDocsExamined': stats.get('totalDocsExamined')
            },
            indent=2,
            default=str
        ))
        if 'IXSCAN' not in str(winning) or 'results_run_status_case' not in str(winning):
            raise SystemExit('Expected index scan missing')
    finally:
        store.close()


if __name__ == '__main__':
    main()
