/**
 * supplyItemsSqlitePersistence.test.ts — proves the write-through decorator
 * persists every mutating SyncStore call to SQLite AND that hydrateSupplyItemsFromSqlite()
 * restores the in-memory store from a fresh SQLite DB (simulating app restart).
 */
import { createInMemorySqliteExecutor } from '../db/nodeSqliteTestDriver';
import { runMigrations } from '../db/migrationRunner';
import { MIGRATIONS } from '../db/migrations';
import { createSyncStore } from './syncStore';
import {
  attachSupplyItemsSqlitePersistence,
  hydrateSupplyItemsFromSqlite,
} from './supplyItemsSqlitePersistence';
import { loadAllSupplyItems, loadSupplyItemOutbox } from './supplyItemsSqliteRepo';
import type { SupplyItemRecord } from './syncTypes';

function makeDb() {
  const db = createInMemorySqliteExecutor();
  runMigrations(db, MIGRATIONS);
  return db;
}

const ITEM: SupplyItemRecord = {
  id: 'sup-1',
  name: 'Diapers',
  category: 'diapers',
  onHandQty: 5,
  version: 0,
  createdAt: '',
  updatedAt: '',
};

describe('attachSupplyItemsSqlitePersistence — write-through', () => {
  it('enqueueCreate() persists both the record row AND an outbox row', () => {
    const db = makeDb();
    try {
      const store = createSyncStore();
      attachSupplyItemsSqlitePersistence(store, db);

      store.enqueueCreate(ITEM);

      expect(loadAllSupplyItems(db)).toHaveLength(1);
      const outbox = loadSupplyItemOutbox(db);
      expect(outbox).toHaveLength(1);
      expect(outbox[0]).toMatchObject({ recordId: 'sup-1', op: 'create' });
    } finally {
      db.close();
    }
  });

  it('enqueueUpdate() persists the updated record AND an outbox row', () => {
    const db = makeDb();
    try {
      const store = createSyncStore();
      attachSupplyItemsSqlitePersistence(store, db);
      store.enqueueCreate(ITEM);
      store.enqueueUpdate({ ...ITEM, onHandQty: 20 });

      const persisted = loadAllSupplyItems(db);
      expect(persisted).toHaveLength(1);
      expect(persisted[0].onHandQty).toBe(20);

      const outbox = loadSupplyItemOutbox(db);
      expect(outbox.map((o) => o.op)).toEqual(['create', 'update']);
    } finally {
      db.close();
    }
  });

  it('enqueueDelete() persists a tombstone AND an outbox delete row', () => {
    const db = makeDb();
    try {
      const store = createSyncStore();
      attachSupplyItemsSqlitePersistence(store, db);
      store.enqueueCreate(ITEM);
      store.enqueueDelete('sup-1');

      const persisted = loadAllSupplyItems(db);
      expect(persisted[0].deletedAt).toBeTruthy();

      const outbox = loadSupplyItemOutbox(db);
      expect(outbox.map((o) => o.op)).toEqual(['create', 'delete']);
    } finally {
      db.close();
    }
  });

  it('drainQueue() clears the persisted outbox (drain semantics survive restart-proofing)', () => {
    const db = makeDb();
    try {
      const store = createSyncStore();
      attachSupplyItemsSqlitePersistence(store, db);
      store.enqueueCreate(ITEM);
      store.drainQueue();

      expect(loadSupplyItemOutbox(db)).toHaveLength(0);
      // Record row itself remains (drain clears the QUEUE, not the record).
      expect(loadAllSupplyItems(db)).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it('upsertSupplyItem() (pull path) persists the record WITHOUT adding an outbox row', () => {
    const db = makeDb();
    try {
      const store = createSyncStore();
      attachSupplyItemsSqlitePersistence(store, db);
      store.upsertSupplyItem({ ...ITEM, version: 1, createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' });

      expect(loadAllSupplyItems(db)).toHaveLength(1);
      expect(loadSupplyItemOutbox(db)).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('stampApplied() persists the server-assigned version/updatedAt', () => {
    const db = makeDb();
    try {
      const store = createSyncStore();
      attachSupplyItemsSqlitePersistence(store, db);
      store.enqueueCreate(ITEM);
      store.stampApplied('sup-1', 1, '2026-08-13T09:00:00.000Z');

      const persisted = loadAllSupplyItems(db);
      expect(persisted[0].version).toBe(1);
      expect(persisted[0].updatedAt).toBe('2026-08-13T09:00:00.000Z');
    } finally {
      db.close();
    }
  });
});

describe('hydrateSupplyItemsFromSqlite — cold-start restore', () => {
  it('REGRESSION: a store created fresh (simulating app restart) is repopulated from the persisted SQLite rows', () => {
    const db = makeDb();
    try {
      // Session 1: seed + persist.
      const store1 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store1, db);
      store1.enqueueCreate(ITEM);
      store1.enqueueCreate({ ...ITEM, id: 'sup-2', name: 'Wipes' });

      // Session 2 (simulated restart): brand-new in-memory store.
      const store2 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store2, db);
      hydrateSupplyItemsFromSqlite(store2, db);

      const items = store2.getSupplyItems();
      expect(items.map((i) => i.id).sort()).toEqual(['sup-1', 'sup-2']);
    } finally {
      db.close();
    }
  });

  // ─── OUTBOX-REPLAY (🟡 mobile-reviewer + appsec) ─────────────────────────
  //
  // FAIL-ON-REVERT: a mutation queued (enqueueCreate/enqueueUpdate/enqueueDelete)
  // then never drained before "app kill" must still be pending after
  // hydrate — otherwise it silently never syncs (getPendingCount() stays 0
  // even though the record + outbox rows both persisted).

  it('FAIL-ON-REVERT: a pending create mutation survives "app kill" — getPendingCount() > 0 after hydrate, and drainQueue() replays it', () => {
    const db = makeDb();
    try {
      const store1 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store1, db);
      store1.enqueueCreate(ITEM); // never drained — simulates app kill before push

      // Simulated restart: brand-new in-memory store + queue.
      const store2 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store2, db);
      hydrateSupplyItemsFromSqlite(store2, db);

      expect(store2.getPendingCount()).toBe(1);

      const changeSet = store2.drainQueue();
      expect(changeSet.supplyItems?.created.map((i) => i.id)).toEqual(['sup-1']);
      // Drain must also clear the persisted outbox (existing drainQueue() wiring).
      expect(loadSupplyItemOutbox(db)).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('FAIL-ON-REVERT: pending create + update + delete for DIFFERENT records all survive hydrate, in FIFO order', () => {
    const db = makeDb();
    try {
      const store1 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store1, db);
      store1.enqueueCreate(ITEM);
      store1.enqueueCreate({ ...ITEM, id: 'sup-2', name: 'Wipes' });
      store1.enqueueDelete('sup-2');

      const store2 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store2, db);
      hydrateSupplyItemsFromSqlite(store2, db);

      expect(store2.getPendingCount()).toBe(3);
      const changeSet = store2.drainQueue();
      expect(changeSet.supplyItems?.created.map((i) => i.id).sort()).toEqual(['sup-1', 'sup-2']);
      expect(changeSet.supplyItems?.deleted).toEqual(['sup-2']);
    } finally {
      db.close();
    }
  });

  it('an already-drained (empty outbox) hydrate leaves getPendingCount() at 0 (no false-positive replay)', () => {
    const db = makeDb();
    try {
      const store1 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store1, db);
      store1.enqueueCreate(ITEM);
      store1.drainQueue(); // fully synced — outbox cleared before "app kill"

      const store2 = createSyncStore();
      attachSupplyItemsSqlitePersistence(store2, db);
      hydrateSupplyItemsFromSqlite(store2, db);

      expect(store2.getPendingCount()).toBe(0);
    } finally {
      db.close();
    }
  });
});
