"""Repository boundary. Mongo is default; memory implementation is for explicit tests.
Documents use string UUIDs and UTC ISO timestamps. Reviews are authoritative in their own
collection, so no duplicated review status needs cross-collection transactions.
"""
from copy import deepcopy
from threading import RLock
from .models import Run, Result, Review, State, CheckStatus, now


def doc(value):
    return value.model_dump(mode='json', exclude={'review'} if isinstance(value, Result) else None)


class MemoryStore:
    def __init__(self):
        self.runs, self.results, self.reviews = {}, {}, {}
        self.lock = RLock()

    def initialize(self):
        pass

    def ping(self):
        pass

    def close(self):
        pass

    def recover(self):
        with self.lock:
            for r in self.runs.values():
                if r.state in (State.QUEUED, State.RUNNING):
                    r.state, r.error, r.completed_at = State.FAILED, 'Service restarted during execution', now()

    def put_run(self, run):
        with self.lock:
            self.runs[run.id] = run.model_copy(deep=True)

    def get_run(self, id):
        with self.lock:
            return deepcopy(self.runs.get(id))

    def list_runs(self, page, size, state=None):
        with self.lock:
            rows = sorted(
                (r for r in self.runs.values() if state is None or r.state == state),
                key=lambda r: (r.created_at, str(r.id)),
                reverse=True
            )
            return deepcopy(rows[(page - 1) * size:page * size]), len(rows)

    def put_results(self, run_id, rows):
        with self.lock:
            for row in rows:
                if row.run_id != run_id:
                    raise ValueError('Result run mismatch')
                self.results[row.id] = row.model_copy(deep=True)

    def list_results(self, run_id, page, size, status=None, category=None, sort='case'):
        with self.lock:
            rows = [
                r for r in self.results.values()
                if r.run_id == run_id
                and (status is None or r.status == status)
                and (category is None or r.category == category)
            ]
            rows.sort(key=(lambda r: (-(r.elapsed_ms if r.elapsed_ms is not None else -1), r.case_key)) if sort == 'latency' else lambda r: r.case_key)
            total = len(rows)
            return [r.model_copy(update={'review': deepcopy(self.reviews.get(r.id))}, deep=True) for r in rows[(page - 1) * size:page * size]], total

    def get_result(self, id):
        with self.lock:
            r = self.results.get(id)
            return r.model_copy(update={'review': deepcopy(self.reviews.get(id))}, deep=True) if r else None

    def put_review(self, review):
        with self.lock:
            self.reviews[review.result_id] = review.model_copy(deep=True)


class MongoStore:
    def __init__(self, uri, database):
        from pymongo import MongoClient
        self.client = MongoClient(
            uri,
            serverSelectionTimeoutMS=3000,
            connectTimeoutMS=3000,
            socketTimeoutMS=5000,
            timeoutMS=8000,
            maxPoolSize=10,
            tz_aware=True
        )
        self.db = self.client[database]
        self.runs, self.results, self.reviews = self.db.runs, self.db.results, self.db.reviews

    def initialize(self):
        self.ping()
        self.runs.create_index([('created_at', -1), ('_id', -1)], name='runs_recent')
        self.runs.create_index([('state', 1), ('created_at', -1), ('_id', -1)], name='runs_state_recent')
        self.results.create_index([('run_id', 1), ('case_key', 1)], name='results_run_case', unique=True)
        self.results.create_index([('run_id', 1), ('status', 1), ('case_key', 1)], name='results_run_status_case')
        self.results.create_index(
            [('run_id', 1), ('category', 1), ('case_key', 1)],
            name='results_run_category_case'
        )
        self.results.create_index(
            [('run_id', 1), ('status', 1), ('category', 1), ('case_key', 1)],
            name='results_run_status_category_case'
        )
        self.results.create_index([('run_id', 1), ('elapsed_ms', -1), ('case_key', 1)], name='results_run_latency')
        # Reviews use result UUID as _id; Mongo's implicit unique _id index serves joins.

    def ping(self):
        self.client.admin.command('ping')

    def close(self):
        self.client.close()

    def recover(self):
        self.runs.update_many(
            {'state': {'$in': ['queued', 'running']}},
            {'$set': {
                'state': 'failed',
                'error': 'Service restarted during execution',
                'completed_at': now().isoformat()
            }}
        )

    @staticmethod
    def decode(model, raw):
        if raw is None:
            return None
        return model.model_validate({k: v for k, v in raw.items() if k != '_id'})

    def put_run(self, run):
        payload = doc(Run.model_validate(run))
        self.runs.replace_one({'_id': str(run.id)}, {'_id': str(run.id), **payload}, upsert=True)

    def get_run(self, id):
        return self.decode(Run, self.runs.find_one({'_id': str(id)}))

    def list_runs(self, page, size, state=None):
        query = {} if state is None else {'state': state.value}
        index = 'runs_recent' if state is None else 'runs_state_recent'
        rows = self.runs.find(query).hint(index).sort([('created_at', -1), ('_id', -1)]).skip((page - 1) * size).limit(size)
        return [self.decode(Run, x) for x in rows], self.runs.count_documents(query)

    def put_results(self, run_id, rows):
        # Runs are published as completed only after the entire bounded batch is inserted.
        from pymongo import ReplaceOne
        ops = []
        for row in rows:
            row = Result.model_validate(row)
            if row.run_id != run_id:
                raise ValueError('Result run mismatch')
            payload = doc(row)
            ops.append(ReplaceOne({'_id': str(row.id)}, {'_id': str(row.id), **payload}, upsert=True))
        if ops:
            self.results.bulk_write(ops, ordered=True)

    @staticmethod
    def result_query(run_id, status, category, sort):
        query = {'run_id': str(run_id)}
        if status is not None:
            query['status'] = status.value
        if category is not None:
            query['category'] = category
        if sort == 'latency':
            return query, [('elapsed_ms', -1), ('case_key', 1)], 'results_run_latency'
        index = 'results_run' + ('_status' if status is not None else '') + ('_category' if category is not None else '') + '_case'
        return query, [('case_key', 1)], index

    def list_results(self, run_id, page, size, status=None, category=None, sort='case'):
        query, order, index = self.result_query(run_id, status, category, sort)
        rows = [self.decode(Result, r) for r in self.results.find(query).hint(index).sort(order).skip((page - 1) * size).limit(size)]
        reviews = {r['_id']: self.decode(Review, r) for r in self.reviews.find({'_id': {'$in': [str(x.id) for x in rows]}})}
        return [r.model_copy(update={'review': reviews.get(str(r.id))}) for r in rows], self.results.count_documents(query)

    def get_result(self, id):
        r = self.decode(Result, self.results.find_one({'_id': str(id)}))
        return r.model_copy(update={'review': self.decode(Review, self.reviews.find_one({'_id': str(id)}))}) if r else None

    def put_review(self, review):
        payload = doc(Review.model_validate(review))
        self.reviews.replace_one(
            {'_id': str(review.result_id)},
            {'_id': str(review.result_id), **payload},
            upsert=True
        )

    def explain_failures(self, run_id):
        query, order, index = self.result_query(run_id, CheckStatus.FAIL, None, 'case')
        return self.results.find(query).hint(index).sort(order).limit(20).explain()
