export function redact(s: string, key = process.env.OPENROUTER_API_KEY): string {
    let v = s.replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi, 'Bearer [REDACTED]').replace(/sk-or-v1-[A-Za-z0-9_-]+/gi, '[REDACTED]');
    if (key)
        v = v.split(key).join('[REDACTED]');
    return v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, 8192);
}
export function sanitize<T>(value: T): T {
    if (typeof value === 'string')
        return redact(value) as T;
    if (Array.isArray(value))
        return value.map(sanitize) as T;
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).filter(([k]) => !/^(authorization|api[_-]?key|cookie|reasoning|reasoning_details|password|secret)$/i.test(k)).map(([k, v]) => [redact(k), sanitize(v)])) as T;
    return value;
}
export function md(v: unknown): string {
    return redact(v == null ? 'N/A' : String(v)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\|`*_\[\]#]/g, '\\$&').replace(/\r?\n/g, ' ');
}
