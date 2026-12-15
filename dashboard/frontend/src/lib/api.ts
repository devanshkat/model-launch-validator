import type { Run, RunConfig, Result, Review, ReviewState, Page, Comparison, RunState } from './types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly requestId?: string) {
    super(message);
  }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`/api${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    signal: init.signal ?? AbortSignal.timeout(12000)
  });
  let data: unknown;
  try {
    data = await r.json();
  }
  catch {
    throw new ApiError('Service returned an unreadable response', r.status, r.headers.get('x-request-id') ?? undefined);
  }
  if (!r.ok) {
    const e = data as {
      error?: {
        message?: string;
        request_id?: string;
      };
    };
    throw new ApiError(e.error?.message ?? 'Request failed', r.status, e.error?.request_id);
  }
  return data as T;
}

export const listRuns = (params: Record<string, string | number> = {}) => request<Page<Run>>('/runs?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])));
export const getRun = (id: string) => request<Run>(`/runs/${encodeURIComponent(id)}`);
export const submitRun = (config: RunConfig) => request<Run>('/runs', { method: 'POST', body: JSON.stringify(config) });
export const getStatus = (id: string) => request<{
  id: string;
  state: RunState;
  error: string | null;
}>(`/runs/${encodeURIComponent(id)}/status`);
export const listResults = (id: string, params: Record<string, string | number>) => request<Page<Result>>(`/runs/${encodeURIComponent(id)}/results?` + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])));
export const saveReview = (id: string, status: ReviewState, note: string) => request<Review>(`/results/${encodeURIComponent(id)}/review`, { method: 'PATCH', body: JSON.stringify({ status, note }) });
export const compareRuns = (baseline?: string, candidate?: string) => request<Comparison | null>('/comparisons' + (baseline && candidate ? '?' + new URLSearchParams({ baseline, candidate }) : ''));
export const health = () => request<{
  status: string;
  storage: string;
  mode: string;
}>('/health');
