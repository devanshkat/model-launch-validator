from datetime import datetime, timezone
from enum import Enum
from typing import Literal, Annotated
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, model_validator, field_validator
import re

MODEL = 'example/launch-model'
SUITE_VERSION = 'dashboard-defensive-v1'


def now() -> datetime:
    return datetime.now(timezone.utc)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, allow_inf_nan=False)


class Category(str, Enum):
    CORE = 'core'
    DEFENSIVE = 'defensive'


class RunConfig(StrictModel):
    model: Literal['example/launch-model'] = MODEL
    mode: Literal['demo'] = 'demo'
    scenario: Literal['baseline', 'regressed'] = 'baseline'
    categories: list[Category] = Field(
        default_factory=lambda: [Category.CORE, Category.DEFENSIVE],
        min_length=1,
        max_length=2
    )
    request_budget: Annotated[int, Field(strict=True, ge=0, le=60)] = 30
    max_duration_seconds: Annotated[int, Field(strict=True, ge=2, le=60)] = 15

    @model_validator(mode='after')
    def validate_plan(self):
        if len(set(self.categories)) != len(self.categories):
            raise ValueError('Duplicate categories')
        self.categories = sorted(self.categories, key=lambda c: c.value)
        if Category.CORE in self.categories and self.request_budget < 24:
            raise ValueError('Core suite requires a budget of at least 24 simulated inference requests')
        return self


class State(str, Enum):
    QUEUED = 'queued'
    RUNNING = 'running'
    COMPLETED = 'completed'
    FAILED = 'failed'


class CheckStatus(str, Enum):
    PASS = 'PASS'
    FAIL = 'FAIL'
    ERROR = 'ERROR'
    SKIP = 'SKIP'


class ReviewState(str, Enum):
    UNREVIEWED = 'unreviewed'
    CONFIRMED = 'confirmed'
    DISMISSED = 'dismissed'
    NEEDS_INVESTIGATION = 'needs_investigation'


class ReviewInput(StrictModel):
    status: ReviewState
    note: str = Field(default='', max_length=1000)

    @field_validator('note')
    @classmethod
    def no_obvious_secrets(cls, value):
        if re.search(
            r'(?i)(sk-or-v1-[a-z0-9_-]+|sk-[a-z0-9_-]{16,}|bearer\s+[a-z0-9._-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)',
            value
        ):
            raise ValueError('Do not store credentials in review notes')
        return value


class Review(ReviewInput):
    result_id: UUID
    updated_at: datetime


class Result(StrictModel):
    id: UUID
    run_id: UUID
    case_key: str = Field(max_length=200)
    check: str = Field(max_length=120)
    category: Literal['metadata', 'compatibility', 'quality', 'warmup', 'performance', 'defensive']
    status: CheckStatus
    expected: str = Field(max_length=12000)
    observed: str = Field(max_length=12000)
    failure_category: str | None = Field(default=None, max_length=120)
    evidence: list[str] = Field(default_factory=list, max_length=20)
    elapsed_ms: float | None = Field(default=None, ge=0)
    ttft_ms: float | None = Field(default=None, ge=0)
    timing_source: Literal['virtual', 'local', 'not_measured']
    review: Review | None = None


class Metrics(StrictModel):
    passed: int = Field(ge=0)
    failed: int = Field(ge=0)
    errors: int = Field(ge=0)
    skipped: int = Field(ge=0)
    total: int = Field(ge=0)
    requests: int = Field(ge=0)
    planned_requests: int = Field(ge=0)
    estimated_cost_usd: str
    simulated_cost_usd: str
    real_api_cost_usd: Literal['0'] = '0'
    unknown_cost_count: int = Field(ge=0)
    p95_latency_ms: float | None = Field(default=None, ge=0)
    p95_ttft_ms: float | None = Field(default=None, ge=0)
    quality_rate: float | None = Field(default=None, ge=0, le=1)
    performance_success_rate: float | None = Field(default=None, ge=0, le=1)
    defensive_passed: int = Field(ge=0)
    defensive_total: int = Field(ge=0)


class Run(StrictModel):
    id: UUID
    config: RunConfig
    state: State = State.QUEUED
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    source: Literal['synthetic'] = 'synthetic'
    suite_version: str = SUITE_VERSION
    engine_run_id: str | None = None
    engine_verdict: Literal['READY', 'BLOCKED', 'REVIEW_REQUIRED'] | None = None
    metrics: Metrics | None = None
    error: str | None = None


class RunStatus(StrictModel):
    id: UUID
    state: State
    error: str | None = None


class RunPage(StrictModel):
    items: list[Run]
    total: int
    page: int
    page_size: int


class ResultPage(StrictModel):
    items: list[Result]
    total: int
    page: int
    page_size: int


class Delta(StrictModel):
    case_key: str
    check: str
    baseline: CheckStatus
    candidate: CheckStatus
    baseline_ms: float | None
    candidate_ms: float | None


class MetricDelta(StrictModel):
    metric: str
    baseline: float | None
    candidate: float | None
    outcome: Literal['REGRESSION', 'NO_REGRESSION', 'INCONCLUSIVE']
    reason: str


class Comparison(StrictModel):
    baseline: UUID
    candidate: UUID
    outcome: Literal['REGRESSION', 'NO_REGRESSION', 'INCONCLUSIVE']
    reasons: list[str]
    changes: list[Delta] = Field(default_factory=list)
    metrics: list[MetricDelta] = Field(default_factory=list)
