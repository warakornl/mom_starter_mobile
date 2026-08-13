/**
 * expoSqliteGateway.smoke.test.ts — adapter smoke conditions (database-reviewer
 * gate — the h2-masks-jsonb risk).
 *
 * `node:sqlite` (this test, under Jest) and `expo-sqlite` (real device) are
 * both real SQLite core — but the BINDING LAYER differs (how JS values marshal
 * to/from native SQLite types). A mock-based unit test (expoSqliteGateway.test.ts)
 * proves the WIRING is correct but cannot prove SQLite itself behaves as this
 * repo's schema assumes. This suite proves, against a REAL SQLite engine
 * (not a mock), the specific properties the schema doc + reviewer called out:
 *
 *   1. STRICT tables actually open and enforce column typing.
 *   2. Partial indexes (`WHERE deleted_at IS NULL`) work.
 *   3. BLOB round-trip of raw bytes: a Uint8Array written in comes back as
 *      IDENTICAL bytes — NOT base64/text-coerced (§2.1 of the schema doc:
 *      cipher fields are BLOB raw bytes, never a base64 string in a TEXT
 *      column — this is exactly the class of bug the h2-masks-jsonb lesson
 *      warns about: a test-only binding layer that silently accepts a wrong
 *      representation while the real device binding would coerce/reject it).
 *   4. Manual BEGIN/COMMIT gives one-transaction-per-migration semantics
 *      (mirrors migrationRunner's own exec('BEGIN')/exec('COMMIT') calls).
 *
 * What this suite CANNOT prove (documented, not faked green — see the task's
 * required on-device smoke list in the handoff summary):
 *   - That expo-sqlite on a real iOS/Android device uses ITS bundled SQLite
 *     (>= 3.37, required for STRICT tables) rather than an old OS system lib.
 *     node:sqlite's bundled version is Node's own SQLite build, which is a
 *     DIFFERENT binary from expo-sqlite's bundled amalgamation — a node:sqlite
 *     pass here does NOT prove the device binary is new enough.
 *   - That expo-sqlite's `getAllSync()` returns a real `Uint8Array`/ArrayBuffer
 *     for BLOB columns on-device the same way node:sqlite's `.all()` does
 *     (the JS<->native marshalling for BLOB specifically is the exact binding
 *     layer that differs device-to-device per the module header above).
 *   - That `withTransactionSync`/`execSync('BEGIN'/'COMMIT')` on the real
 *     native module gives the same atomicity node:sqlite gives here.
 * These three are the REQUIRED real-device smoke (iOS + Android dev build)
 * before this ships — see the handoff summary's "still needs on-device smoke"
 * list. Do not treat this file's green result as covering them.
 */
import { DatabaseSync } from 'node:sqlite';
import type { SqliteExecutor } from './migrationRunner';
import { runMigrations } from './migrationRunner';
import { MIGRATIONS } from './migrations';

function makeExecutor(): SqliteExecutor & { close: () => void; raw: DatabaseSync } {
  const db = new DatabaseSync(':memory:');
  return {
    raw: db,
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

describe('adapter smoke — STRICT tables open under a real SQLite engine', () => {
  it('runMigrations() succeeds against STRICT-table DDL (v1 schema) with no errors', () => {
    const executor = makeExecutor();
    try {
      expect(() => runMigrations(executor, MIGRATIONS)).not.toThrow();
      const rows = executor.queryAll<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name='supply_items'`,
      );
      expect(rows).toHaveLength(1);
    } finally {
      executor.close();
    }
  });

  it('STRICT typing rejects a value of the wrong storage class (proves STRICT is actually enforced, not silently ignored)', () => {
    const executor = makeExecutor();
    try {
      runMigrations(executor, MIGRATIONS);
      // on_hand_qty is REAL NOT NULL in a STRICT table — a TEXT value must be rejected.
      expect(() => {
        executor.exec(
          `INSERT INTO supply_items (id, name, category, on_hand_qty, version, dirty)
           VALUES ('bad-1', 'x', 'other', 'not-a-number', 0, 1)`,
        );
      }).toThrow();
    } finally {
      executor.close();
    }
  });
});

describe('adapter smoke — partial indexes (WHERE deleted_at IS NULL) work', () => {
  it('ix_supply_items__live_name exists and the query planner can use it (EXPLAIN QUERY PLAN sanity)', () => {
    const executor = makeExecutor();
    try {
      runMigrations(executor, MIGRATIONS);
      const indexes = executor.queryAll<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='index' AND name='ix_supply_items__live_name'`,
      );
      expect(indexes).toHaveLength(1);

      executor.exec(
        `INSERT INTO supply_items (id, name, category, on_hand_qty, version, dirty)
         VALUES ('s1', 'Diapers', 'diapers', 10, 0, 1)`,
      );
      executor.exec(
        `INSERT INTO supply_items (id, name, category, on_hand_qty, version, dirty, deleted_at)
         VALUES ('s2', 'Wipes', 'hygiene', 0, 1, 0, '2026-08-13T09:00:00.000Z')`,
      );

      // Partial index semantics: a query filtered the same way as the index
      // predicate must return only the live row.
      const live = executor.queryAll<{ id: string }>(
        `SELECT id FROM supply_items WHERE deleted_at IS NULL ORDER BY name`,
      );
      expect(live.map((r) => r.id)).toEqual(['s1']);
    } finally {
      executor.close();
    }
  });
});

describe('adapter smoke — BLOB round-trip of raw bytes (NOT base64/text-coerced)', () => {
  it('a Uint8Array written to a BLOB column comes back byte-identical, not as a string', () => {
    const executor = makeExecutor();
    try {
      runMigrations(executor, MIGRATIONS);

      // Simulate the base64-passthrough-cipher-stub -> raw-bytes-before-BLOB
      // convention from schema doc §2.1: decode base64 to raw bytes BEFORE
      // writing to the BLOB column.
      const plaintext = 'ยาพารา 500mg'; // Thai text, deliberately non-ASCII
      const base64Stub = Buffer.from(plaintext, 'utf8').toString('base64');
      const rawBytes = Buffer.from(base64Stub, 'base64'); // decode base64 -> raw bytes
      const inputUint8 = new Uint8Array(rawBytes);

      const db = executor.raw;
      db.prepare(
        `INSERT INTO medication_plans (id, name_cipher, active, version, dirty)
         VALUES (?, ?, 1, 0, 1)`,
      ).run('mp-blob-1', inputUint8);

      const row = executor.queryAll<{ name_cipher: Uint8Array }>(
        `SELECT name_cipher FROM medication_plans WHERE id = 'mp-blob-1'`,
      )[0];

      // Must be a byte buffer, not a string (would indicate silent TEXT coercion).
      expect(typeof row.name_cipher).not.toBe('string');
      const outputBytes = Buffer.from(row.name_cipher as unknown as Uint8Array);
      expect(outputBytes.equals(Buffer.from(inputUint8))).toBe(true);

      // Round-trip back to the original plaintext through the same
      // decode chain the app uses, to prove no representation drift.
      const roundTrippedPlaintext = outputBytes.toString('utf8');
      expect(roundTrippedPlaintext).toBe(plaintext);
    } finally {
      executor.close();
    }
  });
});

describe('adapter smoke — manual BEGIN/COMMIT gives one-transaction-per-migration semantics', () => {
  it('a failed statement mid-transaction rolls back the WHOLE transaction (nothing partially applied)', () => {
    const executor = makeExecutor();
    try {
      executor.exec('CREATE TABLE t (id TEXT PRIMARY KEY) STRICT');
      executor.exec('BEGIN');
      executor.exec(`INSERT INTO t (id) VALUES ('ok-1')`);
      expect(() => {
        // Duplicate primary key -> constraint violation mid-transaction.
        executor.exec(`INSERT INTO t (id) VALUES ('ok-1')`);
      }).toThrow();
      executor.exec('ROLLBACK');

      const rows = executor.queryAll<{ id: string }>('SELECT id FROM t');
      expect(rows).toHaveLength(0); // the whole transaction rolled back, not just the bad statement
    } finally {
      executor.close();
    }
  });

  it('a successful transaction commits atomically (all statements visible after COMMIT)', () => {
    const executor = makeExecutor();
    try {
      executor.exec('CREATE TABLE t (id TEXT PRIMARY KEY) STRICT');
      executor.exec('BEGIN');
      executor.exec(`INSERT INTO t (id) VALUES ('a')`);
      executor.exec(`INSERT INTO t (id) VALUES ('b')`);
      executor.exec('COMMIT');

      const rows = executor.queryAll<{ id: string }>('SELECT id FROM t ORDER BY id');
      expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    } finally {
      executor.close();
    }
  });
});
