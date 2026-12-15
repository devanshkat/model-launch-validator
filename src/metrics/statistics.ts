export function percentile(values: number[], p: number): number | null {
    if (!(p > 0 && p <= 1))
        throw new Error('Invalid percentile');
    if (!values.length)
        return null;
    return [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1];
}
export function stats(values: number[]) {
    return {
        n: values.length,
        min: values.length ? Math.min(...values) : null,
        max: values.length ? Math.max(...values) : null,
        mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
        p50: percentile(values, .5),
        p95: percentile(values, .95)
    };
}
