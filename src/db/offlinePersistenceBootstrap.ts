/**
 * offlinePersistenceBootstrap — extracted, testable, FAIL-SOFT wrapper around
 * the App.tsx cold-start DB bootstrap block (was App.tsx:119-129, module-eval
 * time, with NO try/catch).
 *
 * BOOT-LOOP FIX (Part 2): bootstrapDatabase() (dbBootstrap.ts) intentionally
 * RE-THROWS on a migration/open failure ("caller decides how to surface
 * this"). Before this fix, App.tsx never caught that throw — it ran at
 * module-eval time, so a throw failed the whole JS bundle's module eval, the
 * splash screen never hid, and the app was permanently bricked. This can
 * happen for reasons unrelated to any single bad row (e.g. the on-device
 * SQLite file/WAL was left wedged because the app was force-killed mid-write
 * during an earlier crash).
 *
 * runOfflinePersistenceBootstrap() wraps bootstrapDatabase() + attach*
 * + hydrate* in try/catch and DEGRADES to in-memory-only mode on ANY throw
 * from that sequence: supplySyncStore/expensesSyncStore simply stay as their
 * default in-memory instances (already fully usable — persistence is an
 * opt-in decorator, not a requirement for the stores to function). The app
 * keeps booting; the user loses durability-across-restart for this session
 * only, not the app itself.
 *
 * A rebuild containing this fix, installed over an already-wedged device,
 * lets that device boot again WITHOUT an uninstall/reinstall — the wedged
 * bootstrapDatabase() throw is now caught here instead of failing module
 * eval.
 *
 * Security: only a static, non-sensitive message is logged on degrade —
 * NEVER the underlying error's message/stack (could echo a SQL literal
 * containing amount/note/incurredOn — financial data) and never any store
 * content.
 */
import type { SqliteExecutor } from './migrationRunner';
import type { SyncStore } from '../sync/syncStore';
import type { ExpensesSyncStore } from '../expenses/expensesSyncStore';
import { bootstrapDatabase as defaultBootstrapDatabase } from './dbBootstrap';
import {
  attachSupplyItemsSqlitePersistence as defaultAttachSupplyItemsSqlitePersistence,
  hydrateSupplyItemsFromSqlite as defaultHydrateSupplyItemsFromSqlite,
} from '../sync/supplyItemsSqlitePersistence';
import {
  attachExpensesSqlitePersistence as defaultAttachExpensesSqlitePersistence,
  hydrateExpensesFromSqlite as defaultHydrateExpensesFromSqlite,
} from '../sync/expensesSqlitePersistence';

export type OfflinePersistenceBootstrapResult =
  | { mode: 'sqlite'; executor: SqliteExecutor }
  | { mode: 'in-memory' };

/** Injectable seams — defaults are the real production functions. */
export interface RunOfflinePersistenceBootstrapDeps {
  bootstrapDatabase?: () => SqliteExecutor;
  attachSupplyItemsSqlitePersistence?: (store: SyncStore, db: SqliteExecutor) => void;
  hydrateSupplyItemsFromSqlite?: (store: SyncStore, db: SqliteExecutor) => void;
  attachExpensesSqlitePersistence?: (store: ExpensesSyncStore, db: SqliteExecutor) => void;
  hydrateExpensesFromSqlite?: (store: ExpensesSyncStore, db: SqliteExecutor) => void;
}

/**
 * Runs the full cold-start SQLite bootstrap + write-through-attach + hydrate
 * sequence for the supplies and expenses collections. On any throw from that
 * sequence, logs a static non-sensitive warning and returns
 * `{ mode: 'in-memory' }` — the passed-in stores are left exactly as they
 * were (in-memory-only), never re-thrown.
 *
 * Call once at App.tsx module-eval time (mirrors the previous unguarded
 * call), or from a React effect — either way, this function itself never
 * throws.
 */
export function runOfflinePersistenceBootstrap(
  supplyStore: SyncStore,
  expensesStore: ExpensesSyncStore,
  deps: RunOfflinePersistenceBootstrapDeps = {},
): OfflinePersistenceBootstrapResult {
  const bootstrapDatabase = deps.bootstrapDatabase ?? defaultBootstrapDatabase;
  const attachSupplyItemsSqlitePersistence =
    deps.attachSupplyItemsSqlitePersistence ?? defaultAttachSupplyItemsSqlitePersistence;
  const hydrateSupplyItemsFromSqlite =
    deps.hydrateSupplyItemsFromSqlite ?? defaultHydrateSupplyItemsFromSqlite;
  const attachExpensesSqlitePersistence =
    deps.attachExpensesSqlitePersistence ?? defaultAttachExpensesSqlitePersistence;
  const hydrateExpensesFromSqlite = deps.hydrateExpensesFromSqlite ?? defaultHydrateExpensesFromSqlite;

  try {
    const executor = bootstrapDatabase();
    attachSupplyItemsSqlitePersistence(supplyStore, executor);
    attachExpensesSqlitePersistence(expensesStore, executor);
    hydrateSupplyItemsFromSqlite(supplyStore, executor);
    hydrateExpensesFromSqlite(expensesStore, executor);
    return { mode: 'sqlite', executor };
  } catch {
    // Static message only — never the caught error's message/stack (may
    // contain a SQL literal built from a financial field) and never any
    // store content. Degrade to in-memory-only: the stores are unmodified
    // (whatever partial attach happened is harmless — see note below) and
    // remain fully usable for this session.
    //
    // Note: if attach succeeded but hydrate threw, the store's mutating
    // methods may already be wrapped to also write through to the (possibly
    // wedged) DB. That write-through call can itself throw on a future
    // mutation; Part (c)'s write-path guard in the persistence decorator is
    // the safety net for that case, not this function.
    console.warn('[offlinePersistenceBootstrap] SQLite bootstrap/hydrate failed — degrading to in-memory-only mode');
    return { mode: 'in-memory' };
  }
}
