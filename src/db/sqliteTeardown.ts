/**
 * sqliteTeardown — F1 logout-wipe: DELETE FROM every one of the 25
 * wipe-eligible SQLite tables in ONE transaction (local-sqlite-schema.md
 * §6.1/§6.3).
 *
 * Uses `V1_WIPE_ELIGIBLE_TABLES` (migrations/v1_initial_schema.ts) as the
 * canonical list — do NOT hardcode a separate table list here; that list is
 * the single source of truth so a future migration that adds a wipe-eligible
 * table only needs updating in one place.
 *
 * `schema_meta` is deliberately excluded (not in V1_WIPE_ELIGIBLE_TABLES) —
 * wiping it would make the migration runner think this is a fresh install
 * and re-run migration DDL against an already-migrated (now emptied) schema.
 *
 * Fail-closed (§6.3): wrapped in BEGIN/COMMIT so a failure partway through
 * (e.g. an unexpected schema drift) rolls back EVERYTHING via SQLite's own
 * transaction semantics — never a half-wiped DB. Throws on failure so the
 * caller (performLogout's SQLite step) can block the next login rather than
 * silently proceeding with User A's residue still present.
 */
import type { SqliteExecutor } from './migrationRunner';
import { V1_WIPE_ELIGIBLE_TABLES } from './migrations/v1_initial_schema';

/**
 * Deletes all rows from every wipe-eligible SQLite table, in one
 * transaction. Does NOT touch `schema_meta`.
 *
 * Throws (does not swallow) if any statement fails — the transaction is
 * rolled back by the underlying driver before the throw propagates, so the
 * DB is left exactly as it was before this call (never partially wiped).
 */
export function wipeAllSqliteTables(db: SqliteExecutor): void {
  db.exec('BEGIN');
  try {
    for (const table of V1_WIPE_ELIGIBLE_TABLES) {
      db.exec(`DELETE FROM ${table}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
