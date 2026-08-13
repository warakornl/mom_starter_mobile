/**
 * dbBootstrap — runs the SQLite migration path at app cold-start, BEFORE any
 * screen reads/writes the local DB.
 *
 * Design: App.tsx calls `bootstrapDatabase()` once at module-eval time
 * (mirrors the consentStore/profileVerbQueue restore pattern already in
 * App.tsx — see that file's "Consent persistence setup" section). Kept in
 * its own module (rather than inlined in App.tsx) so it can be unit-tested
 * without importing 'expo-sqlite' at the test boundary — this module itself
 * DOES import expoSqliteGateway (the only file that imports 'expo-sqlite'),
 * so tests mock expoSqliteGateway's exported functions, not expo-sqlite
 * directly.
 *
 * Fatal-startup posture: mirrors migrationRunner.ts's own doc comment — a
 * migration failure must surface as a fatal startup error, not be silently
 * swallowed (silently continuing would let the app run against a
 * half-migrated schema). bootstrapDatabase() re-throws; the caller (App.tsx)
 * decides how to surface that to the user.
 */
import { openMomStarterDatabase, type MomStarterSqliteExecutor } from './expoSqliteGateway';
import { runMigrations } from './migrationRunner';
import { MIGRATIONS } from './migrations';

let executor: MomStarterSqliteExecutor | undefined;

/**
 * Opens the DB (if not already open) and runs every pending migration.
 * Idempotent — safe to call more than once (e.g. hot-reload); the second
 * call is a no-op migration pass (runMigrations() itself is idempotent per
 * migrationRunner.ts) and reuses the already-open executor.
 *
 * Returns the executor so callers that need direct SQL access (teardown,
 * per-collection stores) can share the same open connection rather than
 * opening a second one.
 */
export function bootstrapDatabase(): MomStarterSqliteExecutor {
  if (!executor) {
    executor = openMomStarterDatabase();
  }
  runMigrations(executor, MIGRATIONS);
  return executor;
}

/** Returns the already-bootstrapped executor, or undefined if not yet called. */
export function getDatabaseExecutor(): MomStarterSqliteExecutor | undefined {
  return executor;
}

/** TEST-ONLY: reset the module-level singleton between tests. */
export function __resetForTests(): void {
  executor = undefined;
}
