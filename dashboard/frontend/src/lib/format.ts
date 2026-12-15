export const duration = (v: number | null | undefined) => v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v.toFixed(v < 1 ? 2 : 0)} ms`;
export const percent = (v: number | null | undefined) => v == null ? '—' : `${(v * 100).toFixed(0)}%`;
export const money = (v: string | undefined) => v == null ? '—' : `$${v}`;
export const shortId = (v: string) => v.slice(0, 8);
export const human = (v: string) => v.replaceAll('_', ' ').replaceAll('.', ' · ');
export const tone = (v: string) => ['READY', 'PASS', 'completed', 'NO_REGRESSION', 'confirmed'].includes(v) ? 'good' : ['BLOCKED', 'FAIL', 'ERROR', 'failed', 'REGRESSION'].includes(v) ? 'bad' : ['INCONCLUSIVE', 'REVIEW_REQUIRED', 'needs_investigation', 'queued', 'running'].includes(v) ? 'warn' : 'neutral';
export const dateTime = (v: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(v));

export function describeError(e: unknown): string {
  return e instanceof Error ? e.message : 'Unexpected error';
}
