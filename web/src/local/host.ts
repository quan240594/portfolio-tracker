import {
  MemoryFileStore,
  QueueEventPublisher,
  createConsoleLogger,
  logger,
  setLogger,
  type ItemStore,
  type JobName,
  type JobRegistry,
  type PortableRequest,
} from '@portfolio/platform';
import { ItemManagementRepository, ItemRepository, createApp, type Deps } from '@portfolio/api';
import { ItemIngestStore, importUploadedJob } from '@portfolio/ingest';
import { createPriceJobs, parsePricesConfig, type PriceJobDeps } from '@portfolio/prices';
import { DEFAULT_BASE_CURRENCY, DEMO_USER_ID, parseImportObjectKey } from '@portfolio/shared';
import { pricesEnv, type ProviderKeys } from './keys';
import { BrowserJobQueue, redactSecrets, type QueueStatus } from './queue';

/** Path (on the page's own origin) that stands in for the presigned upload URL of the imports bucket. */
export const UPLOAD_PATH = '/__local-files/';
/** Largest CSV the importer reads. */
const MAX_UPLOAD_BYTES = 1024 * 1024;
const RATES_RETRY_MS = 60_000;

export interface LocalHostOptions {
  /** The persistent item store. */
  items: ItemStore;
  /** The browser's own `fetch`, captured before the local one is installed: every provider call goes through it. */
  fetch: typeof fetch;
  keys: () => ProviderKeys;
  /** Origin of the page; upload URLs are built on it. */
  origin: string;
  /** Path prefix the SPA puts before API routes (`/api`). */
  apiPrefix: string;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  onStatus?: (status: QueueStatus) => void;
  onJobDone?: (job: JobName, result: unknown) => void;
}

export interface LocalHost {
  /** Whether the local backend serves this URL (`/api/...` or an upload on the page's own origin). */
  owns(url: URL): boolean;
  handle(request: Request): Promise<Response>;
  refreshPrices(): void;
  status(): QueueStatus;
  idle(): Promise<void>;
}

const JSON_HEADERS = { 'content-type': 'application/json' } as const;
const jsonError = (status: number, code: string, message: string): Response => new Response(JSON.stringify({ error: { code, message } }), { status, headers: JSON_HEADERS });

function toPortable(request: Request, path: string, body: string | undefined): PortableRequest {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  return {
    method: request.method.toUpperCase(),
    path,
    query: Object.fromEntries(url.searchParams.entries()),
    headers,
    ...(body === undefined || body === '' ? {} : { body }),
    requestId: crypto.randomUUID(),
  };
}

/**
 * The whole backend inside the page: the unchanged API (`createApp`), CSV import and price jobs of the AWS and Cloudflare deployments,
 * wired to the ports the browser has (an item store kept in IndexedDB, in-memory files, a queue that runs in this tab) and
 * to `fetch` for the providers that allow browsers (Frankfurter, CoinGecko, Twelve Data, Alpha Vantage, Finnhub, ECB).
 * Nothing a request carries leaves the device except the provider calls the price jobs make with the user's own keys.
 */
export function createLocalHost(options: LocalHostOptions): LocalHost {
  const { items, origin, apiPrefix } = options;
  const now = options.now ?? (() => new Date());
  const files = new MemoryFileStore(`${origin}${UPLOAD_PATH.slice(0, -1)}`);
  // Late-bound: the queue needs the registry, the registry needs the events, the events need the queue.
  const queue: BrowserJobQueue = new BrowserJobQueue(() => registry, {
    ...(options.sleep ? { sleep: options.sleep } : {}),
    ...(options.onStatus ? { onStatus: options.onStatus } : {}),
    ...(options.onJobDone ? { onDone: options.onJobDone } : {}),
  });
  const events = new QueueEventPublisher(queue);

  const priceDeps = (): PriceJobDeps => ({
    store: items,
    fetch: options.fetch,
    clock: now,
    logger,
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    config: parsePricesConfig({ BASE_CURRENCY: DEFAULT_BASE_CURRENCY, ...pricesEnv(options.keys()) }),
    enqueueEnrichment: (symbols) => queue.enqueue({ job: 'enrichTransactions', payload: { userId: '', portfolioId: '', reason: 'IMPORTED', symbols: [...symbols] } }),
  });
  // Rebuilt for every step, so a key pasted in the settings is used by the next one.
  const registry: JobRegistry = {
    importUploaded: (invocation) => importUploadedJob({ store: new ItemIngestStore(items), files, events, now })(invocation),
    refreshPrices: (invocation) => createPriceJobs(priceDeps()).refreshPrices!(invocation),
    enrichTransactions: (invocation) => createPriceJobs(priceDeps()).enrichTransactions!(invocation),
    refreshCalendar: (invocation) => createPriceJobs(priceDeps()).refreshCalendar!(invocation),
  };

  const deps: Deps = {
    repo: new ItemRepository(items),
    mgmt: new ItemManagementRepository(items),
    events,
    files,
    inflation: { items, fetch: (url, init) => options.fetch(url, init) },
    config: { baseCurrency: DEFAULT_BASE_CURRENCY, authMode: 'demo', demoUserId: DEMO_USER_ID, corsAllowedOrigin: origin },
    now,
    uuid: () => crypto.randomUUID(),
  };
  const app = createApp(() => deps);

  const owns = (url: URL): boolean =>
    url.origin === origin && (url.pathname.startsWith(UPLOAD_PATH) || url.pathname === apiPrefix || url.pathname.startsWith(`${apiPrefix}/`));

  async function acceptUpload(request: Request, url: URL): Promise<Response> {
    if (request.method !== 'PUT') return jsonError(405, 'METHOD_NOT_ALLOWED', 'Uploads are PUT requests');
    if (request.headers.get('content-type') !== 'text/csv') return new Response('Content-Type must be text/csv', { status: 403 });
    const key = decodeURIComponent(url.pathname.slice(UPLOAD_PATH.length));
    const target = parseImportObjectKey(key);
    if (!target) return jsonError(404, 'NOT_FOUND', 'Unknown upload');
    const csv = await request.text();
    if (new TextEncoder().encode(csv).length > MAX_UPLOAD_BYTES) return jsonError(413, 'PAYLOAD_TOO_LARGE', 'The file is larger than 1 MB');
    files.files.set(key, csv);
    await queue.enqueue({ job: 'importUploaded', payload: target });
    return new Response(null, { status: 200 });
  }

  /** A holding in a foreign currency needs the ECB rates before the first refresh has stored them (offline start, failed first call): ask for them, at most once a minute. */
  let ratesAskedAt = 0;
  function refreshForMissingRates(): void {
    if (now().getTime() - ratesAskedAt < RATES_RETRY_MS) return;
    ratesAskedAt = now().getTime();
    if (!queue.has('refreshPrices')) void queue.enqueue({ job: 'refreshPrices', payload: { trigger: 'scheduled' } });
  }

  return {
    owns,
    async handle(request) {
      const url = new URL(request.url);
      if (url.pathname.startsWith(UPLOAD_PATH)) return acceptUpload(request, url);
      const path = url.pathname.slice(apiPrefix.length) || '/';
      const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.text();
      try {
        const result = await app(toPortable(request, path, body));
        if (result.status === 503 && result.body.includes('FX_UNAVAILABLE')) refreshForMissingRates();
        const noBody = result.status === 204 || result.status === 304;
        return new Response(noBody ? null : ((result.bytes as BodyInit | undefined) ?? result.body), { status: result.status, headers: result.headers });
      } catch (error) {
        console.error('Local API failed', redactSecrets(error instanceof Error ? error.message : String(error)));
        return jsonError(500, 'INTERNAL_ERROR', 'Internal server error');
      }
    },
    refreshPrices() {
      if (queue.has('refreshPrices')) return;
      void queue.enqueue({ job: 'refreshPrices', payload: { trigger: 'scheduled' } });
    },
    status: () => queue.status(),
    idle: () => queue.idle(),
  };
}

/** Warnings and errors of the jobs on the console; routine entries are dropped. */
export function installQuietLogger(): void {
  const base = createConsoleLogger({ service: 'portfolio-tracker-local' });
  setLogger({ ...base, debug: () => undefined, info: () => undefined });
}
