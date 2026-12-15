import { redact } from '../storage/redact.js';
import type { Completion } from '../types.js';
export class ApiError extends Error {
    constructor(readonly code: string, message: string, readonly status: number | null = null, readonly retryAfterMs: number | null = null, readonly partial: Partial<Completion> = {}) {
        super(redact(message));
        this.name = 'ApiError';
    }
}
export function retryAfter(value: string | null, now = Date.now()): number | null {
    if (!value)
        return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0)
        return seconds * 1000;
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, date - now) : null;
}
export function httpError(r: Response): ApiError {
    const code: Record<number, string> = {
        400: 'bad_request',
        401: 'auth',
        402: 'credits',
        403: 'forbidden',
        404: 'not_found',
        408: 'timeout',
        429: 'rate_limit'
    };
    return new ApiError(code[r.status] ?? (r.status >= 500 ? 'server' : 'http'), `HTTP ${r.status}`, r.status, retryAfter(r.headers.get('retry-after')));
}
export const fatalCodes = new Set(['auth', 'credits', 'forbidden']);
