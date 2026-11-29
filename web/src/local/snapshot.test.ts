import { IDBFactory } from 'fake-indexeddb';
import type { Item } from '@portfolio/platform';
import { IndexedDbSnapshotStore, MemorySnapshotStore, PersistentItemStore, type SnapshotStore } from './snapshot';

const item = (SK: string, extra: Record<string, unknown> = {}): Item => ({ PK: 'USER#demo', SK, ...extra });

describe('IndexedDbSnapshotStore', () => {
  it('returns nothing before the first save, then what was saved, then nothing after clear', async () => {
    const store = new IndexedDbSnapshotStore(new IDBFactory());
    expect(await store.load()).toBeUndefined();
    await store.save([item('A', { n: 1 }), item('B')]);
    expect(await store.load()).toEqual([item('A', { n: 1 }), item('B')]);
    await store.clear();
    expect(await store.load()).toBeUndefined();
  });

  it('survives a new connection to the same database', async () => {
    const factory = new IDBFactory();
    await new IndexedDbSnapshotStore(factory).save([item('A')]);
    expect(await new IndexedDbSnapshotStore(factory).load()).toEqual([item('A')]);
  });

  it('rejects when the browser refuses the database', async () => {
    const refusing = {
      open: () => {
        const request: { error: Error; onerror?: () => void } = { error: new Error('blocked') };
        queueMicrotask(() => request.onerror?.());
        return request;
      },
    } as unknown as IDBFactory;
    await expect(new IndexedDbSnapshotStore(refusing).load()).rejects.toThrow('blocked');
  });
});

describe('MemorySnapshotStore', () => {
  it('keeps copies, so later changes to the saved array do not leak in', async () => {
    const store = new MemorySnapshotStore();
    const items = [item('A')];
    await store.save(items);
    items.push(item('B'));
    expect(await store.load()).toEqual([item('A')]);
    await store.clear();
    expect(await store.load()).toBeUndefined();
  });
});

describe('PersistentItemStore', () => {
  it('loads what was stored, and saves after writes once the quiet period passed', async () => {
    const snapshots = new MemorySnapshotStore();
    await snapshots.save([item('OLD')]);
    const store = await PersistentItemStore.open(snapshots, { delayMs: 0 });
    expect(store.size).toBe(1);

    await store.put(item('NEW'));
    await store.flush();
    expect((await snapshots.load())?.map((i) => i.SK).sort()).toEqual(['NEW', 'OLD']);
  });

  it('saves after every kind of write and ignores writes that changed nothing', async () => {
    const saved: number[] = [];
    const snapshots: SnapshotStore = { load: () => Promise.resolve(undefined), save: (items) => (saved.push(items.length), Promise.resolve()), clear: () => Promise.resolve() };
    const store = await PersistentItemStore.open(snapshots, { delayMs: 0 });

    await store.put(item('A'));
    await store.flush();
    await store.update({ PK: 'USER#demo', SK: 'A' }, { set: { n: 2 } });
    await store.flush();
    await store.batchWrite([{ type: 'put', item: item('B') }]);
    await store.flush();
    await store.delete({ PK: 'USER#demo', SK: 'B' });
    await store.flush();
    expect(saved).toEqual([1, 1, 2, 1]);

    // A conditional put that fails and an empty batch write change nothing: no new snapshot.
    await store.put(item('A'), { condition: { kind: 'notExists' } });
    await store.batchWrite([]);
    await store.delete({ PK: 'USER#demo', SK: 'MISSING' }, { condition: { kind: 'exists' } });
    await store.update({ PK: 'USER#demo', SK: 'MISSING' }, { set: { n: 1 } }, { condition: { kind: 'exists' } });
    await store.flush();
    expect(saved).toHaveLength(4);
  });

  it('saves on its own after the quiet period', async () => {
    vi.useFakeTimers();
    try {
      const snapshots = new MemorySnapshotStore();
      const store = await PersistentItemStore.open(snapshots, { delayMs: 500 });
      await store.put(item('A'));
      expect(await snapshots.load()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(600);
      expect(await snapshots.load()).toEqual([item('A')]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a failed save, keeps the data dirty and saves again on the next flush', async () => {
    let fail = true;
    const errors: unknown[] = [];
    const snapshots: SnapshotStore = {
      load: () => Promise.resolve(undefined),
      save: () => (fail ? Promise.reject(new Error('quota exceeded')) : Promise.resolve()),
      clear: () => Promise.resolve(),
    };
    const store = await PersistentItemStore.open(snapshots, { delayMs: 0, onError: (error) => errors.push(error) });
    await store.put(item('A'));
    await store.flush();
    expect(errors).toHaveLength(1);

    fail = false;
    await store.flush();
    expect(errors).toHaveLength(1);
  });

  it('stops saving after discard, so a restored or erased snapshot is not overwritten', async () => {
    const snapshots = new MemorySnapshotStore();
    const store = await PersistentItemStore.open(snapshots, { delayMs: 0 });
    await store.put(item('A'));
    store.discard();
    await store.put(item('B'));
    await store.flush();
    expect(await snapshots.load()).toBeUndefined();
  });
});
