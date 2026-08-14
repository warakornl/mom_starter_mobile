/**
 * contraction_events schema smoke test (TDD-first, TASK #133 / #123 Phase 3).
 *
 * Mirrors migrationRunner.smoke.test.ts's style for the kick_count_sessions
 * table (§2.2.4a of local-sqlite-schema.md — 1:1 mirror of §2.2.4).
 *
 * Asserts:
 *   - contraction_events + sync_outbox_contraction_events tables exist
 *   - trg_contraction_events__immutable_value trigger exists and BLOCKS a
 *     mutation to an immutable value column (e.g. duration_seconds)
 *   - sync-generic columns (version/updated_at/dirty) remain mutable
 *     (stampApplied()-style writes must not be self-locked)
 *   - both new tables are present in V1_WIPE_ELIGIBLE_TABLES (logout-wipe,
 *     §6.1 cross-account leak guard)
 *   - the floating-civil CHECK constraint on started_at holds (16 chars, no Z)
 */
import { createInMemorySqliteExecutor } from './nodeSqliteTestDriver';
import { runMigrations } from './migrationRunner';
import { MIGRATIONS } from './migrations';
// TASK #135: contraction_events moved out of v1 into its own v2 migration
// (mobile-reviewer #133 flag — an already-v1 device must pick it up via a
// real v1->v2 step). This schema-shape smoke test now sources its
// wipe/trigger expectations from the v2 module.
import { V2_WIPE_ELIGIBLE_TABLES as V1_WIPE_ELIGIBLE_TABLES, V2_IMMUTABLE_TRIGGERS as V1_IMMUTABLE_TRIGGERS } from './migrations/v2_contraction_events';

function listTables(db: ReturnType<typeof createInMemorySqliteExecutor>): string[] {
  return db
    .queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )
    .map((r) => r.name);
}

describe('contraction_events schema (§2.2.4a, 1:1 mirror of kick_count_sessions §2.2.4)', () => {
  test('contraction_events and sync_outbox_contraction_events tables exist after migration', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      const tables = listTables(db);
      expect(tables).toContain('contraction_events');
      expect(tables).toContain('sync_outbox_contraction_events');
    } finally {
      db.close();
    }
  });

  test('both tables are wipe-eligible (logout, §6.1 cross-account leak guard)', () => {
    expect(V1_WIPE_ELIGIBLE_TABLES).toContain('contraction_events');
    expect(V1_WIPE_ELIGIBLE_TABLES).toContain('sync_outbox_contraction_events');
  });

  test('trg_contraction_events__immutable_value trigger exists', () => {
    expect(V1_IMMUTABLE_TRIGGERS).toContain('trg_contraction_events__immutable_value');
  });

  test('CC-3: no interval/count_per_hour/verdict column exists on contraction_events', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      const cols = db
        .queryAll<{ name: string }>(`PRAGMA table_info(contraction_events)`)
        .map((r) => r.name);
      expect(cols).not.toContain('interval');
      expect(cols).not.toContain('count_per_hour');
      expect(cols).not.toContain('verdict');
    } finally {
      db.close();
    }
  });

  test('inserts a valid timed-mode row and reads it back', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      db.exec(`INSERT INTO contraction_events
        (id, started_at, ended_at, duration_seconds, entry_mode, gestational_week_at_start, version, dirty)
        VALUES ('ce-1', '2026-08-20T09:15', '2026-08-20T09:17', 120, 'timed', 37, 0, 1)`);
      const rows = db.queryAll<{ id: string; duration_seconds: number; entry_mode: string }>(
        `SELECT id, duration_seconds, entry_mode FROM contraction_events WHERE id = 'ce-1'`,
      );
      expect(rows).toEqual([{ id: 'ce-1', duration_seconds: 120, entry_mode: 'timed' }]);
    } finally {
      db.close();
    }
  });

  test('entry_mode CHECK constraint rejects a value outside (timed, manual)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      expect(() => {
        db.exec(`INSERT INTO contraction_events
          (id, started_at, entry_mode, version, dirty)
          VALUES ('ce-bad', '2026-08-20T09:15', 'bogus', 0, 1)`);
      }).toThrow();
    } finally {
      db.close();
    }
  });

  test('started_at floating-civil CHECK constraint (16 chars, no trailing Z) rejects an absolute-UTC value', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      expect(() => {
        db.exec(`INSERT INTO contraction_events
          (id, started_at, entry_mode, version, dirty)
          VALUES ('ce-bad-2', '2026-08-20T09:15:00.000Z', 'timed', 0, 1)`);
      }).toThrow();
    } finally {
      db.close();
    }
  });

  test('trigger BLOCKS a mutation to an immutable value column (duration_seconds) — correction = new row + tombstone', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      db.exec(`INSERT INTO contraction_events
        (id, started_at, duration_seconds, entry_mode, version, dirty)
        VALUES ('ce-2', '2026-08-20T09:15', 60, 'timed', 0, 1)`);
      expect(() => {
        db.exec(`UPDATE contraction_events SET duration_seconds = 999 WHERE id = 'ce-2'`);
      }).toThrow(/immutable-union/);
    } finally {
      db.close();
    }
  });

  test('trigger DOES NOT block sync-generic column writes (stampApplied()-style)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      db.exec(`INSERT INTO contraction_events
        (id, started_at, duration_seconds, entry_mode, version, dirty)
        VALUES ('ce-3', '2026-08-20T09:15', 60, 'timed', 0, 1)`);
      expect(() => {
        db.exec(
          `UPDATE contraction_events SET version = 1, updated_at = '2026-08-20T09:15:05.000Z', dirty = 0 WHERE id = 'ce-3'`,
        );
      }).not.toThrow();
      const rows = db.queryAll<{ version: number }>(
        `SELECT version FROM contraction_events WHERE id = 'ce-3'`,
      );
      expect(rows[0].version).toBe(1);
    } finally {
      db.close();
    }
  });

  test('sync_outbox_contraction_events op CHECK is create/delete only (immutable-event, no update)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      db.exec(
        `INSERT INTO sync_outbox_contraction_events (record_id, op, enqueued_at_ms) VALUES ('ce-1', 'create', 1000)`,
      );
      db.exec(
        `INSERT INTO sync_outbox_contraction_events (record_id, op, enqueued_at_ms) VALUES ('ce-1', 'delete', 2000)`,
      );
      expect(() => {
        db.exec(
          `INSERT INTO sync_outbox_contraction_events (record_id, op, enqueued_at_ms) VALUES ('ce-1', 'update', 3000)`,
        );
      }).toThrow();
    } finally {
      db.close();
    }
  });
});
