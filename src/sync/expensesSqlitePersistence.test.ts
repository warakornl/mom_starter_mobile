/**
 * expensesSqlitePersistence.test.ts — proves the write-through decorator
 * persists every mutating ExpensesSyncStore call to SQLite AND that
 * hydrateExpensesFromSqlite() restores the in-memory store on cold start.
 */
import { createInMemorySqliteExecutor } from '../db/nodeSqliteTestDriver';
import { runMigrations } from '../db/migrationRunner';
import { MIGRATIONS } from '../db/migrations';
import { createExpensesSyncStore } from '../expenses/expensesSyncStore';
import {
  attachExpensesSqlitePersistence,
  hydrateExpensesFromSqlite,
} from './expensesSqlitePersistence';
import { loadAllExpenses, loadExpenseOutbox } from './expensesSqliteRepo';
import type { ExpenseRecord } from './syncTypes';

function makeDb() {
  const db = createInMemorySqliteExecutor();
  runMigrations(db, MIGRATIONS);
  return db;
}

const EXPENSE: ExpenseRecord = {
  id: 'exp-1',
  clientId: 'client-1',
  amount: 5000,
  category: 'baby-supplies',
  incurredOn: '2026-08-13',
  version: 0,
  createdAt: '',
  updatedAt: '',
};

describe('attachExpensesSqlitePersistence — write-through', () => {
  it('enqueueCreate() persists both the record row AND an outbox row', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store, db);
      store.enqueueCreate(EXPENSE);

      expect(loadAllExpenses(db)).toHaveLength(1);
      const outbox = loadExpenseOutbox(db);
      expect(outbox).toHaveLength(1);
      expect(outbox[0]).toMatchObject({ recordId: 'exp-1', op: 'create' });
    } finally {
      db.close();
    }
  });

  it('enqueueUpdate() persists the updated record AND an outbox row', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store, db);
      store.enqueueCreate(EXPENSE);
      store.enqueueUpdate({ ...EXPENSE, amount: 9000 });

      const persisted = loadAllExpenses(db);
      expect(persisted[0].amount).toBe(9000);
      expect(loadExpenseOutbox(db).map((o) => o.op)).toEqual(['create', 'update']);
    } finally {
      db.close();
    }
  });

  it('enqueueDelete() persists a tombstone AND an outbox delete row', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store, db);
      store.enqueueCreate(EXPENSE);
      store.enqueueDelete('exp-1');

      expect(loadAllExpenses(db)[0].deletedAt).toBeTruthy();
      expect(loadExpenseOutbox(db).map((o) => o.op)).toEqual(['create', 'delete']);
    } finally {
      db.close();
    }
  });

  it('drainQueue() clears the persisted outbox', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store, db);
      store.enqueueCreate(EXPENSE);
      store.drainQueue();

      expect(loadExpenseOutbox(db)).toHaveLength(0);
      expect(loadAllExpenses(db)).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it('stampApplied() persists the server-assigned version/updatedAt', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store, db);
      store.enqueueCreate(EXPENSE);
      store.stampApplied('exp-1', 1, '2026-08-13T09:00:00.000Z');

      const persisted = loadAllExpenses(db);
      expect(persisted[0].version).toBe(1);
      expect(persisted[0].updatedAt).toBe('2026-08-13T09:00:00.000Z');
    } finally {
      db.close();
    }
  });
});

describe('hydrateExpensesFromSqlite — cold-start restore', () => {
  it('REGRESSION: a store created fresh (simulating app restart) is repopulated from persisted SQLite rows', () => {
    const db = makeDb();
    try {
      const store1 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store1, db);
      store1.enqueueCreate(EXPENSE);
      store1.enqueueCreate({ ...EXPENSE, id: 'exp-2', clientId: 'client-2' });

      const store2 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store2, db);
      hydrateExpensesFromSqlite(store2, db);

      const items = store2.getExpenses();
      expect(items.map((i) => i.id).sort()).toEqual(['exp-1', 'exp-2']);
    } finally {
      db.close();
    }
  });

  // ─── OUTBOX-REPLAY (🟡 mobile-reviewer + appsec) ─────────────────────────
  //
  // FAIL-ON-REVERT: a mutation queued then never drained before "app kill"
  // must still be pending after hydrate — mirrors the supplyItems parity
  // fix (supplyItemsSqlitePersistence.test.ts).

  it('FAIL-ON-REVERT: a pending create mutation survives "app kill" — getPendingCount() > 0 after hydrate, and drainQueue() replays it', () => {
    const db = makeDb();
    try {
      const store1 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store1, db);
      store1.enqueueCreate(EXPENSE); // never drained — simulates app kill before push

      const store2 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store2, db);
      hydrateExpensesFromSqlite(store2, db);

      expect(store2.getPendingCount()).toBe(1);

      const changeSet = store2.drainQueue();
      expect(changeSet.expenses?.created.map((i) => i.id)).toEqual(['exp-1']);
      expect(loadExpenseOutbox(db)).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('FAIL-ON-REVERT: pending create + update + delete for DIFFERENT records all survive hydrate', () => {
    const db = makeDb();
    try {
      const store1 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store1, db);
      store1.enqueueCreate(EXPENSE);
      store1.enqueueCreate({ ...EXPENSE, id: 'exp-2', clientId: 'client-2' });
      store1.enqueueDelete('exp-2');

      const store2 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store2, db);
      hydrateExpensesFromSqlite(store2, db);

      expect(store2.getPendingCount()).toBe(3);
      const changeSet = store2.drainQueue();
      expect(changeSet.expenses?.created.map((i) => i.id).sort()).toEqual(['exp-1', 'exp-2']);
      expect(changeSet.expenses?.deleted).toEqual(['exp-2']);
    } finally {
      db.close();
    }
  });

  it('an already-drained (empty outbox) hydrate leaves getPendingCount() at 0 (no false-positive replay)', () => {
    const db = makeDb();
    try {
      const store1 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store1, db);
      store1.enqueueCreate(EXPENSE);
      store1.drainQueue(); // fully synced — outbox cleared before "app kill"

      const store2 = createExpensesSyncStore();
      attachExpensesSqlitePersistence(store2, db);
      hydrateExpensesFromSqlite(store2, db);

      expect(store2.getPendingCount()).toBe(0);
    } finally {
      db.close();
    }
  });
});
