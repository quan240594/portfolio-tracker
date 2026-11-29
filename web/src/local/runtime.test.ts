import { IDBFactory } from 'fake-indexeddb';
import { REFRESHED_KEY } from './runtime';
import type { LocalRuntime } from './types';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const ECB = { base: 'EUR', date: '2026-11-27', rates: { USD: 1.16 } };

const realFetch = globalThis.fetch;
const providerCalls: string[] = [];

/** Starts a fresh runtime (a new page): the module state is reset, the stored data is kept. */
async function boot(): Promise<{ runtime: LocalRuntime; api: (path: string, init?: RequestInit) => Promise<Response> }> {
  vi.resetModules();
  const stub = vi.fn((input: RequestInfo | URL) => {
    const url = new URL(String(input));
    providerCalls.push(`${url.host}${url.pathname}`);
    return Promise.resolve(url.host === 'api.frankfurter.dev' ? json(ECB) : new Response('{}', { status: 404 }));
  });
  vi.stubGlobal('fetch', stub);
  const { startLocalRuntime } = await import('./runtime');
  const runtime = await startLocalRuntime();
  return { runtime, api: (path, init) => globalThis.fetch(`${location.origin}/api${path}`, init) };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  providerCalls.length = 0;
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.setItem(REFRESHED_KEY, new Date().toISOString());
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.fetch = realFetch;
});

const BUY = { date: '2026-01-05', type: 'BUY', symbol: 'ASML.AS', quantity: 3, price: 700, fee: 1, currency: 'EUR', portfolioId: 'default' };
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('local runtime', () => {
  it('serves the API from the page and leaves other requests to the browser', async () => {
    const { api } = await boot();
    expect(await (await api('/transactions')).json()).toEqual({ transactions: [] });
    await globalThis.fetch('https://example.com/other').catch(() => undefined);
    expect(providerCalls).toContain('example.com/other');
  });

  it('refreshes prices when the last refresh is old and remembers when it finished', async () => {
    localStorage.removeItem(REFRESHED_KEY);
    const { runtime } = await boot();
    await vi.waitFor(() => expect(runtime.state().lastRefreshAt).toBeDefined(), { timeout: 10_000 });
    expect(providerCalls).toContain('api.frankfurter.dev/v1/latest');
    expect(localStorage.getItem(REFRESHED_KEY)).toBe(runtime.state().lastRefreshAt);
    expect(runtime.state().persistent).toBe(true);
  });

  it('does not refresh again right after a refresh', async () => {
    await boot();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(providerCalls).toEqual([]);
  });

  it('keeps the data for the next visit', async () => {
    const first = await boot();
    expect((await first.api('/transactions', post(BUY))).status).toBe(201);
    dispatchEvent(new Event('pagehide'));
    await new Promise((resolve) => setTimeout(resolve, 100));

    const second = await boot();
    const { transactions } = (await (await second.api('/transactions')).json()) as { transactions: { symbol: string }[] };
    expect(transactions.map((t) => t.symbol)).toEqual(['ASML.AS']);
  });

  it('backs up, restores into the next visit and erases', async () => {
    const first = await boot();
    await first.api('/transactions', post(BUY));
    const backup = await first.runtime.exportBackup();
    expect(await first.runtime.restoreBackup(backup)).toBeGreaterThan(0);
    await expect(first.runtime.restoreBackup('{"format":"nope"}')).rejects.toThrow('not a Portfolio Tracker backup');

    const second = await boot();
    expect(((await (await second.api('/transactions')).json()) as { transactions: unknown[] }).transactions).toHaveLength(1);

    localStorage.setItem('pt-local-keys', '{"twelvedata":"k"}');
    await second.runtime.erase();
    expect(localStorage.getItem('pt-local-keys')).toBeNull();
    expect(localStorage.getItem(REFRESHED_KEY)).toBeNull();
    dispatchEvent(new Event('pagehide'));
    const third = await boot();
    expect(await (await third.api('/transactions')).json()).toEqual({ transactions: [] });
  });

  it('stores the keys, tells the screen and refreshes with them', async () => {
    const { runtime } = await boot();
    const changes = vi.fn();
    const stop = runtime.subscribe(changes);
    expect(runtime.state().configured).toEqual([]);

    runtime.setKeys({ twelvedata: 'my-key', alphavantage: '' });
    expect(runtime.keys()).toEqual({ twelvedata: 'my-key' });
    expect(runtime.state().configured).toEqual(['twelvedata']);
    expect(changes).toHaveBeenCalled();
    await vi.waitFor(() => expect(providerCalls).toContain('api.frankfurter.dev/v1/latest'), { timeout: 10_000 });

    stop();
    changes.mockClear();
    runtime.refreshPrices();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes).not.toHaveBeenCalled();
  });

  it('says so when the browser gives no database, and still works for the visit', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { runtime, api } = await boot();
    expect(runtime.state().persistent).toBe(false);
    expect((await api('/transactions', post(BUY))).status).toBe(201);
  });
});
