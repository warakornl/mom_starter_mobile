/**
 * Migration v2 — contraction_events (ท้องแข็ง logging), TASK #135 (#123 Phase 3b).
 *
 * Source of truth: docs/architecture/local-sqlite-schema.md §2.2.4a (1:1
 * mirror of §2.2.4 kick_count_sessions, adapted per contraction-logging-
 * behavior.md).
 *
 * CONVERSION NOTE (mobile-reviewer #133 flag, resolved here): contraction_events
 * + sync_outbox_contraction_events were ORIGINALLY added by editing the
 * already-shipped v1_initial_schema.ts (TASK #133). The migration runner
 * skips any migration whose version <= the DB's recorded schema_version
 * (migrationRunner.ts binding rule #1/#3, forward-only) — so a device that
 * had already run v1 BEFORE this table was added would never pick up the
 * edit; the table would silently never exist on that device. This file moves
 * contraction_events out of v1 and into its own additive v2 migration so an
 * already-v1 device picks it up via a real v1->v2 step (no data loss, no
 * skipped DDL) — see migrationRunner.smoke.test.ts /
 * v1ToV2ExistingDevice.smoke.test.ts for the on-existing-v1-DB proof.
 *
 * Contents (unchanged from the original v1-embedded version):
 *   - contraction_events table (§2.2.4a)
 *   - trg_contraction_events__immutable_value trigger
 *   - sync_outbox_contraction_events table + its drain index
 *   - ix_contraction_events__started_at query index
 *
 * CC-3 (binding): NO interval/count_per_hour/verdict column — both are
 * derived-at-display from started_at of existing rows only.
 */

export const V2_CONTRACTION_EVENTS_STATEMENTS: readonly string[] = [
  // §2.2.4a contraction_events — MOTHER-health, immutable event union, 1
  // cipher field. 1:1 mirror of §2.2.4 kick_count_sessions. TWO DIVERGENCES
  // (per the behavior spec):
  //  - entry_mode replaces status (no wire status field — contract #127: the
  //    in_progress draft never leaves the device, so there is nothing to
  //    terminal-status-guard here).
  //  - NO target_count/movement_count analog (no count-to-N goal).
  `CREATE TABLE IF NOT EXISTS contraction_events (
    id                         TEXT PRIMARY KEY,
    started_at                 TEXT NOT NULL,
    ended_at                   TEXT,
    duration_seconds           INTEGER,
    entry_mode                 TEXT NOT NULL DEFAULT 'timed' CHECK (entry_mode IN ('timed', 'manual')),
    gestational_week_at_start  INTEGER,
    note_cipher                BLOB,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (length(started_at) = 16 AND started_at NOT LIKE '%Z')
  ) STRICT`,

  `CREATE TRIGGER IF NOT EXISTS trg_contraction_events__immutable_value
    BEFORE UPDATE OF started_at, ended_at, duration_seconds, entry_mode, gestational_week_at_start, note_cipher
    ON contraction_events
    WHEN OLD.started_at IS NOT NEW.started_at
      OR OLD.ended_at IS NOT NEW.ended_at
      OR OLD.duration_seconds IS NOT NEW.duration_seconds
      OR OLD.entry_mode IS NOT NEW.entry_mode
      OR OLD.gestational_week_at_start IS NOT NEW.gestational_week_at_start
      OR OLD.note_cipher IS NOT NEW.note_cipher
    BEGIN
      SELECT RAISE(ABORT, 'contraction_events is immutable-union: correction = new row + tombstone, not UPDATE');
    END`,

  // contraction_events is immutable-event: op is 'create'/'delete' only
  // (mirrors sync_outbox_kick_count_sessions 1:1).
  `CREATE TABLE IF NOT EXISTS sync_outbox_contraction_events (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS ix_sync_outbox_contraction_events__drain ON sync_outbox_contraction_events (seq)`,

  `CREATE INDEX IF NOT EXISTS ix_contraction_events__started_at ON contraction_events (started_at DESC) WHERE deleted_at IS NULL`,
];

/** Tables added by this migration — appended to the wipe-eligible registry (logout, §6.1). */
export const V2_WIPE_ELIGIBLE_TABLES: readonly string[] = [
  'contraction_events',
  'sync_outbox_contraction_events',
];

/** Immutable-row triggers added by this migration. */
export const V2_IMMUTABLE_TRIGGERS: readonly string[] = [
  'trg_contraction_events__immutable_value',
];
