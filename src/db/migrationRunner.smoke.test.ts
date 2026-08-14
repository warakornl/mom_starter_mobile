/**
 * Schema-creation smoke test (TDD-first for Phase A step 1).
 *
 * Opens a fresh DB (via node:sqlite — see nodeSqliteTestDriver.ts for why),
 * runs the real migration registry (src/db/migrations/index.ts) against the
 * real migrationRunner, and asserts:
 *   - all 25 wipe-eligible tables exist (§6.1 of the design doc) + schema_meta
 *   - all 4 immutable-row triggers exist
 *   - schema_meta records schema_version = 1 after migration
 *   - re-running the migration is a no-op (idempotent re-run safe, §5.2)
 *   - the medication_logs trigger does NOT block stampApplied()-style writes
 *     to logged_at (the doc's explicit self-lock hazard)
 *   - the self_logs trigger DOES block a mutation to an immutable value column
 */
import { createInMemorySqliteExecutor } from './nodeSqliteTestDriver';
import { runMigrations, getSchemaVersion } from './migrationRunner';
import { MIGRATIONS } from './migrations';
import {
  V1_WIPE_ELIGIBLE_TABLES,
  SCHEMA_META_TABLE,
  V1_IMMUTABLE_TRIGGERS,
} from './migrations/v1_initial_schema';
import { V2_WIPE_ELIGIBLE_TABLES, V2_IMMUTABLE_TRIGGERS } from './migrations/v2_contraction_events';

// TASK #135: contraction_events was converted out of v1 into its own v2
// migration (mobile-reviewer #133 flag) — full-registry expectations combine
// both migrations' tables/triggers.
const ALL_TABLES = [...V1_WIPE_ELIGIBLE_TABLES, ...V2_WIPE_ELIGIBLE_TABLES];
const ALL_TRIGGERS = [...V1_IMMUTABLE_TRIGGERS, ...V2_IMMUTABLE_TRIGGERS];

function listTables(db: ReturnType<typeof createInMemorySqliteExecutor>): string[] {
  return db
    .queryAll<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )
    .map((r) => r.name);
}

function listTriggers(db: ReturnType<typeof createInMemorySqliteExecutor>): string[] {
  return db
    .queryAll<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'trigger'`)
    .map((r) => r.name);
}

describe('migrationRunner — schema creation smoke test', () => {
  test('v1 alone accounts for exactly 25 wipe-eligible tables; v1+v2 combined = 27 (TASK #135 split)', () => {
    expect(V1_WIPE_ELIGIBLE_TABLES).toHaveLength(25);
    expect(new Set(V1_WIPE_ELIGIBLE_TABLES).size).toBe(25);
    expect(V2_WIPE_ELIGIBLE_TABLES).toHaveLength(2);
    expect(ALL_TABLES).toHaveLength(27);
    expect(new Set(ALL_TABLES).size).toBe(27);
  });

  test('fresh DB + runMigrations() applies v1 AND v2, creating all 27 tables + schema_meta', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      const tables = listTables(db);

      for (const expected of ALL_TABLES) {
        expect(tables).toContain(expected);
      }
      expect(tables).toContain(SCHEMA_META_TABLE);
      expect(tables).toHaveLength(ALL_TABLES.length + 1); // +1 for schema_meta
    } finally {
      db.close();
    }
  });

  test('fresh DB + runMigrations() creates all 5 immutable-row triggers (v1 4 + v2 1)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      const triggers = listTriggers(db);
      for (const expected of ALL_TRIGGERS) {
        expect(triggers).toContain(expected);
      }
      expect(triggers).toHaveLength(ALL_TRIGGERS.length);
    } finally {
      db.close();
    }
  });

  test('schema_meta records schema_version = 2 after migration (v1 + v2 both applied)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);
      expect(getSchemaVersion(db)).toBe(2);

      const rows = db.queryAll<{ key: string; value: string }>(
        `SELECT key, value FROM schema_meta`,
      );
      expect(rows).toEqual([{ key: 'schema_version', value: '2' }]);
    } finally {
      db.close();
    }
  });

  test('re-running runMigrations() against an already-migrated DB is a no-op (idempotent)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      const first = runMigrations(db, MIGRATIONS);
      expect(first.applied).toEqual([1, 2]);

      const second = runMigrations(db, MIGRATIONS);
      expect(second.applied).toEqual([]);
      expect(second.fromVersion).toBe(2);
      expect(second.toVersion).toBe(2);

      // Tables still all present, no duplicate-table errors thrown.
      expect(listTables(db)).toHaveLength(ALL_TABLES.length + 1);
    } finally {
      db.close();
    }
  });

  // ─── TASK #135 (mobile-reviewer #133 flag): v1 -> v2 on an EXISTING v1 DB ──
  //
  // The load-bearing regression this migration split exists to fix: a device
  // that already ran ONLY v1 (schema_version=1, no contraction_events table)
  // must pick up contraction_events via a v1->v2 step on its NEXT app launch
  // — never silently skip it, never wipe/lose any v1 data already present.

  test('v1-only DB (schema_version=1, no contraction_events) + runMigrations() applies ONLY v2, preserves v1 data, and creates contraction_events', () => {
    const db = createInMemorySqliteExecutor();
    try {
      // Simulate an existing device that already ran v1 BEFORE v2 existed:
      // apply v1 in isolation (mirrors what a real pre-#135 device has on disk).
      const v1Only = runMigrations(db, [MIGRATIONS[0]]);
      expect(v1Only.applied).toEqual([1]);
      expect(getSchemaVersion(db)).toBe(1);
      expect(listTables(db)).not.toContain('contraction_events');

      // Seed pre-existing v1 data to prove the v1->v2 step never touches it.
      db.exec(`INSERT INTO supply_items (id, name, category, on_hand_qty, version, dirty)
        VALUES ('s1', 'Diapers', 'diapers', 10, 0, 1)`);

      // Next app launch: the FULL registry (v1+v2) runs again. Because
      // schema_version=1 already, the runner must skip v1 (already applied)
      // and apply ONLY v2 — this is the exact "already-v1 device picks up
      // v2 without wiping data" proof the task requires.
      const second = runMigrations(db, MIGRATIONS);
      expect(second.fromVersion).toBe(1);
      expect(second.applied).toEqual([2]); // v1 was skipped, only v2 ran
      expect(getSchemaVersion(db)).toBe(2);

      // contraction_events now exists.
      const tables = listTables(db);
      expect(tables).toContain('contraction_events');
      expect(tables).toContain('sync_outbox_contraction_events');

      // Pre-existing v1 data is untouched.
      const rows = db.queryAll<{ id: string }>(`SELECT id FROM supply_items`);
      expect(rows).toEqual([{ id: 's1' }]);

      // contraction_events is fully functional (trigger + CHECK constraints in place).
      db.exec(`INSERT INTO contraction_events (id, started_at, entry_mode, version, dirty)
        VALUES ('ce1', '2026-08-15T09:00', 'timed', 0, 1)`);
      expect(() => {
        db.exec(`UPDATE contraction_events SET entry_mode = 'manual' WHERE id = 'ce1'`);
      }).toThrow(/immutable-union/);
    } finally {
      db.close();
    }
  });

  test('CRITICAL: medication_logs trigger does NOT block stampApplied()-style writes to logged_at', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      db.exec(`INSERT INTO medication_logs (id, occurrence_time, status, version, dirty)
        VALUES ('log-1', '2026-08-13T09:00', 'taken', 0, 1)`);

      // This mirrors stampApplied(): server assigns logged_at after apply.
      // Must NOT throw — if it does, the trigger's column list wrongly
      // includes logged_at (the exact self-lock bug the doc warns about).
      expect(() => {
        db.exec(
          `UPDATE medication_logs SET logged_at = '2026-08-13T09:00:05.000Z', version = 1, updated_at = '2026-08-13T09:00:05.000Z' WHERE id = 'log-1'`,
        );
      }).not.toThrow();

      const rows = db.queryAll<{ logged_at: string }>(
        `SELECT logged_at FROM medication_logs WHERE id = 'log-1'`,
      );
      expect(rows[0].logged_at).toBe('2026-08-13T09:00:05.000Z');
    } finally {
      db.close();
    }
  });

  test('medication_logs trigger DOES block a mutation to an immutable value column (status)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      db.exec(`INSERT INTO medication_logs (id, occurrence_time, status, version, dirty)
        VALUES ('log-2', '2026-08-13T09:00', 'taken', 0, 1)`);

      expect(() => {
        db.exec(`UPDATE medication_logs SET status = 'missed' WHERE id = 'log-2'`);
      }).toThrow(/immutable-union/);
    } finally {
      db.close();
    }
  });

  test('self_logs trigger blocks a mutation to an immutable value column (value_text_cipher)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      db.exec(`INSERT INTO self_logs (id, metric_type, logged_at, version, dirty)
        VALUES ('sl-1', 'symptom', '2026-08-13T09:00', 0, 1)`);

      expect(() => {
        db.exec(`UPDATE self_logs SET metric_type = 'weight' WHERE id = 'sl-1'`);
      }).toThrow(/immutable-union/);

      // But stampApplied()-style writes to sync-generic columns are allowed.
      expect(() => {
        db.exec(
          `UPDATE self_logs SET version = 1, updated_at = '2026-08-13T09:00:05.000Z', dirty = 0 WHERE id = 'sl-1'`,
        );
      }).not.toThrow();
    } finally {
      db.close();
    }
  });

  test('kick_count_sessions and feeding_sessions triggers block mutation to their own columns', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      db.exec(`INSERT INTO kick_count_sessions (id, started_at, movement_count, version, dirty)
        VALUES ('kc-1', '2026-08-13T09:00', 5, 0, 1)`);
      expect(() => {
        db.exec(`UPDATE kick_count_sessions SET movement_count = 6 WHERE id = 'kc-1'`);
      }).toThrow(/immutable-union/);

      db.exec(`INSERT INTO feeding_sessions (id, kind, started_at, version, dirty)
        VALUES ('fs-1', 'breastfeed', '2026-08-13T09:00', 0, 1)`);
      expect(() => {
        db.exec(`UPDATE feeding_sessions SET kind = 'pump' WHERE id = 'fs-1'`);
      }).toThrow(/immutable-union/);
    } finally {
      db.close();
    }
  });

  test('sync_outbox_self_logs / sync_outbox_medication_logs / sync_outbox_feeding_sessions reject op=update (immutable-event collections)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      for (const table of [
        'sync_outbox_self_logs',
        'sync_outbox_kick_count_sessions',
        'sync_outbox_medication_logs',
        'sync_outbox_feeding_sessions',
      ]) {
        expect(() => {
          db.exec(
            `INSERT INTO ${table} (record_id, op, enqueued_at_ms) VALUES ('r1', 'update', 0)`,
          );
        }).toThrow();
      }
    } finally {
      db.close();
    }
  });

  test('reminder_occurrences unique index rejects duplicate (reminder_id, scheduled_local_time)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      db.exec(`INSERT INTO reminder_occurrences
        (id, reminder_id, scheduled_local_time, status, status_source, version, dirty)
        VALUES ('occ-1', 'rem-1', '2026-08-13T09:00', 'due', 'local_derived', 0, 1)`);

      expect(() => {
        db.exec(`INSERT INTO reminder_occurrences
          (id, reminder_id, scheduled_local_time, status, status_source, version, dirty)
          VALUES ('occ-2', 'rem-1', '2026-08-13T09:00', 'due', 'local_derived', 0, 1)`);
      }).toThrow();
    } finally {
      db.close();
    }
  });

  test('floating-civil CHECK constraint rejects an absolute-UTC value in a floating-civil column', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      expect(() => {
        // started_at must be 16 chars, no trailing 'Z' — this has a 'Z'.
        db.exec(`INSERT INTO kick_count_sessions (id, started_at, movement_count, version, dirty)
          VALUES ('kc-bad', '2026-08-13T09:00:00Z', 5, 0, 1)`);
      }).toThrow();
    } finally {
      db.close();
    }
  });

  test('medication_plans CHECK constraint requires name_cipher on live rows (tombstone-only nullable)', () => {
    const db = createInMemorySqliteExecutor();
    try {
      runMigrations(db, MIGRATIONS);

      expect(() => {
        db.exec(`INSERT INTO medication_plans (id, active, version, dirty)
          VALUES ('mp-bad', 1, 0, 1)`); // no name_cipher, no deleted_at -> must fail
      }).toThrow();

      // Tombstone with NULL name_cipher is fine.
      expect(() => {
        db.exec(`INSERT INTO medication_plans (id, active, version, dirty, deleted_at)
          VALUES ('mp-tombstone', 0, 1, 0, '2026-08-13T09:00:00.000Z')`);
      }).not.toThrow();
    } finally {
      db.close();
    }
  });
});
