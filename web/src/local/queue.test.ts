import type { JobRegistry } from '@portfolio/platform';
import { BrowserJobQueue, redactSecrets, type QueueStatus } from './queue';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A clock that only moves when the queue sleeps, so delays cost no real time. */
function virtualClock() {
  let now = 0;
  return { now: () => now, sleep: (ms: number) => ((now += ms), Promise.resolve()), advance: () => now };
}

const PRICES = { trigger: 'scheduled' } as const;

describe('BrowserJobQueue', () => {
  it('runs a job, resumes a continuation after its delay and reports the result', async () => {
    const clock = virtualClock();
    const steps: (string | undefined)[] = [];
    const registry: JobRegistry = {
      refreshPrices: (invocation) => {
        steps.push(invocation.cursor);
        return Promise.resolve(invocation.cursor === undefined ? { done: false, next: 'page-2', delayMs: 3_000 } : { done: true, result: 'ok' });
      },
    };
    const done: unknown[] = [];
    const queue = new BrowserJobQueue(() => registry, { ...clock, onDone: (_job, result) => done.push(result) });

    await queue.enqueue({ job: 'refreshPrices', payload: PRICES });
    await queue.idle();

    expect(steps).toEqual([undefined, 'page-2']);
    expect(done).toEqual(['ok']);
    expect(clock.advance()).toBeGreaterThanOrEqual(3_000);
    expect(queue.status()).toEqual({ pending: 0 });
  });

  it('retries a failing step and then records the failure with the secrets removed', async () => {
    const clock = virtualClock();
    let calls = 0;
    const registry: JobRegistry = {
      refreshPrices: () => {
        calls += 1;
        return Promise.reject(new Error('GET https://api.example.com/quote?symbol=AAPL&apikey=SECRET123 failed'));
      },
    };
    const queue = new BrowserJobQueue(() => registry, clock);
    await queue.enqueue({ job: 'refreshPrices', payload: PRICES });
    await queue.idle();

    expect(calls).toBe(3);
    const failure = queue.status().lastFailure;
    expect(failure?.job).toBe('refreshPrices');
    expect(failure?.message).toContain('apikey=***');
    expect(failure?.message).not.toContain('SECRET123');
  });

  it('succeeds on a later attempt without recording a failure', async () => {
    const clock = virtualClock();
    let calls = 0;
    const registry: JobRegistry = { refreshPrices: () => (++calls < 2 ? Promise.reject(new Error('flaky')) : Promise.resolve({ done: true, result: 1 })) };
    const queue = new BrowserJobQueue(() => registry, clock);
    await queue.enqueue({ job: 'refreshPrices', payload: PRICES });
    await queue.idle();
    expect(calls).toBe(2);
    expect(queue.status().lastFailure).toBeUndefined();
  });

  it('fails a job nobody handles', async () => {
    const queue = new BrowserJobQueue(() => ({}), virtualClock());
    await queue.enqueue({ job: 'refreshPrices', payload: PRICES });
    await queue.idle();
    expect(queue.status().lastFailure?.message).toContain('No handler for job "refreshPrices"');
  });

  it('runs messages in order of their due time and honours the delay of a message', async () => {
    const order: string[] = [];
    const registry: JobRegistry = {
      refreshPrices: () => (order.push('prices'), Promise.resolve({ done: true, result: null })),
      refreshCalendar: () => (order.push('calendar'), Promise.resolve({ done: true, result: null })),
    };
    const queue = new BrowserJobQueue(() => registry, virtualClock());
    await queue.enqueue({ job: 'refreshCalendar', payload: { trigger: 'scheduled' }, delayMs: 5_000 });
    await queue.enqueue({ job: 'refreshPrices', payload: PRICES });
    await queue.idle();
    expect(order).toEqual(['prices', 'calendar']);
  });

  it('tells whether a job is queued or running, and publishes its status', async () => {
    const seen: QueueStatus[] = [];
    let release: () => void = () => undefined;
    const registry: JobRegistry = { refreshPrices: () => new Promise((resolve) => (release = () => resolve({ done: true, result: null }))) };
    const queue = new BrowserJobQueue(() => registry, { ...virtualClock(), onStatus: (status) => seen.push(status) });
    expect(queue.has('refreshPrices')).toBe(false);

    await queue.enqueue({ job: 'refreshPrices', payload: PRICES });
    expect(queue.has('refreshPrices')).toBe(true);
    await tick();
    expect(queue.status()).toEqual({ pending: 1, running: 'refreshPrices' });
    expect(queue.has('refreshPrices')).toBe(true);

    release();
    await queue.idle();
    expect(queue.has('refreshPrices')).toBe(false);
    expect(seen.at(-1)).toEqual({ pending: 0 });
  });
});

describe('redactSecrets', () => {
  it('hides key-like query parameters and leaves the rest', () => {
    expect(redactSecrets('https://x/y?a=1&api_key=abc&token=def&x_cg_demo_api_key=ghi')).toBe('https://x/y?a=1&api_key=***&token=***&x_cg_demo_api_key=***');
  });
});
