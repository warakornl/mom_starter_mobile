/**
 * nodeSqliteTestDriver — TEST-ONLY adapter from Node's built-in `node:sqlite`
 * (stable in the Node version this repo's Jest runs under) to the
 * driver-agnostic `SqliteExecutor` interface (migrationRunner.ts).
 *
 * Why this exists: `expo-sqlite` is a native module and cannot run under
 * plain Jest (see expoSqliteGateway.ts header). Rather than invent a new
 * test harness or add a new npm dependency, this repo's Node runtime
 * already ships a real, embedded SQLite engine (`node:sqlite`) — using it
 * means the migration DDL/runner are exercised against ACTUAL SQLite
 * (STRICT tables, triggers, CHECK constraints all behave exactly as they
 * will on-device), not a mock.
 *
 * `@types/node` in this repo (20.x) predates `node:sqlite`'s type
 * definitions (added in 22.x+); see ./node-sqlite.d.ts for the minimal
 * ambient shape this file relies on, instead of bumping @types/node (out
 * of scope for this task) or using `any` throughout call sites.
 *
 * NOT for app runtime use — only migrationRunner.smoke.test.ts (and any
 * future DB-layer tests) should import this.
 */

import { DatabaseSync } from 'node:sqlite';
import type { SqliteExecutor } from './migrationRunner';

/**
 * Creates an in-memory SQLite database (fresh per call — mirrors "fresh DB"
 * for the smoke test) wrapped as a `SqliteExecutor`, plus a `close()` to
 * release it after the test.
 */
export function createInMemorySqliteExecutor(): SqliteExecutor & { close: () => void } {
  const db = new DatabaseSync(':memory:');

  return {
    exec(sql: string): void {
      db.exec(sql);
    },
    queryAll<T = Record<string, unknown>>(sql: string): T[] {
      return db.prepare(sql).all() as T[];
    },
    close(): void {
      db.close();
    },
  };
}
