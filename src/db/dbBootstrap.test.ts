/**
 * dbBootstrap.test.ts — proves the app cold-start migration path runs
 * runMigrations() against the real registry before returning, and is
 * idempotent across repeated calls (hot-reload safety).
 *
 * Mocks expoSqliteGateway (not 'expo-sqlite' directly — this module never
 * imports the native module).
 */
import { createInMemorySqliteExecutor } from './nodeSqliteTestDriver';

const fakeExecutor = createInMemorySqliteExecutor();
const openMomStarterDatabase = jest.fn(() => fakeExecutor);

jest.mock('./expoSqliteGateway', () => ({
  openMomStarterDatabase: () => openMomStarterDatabase(),
  MOMSTARTER_DB_FILENAME: 'momstarter.db',
}));

import { bootstrapDatabase, getDatabaseExecutor, __resetForTests } from './dbBootstrap';
import { getSchemaVersion } from './migrationRunner';

describe('dbBootstrap.bootstrapDatabase()', () => {
  beforeEach(() => {
    __resetForTests();
    openMomStarterDatabase.mockClear();
  });

  it('opens the DB exactly once and runs migrations up to the latest version', () => {
    const executor = bootstrapDatabase();
    expect(openMomStarterDatabase).toHaveBeenCalledTimes(1);
    // TASK #135: latest version is now 2 (v2_contraction_events split out of
    // v1 — mobile-reviewer #133 flag).
    expect(getSchemaVersion(executor)).toBe(2);
  });

  it('is idempotent — a second call reuses the same executor and does not re-open the DB', () => {
    const first = bootstrapDatabase();
    const second = bootstrapDatabase();
    expect(openMomStarterDatabase).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it('getDatabaseExecutor() returns undefined before bootstrap and the executor after', () => {
    expect(getDatabaseExecutor()).toBeUndefined();
    const executor = bootstrapDatabase();
    expect(getDatabaseExecutor()).toBe(executor);
  });
});
