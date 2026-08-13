/**
 * supplyItemsSqlitePersistence — write-through SQLite persistence decorator
 * for SyncStore (supplyItems collection, NON-health, Phase A scope).
 *
 * Design: rather than rewriting syncStore.ts's internals (risking the large
 * existing test surface for supplySyncStore/syncClient/pushOrchestrator),
 * this module WRAPS an already-created SyncStore's mutating methods so every
 * call ALSO writes through to SQLite (supplyItemsSqliteRepo.ts), in addition
 * to updating the in-memory map exactly as before. The in-memory store
 * remains the source of truth for the running session (fast reads, no
 * per-read SQL round-trip); SQLite is the durable mirror that survives app
 * close.
 *
 * Usage (app startup, after bootstrapDatabase()):
 *   attachSupplyItemsSqlitePersistence(supplySyncStore, dbExecutor);
 *   hydrateSupplyItemsFromSqlite(supplySyncStore, dbExecutor); // cold-start restore
 *
 * Outbox mapping: enqueueCreate/enqueueUpdate/enqueueDelete each also
 * persist ONE sync_outbox_supply_items row (record_id + op — §3
 * join-at-drain-time: the record table always has the current body, so the
 * outbox row never needs to carry it). upsertSupplyItem/tombstoneItem/
 * stampApplied/adoptServerRecord/applyDecrementDraw (all non-queue paths —
 * pull, push-apply, drain-commit) persist the RECORD ROW ONLY, never an
 * outbox row (they must never re-enqueue what they are settling).
 * drainQueue() clears the persisted outbox to mirror the in-memory clear.
 */
import type { SyncStore } from './syncStore';
import type { SqliteExecutor } from '../db/migrationRunner';
import type { SupplyItemRecord, SyncChangeSet } from './syncTypes';
import {
  upsertSupplyItemRow,
  loadAllSupplyItems,
  enqueueSupplyItemOutbox,
  clearSupplyItemOutbox,
  loadSupplyItemOutbox,
} from './supplyItemsSqliteRepo';

/**
 * Wraps `store`'s mutating methods so every call also persists to SQLite.
 * Mutates `store` in place (monkey-patches its own methods) — callers keep
 * using the same SyncStore reference/interface, unchanged at every existing
 * call site (SuppliesScreen, syncClient, pushOrchestrator).
 */
export function attachSupplyItemsSqlitePersistence(store: SyncStore, db: SqliteExecutor): void {
  const originalEnqueueCreate = store.enqueueCreate.bind(store);
  store.enqueueCreate = (item: SupplyItemRecord) => {
    originalEnqueueCreate(item);
    upsertSupplyItemRow(db, item, true);
    enqueueSupplyItemOutbox(db, item.id, 'create', null);
  };

  const originalEnqueueUpdate = store.enqueueUpdate.bind(store);
  store.enqueueUpdate = (item: SupplyItemRecord) => {
    originalEnqueueUpdate(item);
    upsertSupplyItemRow(db, item, true);
    enqueueSupplyItemOutbox(db, item.id, 'update', item.version);
  };

  const originalEnqueueDelete = store.enqueueDelete.bind(store);
  store.enqueueDelete = (id: string) => {
    originalEnqueueDelete(id);
    const updated = store.getSupplyItem(id);
    if (updated) upsertSupplyItemRow(db, updated, true);
    enqueueSupplyItemOutbox(db, id, 'delete', null);
  };

  const originalUpsertSupplyItem = store.upsertSupplyItem.bind(store);
  store.upsertSupplyItem = (item: SupplyItemRecord) => {
    originalUpsertSupplyItem(item);
    const stored = store.getSupplyItem(item.id);
    if (stored) upsertSupplyItemRow(db, stored, false);
  };

  const originalTombstoneItem = store.tombstoneItem.bind(store);
  store.tombstoneItem = (id: string) => {
    originalTombstoneItem(id);
    const stored = store.getSupplyItem(id);
    if (stored) upsertSupplyItemRow(db, stored, false);
  };

  const originalStampApplied = store.stampApplied.bind(store);
  store.stampApplied = (id: string, version: number, updatedAt: string) => {
    originalStampApplied(id, version, updatedAt);
    const stored = store.getSupplyItem(id);
    if (stored) upsertSupplyItemRow(db, stored, false);
  };

  const originalAdoptServerRecord = store.adoptServerRecord.bind(store);
  store.adoptServerRecord = (serverRecord: SupplyItemRecord) => {
    originalAdoptServerRecord(serverRecord);
    upsertSupplyItemRow(db, serverRecord, false);
  };

  const originalApplyDecrementDraw: SyncStore['applyDecrementDraw'] = store.applyDecrementDraw.bind(store);
  store.applyDecrementDraw = (id, nextState) => {
    originalApplyDecrementDraw(id, nextState);
    const stored = store.getSupplyItem(id);
    // usesRemainingInOpenContainer always changes (mobile-local-only, never
    // synced — INV-ASD-8); onHandQty/version/updatedAt change ONLY on a
    // container transition. Either way the persisted row must reflect the
    // new local state; `dirty=true` is conservative-safe here (a spurious
    // dirty flag on a local-only field never causes an unwanted egress —
    // drainQueue()'s own sanitizer, unchanged, is what gates the wire).
    if (stored) upsertSupplyItemRow(db, stored, true);
  };

  const originalDrainQueue = store.drainQueue.bind(store);
  store.drainQueue = (): SyncChangeSet => {
    const changeSet = originalDrainQueue();
    clearSupplyItemOutbox(db);
    return changeSet;
  };
}

/**
 * Restores `store`'s in-memory map AND its pending mutation queue from the
 * persisted SQLite rows. Call once at app cold-start, AFTER
 * attachSupplyItemsSqlitePersistence() and BEFORE the first screen reads the
 * store, so a mother who opens the app offline sees her last-known supply
 * items instead of an empty list.
 *
 * OUTBOX-REPLAY (🟡 mobile-reviewer + appsec, promoted from a documented
 * gap): sync_outbox_supply_items rows are written and cleared on drain, but
 * until this fix nothing read them back into the in-memory queue on
 * hydrate — a mutation made offline, then the app killed before the next
 * successful push, would restore the RECORD but silently drop the pending
 * mutation (getPendingCount() stayed 0), breaking the "mutations survive
 * restart and still sync" promise.
 *
 * Fix: after restoring every record row, read the persisted outbox in FIFO
 * (seq) order and re-queue each row via store.reEnqueueChangeset() — the
 * SAME re-queue primitive used for a failed-push retry (§3 "client MUST
 * keep rejected rows queued"). This joins record_id+op (outbox) against the
 * just-hydrated record body (record table) to build the changeset payload,
 * mirroring the "outbox has record_id+op only, join-at-drain-time" pattern
 * from local-sqlite-schema.md §3. usesRemainingInOpenContainer is stripped
 * before replay (mobile-local-only, INV-ASD-8 — same sanitizer drainQueue()
 * already applies, so a replayed create/update never differs from a normal
 * drain's egress shape).
 *
 * A delete row replays even if the record itself is somehow missing (should
 * not happen — tombstones are still "loaded" rows — but the delete id alone
 * is sufficient to re-queue).
 */
export function hydrateSupplyItemsFromSqlite(store: SyncStore, db: SqliteExecutor): void {
  for (const record of loadAllSupplyItems(db)) {
    store.upsertSupplyItem(record);
  }

  const outbox = loadSupplyItemOutbox(db);
  if (outbox.length === 0) return;

  const sanitize = (si: SupplyItemRecord): SupplyItemRecord => {
    const { usesRemainingInOpenContainer: _mobileLocal, ...wireRecord } = si;
    return wireRecord;
  };

  const created: SupplyItemRecord[] = [];
  const updated: SupplyItemRecord[] = [];
  const deleted: string[] = [];
  for (const row of outbox) {
    if (row.op === 'delete') {
      deleted.push(row.recordId);
      continue;
    }
    const record = store.getSupplyItem(row.recordId);
    if (!record) continue; // record row missing — nothing to replay for this op
    if (row.op === 'create') created.push(sanitize(record));
    else updated.push(sanitize(record));
  }

  const changeSet: SyncChangeSet = { supplyItems: { created, updated, deleted } };
  store.reEnqueueChangeset(changeSet);
}
