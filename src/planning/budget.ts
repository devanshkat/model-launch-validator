import { Money, sumMoney } from '../metrics/cost.js';
export class Budget {
    private count = 0;
    private actual = Money.from(0);
    private reservations = new Map<string, string>();
    constructor(private readonly limit: Money, private readonly maxRequests: number) { }
    reserve(id: string, estimate: string): boolean {
        if (this.reservations.has(id))
            throw new Error('Duplicate reservation');
        if (this.count >= this.maxRequests || this.committed().add(Money.from(estimate)).compare(this.limit) > 0)
            return false;
        this.count++;
        this.reservations.set(id, estimate);
        return true;
    }
    settle(id: string, actual: string | null): void {
        if (!this.reservations.has(id))
            throw new Error('Unknown reservation');
        if (actual !== null) {
            this.reservations.delete(id);
            this.actual = this.actual.add(Money.from(actual));
        }
    }
    committed(): Money {
        return this.actual.add(sumMoney([...this.reservations.values()]));
    }
    exceeded(): boolean {
        return this.committed().compare(this.limit) > 0;
    }
}
