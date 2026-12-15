import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID, uuid4
import logging
import os
import time
from fastapi import FastAPI, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from .models import (
    RunConfig,
    Run,
    RunPage,
    ResultPage,
    RunStatus,
    ReviewInput,
    Review,
    Comparison,
    State,
    CheckStatus,
    now
)
from .adapter import EngineAdapter
from .service import JobService, QueueFull
from .store import MongoStore, MemoryStore

logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(name)s %(message)s')
logger = logging.getLogger('dashboard.http')
ORIGINS = ['http://localhost:4173', 'http://127.0.0.1:4173', 'http://localhost:5173', 'http://127.0.0.1:5173']
CategoryFilter = Literal['metadata', 'compatibility', 'quality', 'warmup', 'performance', 'defensive']
Page = Annotated[int, Query(ge=1, le=1000)]
Size = Annotated[int, Query(ge=1, le=100)]


class RequestBoundary:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        request_id = str(uuid4())
        started = time.monotonic()
        status = 500
        scope.setdefault('state', {})['request_id'] = request_id

        async def with_id(message):
            nonlocal status
            if message['type'] == 'http.response.start':
                status = message['status']
                message.setdefault('headers', []).extend([
                    (b'x-request-id', request_id.encode()),
                    (b'x-content-type-options', b'nosniff'),
                    (b'cache-control', b'no-store')
                ])
            await send(message)

        async def reject(code, message):
            await JSONResponse(
                {'error': {'code': code, 'message': message, 'request_id': request_id}},
                status_code=code
            )(scope, receive, with_id)
        try:
            headers = dict(scope.get('headers', []))
            host = headers.get(b'host', b'').decode('latin1').split(':', 1)[0].lower()
            if host not in ('localhost', '127.0.0.1', 'api', 'testserver'):
                return await reject(400, 'Host not allowed')
            if len(scope.get('query_string', b'')) > 2048:
                return await reject(414, 'Query too long')
            if scope['method'] in ('POST', 'PATCH', 'PUT', 'DELETE'):
                origin = headers.get(b'origin')
                if origin and origin.decode('latin1') not in ORIGINS:
                    return await reject(403, 'Origin not allowed')
                if headers.get(b'content-type', b'').split(b';')[0].strip().lower() != b'application/json':
                    return await reject(415, 'JSON required')

                async def bounded_body():
                    body = bytearray()
                    while True:
                        event = await receive()
                        if event['type'] == 'http.disconnect':
                            raise ConnectionError()
                        body.extend(event.get('body', b''))
                        if len(body) > 8192:
                            raise OverflowError()
                        if not event.get('more_body', False):
                            return bytes(body)
                try:
                    body = await asyncio.wait_for(bounded_body(), timeout=5)
                except OverflowError:
                    return await reject(413, 'Request body exceeds 8 KiB')
                except (TimeoutError, ConnectionError):
                    return await reject(408, 'Request body incomplete')
                delivered = False
                original = receive

                async def replay():
                    nonlocal delivered
                    if not delivered:
                        delivered = True
                        return {'type': 'http.request', 'body': body, 'more_body': False}
                    return await original()
                await self.app(scope, replay, with_id)
            else:
                await self.app(scope, receive, with_id)
        finally:
            logger.info(
                'request_id=%s method=%s status=%s elapsed_ms=%.2f',
                request_id,
                scope['method'],
                status,
                (time.monotonic() - started) * 1000
            )


def create_app(store=None, adapter=None, seed=None):
    @asynccontextmanager
    async def lifespan(app):
        selected = store
        if selected is None:
            if os.getenv('DASHBOARD_STORE') == 'memory':
                selected = MemoryStore()
            else:
                selected = MongoStore(
                    os.getenv('MONGO_URI', 'mongodb://localhost:27017'),
                    os.getenv('MONGO_DATABASE', 'mlv_dashboard')
                )
        engine = adapter or EngineAdapter(Path(os.getenv('DASHBOARD_ARTIFACT_ROOT', 'dashboard-artifacts')))
        selected.initialize()
        selected.recover()
        jobs = JobService(selected, engine)
        app.state.store, app.state.jobs = selected, jobs
        try:
            should_seed = seed if seed is not None else os.getenv('DASHBOARD_SEED', '1') == '1'
            if should_seed:
                jobs.seed()
            yield
        finally:
            await asyncio.to_thread(jobs.close)
            selected.close()
    app = FastAPI(title='Model Launch Validator Dashboard', version='1.0.0', lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=ORIGINS,
        allow_methods=['GET', 'POST', 'PATCH'],
        allow_headers=['Content-Type'],
        expose_headers=['X-Request-ID']
    )
    app.add_middleware(RequestBoundary)

    def error(request, code, message, detail=None):
        result = {'code': code, 'message': message, 'request_id': request.state.request_id}
        if detail is not None:
            result['details'] = detail
        return JSONResponse({'error': result}, status_code=code)

    @app.exception_handler(RequestValidationError)
    async def validation(request, exc):
        # Exclude raw input and dynamic messages that could expose secrets.
        return error(
            request,
            422,
            'Invalid request',
            [{'field': '.'.join(map(str, e['loc'])), 'type': e['type']} for e in exc.errors()]
        )

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        return error(request, exc.status_code, exc.detail)

    @app.exception_handler(QueueFull)
    async def full(request, exc):
        return error(request, 429, 'Execution capacity reached; retry after a job completes')

    @app.exception_handler(Exception)
    async def unexpected(request, exc):
        logger.error('request_failed request_id=%s error_class=%s', request.state.request_id, type(exc).__name__)
        return error(request, 500, 'Unexpected service error')

    def get_run(id):
        r = app.state.store.get_run(id)
        if r is None:
            raise HTTPException(404, 'Run not found')
        return r

    @app.get('/health')
    def health():
        try:
            app.state.store.ping()
        except Exception:
            raise HTTPException(503, 'Database unavailable')
        return {
            'status': 'ok',
            'mode': 'demo-only',
            'storage': 'memory' if isinstance(app.state.store, MemoryStore) else 'mongodb'
        }

    @app.get('/runs', response_model=RunPage)
    def runs(page: Page = 1, page_size: Size = 20, state: State | None = None):
        rows, total = app.state.store.list_runs(page, page_size, state)
        return RunPage(items=rows, total=total, page=page, page_size=page_size)

    @app.post('/runs', status_code=202, response_model=Run)
    def submit(config: RunConfig):
        return app.state.jobs.submit(config)

    @app.get('/runs/{run_id}', response_model=Run)
    def run(run_id: UUID):
        return get_run(run_id)

    @app.get('/runs/{run_id}/status', response_model=RunStatus)
    def status(run_id: UUID):
        r = get_run(run_id)
        return RunStatus(id=r.id, state=r.state, error=r.error)

    @app.get('/runs/{run_id}/results', response_model=ResultPage)
    def results(
        run_id: UUID,
        page: Page = 1,
        page_size: Size = 20,
        status: CheckStatus | None = None,
        category: CategoryFilter | None = None,
        sort: Literal['case', 'latency'] = 'case'
    ):
        r = get_run(run_id)
        if r.state != State.COMPLETED:
            raise HTTPException(409, 'Results are available only for completed runs')
        rows, total = app.state.store.list_results(run_id, page, page_size, status, category, sort)
        return ResultPage(items=rows, total=total, page=page, page_size=page_size)

    @app.patch('/results/{result_id}/review', response_model=Review)
    def review(result_id: UUID, body: ReviewInput):
        row = app.state.store.get_result(result_id)
        if row is None:
            raise HTTPException(404, 'Result not found')
        if get_run(row.run_id).state != State.COMPLETED:
            raise HTTPException(409, 'Run not completed')
        if row.status not in (CheckStatus.FAIL, CheckStatus.ERROR):
            raise HTTPException(409, 'Only failed or errored checks can be reviewed')
        record = Review(result_id=result_id, status=body.status, note=body.note, updated_at=now())
        app.state.store.put_review(record)
        return record

    @app.get('/comparisons', response_model=Comparison | None)
    def comparisons(baseline: UUID | None = None, candidate: UUID | None = None):
        if (baseline is None) != (candidate is None):
            raise HTTPException(422, 'Supply both baseline and candidate')
        if baseline is None:
            rows, _ = app.state.store.list_runs(1, 20, State.COMPLETED)
            if len(rows) < 2:
                return None
            candidate, baseline = rows[0].id, rows[1].id
        return app.state.jobs.compare(get_run(baseline), get_run(candidate))
    return app

app = create_app()
