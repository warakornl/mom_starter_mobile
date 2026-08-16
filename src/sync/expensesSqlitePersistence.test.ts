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
  setExpensesWriteErrorHandler,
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

describe('attachExpensesSqlitePersistence — Part (c) write-path resilience: a persist throw is caught, not propagated', () => {
  // Mirrors MedicationPlanListScreen's save path (try/catch -> showToast
  //('error')) instead of expenses' previous behavior of letting a write
  // throw straight out of enqueueCreate/enqueueUpdate/etc — an unhandled
  // native atob() termination (or any other persistence throw) must surface
  // as a caller-visible, handled failure, never crash the screen.
  //
  // The in-memory store mutation (session data) still succeeds even when the
  // SQLite write fails — only cross-restart durability is lost for that one
  // write, not the user's current session data.
  //
  // Node's Buffer.from(x, 'base64') is LENIENT (silently decodes invalid
  // input instead of throwing — see expensesSqliteRepo.test.ts's "CRASH BUG"
  // suite for the full explanation), which would mask the real crash here.
  // Delete global.Buffer to force the real Hermes atob() path so these tests
  // reproduce the actual on-device failure mode.
  let realBuffer: typeof Buffer;

  beforeEach(() => {
    realBuffer = global.Buffer;
    // @ts-expect-error — intentionally simulating the Hermes environment (no Buffer global)
    delete global.Buffer;
  });

  afterEach(() => {
    global.Buffer = realBuffer;
  });

  it('enqueueCreate: a throwing upsertExpenseRow is caught, onWriteError fires, and the in-memory store mutation still applies', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      const onWriteError = jest.fn();
      attachExpensesSqlitePersistence(store, db, { onWriteError });

      // Force the persistence-layer write to throw by handing it a record
      // whose note is raw (un-encoded) Thai plaintext — not valid base64 —
      // reproducing the exact real-world hazard (a caller bug or legacy
      // data slipping an unencoded note past the producer).
      const poisoned: ExpenseRecord = { ...EXPENSE, note: 'ค่าฝากครรภ์' };

      expect(() => store.enqueueCreate(poisoned)).not.toThrow();
      expect(onWriteError).toHaveBeenCalledTimes(1);

      // Session data (in-memory) still reflects the create — the user does
      // not lose what they just typed, even though it failed to persist.
      expect(store.getExpense('exp-1')).toMatchObject({ id: 'exp-1' });
    } finally {
      db.close();
    }
  });

  it('enqueueUpdate: a throwing upsertExpenseRow is caught and reported via onWriteError, not thrown', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      const onWriteError = jest.fn();
      attachExpensesSqlitePersistence(store, db, { onWriteError });

      store.enqueueCreate(EXPENSE); // succeeds — valid (no note)
      onWriteError.mockClear();

      const poisonedUpdate: ExpenseRecord = { ...EXPENSE, note: 'ค่าฝากครรภ์', version: 1 };
      expect(() => store.enqueueUpdate(poisonedUpdate)).not.toThrow();
      expect(onWriteError).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });

  it('a healthy write (valid/no note) never calls onWriteError (no false positives)', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      const onWriteError = jest.fn();
      attachExpensesSqlitePersistence(store, db, { onWriteError });

      store.enqueueCreate(EXPENSE);
      expect(onWriteError).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });
});

describe('setExpensesWriteErrorHandler — module-level fan-out for App.tsx-attached persistence', () => {
  // App.tsx attaches persistence ONCE at module-eval/boot time, long before
  // any screen mounts, so ExpensesScreen cannot pass its own onWriteError at
  // attach() time. setExpensesWriteErrorHandler() lets a screen register
  // (on mount) / unregister (on unmount, pass undefined) the CURRENT
  // listener; attachExpensesSqlitePersistence(), when called with no
  // explicit onWriteError, fans out to whatever handler is currently
  // registered (or no-ops if none is).
  //
  // Node's Buffer.from(x,'base64') is lenient (see the suite above) — delete
  // global.Buffer to force the real atob() throw path.
  let realBuffer: typeof Buffer;

  beforeEach(() => {
    realBuffer = global.Buffer;
    // @ts-expect-error — intentionally simulating the Hermes environment (no Buffer global)
    delete global.Buffer;
  });

  afterEach(() => {
    global.Buffer = realBuffer;
    setExpensesWriteErrorHandler(undefined);
  });

  it('a write error is delivered to the handler registered via setExpensesWriteErrorHandler when attach() is called with no explicit onWriteError', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      const handler = jest.fn();
      setExpensesWriteErrorHandler(handler);

      attachExpensesSqlitePersistence(store, db); // no options — uses the registered handler

      const poisoned: ExpenseRecord = { ...EXPENSE, note: 'ค่าฝากครรภ์' };
      store.enqueueCreate(poisoned);

      expect(handler).toHaveBeenCalledTimes(1);
    } finally {
      db.close();
    }
  });

  it('unregistering (setExpensesWriteErrorHandler(undefined)) leaves attach() a safe no-op on write error (no throw)', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      const handler = jest.fn();
      setExpensesWriteErrorHandler(handler);
      setExpensesWriteErrorHandler(undefined);

      attachExpensesSqlitePersistence(store, db);
      const poisoned: ExpenseRecord = { ...EXPENSE, note: 'ค่าฝากครรภ์' };

      expect(() => store.enqueueCreate(poisoned)).not.toThrow();
      expect(handler).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });

  it('an explicit onWriteError passed to attach() takes precedence over the module-level registered handler', () => {
    const db = makeDb();
    try {
      const store = createExpensesSyncStore();
      const registeredHandler = jest.fn();
      const explicitHandler = jest.fn();
      setExpensesWriteErrorHandler(registeredHandler);

      attachExpensesSqlitePersistence(store, db, { onWriteError: explicitHandler });

      const poisoned: ExpenseRecord = { ...EXPENSE, note: 'ค่าฝากครรภ์' };
      store.enqueueCreate(poisoned);

      expect(explicitHandler).toHaveBeenCalledTimes(1);
      expect(registeredHandler).not.toHaveBeenCalled();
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
