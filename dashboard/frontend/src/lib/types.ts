export type Category = 'core' | 'defensive';

export type RunState = 'queued' | 'running' | 'completed' | 'failed';

export type CheckStatus = 'PASS' | 'FAIL' | 'ERROR' | 'SKIP';

export type ReviewState = 'unreviewed' | 'confirmed' | 'dismissed' | 'needs_investigation';

export type ResultCategory = 'metadata' | 'compatibility' | 'quality' | 'warmup' | 'performance' | 'defensive';

export interface RunConfig {
  model: 'example/launch-model';
  mode: 'demo';
  scenario: 'baseline' | 'regressed';
  categories: Category[];
  request_budget: number;
  max_duration_seconds: number;
}

export interface Metrics {
  passed: number;
  failed: number;
  errors: number;
  skipped: number;
  total: number;
  requests: number;
  planned_requests: number;
  estimated_cost_usd: string;
  simulated_cost_usd: string;
  real_api_cost_usd: '0';
  unknown_cost_count: number;
  p95_latency_ms: number | null;
  p95_ttft_ms: number | null;
  quality_rate: number | null;
  performance_success_rate: number | null;
  defensive_passed: number;
  defensive_total: number;
}

export interface Run {
  id: string;
  config: RunConfig;
  state: RunState;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  source: 'synthetic';
  suite_version: string;
  engine_run_id: string | null;
  engine_verdict: 'READY' | 'BLOCKED' | 'REVIEW_REQUIRED' | null;
  metrics: Metrics | null;
  error: string | null;
}

export interface Review {
  result_id: string;
  status: ReviewState;
  note: string;
  updated_at: string;
}

export interface Result {
  id: string;
  run_id: string;
  case_key: string;
  check: string;
  category: ResultCategory;
  status: CheckStatus;
  expected: string;
  observed: string;
  failure_category: string | null;
  evidence: string[];
  elapsed_ms: number | null;
  ttft_ms: number | null;
  timing_source: 'virtual' | 'local' | 'not_measured';
  review: Review | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface Comparison {
  baseline: string;
  candidate: string;
  outcome: 'REGRESSION' | 'NO_REGRESSION' | 'INCONCLUSIVE';
  reasons: string[];
  changes: {
    case_key: string;
    check: string;
    baseline: CheckStatus;
    candidate: CheckStatus;
    baseline_ms: number | null;
    candidate_ms: number | null;
  }[];
  metrics: {
    metric: string;
    baseline: number | null;
    candidate: number | null;
    outcome: string;
    reason: string;
  }[];
}
