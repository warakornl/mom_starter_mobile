/**
 * expoSqliteGateway — thin adapter from expo-sqlite's SYNC API to the
 * driver-agnostic `SqliteExecutor` interface (migrationRunner.ts).
 *
 * THIS IS THE ONLY FILE THAT IMPORTS 'expo-sqlite'.
 * All other DB-layer logic depends on the SqliteExecutor interface (mocked
 * in tests) — mirrors src/deviceCalendar/expoCalendarGateway.ts's "only file
 * that imports the native module" pattern.
 *
 * Version pin: expo-sqlite ~16.0.10 (SDK 54, verified against the package
 * source at github.com/expo/expo tag sdk-54 — packages/expo-sqlite/package.json
 * "version": "16.0.10"). Chosen because it's the SDK-54-bundled version
 * (matches every other `expo-*` dependency's tilde-pin convention already
 * used in package.json) and its SQLiteDatabase class exposes the exact sync
 * primitives this gateway needs: `openDatabaseSync`, `execSync`,
 * `getAllSync`, `withTransactionSync`, `closeSync`.
 *
 * SYNC vs ASYNC (database-reviewer pin — do not change):
 *   `runMigrations()` (migrationRunner.ts) is written as plain synchronous
 *   SQL calls, one migration = one transaction, executed via explicit
 *   `BEGIN`/`COMMIT`/`ROLLBACK` exec() calls. Using the ASYNC expo-sqlite API
 *   here would interleave the JS event loop between statements and could
 *   break the "1 migration = 1 transaction" atomicity guarantee. This
 *   gateway therefore uses `openDatabaseSync` + `execSync`/`getAllSync` for
 *   the executor that migrationRunner.ts drives. Runtime (non-migration)
 *   reads/writes elsewhere in the app MAY use the async API for UI
 *   responsiveness — that is a separate concern from this gateway, which
 *   exists specifically to satisfy the SqliteExecutor contract used by the
 *   migration path.
 *
 * DB filename (single-tenant local DB, §6.2 of the schema doc):
 *   MOMSTARTER_DB_FILENAME is a single pinned constant — NO user id or other
 *   PII in the filename. Teardown (F1 logout wipe) uses `DELETE FROM
 *   <table>` inside the DB, never a file-delete, because the DB file itself
 *   is shared across the one active session on this device (single-tenant
 *   local DB, not one-file-per-user).
 *
 * DR-4 (backup exclusion): see plugins/withSqliteBackupExclusion.js — the
 * iOS half requires native AppDelegate config (no JS API exists in
 * expo-sqlite for NSURLIsExcludedFromBackupKey); the Android half is the
 * plain `android.allowBackup: false` manifest key in app.json. Both require
 * an EAS dev/prod build to take effect (does not work in Expo Go / OTA).
 *
 * Lazy require (not a static top-level `import`), deliberately: expo-sqlite's
 * compiled package entry (node_modules/expo-sqlite/build/index.js) ships raw
 * ESM `export *` syntax with no CJS fallback — unlike expo-calendar's CJS
 * build, this repo's "logic" Jest project (plain ts-jest/node, no
 * jest-expo/Babel ESM transform) cannot parse it. A static import here would
 * break every existing "logic"-project test that transitively imports this
 * module's siblings (buildLogoutDeps.ts -> dbBootstrap.ts -> this file, which
 * RootNavigator/BottomTabNavigator/useAccountRights already pull in).
 * require() is deferred into the function body so merely importing this
 * module's exported constant/types never touches 'expo-sqlite' — only an
 * actual call to openMomStarterDatabase() (real app runtime, or an
 * rntl/device test) does.
 */
import type { SqliteExecutor } from './migrationRunner';
import type * as SQLiteNS from 'expo-sqlite';

/**
 * Pinned DB filename — single-tenant local DB (§6.2 of
 * docs/architecture/local-sqlite-schema.md). Must never contain a user id,
 * email, or any other PII; teardown wipes rows (`DELETE FROM <table>`), not
 * the file, so a stable filename across accounts on the same device is
 * correct, not a leak.
 */
export const MOMSTARTER_DB_FILENAME = 'momstarter.db';

/** A SqliteExecutor with an explicit close() for callers/tests that need one. */
export type MomStarterSqliteExecutor = SqliteExecutor & { close: () => void };

/**
 * Opens (or creates) the app's single SQLite database via expo-sqlite's SYNC
 * API and adapts it to the SqliteExecutor contract. Call once at app
 * cold-start, run `runMigrations(executor, MIGRATIONS)` against the result
 * BEFORE any screen reads/writes, then keep the executor (or the underlying
 * expo-sqlite handle) alive for the rest of the session.
 */
export function openMomStarterDatabase(): MomStarterSqliteExecutor {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const SQLite = require('expo-sqlite') as typeof SQLiteNS;
  const db = SQLite.openDatabaseSync(MOMSTARTER_DB_FILENAME);

  return {
    exec(sql: string): void {
      db.execSync(sql);
    },
    queryAll<T = Record<string, unknown>>(sql: string): T[] {
      return db.getAllSync<T>(sql);
    },
    close(): void {
      db.closeSync();
    },
  };
}
