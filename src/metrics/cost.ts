// Exact base-10 arithmetic using scaled BigInt; no floating-point accumulation.
export class Money {
    private constructor(readonly units: bigint, readonly scale: number) { }
    static from(v: string | number): Money {
        const s = String(v);
        const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
        if (!m || s.length > 128)
            throw new Error('Invalid nonnegative decimal');
        const fraction = m[2] ?? '';
        const exp = Number(m[3] ?? 0);
        if (!Number.isSafeInteger(exp) || Math.abs(exp) > 100)
            throw new Error('Decimal exponent out of range');
        const scale = fraction.length - exp;
        const u = BigInt(m[1] + fraction);
        return scale < 0 ? new Money(u * 10n ** BigInt(-scale), 0) : new Money(u, scale);
    }
    add(b: Money): Money {
        const s = Math.max(this.scale, b.scale);
        return new Money(this.units * 10n ** BigInt(s - this.scale) + b.units * 10n ** BigInt(s - b.scale), s);
    }
    times(n: number): Money {
        if (!Number.isSafeInteger(n) || n < 0)
            throw new Error('Invalid multiplier');
        return new Money(this.units * BigInt(n), this.scale);
    }
    compare(b: Money): number {
        const s = Math.max(this.scale, b.scale);
        const d = this.units * 10n ** BigInt(s - this.scale) - b.units * 10n ** BigInt(s - b.scale);
        return d < 0n ? -1 : d > 0n ? 1 : 0;
    }
    toString(): string {
        if (!this.scale)
            return String(this.units);
        const s = String(this.units).padStart(this.scale + 1, '0');
        return (s.slice(0, -this.scale) + '.' + s.slice(-this.scale)).replace(/0+$/, '').replace(/\.$/, '');
    }
    mean(n: number): string | null {
        if (!n)
            return null;
        const scale = Math.max(12, this.scale);
        const u = this.units * 10n ** BigInt(scale - this.scale);
        return new Money((u + BigInt(Math.floor(n / 2))) / BigInt(n), scale).toString();
    }
}
export const sumMoney = (values: string[]) => values.reduce((a, v) => a.add(Money.from(v)), Money.from(0));
