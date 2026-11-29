import { describe, expect, it } from 'vitest';
import { API_BASE_URL } from '../config';
import { installLocalFetch } from './fetch';
import { UPLOAD_PATH, createLocalHost, type LocalHost } from './host';
import type { ProviderKeys } from './keys';
import { MemorySnapshotStore, PersistentItemStore } from './snapshot';

const ORIGIN = 'http://localhost';
const NOW = new Date('2026-11-27T10:00:00Z');
const TD_KEY = 'td-test-key';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The providers the browser can reach, answered locally; any other host is a failing test. */
function fakeProviders(calls: string[], down: { fx: boolean }): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    calls.push(`${url.host}${url.pathname}`);
    if (url.host === 'api.frankfurter.dev') {
      if (down.fx) return Promise.resolve(new Response('unavailable', { status: 503 }));
      if (url.pathname.endsWith('/latest')) return Promise.resolve(json({ base: 'EUR', date: '2026-11-27', rates: { USD: 1.16 } }));
      const range = /(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(url.pathname);
      return Promise.resolve(json({ base: 'EUR', rates: { [range?.[2] ?? '2026-11-27']: { USD: 1.15 } } }));
    }
    if (url.host === 'api.twelvedata.com') {
      const headers = new Headers(init?.headers);
      if (headers.get('authorization') !== `apikey ${TD_KEY}`) return Promise.resolve(json({ code: 401, status: 'error', message: 'bad key' }, 401));
      if (url.pathname === '/quote') return Promise.resolve(json({ symbol: 'AAPL', currency: 'USD', close: '230.12', previous_close: '228.5', timestamp: Math.floor(NOW.getTime() / 1000) }));
      if (url.pathname === '/time_series') return Promise.resolve(json({ meta: { currency: 'USD' }, values: [{ datetime: '2026-11-26', close: '229.00' }, { datetime: '2026-11-27', close: '230.12' }] }));
      return Promise.resolve(json({ code: 404, status: 'error', message: 'not available' }, 404));
    }
    throw new Error(`Unexpected outbound request to ${url.host}`);
  };
}

interface Setup {
  host: LocalHost;
  items: PersistentItemStore;
  snapshots: MemorySnapshotStore;
  calls: string[];
  /** Makes the ECB rates unavailable from now on. */
  failFx: () => void;
}

async function setup(keys: ProviderKeys = {}, snapshots = new MemorySnapshotStore()): Promise<Setup> {
  const items = await PersistentItemStore.open(snapshots, { delayMs: 0 });
  const calls: string[] = [];
  const down = { fx: false };
  const host = createLocalHost({ items, fetch: fakeProviders(calls, down), keys: () => keys, origin: ORIGIN, apiPrefix: API_BASE_URL, now: () => NOW, sleep: () => Promise.resolve() });
  return { host, items, snapshots, calls, failFx: () => (down.fx = true) };
}

const call = (host: LocalHost, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  host.handle(new Request(`${ORIGIN}${API_BASE_URL}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));

const BUY = { date: '2026-01-05', type: 'BUY', symbol: 'AAPL', quantity: 10, price: 200, fee: 1, currency: 'USD', portfolioId: 'default' };
const BUY_EUR = { date: '2026-01-05', type: 'BUY', symbol: 'ASML.AS', quantity: 3, price: 700, fee: 1, currency: 'EUR', portfolioId: 'default' };

describe('local host', () => {
  it('starts empty and answers the unchanged API from the stored transactions', async () => {
    const { host } = await setup();
    expect(await (await call(host, 'GET', '/transactions')).json()).toEqual({ transactions: [] });

    const created = await call(host, 'POST', '/transactions', BUY_EUR);
    expect(created.status).toBe(201);
    const holdings = (await (await call(host, 'GET', '/holdings')).json()) as { holdings: { symbol: string; quantity: number; priceStale: boolean }[] };
    expect(holdings.holdings).toEqual([expect.objectContaining({ symbol: 'ASML.AS', quantity: 3, priceStale: true })]);
  });

  it('keeps unknown routes and bad input on the API error envelope', async () => {
    const { host } = await setup();
    const missing = await call(host, 'GET', '/no-such-route');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    const invalid = await call(host, 'POST', '/transactions', { ...BUY, quantity: -1 });
    expect(invalid.status).toBe(400);
  });

  it('owns only the API prefix and the upload path of its own origin', async () => {
    const { host } = await setup();
    expect(host.owns(new URL(`${ORIGIN}${API_BASE_URL}/holdings`))).toBe(true);
    expect(host.owns(new URL(`${ORIGIN}${UPLOAD_PATH}imports/demo/x.csv`))).toBe(true);
    expect(host.owns(new URL(`${ORIGIN}/portfolio-tracker/holdings`))).toBe(false);
    expect(host.owns(new URL(`https://api.twelvedata.com${API_BASE_URL}/quote`))).toBe(false);
  });

  it('imports a CSV through the same create-upload-poll flow as the deployed app', async () => {
    const { host } = await setup();
    const created = (await (await call(host, 'POST', '/imports', { fileName: 'history.csv', portfolioId: 'default' })).json()) as { importId: string; uploadUrl: string };
    const csv = 'date,type,symbol,quantity,price,fee,currency,note,fxRate\n2026-01-05,BUY,AAPL,10,200,1,USD,,\n2026-02-05,BUY,MSFT,2,400,1,USD,,\n';

    const wrongType = await host.handle(new Request(created.uploadUrl, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: csv }));
    expect(wrongType.status).toBe(403);
    const upload = await host.handle(new Request(created.uploadUrl, { method: 'PUT', headers: { 'content-type': 'text/csv' }, body: csv }));
    expect(upload.status).toBe(200);
    await host.idle();

    expect(await (await call(host, 'GET', `/imports/${created.importId}`)).json()).toMatchObject({ status: 'COMPLETED', rowCount: 2 });
    const { transactions } = (await (await call(host, 'GET', '/transactions')).json()) as { transactions: { symbol: string }[] };
    expect(transactions.map((t) => t.symbol).sort()).toEqual(['AAPL', 'MSFT']);
  });

  it('reports a CSV with a bad row as a failed import without storing anything', async () => {
    const { host } = await setup();
    const created = (await (await call(host, 'POST', '/imports', { fileName: 'bad.csv', portfolioId: 'default' })).json()) as { importId: string; uploadUrl: string };
    const csv = 'date,type,symbol,quantity,price,fee,currency,note,fxRate\n2026-01-05,BUY,AAPL,ten,200,1,USD,,\n';
    await host.handle(new Request(created.uploadUrl, { method: 'PUT', headers: { 'content-type': 'text/csv' }, body: csv }));
    await host.idle();
    expect(await (await call(host, 'GET', `/imports/${created.importId}`)).json()).toMatchObject({ status: 'FAILED' });
    expect(await (await call(host, 'GET', '/transactions')).json()).toEqual({ transactions: [] });
  });

  it('refreshes prices from the providers with the key the user pasted and values the holding at the market', async () => {
    const { host, calls } = await setup({ twelvedata: TD_KEY });
    await call(host, 'POST', '/transactions', BUY);
    host.refreshPrices();
    await host.idle();
    expect(calls).toContain('api.frankfurter.dev/v1/latest');
    expect(calls).toContain('api.twelvedata.com/quote');

    const { holdings } = (await (await call(host, 'GET', '/holdings')).json()) as { holdings: { symbol: string; priceLocal: number; priceStale: boolean }[] };
    expect(holdings[0]).toMatchObject({ symbol: 'AAPL', priceLocal: 230.12, priceStale: false });
  });

  it('values holdings at cost and calls no stock provider when no key was pasted', async () => {
    const { host, calls } = await setup();
    await call(host, 'POST', '/transactions', BUY);
    host.refreshPrices();
    await host.idle();
    expect(calls.some((c) => c.startsWith('api.twelvedata.com'))).toBe(false);
    expect(calls).toContain('api.frankfurter.dev/v1/latest');
    const { holdings } = (await (await call(host, 'GET', '/holdings')).json()) as { holdings: { priceStale: boolean }[] };
    expect(holdings[0]?.priceStale).toBe(true);
  });

  it('asks for the exchange rates itself when a foreign-currency holding has none yet, and then values it', async () => {
    const { host, calls } = await setup();
    await call(host, 'POST', '/transactions', BUY);
    expect((await call(host, 'GET', '/holdings')).status).toBe(503);
    await host.idle();
    expect(calls).toContain('api.frankfurter.dev/v1/latest');
    expect((await call(host, 'GET', '/holdings')).status).toBe(200);
  });

  it('asks for the rates at most once a minute while the provider keeps failing', async () => {
    const { host, calls, failFx } = await setup();
    failFx();
    await call(host, 'POST', '/transactions', BUY);
    expect((await call(host, 'GET', '/holdings')).status).toBe(503);
    await host.idle();
    const asked = calls.length;
    expect(asked).toBeGreaterThan(0);

    expect((await call(host, 'GET', '/holdings')).status).toBe(503);
    await host.idle();
    expect(calls).toHaveLength(asked);
  });

  it('stores everything it writes so the next visit starts from it', async () => {
    const first = await setup();
    await call(first.host, 'POST', '/transactions', BUY);
    await first.items.flush();

    const second = await setup({}, first.snapshots);
    const { transactions } = (await (await call(second.host, 'GET', '/transactions')).json()) as { transactions: { symbol: string }[] };
    expect(transactions.map((t) => t.symbol)).toEqual(['AAPL']);
  });

  it('is installed in front of fetch: its own routes are answered here and every other URL goes to the browser', async () => {
    const { host } = await setup();
    const seen: string[] = [];
    const target = { fetch: ((input: RequestInfo | URL) => (seen.push(String(input)), Promise.resolve(json({ native: true })))) as typeof fetch, location: { href: `${ORIGIN}/portfolio-tracker/` } };
    const restore = installLocalFetch(host, target);

    const own = await target.fetch(`${ORIGIN}${API_BASE_URL}/transactions`);
    expect(await own.json()).toEqual({ transactions: [] });
    const other = await target.fetch('https://example.com/data.json');
    expect(await other.json()).toEqual({ native: true });
    expect(seen).toEqual(['https://example.com/data.json']);

    restore();
    await target.fetch(`${ORIGIN}${API_BASE_URL}/transactions`);
    expect(seen).toHaveLength(2);
  });
});
