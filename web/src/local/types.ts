import type { ProviderId, ProviderKeys } from './keys';
import type { QueueStatus } from './queue';

export interface RuntimeState {
  queue: QueueStatus;
  /** False when the browser would not give us IndexedDB: the data then lives until the tab closes. */
  persistent: boolean;
  /** The last failed save, if any. */
  saveError?: string;
  /** ISO time of the last finished price refresh. */
  lastRefreshAt?: string;
  /** Providers that have a key in this browser. */
  configured: ProviderId[];
}

export interface LocalRuntime {
  state(): RuntimeState;
  subscribe(listener: () => void): () => void;
  /** A backup file (JSON text) of everything in the local store. */
  exportBackup(): Promise<string>;
  /** Replaces the local store with a backup file's content; the page must be reloaded afterwards. */
  restoreBackup(text: string): Promise<number>;
  /** Deletes the local data and the provider keys of this browser. */
  erase(): Promise<void>;
  /** Starts a price refresh unless one is already queued. */
  refreshPrices(): void;
  keys(): ProviderKeys;
  /** Replaces the provider keys of this browser and refreshes prices with them. */
  setKeys(keys: ProviderKeys): void;
}
