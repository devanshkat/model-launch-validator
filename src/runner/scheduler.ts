import type { Clock } from '../types.js';
export class Scheduler {
    private starts: number[] = [];
    private until = 0;
    private queue: Promise<void> = Promise.resolve();
    constructor(private readonly clock: Clock, private readonly rpm: number) { }
    defer(ms: number): void {
        this.until = Math.max(this.until, this.clock.now() + ms);
    }
    async start(signal: AbortSignal, allow: () => boolean): Promise<boolean> {
        const task = this.queue.then(async () => {
            for (;;) {
                if (signal.aborted || !allow())
                    return false;
                const now = this.clock.now();
                this.starts = this.starts.filter(t => now - t < 60000);
                const wait = Math.max(this.until - now, this.starts.length >= this.rpm ? this.starts[0] + 60000 - now : 0);
                if (wait > 0) {
                    try {
                        await this.clock.sleep(wait, signal);
                    }
                    catch {
                        return false;
                    }
                    continue;
                }
                this.starts.push(this.clock.now());
                return true;
            }
        });
        this.queue = task.then(() => { }, () => { });
        return task;
    }
}
export async function pool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
    let index = 0;
    const results = await Promise.allSettled(Array.from({ length: Math.min(items.length, concurrency) }, async () => {
        while (index < items.length) {
            const i = index++;
            await fn(items[i]);
        }
    }));
    const failure = results.find(r => r.status === 'rejected');
    if (failure?.status === 'rejected')
        throw failure.reason;
}
