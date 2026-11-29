import { MemoryItemStore, type BatchOp, type Item, type ItemKey, type ItemPatch, type WriteOptions } from '@portfolio/platform';

/** Where the whole item store is kept between visits. */
export interface SnapshotStore {
  load(): Promise<Item[] | undefined>;
  save(items: readonly Item[]): Promise<void>;
  clear(): Promise<void>;
}

export const DB_NAME = 'portfolio-tracker-local';
const STORE = 'snapshot';
const KEY = 'items';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** One record holding the array of items: the data set is small enough (tens of thousands of rows) to be written whole. */
export class IndexedDbSnapshotStore implements SnapshotStore {
  private db: Promise<IDBDatabase> | undefined;

  constructor(
    private readonly factory: IDBFactory = indexedDB,
    private readonly name: string = DB_NAME,
  ) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const opening = this.factory.open(this.name, 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error ?? new Error('Could not open the local database'));
    });
    return this.db;
  }

  async load(): Promise<Item[] | undefined> {
    const db = await this.open();
    const value = await request<unknown>(db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY));
    return Array.isArray(value) ? (value as Item[]) : undefined;
  }

  async save(items: readonly Item[]): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(items, KEY);
    await transactionDone(tx);
  }

  async clear(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    await transactionDone(tx);
  }
}

/** Keeps the snapshot for the life of the page only: the fallback when the browser refuses IndexedDB, and the test double. */
export class MemorySnapshotStore implements SnapshotStore {
  private items: Item[] | undefined;
  load = () => Promise.resolve(this.items ? structuredClone(this.items) : undefined);
  save = (items: readonly Item[]) => {
    this.items = structuredClone([...items]);
    return Promise.resolve();
  };
  clear = () => {
    this.items = undefined;
    return Promise.resolve();
  };
}

export interface PersistentItemStoreOptions {
  /** Quiet period after the last write before the snapshot is saved. */
  delayMs?: number;
  onError?: (error: unknown) => void;
}

/** The in-memory reference store with a debounced snapshot to a `SnapshotStore` after every successful write. */
export class PersistentItemStore extends MemoryItemStore {
  private readonly delayMs: number;
  private readonly onError: (error: unknown) => void;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirty = false;
  private discarded = false;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly snapshots: SnapshotStore,
    options: PersistentItemStoreOptions = {},
  ) {
    super();
    this.delayMs = options.delayMs ?? 400;
    this.onError = options.onError ?? (() => undefined);
  }

  static async open(snapshots: SnapshotStore, options?: PersistentItemStoreOptions): Promise<PersistentItemStore> {
    const store = new PersistentItemStore(snapshots, options);
    const items = await snapshots.load();
    if (items) store.load(items);
    return store;
  }

  private touch(): void {
    if (this.discarded) return;
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Drops what is pending and ignores later writes: the stored snapshot was replaced or erased behind this store's back. */
  discard(): void {
    this.discarded = true;
    this.dirty = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Saves pending changes now (also on tab close); resolves when the snapshot is stored. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.saving = this.saving.then(async () => {
      if (!this.dirty) return;
      this.dirty = false;
      try {
        await this.snapshots.save(this.snapshot());
      } catch (error) {
        this.dirty = true;
        this.onError(error);
      }
    });
    return this.saving;
  }

  override async put(item: Item, options?: WriteOptions): Promise<boolean> {
    const stored = await super.put(item, options);
    if (stored) this.touch();
    return stored;
  }

  override async update(key: ItemKey, patch: ItemPatch, options?: WriteOptions): Promise<Item | undefined> {
    const updated = await super.update(key, patch, options);
    if (updated) this.touch();
    return updated;
  }

  override async delete(key: ItemKey, options?: WriteOptions): Promise<boolean> {
    const removed = await super.delete(key, options);
    if (removed) this.touch();
    return removed;
  }

  override async batchWrite(operations: readonly BatchOp[]): Promise<void> {
    await super.batchWrite(operations);
    if (operations.length > 0) this.touch();
  }
}
