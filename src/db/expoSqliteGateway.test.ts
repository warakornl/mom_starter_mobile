/**
 * expoSqliteGateway.test.ts — TDD-first for the expo-sqlite adapter.
 *
 * `expo-sqlite` is a native module and cannot run under plain Jest (mirrors
 * expoCalendarGateway.test's absence — see that file's header). This suite
 * mocks 'expo-sqlite' at the module boundary (the ONLY thing this file
 * imports besides the gateway itself) so the ADAPTER LOGIC (constant name,
 * how it wires SqliteExecutor.exec/queryAll to execSync/getAllSync, that
 * migrations run through openDatabaseSync) is unit-tested without a device.
 *
 * The real SQLite-semantics smoke coverage (STRICT tables, partial indexes,
 * BLOB round-trip, transaction semantics) lives in expoSqliteGateway.smoke.test.ts
 * against node:sqlite (see that file's header for the h2-masks-jsonb-style
 * rationale) — this file is pure wiring/contract verification.
 */
import { MOMSTARTER_DB_FILENAME } from './expoSqliteGateway';

const execSync = jest.fn();
const getAllSync = jest.fn();
const closeSync = jest.fn();
const openDatabaseSync = jest.fn((_name: string) => ({
  execSync,
  getAllSync,
  closeSync,
}));

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: (name: string) => openDatabaseSync(name),
}));

// Import AFTER the mock is registered so the module under test picks it up.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { openMomStarterDatabase } = require('./expoSqliteGateway');

describe('expoSqliteGateway — DB filename constant', () => {
  it('pins a single exported filename with no user id / PII', () => {
    expect(MOMSTARTER_DB_FILENAME).toBe('momstarter.db');
  });
});

describe('expoSqliteGateway — openMomStarterDatabase()', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens via openDatabaseSync with the pinned filename (sync API — migration-path pin)', () => {
    openMomStarterDatabase();
    expect(openDatabaseSync).toHaveBeenCalledWith(MOMSTARTER_DB_FILENAME);
  });

  it('exec() delegates to execSync', () => {
    const executor = openMomStarterDatabase();
    executor.exec('CREATE TABLE t (id TEXT)');
    expect(execSync).toHaveBeenCalledWith('CREATE TABLE t (id TEXT)');
  });

  it('queryAll() delegates to getAllSync and returns its rows', () => {
    getAllSync.mockReturnValue([{ id: 'a' }, { id: 'b' }]);
    const executor = openMomStarterDatabase();
    const rows = executor.queryAll('SELECT id FROM t');
    expect(getAllSync).toHaveBeenCalledWith('SELECT id FROM t');
    expect(rows).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('close() delegates to closeSync', () => {
    const executor = openMomStarterDatabase();
    executor.close();
    expect(closeSync).toHaveBeenCalled();
  });
});
