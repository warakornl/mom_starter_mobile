/**
 * sqliteTeardown.test.ts — TDD for the F1 logout-wipe teardown (§6 of
 * local-sqlite-schema.md). Proves the wipe:
 *   - deletes rows from ALL wipe-eligible SQLite tables (V1_WIPE_ELIGIBLE_TABLES,
 *     27 as of TASK #133 — contraction_events + its outbox)
 *   - does NOT touch schema_meta
 *   - runs as ONE transaction (fail-closed — a mid-wipe failure must roll
 *     back everything, never leave a half-wiped DB)
 *   - the regression test: seed rows across every table + a pending sync
 *     outbox item, wipe, assert 0 rows AND 0 pending queue items everywhere
 *     (the cross-account-leak guard, load-bearing per the task).
 */
import { createInMemorySqliteExecutor } from './nodeSqliteTestDriver';
import { runMigrations } from './migrationRunner';
import { MIGRATIONS } from './migrations';
import { SCHEMA_META_TABLE } from './migrations/v1_initial_schema';
// TASK #135: contraction_events moved to a v2 migration (mobile-reviewer
// #133 flag) — import the FULL combined wipe-eligible list (v1+v2) from
// sqliteTeardown.ts (still exported as V1_WIPE_ELIGIBLE_TABLES for
// backward-compat) rather than the now-v1-only export in v1_initial_schema.ts.
import { V1_WIPE_ELIGIBLE_TABLES, wipeAllSqliteTables } from './sqliteTeardown';

function makeDb() {
  const db = createInMemorySqliteExecutor();
  runMigrations(db, MIGRATIONS);
  return db;
}

function countRows(db: ReturnType<typeof createInMemorySqliteExecutor>, table: string): number {
  return db.queryAll<{ n: number }>(`SELECT COUNT(*) as n FROM ${table}`)[0].n;
}

describe('wipeAllSqliteTables — F1 logout teardown', () => {
  it('deletes all rows from every one of the wipe-eligible tables', () => {
    const db = makeDb();
    try {
      // Seed one row of "user A" data across a representative sample of
      // record/outbox/watermark/direct-rest tables.
      db.exec(`INSERT INTO supply_items (id, name, category, on_hand_qty, version, dirty)
        VALUES ('s1', 'Diapers', 'diapers', 10, 0, 1)`);
      db.exec(`INSERT INTO expenses (id, client_id, amount_satang, category, incurred_on, version, dirty)
        VALUES ('e1', 'c1', 1000, 'other', '2026-08-01', 0, 1)`);
      db.exec(`INSERT INTO sync_outbox_supply_items (record_id, op, enqueued_at_ms)
        VALUES ('s1', 'create', 1000)`);
      db.exec(`INSERT INTO sync_watermark (collection, watermark) VALUES ('supplyItems', '2026-08-01T00:00:00.000Z')`);
      db.exec(`INSERT INTO direct_rest_outbox (id, verb, seq, target_profile_id, base_version, idempotency_key, client_date, added_at_ms)
        VALUES ('d1', 'edit_profile', 1, 'p1', 0, 'idem-1', '2026-08-13', 1000)`);
      db.exec(`INSERT INTO consent_outbox (id, consent_type, granted, consent_text_version, added_at_ms)
        VALUES ('c1', 'general_health', 1, 'v1', 1000)`);

      wipeAllSqliteTables(db);

      for (const table of V1_WIPE_ELIGIBLE_TABLES) {
        expect(countRows(db, table)).toBe(0);
      }
    } finally {
      db.close();
    }
  });

  it('does NOT wipe schema_meta (schema version must survive logout)', () => {
    const db = makeDb();
    try {
      wipeAllSqliteTables(db);
      expect(countRows(db, SCHEMA_META_TABLE)).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });

  it('runs as one transaction — a wipe failure rolls back ALL tables, not a partial wipe', () => {
    const db = createInMemorySqliteExecutor();
    runMigrations(db, MIGRATIONS);
    try {
      db.exec(`INSERT INTO supply_items (id, name, category, on_hand_qty, version, dirty)
        VALUES ('s1', 'Diapers', 'diapers', 10, 0, 1)`);

      // Force a failure mid-wipe by dropping a table the wipe expects to exist,
      // simulating an unexpected runtime error partway through the transaction.
      db.exec(`DROP TABLE consent_outbox`);

      expect(() => wipeAllSqliteTables(db)).toThrow();

      // Fail-closed: supply_items must STILL contain the seeded row — the
      // transaction rolled back rather than leaving a half-wiped DB.
      expect(countRows(db, 'supply_items')).toBe(1);
    } finally {
      db.close();
    }
  });

  it('REGRESSION (cross-account-leak guard): logout A -> 0 rows AND 0 pending queue items across ALL collections', () => {
    const db = makeDb();
    try {
      // Seed at least one row per record table + one pending outbox row per
      // sync-outbox table, so the assertion is real emptiness across the
      // board, not a spot-check of 1-2 tables.
      const seeds: Array<[string, string]> = [
        ['supply_items', `INSERT INTO supply_items (id, name, category, on_hand_qty, version, dirty) VALUES ('s1','Diapers','diapers',10,0,1)`],
        ['expenses', `INSERT INTO expenses (id, client_id, amount_satang, category, incurred_on, version, dirty) VALUES ('e1','c1',1000,'other','2026-08-01',0,1)`],
        ['self_logs', `INSERT INTO self_logs (id, metric_type, logged_at, version, dirty) VALUES ('sl1','symptom','2026-08-13T09:00',0,1)`],
        ['kick_count_sessions', `INSERT INTO kick_count_sessions (id, started_at, movement_count, version, dirty) VALUES ('kc1','2026-08-13T09:00',5,0,1)`],
        ['contraction_events', `INSERT INTO contraction_events (id, started_at, entry_mode, version, dirty) VALUES ('ce1','2026-08-13T09:00','timed',0,1)`],
        ['medication_plans', `INSERT INTO medication_plans (id, name_cipher, active, version, dirty) VALUES ('mp1', x'00', 1, 0, 1)`],
        ['medication_logs', `INSERT INTO medication_logs (id, occurrence_time, status, version, dirty) VALUES ('ml1','2026-08-13T09:00','taken',0,1)`],
        ['reminders', `INSERT INTO reminders (id, type, display_title, recurrence_rule_json, start_at, active, version, dirty) VALUES ('r1','custom','Title','{}','2026-08-13T09:00',1,0,1)`],
        ['reminder_occurrences', `INSERT INTO reminder_occurrences (id, reminder_id, scheduled_local_time, status, status_source, version, dirty) VALUES ('ro1','r1','2026-08-13T09:00','due','local_derived',0,1)`],
        ['checklist_items', `INSERT INTO checklist_items (id, category, title, done, version, dirty) VALUES ('ci1','checklist_task','Task',0,0,1)`],
        ['feeding_sessions', `INSERT INTO feeding_sessions (id, kind, started_at, version, dirty) VALUES ('fs1','breastfeed','2026-08-13T09:00',0,1)`],
        ['consumption_mappings', `INSERT INTO consumption_mappings (id, activity_type, default_qty, enabled, version, dirty) VALUES ('cm1','diaper_change',1,1,0,1)`],
      ];
      for (const [, sql] of seeds) db.exec(sql);

      for (const table of V1_WIPE_ELIGIBLE_TABLES) {
        if (table === 'sync_outbox_reminder_occurrences') {
          db.exec(`INSERT INTO ${table} (record_id, op, status_at_enqueue, enqueued_at_ms) VALUES ('rec-1', 'create', 'done', 1000)`);
        } else if (table.startsWith('sync_outbox_')) {
          db.exec(`INSERT INTO ${table} (record_id, op, enqueued_at_ms) VALUES ('rec-1', 'create', 1000)`);
        }
      }
      db.exec(`INSERT INTO sync_watermark (collection, watermark) VALUES ('supplyItems', '2026-08-01T00:00:00.000Z')`);
      db.exec(`INSERT INTO direct_rest_outbox (id, verb, seq, target_profile_id, base_version, idempotency_key, client_date, added_at_ms)
        VALUES ('d1', 'edit_profile', 1, 'p1', 0, 'idem-1', '2026-08-13', 1000)`);
      db.exec(`INSERT INTO consent_outbox (id, consent_type, granted, consent_text_version, added_at_ms)
        VALUES ('c1', 'general_health', 1, 'v1', 1000)`);

      // Sanity: every table actually has a row before wipe (guards against a
      // silently-wrong seed making the "0 rows after" assertion vacuous).
      for (const table of V1_WIPE_ELIGIBLE_TABLES) {
        expect(countRows(db, table)).toBeGreaterThan(0);
      }

      wipeAllSqliteTables(db);

      let totalRemaining = 0;
      for (const table of V1_WIPE_ELIGIBLE_TABLES) {
        totalRemaining += countRows(db, table);
      }
      expect(totalRemaining).toBe(0);
    } finally {
      db.close();
    }
  });
});
