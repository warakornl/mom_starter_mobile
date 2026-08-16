/**
 * expensesSqlitePersistence — write-through SQLite persistence decorator for
 * ExpensesSyncStore (expenses collection, NON-health financial, Phase A
 * scope). Mirrors supplyItemsSqlitePersistence.ts's design 1:1 — see that
 * file's header for the full rationale (thin wrapper, not a store rewrite;
 * in-memory store stays the session source of truth; SQLite is the durable
 * mirror).
 *
 * Security: NEVER log amount, note, or incurredOn (financial data).
 *
 * Part (c) write-path resilience (boot-loop fix): every write-through call
 * into expensesSqliteRepo.ts (upsertExpenseRow especially — its
 * base64ToBytes() call throws on a non-base64 note, e.g. Hermes atob()) is
 * wrapped in try/catch. The in-memory store mutation (the original*
 * wrapped method, called FIRST) always applies even if the SQLite write then fails — the
 * user's current session data is never lost, only that write's durability
 * across an app restart. On a caught error, the optional `onWriteError`
 * callback fires (no record content passed — caller decides how to surface
 * this, e.g. ExpensesScreen wiring it to its existing syncError banner)
 * instead of the exception propagating up through the screen's event
 * handler and crashing it. Mirrors MedicationPlanListScreen's save path
 * (try/catch -> showToast('error')) — expenses used to have no equivalent
 * guard, which is why its failure mode was a hard crash instead of a soft
 * error toast.
 */
import type { ExpensesSyncStore } from '../expenses/expensesSyncStore';
import type { SqliteExecutor } from '../db/migrationRunner';
import type { ExpenseRecord, SyncChangeSet } from './syncTypes';
import {
  upsertExpenseRow,
  loadAllExpenses,
  enqueueExpenseOutbox,
  clearExpenseOutbox,
  loadExpenseOutbox,
} from './expensesSqliteRepo';

export interface AttachExpensesSqlitePersistenceOptions {
  /**
   * Called when a write-through SQLite call throws (never passed any record
   * content — amount/note/incurredOn are financial data, SD rule above).
   * Default: whatever handler is currently registered via
   * setExpensesWriteErrorHandler() (or a no-op if none is registered).
   */
  onWriteError?: () => void;
}

// ─── Module-level write-error fan-out ──────────────────────────────────────
//
// attachExpensesSqlitePersistence() is called ONCE at App.tsx module-eval
// time (see offlinePersistenceBootstrap.ts), long before any screen mounts —
// so a screen (ExpensesScreen) cannot pass its own onWriteError callback at
// attach() time. setExpensesWriteErrorHandler() lets a screen register (on
// mount) / unregister (on unmount, pass undefined) the CURRENT listener;
// attach()'s default onWriteError (when the caller passes no explicit one)
// fans out to whichever handler is registered when the error occurs.
let registeredWriteErrorHandler: (() => void) | undefined;

/**
 * Registers (or clears, when `handler` is undefined) the handler that
 * receives expenses SQLite write-through failures. Intended for
 * ExpensesScreen to call in a useEffect (register on mount, clear on
 * unmount) so it can surface a save failure to the user (e.g. via its
 * existing syncError banner) without attach() needing to be re-called.
 */
export function setExpensesWriteErrorHandler(handler: (() => void) | undefined): void {
  registeredWriteErrorHandler = handler;
}

export function attachExpensesSqlitePersistence(
  store: ExpensesSyncStore,
  db: SqliteExecutor,
  options: AttachExpensesSqlitePersistenceOptions = {},
): void {
  const onWriteError = options.onWriteError ?? (() => registeredWriteErrorHandler?.());

  /** Runs a write-through SQLite call; catches+reports instead of throwing. */
  function guardedWrite(fn: () => void): void {
    try {
      fn();
    } catch {
      console.warn('[expensesSqlitePersistence] a SQLite write-through call failed — session data unaffected');
      onWriteError();
    }
  }

  const originalEnqueueCreate = store.enqueueCreate.bind(store);
  store.enqueueCreate = (record: ExpenseRecord) => {
    originalEnqueueCreate(record);
    guardedWrite(() => {
      upsertExpenseRow(db, record, true);
      enqueueExpenseOutbox(db, record.id, 'create', null);
    });
  };

  const originalEnqueueUpdate = store.enqueueUpdate.bind(store);
  store.enqueueUpdate = (record: ExpenseRecord) => {
    originalEnqueueUpdate(record);
    guardedWrite(() => {
      upsertExpenseRow(db, record, true);
      enqueueExpenseOutbox(db, record.id, 'update', record.version);
    });
  };

  const originalEnqueueDelete = store.enqueueDelete.bind(store);
  store.enqueueDelete = (id: string) => {
    originalEnqueueDelete(id);
    guardedWrite(() => {
      const updated = store.getExpense(id);
      if (updated) upsertExpenseRow(db, updated, true);
      enqueueExpenseOutbox(db, id, 'delete', null);
    });
  };

  const originalUpsertExpense = store.upsertExpense.bind(store);
  store.upsertExpense = (record: ExpenseRecord) => {
    originalUpsertExpense(record);
    guardedWrite(() => {
      const stored = store.getExpense(record.id);
      if (stored) upsertExpenseRow(db, stored, false);
    });
  };

  const originalTombstoneExpense = store.tombstoneExpense.bind(store);
  store.tombstoneExpense = (id: string) => {
    originalTombstoneExpense(id);
    guardedWrite(() => {
      const stored = store.getExpense(id);
      if (stored) upsertExpenseRow(db, stored, false);
    });
  };

  const originalStampApplied = store.stampApplied.bind(store);
  store.stampApplied = (id: string, version: number, updatedAt: string) => {
    originalStampApplied(id, version, updatedAt);
    guardedWrite(() => {
      const stored = store.getExpense(id);
      if (stored) upsertExpenseRow(db, stored, false);
    });
  };

  const originalAdoptServerRecord = store.adoptServerRecord.bind(store);
  store.adoptServerRecord = (serverRecord: ExpenseRecord) => {
    originalAdoptServerRecord(serverRecord);
    guardedWrite(() => {
      upsertExpenseRow(db, serverRecord, false);
    });
  };

  const originalDrainQueue = store.drainQueue.bind(store);
  store.drainQueue = (): SyncChangeSet => {
    const changeSet = originalDrainQueue();
    clearExpenseOutbox(db);
    return changeSet;
  };
}

/**
 * Restores `store`'s in-memory map AND its pending mutation queue from the
 * persisted SQLite rows. Call once at app cold-start (after
 * attachExpensesSqlitePersistence()) so an offline cold start shows the
 * last-known expense list, not empty.
 *
 * OUTBOX-REPLAY (🟡 mobile-reviewer + appsec) — mirrors
 * supplyItemsSqlitePersistence.ts's hydrateSupplyItemsFromSqlite() fix 1:1
 * (see that function's doc comment for the full rationale): after restoring
 * every record row, read the persisted outbox in FIFO (seq) order and
 * re-queue each row via store.reEnqueueChangeset(), joining record_id+op
 * against the just-hydrated record body.
 */
export function hydrateExpensesFromSqlite(store: ExpensesSyncStore, db: SqliteExecutor): void {
  for (const record of loadAllExpenses(db)) {
    store.upsertExpense(record);
  }

  const outbox = loadExpenseOutbox(db);
  if (outbox.length === 0) return;

  const created: ExpenseRecord[] = [];
  const updated: ExpenseRecord[] = [];
  const deleted: string[] = [];
  for (const row of outbox) {
    if (row.op === 'delete') {
      deleted.push(row.recordId);
      continue;
    }
    const record = store.getExpense(row.recordId);
    if (!record) continue; // record row missing — nothing to replay for this op
    if (row.op === 'create') created.push(record);
    else updated.push(record);
  }

  const changeSet: SyncChangeSet = { expenses: { created, updated, deleted } };
  store.reEnqueueChangeset(changeSet);
}
