/**
 * expensesSqlitePersistence — write-through SQLite persistence decorator for
 * ExpensesSyncStore (expenses collection, NON-health financial, Phase A
 * scope). Mirrors supplyItemsSqlitePersistence.ts's design 1:1 — see that
 * file's header for the full rationale (thin wrapper, not a store rewrite;
 * in-memory store stays the session source of truth; SQLite is the durable
 * mirror).
 *
 * Security: NEVER log amount, note, or incurredOn (financial data).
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

export function attachExpensesSqlitePersistence(store: ExpensesSyncStore, db: SqliteExecutor): void {
  const originalEnqueueCreate = store.enqueueCreate.bind(store);
  store.enqueueCreate = (record: ExpenseRecord) => {
    originalEnqueueCreate(record);
    upsertExpenseRow(db, record, true);
    enqueueExpenseOutbox(db, record.id, 'create', null);
  };

  const originalEnqueueUpdate = store.enqueueUpdate.bind(store);
  store.enqueueUpdate = (record: ExpenseRecord) => {
    originalEnqueueUpdate(record);
    upsertExpenseRow(db, record, true);
    enqueueExpenseOutbox(db, record.id, 'update', record.version);
  };

  const originalEnqueueDelete = store.enqueueDelete.bind(store);
  store.enqueueDelete = (id: string) => {
    originalEnqueueDelete(id);
    const updated = store.getExpense(id);
    if (updated) upsertExpenseRow(db, updated, true);
    enqueueExpenseOutbox(db, id, 'delete', null);
  };

  const originalUpsertExpense = store.upsertExpense.bind(store);
  store.upsertExpense = (record: ExpenseRecord) => {
    originalUpsertExpense(record);
    const stored = store.getExpense(record.id);
    if (stored) upsertExpenseRow(db, stored, false);
  };

  const originalTombstoneExpense = store.tombstoneExpense.bind(store);
  store.tombstoneExpense = (id: string) => {
    originalTombstoneExpense(id);
    const stored = store.getExpense(id);
    if (stored) upsertExpenseRow(db, stored, false);
  };

  const originalStampApplied = store.stampApplied.bind(store);
  store.stampApplied = (id: string, version: number, updatedAt: string) => {
    originalStampApplied(id, version, updatedAt);
    const stored = store.getExpense(id);
    if (stored) upsertExpenseRow(db, stored, false);
  };

  const originalAdoptServerRecord = store.adoptServerRecord.bind(store);
  store.adoptServerRecord = (serverRecord: ExpenseRecord) => {
    originalAdoptServerRecord(serverRecord);
    upsertExpenseRow(db, serverRecord, false);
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
