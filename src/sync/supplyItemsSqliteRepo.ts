/**
 * supplyItemsSqliteRepo — SQLite-backed persistence for the supply_items
 * record table + sync_outbox_supply_items mutation queue (NON-health,
 * Phase A scope per local-sqlite-schema.md §2.2.1/§3).
 *
 * Design: a thin repository over the SqliteExecutor contract — NOT a
 * replacement for SyncStore's in-memory API (syncStore.ts). SuppliesScreen
 * and syncClient.ts keep using the existing SyncStore interface unchanged;
 * this repo is the durable mirror that supplySyncStore.ts writes through to
 * on every mutation (loadAllIntoStore() rehydrates the in-memory map on
 * cold start). This mirrors the "record table has the current body;
 * sync_outbox has record_id + op only, join-at-drain-time" pattern from
 * §3 of the schema doc.
 *
 * DR-1 at-rest parity: every supply_items row this repo writes lives inside
 * the SAME momstarter.db file as every other collection — "one blob" per
 * the task's DR-1 note (checked per-store here: this file is the ONLY
 * writer of the supply_items/sync_outbox_supply_items tables).
 *
 * usesRemainingInOpenContainer (INV-ASD-8, mobile-local-only): persisted
 * in uses_remaining_in_open_container with local_only=1 whenever non-NULL,
 * but NEVER included in the outbox row (outbox stores record_id/op only —
 * egress sanitization still happens at drainQueue() time in syncStore.ts,
 * unchanged; this repo does not re-implement that sanitizer).
 */
import type { SqliteExecutor } from '../db/migrationRunner';
import type { SupplyItemRecord } from './syncTypes';

type SupplyItemRow = {
  id: string;
  name: string;
  category: string;
  unit: string | null;
  on_hand_qty: number;
  low_threshold: number | null;
  low_notified_at_version: number | null;
  uses_per_container: number | null;
  uses_remaining_in_open_container: number | null;
  version: number;
  created_at: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  dirty: number;
  local_only: number;
};

function rowToRecord(row: SupplyItemRow): SupplyItemRecord {
  const record: SupplyItemRecord = {
    id: row.id,
    name: row.name,
    category: row.category as SupplyItemRecord['category'],
    onHandQty: row.on_hand_qty,
    version: row.version,
    createdAt: row.created_at ?? '',
    updatedAt: row.updated_at ?? '',
  };
  if (row.unit != null) record.unit = row.unit;
  if (row.low_threshold != null) record.lowThreshold = row.low_threshold;
  if (row.low_notified_at_version != null) record.lowNotifiedAtVersion = row.low_notified_at_version;
  if (row.uses_per_container != null) record.usesPerContainer = row.uses_per_container;
  if (row.uses_remaining_in_open_container != null) {
    record.usesRemainingInOpenContainer = row.uses_remaining_in_open_container;
  }
  if (row.deleted_at != null) record.deletedAt = row.deleted_at;
  return record;
}

/** Upserts one supply_items row (create OR update — id is the primary key). */
export function upsertSupplyItemRow(db: SqliteExecutor, item: SupplyItemRecord, dirty: boolean): void {
  const usesRemaining = item.usesRemainingInOpenContainer ?? null;
  db.exec(
    `INSERT INTO supply_items (
       id, name, category, unit, on_hand_qty, low_threshold, low_notified_at_version,
       uses_per_container, uses_remaining_in_open_container,
       version, created_at, updated_at, deleted_at, dirty, local_only
     ) VALUES (
       '${esc(item.id)}', '${esc(item.name)}', '${esc(item.category)}', ${sqlStr(item.unit)},
       ${sqlNum(item.onHandQty)}, ${sqlNum(item.lowThreshold)}, ${sqlNum(item.lowNotifiedAtVersion)},
       ${sqlNum(item.usesPerContainer)}, ${sqlNum(usesRemaining)},
       ${sqlNum(item.version)}, ${sqlStr(item.createdAt)}, ${sqlStr(item.updatedAt)}, ${sqlStr(item.deletedAt ?? null)},
       ${dirty ? 1 : 0}, ${usesRemaining != null ? 1 : 0}
     )
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       category = excluded.category,
       unit = excluded.unit,
       on_hand_qty = excluded.on_hand_qty,
       low_threshold = excluded.low_threshold,
       low_notified_at_version = excluded.low_notified_at_version,
       uses_per_container = excluded.uses_per_container,
       uses_remaining_in_open_container = excluded.uses_remaining_in_open_container,
       version = excluded.version,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at,
       dirty = excluded.dirty,
       local_only = excluded.local_only`,
  );
}

/** Reads every persisted supply_items row (including tombstones — mirrors itemMap). */
export function loadAllSupplyItems(db: SqliteExecutor): SupplyItemRecord[] {
  return db.queryAll<SupplyItemRow>('SELECT * FROM supply_items').map(rowToRecord);
}

/** Enqueues one mutation into sync_outbox_supply_items (record_id + op only — §3 join-at-drain). */
export function enqueueSupplyItemOutbox(
  db: SqliteExecutor,
  recordId: string,
  op: 'create' | 'update' | 'delete',
  baseVersion: number | null,
): void {
  db.exec(
    `INSERT INTO sync_outbox_supply_items (record_id, op, base_version, enqueued_at_ms)
     VALUES ('${esc(recordId)}', '${op}', ${sqlNum(baseVersion)}, ${Date.now()})`,
  );
}

/** Reads pending outbox rows in FIFO (seq) order. */
export function loadSupplyItemOutbox(
  db: SqliteExecutor,
): Array<{ seq: number; recordId: string; op: 'create' | 'update' | 'delete' }> {
  return db
    .queryAll<{ seq: number; record_id: string; op: string }>(
      'SELECT seq, record_id, op FROM sync_outbox_supply_items ORDER BY seq ASC',
    )
    .map((r) => ({ seq: r.seq, recordId: r.record_id, op: r.op as 'create' | 'update' | 'delete' }));
}

/** Clears the outbox after a successful drain (drainQueue() semantics — whole-queue clear). */
export function clearSupplyItemOutbox(db: SqliteExecutor): void {
  db.exec('DELETE FROM sync_outbox_supply_items');
}

// ─── SQL literal helpers (parameter binding not exposed by SqliteExecutor —
// see migrationRunner.ts's exec(sql) signature; escape manually, mirrors
// the pattern already used by migrationRunner.ts's own dynamic UPDATE) ────
function esc(value: string): string {
  return value.replace(/'/g, "''");
}
function sqlStr(value: string | null | undefined): string {
  return value == null ? 'NULL' : `'${esc(value)}'`;
}
/**
 * F-3: renders a numeric SQL literal, THROWING on non-finite input
 * (NaN / +-Infinity / any non-number that slipped past TS's compile-time
 * `number` type at runtime — TS types vanish at runtime, so a stray string
 * concatenated in here must never become raw, unquoted SQL).
 */
function sqlNum(value: number | null | undefined): string {
  if (value == null) return 'NULL';
  if (!Number.isFinite(value)) {
    throw new Error(`sqlNum: refusing to interpolate non-finite value: ${String(value)}`);
  }
  return String(value);
}
