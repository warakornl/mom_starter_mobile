/**
 * lifecycleSnapshotStore.test.ts — TDD for durable persistence of the
 * pregnancy profile snapshot (C-1.1 gate driver — offline cold-start).
 */
import { createLifecycleSnapshotStore, type LifecycleSnapshotStorage } from './lifecycleSnapshotStore';
import type { ProfileSnapshot } from './PregnancyProfileContext';

function makeInMemoryStorage(): LifecycleSnapshotStorage & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    async save(json: string): Promise<void> {
      raw.set('key', json);
    },
    async load(): Promise<string | null> {
      return raw.get('key') ?? null;
    },
    async remove(): Promise<void> {
      raw.delete('key');
    },
  };
}

const PREGNANT_SNAPSHOT: ProfileSnapshot = {
  gestationalWeek: 20,
  edd: '2026-12-01',
  todayCivil: '2026-08-13',
  lifecycle: 'pregnant',
  generalHealthConsented: true,
};

describe('lifecycleSnapshotStore — persist/load round-trip', () => {
  it('persist() then loadFromStorage() (fresh store instance) returns the same snapshot', async () => {
    const storage = makeInMemoryStorage();
    const writer = createLifecycleSnapshotStore(storage);
    writer.persist(PREGNANT_SNAPSHOT);

    const reader = createLifecycleSnapshotStore(storage);
    const loaded = await reader.loadFromStorage();
    expect(loaded).toEqual(PREGNANT_SNAPSHOT);
  });

  it('loadFromStorage() returns null when nothing has been persisted (fail-closed, not a default snapshot)', async () => {
    const storage = makeInMemoryStorage();
    const store = createLifecycleSnapshotStore(storage);
    const loaded = await store.loadFromStorage();
    expect(loaded).toBeNull();
  });

  it('loadFromStorage() returns null (not throws, not a stale guess) on corrupt JSON', async () => {
    const storage = makeInMemoryStorage();
    storage.raw.set('key', '{not valid json');
    const store = createLifecycleSnapshotStore(storage);
    const loaded = await store.loadFromStorage();
    expect(loaded).toBeNull();
  });

  it('getCached() reflects the last persisted/loaded snapshot without a network call', () => {
    const store = createLifecycleSnapshotStore();
    expect(store.getCached()).toBeNull();
    store.persist(PREGNANT_SNAPSHOT);
    expect(store.getCached()).toEqual(PREGNANT_SNAPSHOT);
  });
});

describe('lifecycleSnapshotStore — reset() (F1 logout teardown)', () => {
  it('reset() clears BOTH the in-memory cache and the underlying storage key', async () => {
    const storage = makeInMemoryStorage();
    const store = createLifecycleSnapshotStore(storage);
    store.persist(PREGNANT_SNAPSHOT);
    expect(storage.raw.has('key')).toBe(true);

    await store.reset();

    expect(store.getCached()).toBeNull();
    expect(storage.raw.has('key')).toBe(false);
  });

  it('after reset(), a fresh store instance loadFromStorage() returns null — the next user never sees the prior snapshot (PDPA cross-account guard)', async () => {
    const storage = makeInMemoryStorage();
    const userA = createLifecycleSnapshotStore(storage);
    userA.persist({ ...PREGNANT_SNAPSHOT, lifecycle: 'ended' });
    await userA.reset();

    const userB = createLifecycleSnapshotStore(storage);
    const loaded = await userB.loadFromStorage();
    expect(loaded).toBeNull();
  });

  it('reset() is safe (no throw) when no storage has been configured', async () => {
    const store = createLifecycleSnapshotStore();
    await expect(store.reset()).resolves.toBeUndefined();
  });
});

describe('lifecycleSnapshotStore — configurePersistence (late injection, mirrors consentStore)', () => {
  it('persist() before configurePersistence() is a no-op for storage but still updates the in-memory cache', () => {
    const store = createLifecycleSnapshotStore();
    store.persist(PREGNANT_SNAPSHOT);
    expect(store.getCached()).toEqual(PREGNANT_SNAPSHOT);
  });

  it('configurePersistence() wires storage after construction; subsequent persist() calls save', async () => {
    const storage = makeInMemoryStorage();
    const store = createLifecycleSnapshotStore();
    store.configurePersistence(storage);
    store.persist(PREGNANT_SNAPSHOT);
    // fire-and-forget save — flush microtasks
    await Promise.resolve();
    await Promise.resolve();
    expect(storage.raw.get('key')).toBe(JSON.stringify(PREGNANT_SNAPSHOT));
  });
});
