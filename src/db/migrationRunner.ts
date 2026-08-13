/**
 * migrationRunner — forward-only, versioned SQLite migration runner.
 *
 * Mirrors docs/architecture/local-sqlite-schema.md §5.2 (database-reviewer
 * APPROVED). Driver-agnostic: depends only on the minimal `SqliteExecutor`
 * interface below, NOT on `expo-sqlite` directly, so this file (and its
 * tests) can run under plain Node (`node:sqlite` in tests) as well as inside
 * the real app (an expo-sqlite adapter — left to rn-mobile-dev's step 2,
 * task #37 — implements the same interface).
 *
 * Binding rules from the doc (do not relax any of these):
 *   1. Forward-only — no down()/rollback(). A bad migration ships a NEW
 *      forward-fix migration, never a rollback run on-device.
 *   2. One migration = one transaction. Atomic per step.
 *   3. Each migration's `up()` must be idempotent-safe if accidentally
 *      re-run (this runner also skips already-applied versions by design,
 *      but individual `up()` bodies should still prefer `CREATE TABLE IF
 *      NOT EXISTS` / guarded `ALTER TABLE` where practical).
 *   4. Never DROP TABLE / lossy-recreate a record or outbox table that may
 *      hold pending data. Schema changes are ADD COLUMN or the SQLite
 *      12-step INSERT-INTO-new-SELECT-FROM-old pattern (INSERT-INTO-SELECT
 *      of every row, including pending outbox rows, before DROP).
 */

/**
 * Minimal synchronous SQLite executor contract. Both `node:sqlite`'s
 * `DatabaseSync` and a thin expo-sqlite wrapper (using the sync API,
 * `openDatabaseSync` + `execSync`) satisfy this shape directly. If
 * rn-mobile-dev instead wires the async expo-sqlite API, adapt with a
 * synchronous-looking wrapper at the call site — this runner's `up()`
 * bodies are plain synchronous SQL executed in one DB transaction; keep it
 * that way rather than threading `async` through every migration.
 */
export interface SqliteExecutor {
  /** Execute one or more semicolon-free SQL statements against the DB. */
  exec(sql: string): void;
  /** Run a read query and return all result rows. */
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[];
}

export interface Migration {
  /** Monotonically increasing version number. No gaps required, but no duplicates and no decreases. */
  version: number;
  /** Human-readable description (for schema_meta debugging, not parsed). */
  description: string;
  /** Applies this migration's schema changes. Runs inside a transaction the runner opens/commits. */
  up: (db: SqliteExecutor) => void;
}

const SCHEMA_META_TABLE = 'schema_meta';

/**
 * Reads the current schema version, creating and seeding `schema_meta` at
 * version 0 if it does not exist yet (fresh install).
 */
function ensureSchemaMetaAndGetVersion(db: SqliteExecutor): number {
  db.exec(`CREATE TABLE IF NOT EXISTS ${SCHEMA_META_TABLE} (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  )`);

  const rows = db.queryAll<{ value: string }>(
    `SELECT value FROM ${SCHEMA_META_TABLE} WHERE key = 'schema_version'`,
  );

  if (rows.length === 0) {
    db.exec(
      `INSERT INTO ${SCHEMA_META_TABLE} (key, value) VALUES ('schema_version', '0')`,
    );
    return 0;
  }

  return Number(rows[0].value);
}

function setSchemaVersion(db: SqliteExecutor, version: number): void {
  db.exec(
    `UPDATE ${SCHEMA_META_TABLE} SET value = '${version}' WHERE key = 'schema_version'`,
  );
}

/**
 * Runs every migration in `migrations` whose version is greater than the
 * currently recorded schema_version, in ascending order. Each migration
 * runs inside its own `BEGIN`/`COMMIT` — if `up()` throws, the caller's
 * driver rolls the transaction back (SQLite default journal behavior) and
 * schema_version is left unchanged, so a re-run of `runMigrations()` picks
 * up from the same migration (idempotent/resumable across a killed process,
 * per doc §5.2).
 *
 * Throws (does not swallow) if a migration's `up()` throws, after the
 * transaction has been rolled back by the underlying driver — callers
 * should surface this as a fatal startup error, not retry silently in a
 * loop within the same call.
 */
export function runMigrations(
  db: SqliteExecutor,
  migrations: readonly Migration[],
): { fromVersion: number; toVersion: number; applied: number[] } {
  const sorted = [...migrations].sort((a, b) => a.version - b.version);

  // Guard against a caller passing a malformed migration list (duplicate or
  // decreasing versions) — fail loudly rather than silently apply out of order.
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].version <= sorted[i - 1].version) {
      throw new Error(
        `migrationRunner: duplicate or non-increasing migration version (${sorted[i - 1].version} -> ${sorted[i].version})`,
      );
    }
  }

  const fromVersion = ensureSchemaMetaAndGetVersion(db);
  const applied: number[] = [];

  for (const migration of sorted) {
    if (migration.version <= fromVersion) continue;

    db.exec('BEGIN');
    try {
      migration.up(db);
      setSchemaVersion(db, migration.version);
      db.exec('COMMIT');
      applied.push(migration.version);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const toVersion = applied.length > 0 ? applied[applied.length - 1] : fromVersion;
  return { fromVersion, toVersion, applied };
}

/** Reads the current schema_version without applying anything (for diagnostics/tests). */
export function getSchemaVersion(db: SqliteExecutor): number {
  return ensureSchemaMetaAndGetVersion(db);
}
