/**
 * sqliteTeardown — F1 logout-wipe: DELETE FROM every wipe-eligible SQLite
 * table in ONE transaction (local-sqlite-schema.md §6.1/§6.3).
 *
 * Combines `V1_WIPE_ELIGIBLE_TABLES` (migrations/v1_initial_schema.ts, 25
 * tables) with `V2_WIPE_ELIGIBLE_TABLES` (migrations/v2_contraction_events.ts,
 * +2 tables — contraction_events + its sync_outbox, TASK #135 conversion out
 * of v1) into ALL_WIPE_ELIGIBLE_TABLES, the single source of truth this
 * module actually iterates. A future migration that adds a wipe-eligible
 * table appends its own `V<n>_WIPE_ELIGIBLE_TABLES` export here — never
 * hardcode a separate table list.
 *
 * `V1_WIPE_ELIGIBLE_TABLES` is still re-exported by name (backward-compat for
 * existing call sites/tests written against it) but its VALUE now also
 * includes the v2 tables, so any caller iterating "V1_WIPE_ELIGIBLE_TABLES"
 * still sees contraction_events wiped — consistent with the pre-conversion
 * behavior before contraction_events was split into its own v2 migration.
 *
 * `schema_meta` is deliberately excluded — wiping it would make the
 * migration runner think this is a fresh install and re-run migration DDL
 * against an already-migrated (now emptied) schema.
 *
 * Fail-closed (§6.3): wrapped in BEGIN/COMMIT so a failure partway through
 * (e.g. an unexpected schema drift) rolls back EVERYTHING via SQLite's own
 * transaction semantics — never a half-wiped DB. Throws on failure so the
 * caller (performLogout's SQLite step) can block the next login rather than
 * silently proceeding with User A's residue still present.
 */
import type { SqliteExecutor } from './migrationRunner';
import { V1_WIPE_ELIGIBLE_TABLES as V1_TABLES_ONLY } from './migrations/v1_initial_schema';
import { V2_WIPE_ELIGIBLE_TABLES } from './migrations/v2_contraction_events';

/** All wipe-eligible tables across every migration (v1 + v2 + ...). */
export const ALL_WIPE_ELIGIBLE_TABLES: readonly string[] = [
  ...V1_TABLES_ONLY,
  ...V2_WIPE_ELIGIBLE_TABLES,
];

/**
 * Backward-compat re-export: existing callers/tests importing
 * `V1_WIPE_ELIGIBLE_TABLES` from this module (or from
 * `migrations/v1_initial_schema.ts` directly) still get the FULL combined
 * list — contraction_events remains wipe-eligible after the v1->v2 split.
 */
export const V1_WIPE_ELIGIBLE_TABLES: readonly string[] = ALL_WIPE_ELIGIBLE_TABLES;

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
    for (const table of ALL_WIPE_ELIGIBLE_TABLES) {
      db.exec(`DELETE FROM ${table}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
