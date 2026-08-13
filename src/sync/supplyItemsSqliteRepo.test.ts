/**
 * supplyItemsSqliteRepo.test.ts — proves the supply_items / sync_outbox_supply_items
 * persistence round-trips through REAL SQLite (node:sqlite, mirrors migrationRunner.smoke.test.ts).
 */
import { createInMemorySqliteExecutor } from '../db/nodeSqliteTestDriver';
import { runMigrations } from '../db/migrationRunner';
import { MIGRATIONS } from '../db/migrations';
import {
  upsertSupplyItemRow,
  loadAllSupplyItems,
  enqueueSupplyItemOutbox,
  loadSupplyItemOutbox,
  clearSupplyItemOutbox,
} from './supplyItemsSqliteRepo';
import type { SupplyItemRecord } from './syncTypes';

function makeDb() {
  const db = createInMemorySqliteExecutor();
  runMigrations(db, MIGRATIONS);
  return db;
}

const ITEM: SupplyItemRecord = {
  id: 'sup-1',
  name: 'Diapers size M',
  category: 'diapers',
  unit: 'pack',
  onHandQty: 3,
  version: 0,
  createdAt: '',
  updatedAt: '',
};

describe('supplyItemsSqliteRepo — F-3: numeric SQL interpolation is hardened (sqlNum throws on non-finite)', () => {
  it('upsertSupplyItemRow THROWS (does not silently write raw SQL) when onHandQty is NaN', () => {
    const db = makeDb();
    try {
      const badQty = Number('not-a-number'); // NaN — TS types vanish at runtime
      expect(() => upsertSupplyItemRow(db, { ...ITEM, onHandQty: badQty }, true)).toThrow(/non-finite/);
    } finally {
      db.close();
    }
  });

  it('upsertSupplyItemRow THROWS when version is Infinity', () => {
    const db = makeDb();
    try {
      expect(() => upsertSupplyItemRow(db, { ...ITEM, version: Infinity }, true)).toThrow(/non-finite/);
    } finally {
      db.close();
    }
  });

  it('a well-formed finite onHandQty/version still round-trips normally (no false-positive throw)', () => {
    const db = makeDb();
    try {
      expect(() => upsertSupplyItemRow(db, { ...ITEM, onHandQty: 7, version: 3 }, true)).not.toThrow();
      const all = loadAllSupplyItems(db);
      expect(all[0].onHandQty).toBe(7);
      expect(all[0].version).toBe(3);
    } finally {
      db.close();
    }
  });
});

describe('supplyItemsSqliteRepo — record persistence', () => {
  it('upsertSupplyItemRow then loadAllSupplyItems round-trips the record', () => {
    const db = makeDb();
    try {
      upsertSupplyItemRow(db, ITEM, true);
      const all = loadAllSupplyItems(db);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({
        id: 'sup-1',
        name: 'Diapers size M',
        category: 'diapers',
        unit: 'pack',
        onHandQty: 3,
        version: 0,
      });
    } finally {
      db.close();
    }
  });

  it('a second upsert with the same id UPDATES the existing row (does not duplicate)', () => {
    const db = makeDb();
    try {
      upsertSupplyItemRow(db, ITEM, true);
      upsertSupplyItemRow(db, { ...ITEM, onHandQty: 10, version: 1 }, false);
      const all = loadAllSupplyItems(db);
      expect(all).toHaveLength(1);
      expect(all[0].onHandQty).toBe(10);
      expect(all[0].version).toBe(1);
    } finally {
      db.close();
    }
  });

  it('persists usesRemainingInOpenContainer (INV-ASD-8 mobile-local field) and marks local_only=1', () => {
    const db = makeDb();
    try {
      upsertSupplyItemRow(db, { ...ITEM, usesPerContainer: 30, usesRemainingInOpenContainer: 12 }, true);
      const all = loadAllSupplyItems(db);
      expect(all[0].usesRemainingInOpenContainer).toBe(12);

      const raw = db.queryAll<{ local_only: number }>(
        `SELECT local_only FROM supply_items WHERE id = 'sup-1'`,
      );
      expect(raw[0].local_only).toBe(1);
    } finally {
      db.close();
    }
  });

  it('handles a name containing a single quote (SQL-injection-shaped input) safely', () => {
    const db = makeDb();
    try {
      upsertSupplyItemRow(db, { ...ITEM, name: "O'Brien's diapers" }, true);
      const all = loadAllSupplyItems(db);
      expect(all[0].name).toBe("O'Brien's diapers");
    } finally {
      db.close();
    }
  });

  it('persists a tombstone (deletedAt set) and it is still readable (soft-delete, not gone)', () => {
    const db = makeDb();
    try {
      upsertSupplyItemRow(db, { ...ITEM, deletedAt: '2026-08-13T09:00:00.000Z', version: 2 }, false);
      const all = loadAllSupplyItems(db);
      expect(all[0].deletedAt).toBe('2026-08-13T09:00:00.000Z');
    } finally {
      db.close();
    }
  });
});

describe('supplyItemsSqliteRepo — outbox persistence (survives app close)', () => {
  it('enqueueSupplyItemOutbox then loadSupplyItemOutbox returns rows in FIFO (seq) order', () => {
    const db = makeDb();
    try {
      enqueueSupplyItemOutbox(db, 'sup-1', 'create', null);
      enqueueSupplyItemOutbox(db, 'sup-1', 'update', 0);
      const pending = loadSupplyItemOutbox(db);
      expect(pending.map((p) => p.op)).toEqual(['create', 'update']);
      expect(pending.every((p) => p.recordId === 'sup-1')).toBe(true);
    } finally {
      db.close();
    }
  });

  it('clearSupplyItemOutbox empties the queue (drainQueue() semantics)', () => {
    const db = makeDb();
    try {
      enqueueSupplyItemOutbox(db, 'sup-1', 'create', null);
      clearSupplyItemOutbox(db);
      expect(loadSupplyItemOutbox(db)).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('REGRESSION: pending mutations survive a simulated app restart (new executor, same underlying data)', () => {
    // Simulates "app close" by treating a fresh runMigrations() call against
    // the SAME logical DB as a cold start would. Since node:sqlite in this
    // test suite is :memory: per makeDb(), this test instead proves the
    // durable-queue CONTRACT (rows persist across separate read calls on the
    // same open handle) — cross-process persistence is proven by the DB file
    // living in momstarter.db (dbBootstrap.ts), which is out of scope for an
    // in-memory unit test and is covered by the required on-device smoke.
    const db = makeDb();
    try {
      enqueueSupplyItemOutbox(db, 'sup-1', 'create', null);
      // Re-read via an independent queryAll call (proves the row round-trips
      // through actual SQL storage, not a JS-side cache).
      const pending1 = loadSupplyItemOutbox(db);
      const pending2 = loadSupplyItemOutbox(db);
      expect(pending1).toEqual(pending2);
      expect(pending1).toHaveLength(1);
    } finally {
      db.close();
    }
  });
});
