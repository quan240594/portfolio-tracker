import './buffer-polyfill';
import type { JobName } from '@portfolio/platform';
import { API_BASE_URL } from '../config';
import { createBackup, parseBackup } from './backup';
import { setLocalRuntime } from './current';
import { installLocalFetch } from './fetch';
import { createLocalHost, installQuietLogger } from './host';
import { readKeys, writeKeys, KEYS_STORAGE_KEY, type ProviderId } from './keys';
import type { LocalRuntime, RuntimeState } from './types';
import type { QueueStatus } from './queue';
import { IndexedDbSnapshotStore, MemorySnapshotStore, PersistentItemStore, type SnapshotStore } from './snapshot';

export const REFRESHED_KEY = 'pt-local-refreshed';
/** Prices are refreshed on opening when the last refresh is older than this. */
export const REFRESH_AFTER_MS = 3 * 3_600_000;

async function openSnapshots(): Promise<{ snapshots: SnapshotStore; persistent: boolean }> {
  try {
    const snapshots = new IndexedDbSnapshotStore();
    await snapshots.load();
    return { snapshots, persistent: true };
  } catch {
    return { snapshots: new MemorySnapshotStore(), persistent: false };
  }
}

const apiPrefix = (): string => (API_BASE_URL.startsWith('http') ? new URL(API_BASE_URL).pathname : API_BASE_URL);

let started: Promise<LocalRuntime> | undefined;

/** Starts the local backend once per page: opens the stored data, installs the local `fetch` and refreshes stale prices. */
export function startLocalRuntime(): Promise<LocalRuntime> {
  started ??= boot().then((runtime) => (setLocalRuntime(runtime), runtime));
  return started;
}

async function boot(): Promise<LocalRuntime> {
  installQuietLogger();
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const { snapshots, persistent } = await openSnapshots();
  const listeners = new Set<() => void>();
  const emit = () => {
    snapshot = compute();
    listeners.forEach((listener) => listener());
  };
  let saveError: string | undefined;
  let queue: QueueStatus = { pending: 0 };
  let lastRefreshAt = localStorage.getItem(REFRESHED_KEY) ?? undefined;
  // useSyncExternalStore needs the same object until something changed.
  let snapshot: RuntimeState;
  const compute = (): RuntimeState => ({
    queue,
    persistent,
    ...(saveError ? { saveError } : {}),
    ...(lastRefreshAt ? { lastRefreshAt } : {}),
    configured: Object.keys(readKeys()) as ProviderId[],
  });

  const items = await PersistentItemStore.open(snapshots, {
    onError: (error) => {
      saveError = error instanceof Error ? error.message : 'The data could not be saved in this browser.';
      emit();
    },
  });
  const host = createLocalHost({
    items,
    fetch: nativeFetch,
    keys: readKeys,
    origin: globalThis.location.origin,
    apiPrefix: apiPrefix(),
    onStatus: (status) => {
      queue = status;
      emit();
    },
    // What a job wrote is saved at once (not after the quiet period), and a refresh counts as done only when its data is stored:
    // otherwise a page closed in between would skip the next refresh and open without exchange rates.
    onJobDone: (job: JobName) => {
      void items.flush().then(() => {
        if (job !== 'refreshPrices') return;
        lastRefreshAt = new Date().toISOString();
        localStorage.setItem(REFRESHED_KEY, lastRefreshAt);
        emit();
      });
    },
  });
  installLocalFetch(host);

  const flush = () => void items.flush();
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
    else refreshIfStale();
  });
  void navigator.storage?.persist?.().catch(() => false);

  function refreshIfStale() {
    const last = lastRefreshAt ? Date.parse(lastRefreshAt) : 0;
    if (Date.now() - last > REFRESH_AFTER_MS) host.refreshPrices();
  }
  snapshot = compute();
  refreshIfStale();

  return {
    state: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    exportBackup: () => Promise.resolve(JSON.stringify(createBackup(items.snapshot()))),
    async restoreBackup(text) {
      const restored = parseBackup(text);
      items.discard();
      await items.flush();
      await snapshots.save(restored);
      return restored.length;
    },
    async erase() {
      items.discard();
      await items.flush();
      await snapshots.clear();
      localStorage.removeItem(REFRESHED_KEY);
      localStorage.removeItem(KEYS_STORAGE_KEY);
    },
    refreshPrices: () => host.refreshPrices(),
    keys: () => readKeys(),
    setKeys(keys) {
      writeKeys(keys);
      emit();
      host.refreshPrices();
    },
  };
}
