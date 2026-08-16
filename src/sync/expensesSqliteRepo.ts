/**
 * expensesSqliteRepo — SQLite-backed persistence for the expenses record
 * table + sync_outbox_expenses mutation queue (NON-health financial, Phase A
 * scope per local-sqlite-schema.md §2.2.2/§3).
 *
 * Mirrors supplyItemsSqliteRepo.ts's design (see that file's header for the
 * rationale — thin repo, not a SyncStore replacement; expensesSyncStore.ts
 * writes through to this repo on every mutation, loadAllExpenses() rehydrates
 * on cold start).
 *
 * note_cipher is a BLOB column (§2.1 — cipher fields are raw bytes, never a
 * base64 TEXT string). Today's cipher is a base64-passthrough stub (see the
 * schema doc §2.1) — this repo decodes base64 -> raw bytes BEFORE writing to
 * the BLOB column, and re-encodes to base64 on read, so the wire-format
 * (base64 string on ExpenseRecord.note) never touches local storage directly.
 *
 * Security: NEVER log amount, note, or incurredOn (financial data — mirrors
 * expensesSyncStore.ts's existing header rule).
 */
import type { SqliteExecutor } from '../db/migrationRunner';
import type { ExpenseRecord } from './syncTypes';

type ExpenseRow = {
  id: string;
  client_id: string;
  amount_satang: number;
  category: string;
  incurred_on: string;
  note_cipher: Uint8Array | null;
  version: number;
  created_at: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  dirty: number;
  local_only: number;
};

// ─── Byte <-> base64 codec (Hermes-safe — BLOCKER-A) ──────────────────────
//
// Buffer is a Node-only global, ABSENT on Hermes/React Native (no polyfill
// in src/polyfills/). Jest's node testEnvironment provides Buffer, which
// masked this on every CI run — these three functions run on the real
// upsertExpenseRow (any expense WITH a note) + loadAllExpenses (cold-start
// hydrate) paths, so an unguarded Buffer call here crashes on a real device.
//
// Mirrors the existing guarded pattern in captureScreenLogic.ts
// (encodeFieldToBase64 / decodeFieldFromBase64): prefer Buffer when present
// (Node/Jest), otherwise fall back to atob/btoa + TextEncoder/TextDecoder
// (RN 0.71+ / Hermes).
function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chars = Array.from(bytes, (b: number) => String.fromCharCode(b));
  return btoa(chars.join(''));
}
function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function rowToRecord(row: ExpenseRow): ExpenseRecord {
  const record: ExpenseRecord = {
    id: row.id,
    clientId: row.client_id,
    amount: row.amount_satang,
    category: row.category as ExpenseRecord['category'],
    incurredOn: row.incurred_on,
    version: row.version,
    createdAt: row.created_at ?? '',
    updatedAt: row.updated_at ?? '',
  };
  if (row.note_cipher != null) {
    record.note = bytesToBase64(row.note_cipher);
  }
  if (row.deleted_at != null) record.deletedAt = row.deleted_at;
  return record;
}

/** Upserts one expenses row (create OR update — id is the primary key). */
export function upsertExpenseRow(db: SqliteExecutor, item: ExpenseRecord, dirty: boolean): void {
  const noteBytes = item.note != null ? base64ToBytes(item.note) : null;
  db.exec(
    `INSERT INTO expenses (
       id, client_id, amount_satang, category, incurred_on, note_cipher,
       version, created_at, updated_at, deleted_at, dirty, local_only
     ) VALUES (
       '${esc(item.id)}', '${esc(item.clientId)}', ${sqlNum(item.amount)}, '${esc(item.category)}', '${esc(item.incurredOn)}',
       ${noteBytes != null ? `X'${bytesToHex(noteBytes)}'` : 'NULL'},
       ${sqlNum(item.version)}, ${sqlStr(item.createdAt)}, ${sqlStr(item.updatedAt)}, ${sqlStr(item.deletedAt ?? null)},
       ${dirty ? 1 : 0}, 0
     )
     ON CONFLICT(id) DO UPDATE SET
       client_id = excluded.client_id,
       amount_satang = excluded.amount_satang,
       category = excluded.category,
       incurred_on = excluded.incurred_on,
       note_cipher = excluded.note_cipher,
       version = excluded.version,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at,
       dirty = excluded.dirty`,
  );
}

/**
 * Reads every persisted expenses row (including tombstones — mirrors
 * recordMap).
 *
 * Part (b) defense-in-depth (boot-loop fix): rowToRecord() cannot throw for
 * any currently-possible input (bytesToBase64 has no fallible decode step),
 * but a future change here (e.g. real AES-GCM decryption, which CAN throw on
 * a corrupt/legacy row) must never be allowed to abort reading the rest of
 * the table on cold-start hydrate. Each row is mapped independently; a row
 * that throws is quarantined (skipped, logged with NO row content) rather
 * than propagating up through hydrateExpensesFromSqlite() and bricking boot.
 */
export function loadAllExpenses(db: SqliteExecutor): ExpenseRecord[] {
  const rows = db.queryAll<ExpenseRow>('SELECT * FROM expenses');
  const records: ExpenseRecord[] = [];
  for (const row of rows) {
    try {
      records.push(rowToRecord(row));
    } catch {
      // Never log row content (id is non-sensitive; note/amount/etc. are not
      // included in this message).
      console.warn('[expensesSqliteRepo] loadAllExpenses: skipping an unreadable row');
    }
  }
  return records;
}

/** Enqueues one mutation into sync_outbox_expenses (record_id + op only — §3 join-at-drain). */
export function enqueueExpenseOutbox(
  db: SqliteExecutor,
  recordId: string,
  op: 'create' | 'update' | 'delete',
  baseVersion: number | null,
): void {
  db.exec(
    `INSERT INTO sync_outbox_expenses (record_id, op, base_version, enqueued_at_ms)
     VALUES ('${esc(recordId)}', '${op}', ${sqlNum(baseVersion)}, ${Date.now()})`,
  );
}

/** Reads pending outbox rows in FIFO (seq) order. */
export function loadExpenseOutbox(
  db: SqliteExecutor,
): Array<{ seq: number; recordId: string; op: 'create' | 'update' | 'delete' }> {
  return db
    .queryAll<{ seq: number; record_id: string; op: string }>(
      'SELECT seq, record_id, op FROM sync_outbox_expenses ORDER BY seq ASC',
    )
    .map((r) => ({ seq: r.seq, recordId: r.record_id, op: r.op as 'create' | 'update' | 'delete' }));
}

/** Clears the outbox after a successful drain (drainQueue() semantics — whole-queue clear). */
export function clearExpenseOutbox(db: SqliteExecutor): void {
  db.exec('DELETE FROM sync_outbox_expenses');
}

// ─── SQL literal helpers (parameter binding not exposed by SqliteExecutor) ─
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
function bytesToHex(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('hex');
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}
