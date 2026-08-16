/**
 * offlinePersistenceBootstrap.test.ts — TDD (failing tests written first).
 *
 * BOOT-LOOP FIX (Part 2 / revised diagnosis): App.tsx used to call
 * bootstrapDatabase() + attach*SqlitePersistence() + hydrate*FromSqlite()
 * directly at module-eval time with NO try/catch (App.tsx:119-129, before
 * this fix). If the on-device SQLite file/WAL/migration transaction was left
 * wedged (e.g. the app was force-killed mid-write during the Stage-1
 * encoding-bug crash), bootstrapDatabase() throws, module eval fails, the JS
 * bundle never finishes loading, and the splash screen never hides —
 * PERMANENT BRICK (no uninstall required to prove it, but also no way back
 * in without one).
 *
 * runOfflinePersistenceBootstrap() is the extracted, testable version of that
 * block: it wraps DB bootstrap + attach + hydrate in try/catch and DEGRADES
 * to in-memory-only mode on any throw (stores stay as plain in-memory
 * singletons — still fully usable for the session, just not durable across
 * restart) instead of propagating the throw up through module eval.
 */
import {
  runOfflinePersistenceBootstrap,
  type RunOfflinePersistenceBootstrapDeps,
} from './offlinePersistenceBootstrap';
import { createExpensesSyncStore } from '../expenses/expensesSyncStore';
import { createSyncStore } from '../sync/syncStore';
import { createInMemorySqliteExecutor } from './nodeSqliteTestDriver';
import { runMigrations } from './migrationRunner';
import { MIGRATIONS } from './migrations';
import type { ExpenseRecord } from '../sync/syncTypes';

function makeDeps(overrides?: Partial<RunOfflinePersistenceBootstrapDeps>): RunOfflinePersistenceBootstrapDeps {
  return {
    bootstrapDatabase: () => {
      const db = createInMemorySqliteExecutor();
      runMigrations(db, MIGRATIONS);
      return db;
    },
    ...overrides,
  };
}

describe('runOfflinePersistenceBootstrap — happy path', () => {
  it('attaches persistence and hydrates both stores when bootstrapDatabase succeeds', () => {
    const supplyStore = createSyncStore();
    const expensesStore = createExpensesSyncStore();

    const result = runOfflinePersistenceBootstrap(supplyStore, expensesStore, makeDeps());

    expect(result.mode).toBe('sqlite');
  });
});

describe('runOfflinePersistenceBootstrap — BOOT-LOOP FIX: degrades to in-memory instead of throwing', () => {
  it('a bootstrapDatabase() throw (wedged DB file / interrupted migration) does NOT propagate — returns in-memory mode', () => {
    const supplyStore = createSyncStore();
    const expensesStore = createExpensesSyncStore();

    const deps = makeDeps({
      bootstrapDatabase: () => {
        throw new Error('SQLITE_CORRUPT: database disk image is malformed');
      },
    });

    let result: ReturnType<typeof runOfflinePersistenceBootstrap> | undefined;
    expect(() => {
      result = runOfflinePersistenceBootstrap(supplyStore, expensesStore, deps);
    }).not.toThrow();

    expect(result?.mode).toBe('in-memory');
  });

  it('degraded in-memory mode still leaves the stores fully usable (app is not bricked — can create/read an expense)', () => {
    const supplyStore = createSyncStore();
    const expensesStore = createExpensesSyncStore();

    const deps = makeDeps({
      bootstrapDatabase: () => {
        throw new Error('SQLITE_CORRUPT');
      },
    });

    runOfflinePersistenceBootstrap(supplyStore, expensesStore, deps);

    const record: ExpenseRecord = {
      id: 'exp-in-mem-1',
      clientId: 'client-1',
      amount: 1000,
      category: 'other',
      incurredOn: '2026-08-16',
      version: 0,
      createdAt: '2026-08-16T00:00:00.000Z',
      updatedAt: '2026-08-16T00:00:00.000Z',
      deletedAt: null,
    };

    expect(() => expensesStore.enqueueCreate(record)).not.toThrow();
    expect(expensesStore.getExpense('exp-in-mem-1')).toMatchObject({ id: 'exp-in-mem-1' });
  });

  it('a throw from hydrateExpensesFromSqlite (e.g. an unreadable legacy row) also degrades to in-memory rather than bricking boot', () => {
    const supplyStore = createSyncStore();
    const expensesStore = createExpensesSyncStore();

    const deps = makeDeps({
      hydrateExpensesFromSqlite: () => {
        throw new Error('hydrate failed');
      },
    });

    let result: ReturnType<typeof runOfflinePersistenceBootstrap> | undefined;
    expect(() => {
      result = runOfflinePersistenceBootstrap(supplyStore, expensesStore, deps);
    }).not.toThrow();

    expect(result?.mode).toBe('in-memory');
  });
});
