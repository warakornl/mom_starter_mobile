/**
 * Migration v1 — initial local SQLite schema (offline-first Phase A).
 *
 * Source of truth: docs/architecture/local-sqlite-schema.md (database-reviewer
 * APPROVED, claude-mom-starter repo). This file is a byte-for-byte mirror of
 * the DDL in that doc — do NOT re-derive columns/constraints/triggers here;
 * if the doc changes, port the change here as a NEW migration (v2+), never
 * edit this file after it has shipped (forward-only, §5 of the doc).
 *
 * TASK #123/#128/#133 note: contraction_events + sync_outbox_contraction_events
 * were added directly to this v1 file (not a new v2 migration) because the
 * schema doc itself places contraction_events at §2.2.4a WITHIN the v1
 * document (1:1 mirror of §2.2.4 kick_count_sessions) and this app has not
 * shipped to production (no deployed schema_version=1 database exists yet —
 * CLAUDE.md: "No application code exists yet" at repo inception; this is
 * still pre-launch MVP). If a real device/environment has already run
 * migration v1 without this table, `database-engineer`/`solution-architect`
 * MUST instead ship this as a v2 migration — flagged here for their review.
 *
 * Scope: 27 tables total —
 *   12 record tables       (§2.2, incl. contraction_events §2.2.4a)
 *   12 sync-outbox tables  (§3, incl. sync_outbox_reminder_occurrences §3.1
 *                           and sync_outbox_contraction_events)
 *   1  sync_watermark      (§3.2)
 *   2  direct-REST/consent outbox (§4: direct_rest_outbox, consent_outbox)
 * ...plus `schema_meta` (§5.1, the version table itself — NOT counted in the
 * 27 and NEVER wiped on logout).
 *
 * Conventions mirrored from the doc (binding, see §2.0/§2.1):
 *   - floating-civil timestamps -> TEXT 'YYYY-MM-DDTHH:mm' (16 chars, no 'Z')
 *   - absolute-UTC timestamps   -> TEXT 'YYYY-MM-DDTHH:mm:ss.sssZ' (has 'Z')
 *   - cipher fields             -> BLOB (raw bytes, never base64 TEXT)
 *   - all record/outbox tables  -> STRICT tables
 *
 * CRITICAL (doc §2.2.3/§2.2.6, do not "fix" this — it is intentional):
 *   The medication_logs immutable-row trigger's column list does NOT include
 *   logged_at. logged_at is response-only / server-stamped; stampApplied()
 *   must be able to write it after apply. Including it in the trigger's
 *   column list would self-lock the apply path.
 */

/**
 * Ordered list of DDL statements for schema version 1. Each string is one
 * standalone SQL statement (no ';'-delimited multi-statement strings) so the
 * runner can execute them one at a time inside a single transaction and so
 * this array can be unit-tested (length/shape) independently of any driver.
 */
export const V1_INITIAL_SCHEMA_STATEMENTS: readonly string[] = [
  // ── §5.1 schema_meta (version marker; excluded from the 25-table count and
  //    from logout wipe — see src/db/migrationRunner.ts) ──────────────────────
  `CREATE TABLE IF NOT EXISTS schema_meta (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  )`,

  // ═══════════════════════════════════════════════════════════════════════
  // §2.2 Record tables (11)
  // ═══════════════════════════════════════════════════════════════════════

  // §2.2.1 supply_items — NON-health, mutable LWW
  `CREATE TABLE supply_items (
    id                                TEXT PRIMARY KEY,
    name                              TEXT NOT NULL,
    category                          TEXT NOT NULL CHECK (category IN ('diapers','feeding','hygiene','health-supplies','other')),
    unit                              TEXT,
    on_hand_qty                       REAL NOT NULL,
    low_threshold                     REAL,
    low_notified_at_version           INTEGER,
    uses_per_container                INTEGER,
    uses_remaining_in_open_container  INTEGER,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0
  ) STRICT`,

  // §2.2.2 expenses — NON-health financial, mutable LWW, 1 cipher field
  `CREATE TABLE expenses (
    id             TEXT PRIMARY KEY,
    client_id      TEXT NOT NULL,
    amount_satang  INTEGER NOT NULL,
    category       TEXT NOT NULL CHECK (category IN ('baby-supplies','healthcare','baby-gear','mother','other')),
    incurred_on    TEXT NOT NULL,
    note_cipher    BLOB,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (length(incurred_on) = 10)
  ) STRICT`,

  // §2.2.3 self_logs — MOTHER-health, immutable event union, 4 cipher fields
  `CREATE TABLE self_logs (
    id                              TEXT PRIMARY KEY,
    metric_type                     TEXT NOT NULL CHECK (metric_type IN ('weight','blood_pressure','swelling','lochia','symptom')),
    value_numeric_cipher            BLOB,
    value_numeric_secondary_cipher  BLOB,
    value_text_cipher               BLOB,
    unit                            TEXT,
    logged_at                       TEXT NOT NULL,
    note_cipher                     BLOB,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (length(logged_at) = 16 AND logged_at NOT LIKE '%Z')
  ) STRICT`,

  // §2.2.4 kick_count_sessions — MOTHER-health, immutable event union, 1 cipher field
  `CREATE TABLE kick_count_sessions (
    id                         TEXT PRIMARY KEY,
    started_at                 TEXT NOT NULL,
    ended_at                   TEXT,
    movement_count             INTEGER NOT NULL,
    target_count               INTEGER NOT NULL DEFAULT 10 CHECK (target_count = 10),
    status                     TEXT NOT NULL DEFAULT 'completed' CHECK (status = 'completed'),
    duration_seconds           INTEGER,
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

  // §2.2.4a contraction_events — MOTHER-health, immutable event union, 1
  // cipher field (TASK #123/#128, TASK #133 rn-mobile-dev implementation).
  // 1:1 mirror of §2.2.4 kick_count_sessions. TWO DIVERGENCES (per the doc):
  //  - entry_mode replaces status (no wire status field — contract #127: the
  //    in_progress draft never leaves the device, so there is nothing to
  //    terminal-status-guard here).
  //  - NO target_count/movement_count analog (no count-to-N goal).
  // CC-3 (binding): NO interval/count_per_hour/verdict column — both are
  // derived-at-display from started_at of existing rows only.
  `CREATE TABLE contraction_events (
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

  // §2.2.5 medication_plans — MOTHER-health, mutable LWW, 2 cipher fields, plaintext jsonb
  `CREATE TABLE medication_plans (
    id                          TEXT PRIMARY KEY,
    name_cipher                 BLOB,
    dose_cipher                 BLOB,
    schedule_rule_json          TEXT,
    active                      INTEGER NOT NULL,
    source_suggestion_state_id  TEXT,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (deleted_at IS NOT NULL OR name_cipher IS NOT NULL)
  ) STRICT`,

  // §2.2.6 medication_logs — MOTHER-health, immutable event union, 1 cipher field
  // NOTE: logged_at is response-only/server-stamped — see trigger below, do NOT
  // add it to the immutable-value trigger's column list.
  `CREATE TABLE medication_logs (
    id                   TEXT PRIMARY KEY,
    medication_plan_id   TEXT,
    occurrence_time      TEXT NOT NULL,
    status               TEXT NOT NULL CHECK (status IN ('taken','missed')),
    note_cipher          BLOB,
    logged_at            TEXT,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (length(occurrence_time) = 16 AND occurrence_time NOT LIKE '%Z'),
    CHECK (logged_at IS NULL OR logged_at LIKE '%Z')
  ) STRICT`,

  // §2.2.7 reminders — MOTHER-health, mutable LWW, plaintext jsonb
  `CREATE TABLE reminders (
    id                    TEXT PRIMARY KEY,
    type                  TEXT NOT NULL CHECK (type IN ('medication','kick_count','feeding','appointment','supply_restock','custom')),
    display_title         TEXT NOT NULL,
    hide_on_lock_screen   INTEGER,
    source_ref_type       TEXT CHECK (source_ref_type IN ('medication_plan','checklist_item','supply_item') OR source_ref_type IS NULL),
    source_ref_id         TEXT,
    care_activity_type    TEXT CHECK (care_activity_type IN ('diaper_change','bathing') OR care_activity_type IS NULL),
    recurrence_rule_json  TEXT NOT NULL,
    start_at              TEXT NOT NULL,
    active                INTEGER NOT NULL,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (length(start_at) = 16 AND start_at NOT LIKE '%Z')
  ) STRICT`,

  // §2.2.8 reminder_occurrences — MOTHER-health, mutable-status + M1 precedence
  `CREATE TABLE reminder_occurrences (
    id                     TEXT PRIMARY KEY,
    reminder_id            TEXT NOT NULL,
    scheduled_local_time   TEXT NOT NULL,
    status                 TEXT NOT NULL CHECK (status IN ('due','done','snoozed','missed')),
    status_source          TEXT NOT NULL CHECK (status_source IN ('local_derived','local_action','server_pull')),
    acted_at               TEXT,
    snoozed_until          TEXT,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (length(scheduled_local_time) = 16 AND scheduled_local_time NOT LIKE '%Z'),
    CHECK (acted_at IS NULL OR acted_at LIKE '%Z'),
    CHECK (snoozed_until IS NULL OR snoozed_until LIKE '%Z')
  ) STRICT`,

  `CREATE UNIQUE INDEX ux_reminder_occurrences__reminder_scheduled
    ON reminder_occurrences (reminder_id, scheduled_local_time)`,

  // §2.2.9 checklist_items — MOTHER-health, mutable LWW
  `CREATE TABLE checklist_items (
    id                          TEXT PRIMARY KEY,
    category                    TEXT NOT NULL CHECK (category IN ('appointment','anc_visit','lab_panel','screening','vaccine','checklist_task','postpartum_check')),
    title                       TEXT NOT NULL,
    scheduled_at                TEXT,
    done                        INTEGER NOT NULL,
    done_at                     TEXT,
    note                        TEXT,
    source_suggestion_state_id  TEXT,
    source                      TEXT CHECK (source IN ('user_created','from_suggestion') OR source IS NULL),
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (scheduled_at IS NULL OR (length(scheduled_at) = 16 AND scheduled_at NOT LIKE '%Z')),
    CHECK (done_at IS NULL OR done_at LIKE '%Z')
  ) STRICT`,

  // §2.2.10 feeding_sessions — MOTHER-health, immutable event union, 1 cipher field
  `CREATE TABLE feeding_sessions (
    id                 TEXT PRIMARY KEY,
    kind               TEXT NOT NULL CHECK (kind IN ('breastfeed','pump','formula')),
    side               TEXT CHECK (side IN ('left','right','both') OR side IS NULL),
    started_at         TEXT NOT NULL,
    duration_seconds   INTEGER,
    volume_ml          INTEGER,
    amount_sub_units   INTEGER,
    note_cipher        BLOB,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0,
    CHECK (length(started_at) = 16 AND started_at NOT LIKE '%Z')
  ) STRICT`,

  // §2.2.11 consumption_mappings — health-side, mutable LWW
  `CREATE TABLE consumption_mappings (
    id             TEXT PRIMARY KEY,
    activity_type  TEXT NOT NULL CHECK (activity_type IN ('feeding_formula','diaper_change','bathing')),
    supply_item_id TEXT,
    default_qty    INTEGER NOT NULL,
    enabled        INTEGER NOT NULL,
    version        INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT,
    updated_at     TEXT,
    deleted_at     TEXT,
    dirty          INTEGER NOT NULL DEFAULT 1,
    local_only     INTEGER NOT NULL DEFAULT 0
  ) STRICT`,

  // ═══════════════════════════════════════════════════════════════════════
  // §2.2.3/§2.2.4/§2.2.6/§2.2.10 Immutable-row triggers (4)
  //
  // Column list per table = every non-sync-generic column of that table,
  // EXCEPT response-only server-stamped fields (medication_logs.logged_at
  // only). Do NOT reuse self_logs' column list for other tables — mirrors
  // the doc's explicit warning that columns differ per table.
  // ═══════════════════════════════════════════════════════════════════════

  `CREATE TRIGGER trg_self_logs__immutable_value
    BEFORE UPDATE OF value_numeric_cipher, value_numeric_secondary_cipher, value_text_cipher, note_cipher, metric_type, logged_at, unit
    ON self_logs
    WHEN OLD.value_numeric_cipher IS NOT NEW.value_numeric_cipher
      OR OLD.value_numeric_secondary_cipher IS NOT NEW.value_numeric_secondary_cipher
      OR OLD.value_text_cipher IS NOT NEW.value_text_cipher
      OR OLD.note_cipher IS NOT NEW.note_cipher
      OR OLD.metric_type IS NOT NEW.metric_type
      OR OLD.logged_at IS NOT NEW.logged_at
      OR OLD.unit IS NOT NEW.unit
    BEGIN
      SELECT RAISE(ABORT, 'self_logs is immutable-union: correction = new row + tombstone, not UPDATE');
    END`,

  `CREATE TRIGGER trg_kick_count_sessions__immutable_value
    BEFORE UPDATE OF started_at, ended_at, movement_count, target_count, status, duration_seconds, gestational_week_at_start, note_cipher
    ON kick_count_sessions
    WHEN OLD.started_at IS NOT NEW.started_at
      OR OLD.ended_at IS NOT NEW.ended_at
      OR OLD.movement_count IS NOT NEW.movement_count
      OR OLD.target_count IS NOT NEW.target_count
      OR OLD.status IS NOT NEW.status
      OR OLD.duration_seconds IS NOT NEW.duration_seconds
      OR OLD.gestational_week_at_start IS NOT NEW.gestational_week_at_start
      OR OLD.note_cipher IS NOT NEW.note_cipher
    BEGIN
      SELECT RAISE(ABORT, 'kick_count_sessions is immutable-union: correction = new row + tombstone, not UPDATE');
    END`,

  // medication_logs: logged_at is DELIBERATELY excluded (response-only,
  // server-stamped via stampApplied() — including it here would self-lock
  // the apply path). Do not "complete" this list by adding it.
  `CREATE TRIGGER trg_medication_logs__immutable_value
    BEFORE UPDATE OF medication_plan_id, occurrence_time, status, note_cipher
    ON medication_logs
    WHEN OLD.medication_plan_id IS NOT NEW.medication_plan_id
      OR OLD.occurrence_time IS NOT NEW.occurrence_time
      OR OLD.status IS NOT NEW.status
      OR OLD.note_cipher IS NOT NEW.note_cipher
    BEGIN
      SELECT RAISE(ABORT, 'medication_logs is immutable-union: correction = new row + tombstone, not UPDATE');
    END`,

  `CREATE TRIGGER trg_feeding_sessions__immutable_value
    BEFORE UPDATE OF kind, side, started_at, duration_seconds, volume_ml, amount_sub_units, note_cipher
    ON feeding_sessions
    WHEN OLD.kind IS NOT NEW.kind
      OR OLD.side IS NOT NEW.side
      OR OLD.started_at IS NOT NEW.started_at
      OR OLD.duration_seconds IS NOT NEW.duration_seconds
      OR OLD.volume_ml IS NOT NEW.volume_ml
      OR OLD.amount_sub_units IS NOT NEW.amount_sub_units
      OR OLD.note_cipher IS NOT NEW.note_cipher
    BEGIN
      SELECT RAISE(ABORT, 'feeding_sessions is immutable-union: correction = new row + tombstone, not UPDATE');
    END`,

  // contraction_events (§2.2.4a, TASK #123/#128/#133) — column list = every
  // non-sync-generic column of this table (mirrors kick_count_sessions'
  // trigger 1:1, with entry_mode replacing status).
  `CREATE TRIGGER trg_contraction_events__immutable_value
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

  // ═══════════════════════════════════════════════════════════════════════
  // §3 Sync mutation-queue (outbox) tables — 10 mutable/generic-op collections
  // + 1 special-shaped one (reminder_occurrences, §3.1)
  // ═══════════════════════════════════════════════════════════════════════

  `CREATE TABLE sync_outbox_supply_items (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','update','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_supply_items__drain ON sync_outbox_supply_items (seq)`,

  `CREATE TABLE sync_outbox_expenses (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','update','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_expenses__drain ON sync_outbox_expenses (seq)`,

  // self_logs is immutable-event: op is 'create'/'delete' only (no 'update' —
  // matches updated[] ALWAYS EMPTY in SyncChangeSet for this collection).
  `CREATE TABLE sync_outbox_self_logs (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_self_logs__drain ON sync_outbox_self_logs (seq)`,

  // kick_count_sessions is immutable-event: op is 'create'/'delete' only.
  `CREATE TABLE sync_outbox_kick_count_sessions (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_kick_count_sessions__drain ON sync_outbox_kick_count_sessions (seq)`,

  // contraction_events is immutable-event: op is 'create'/'delete' only
  // (TASK #123/#128/#133 — mirrors sync_outbox_kick_count_sessions 1:1).
  `CREATE TABLE sync_outbox_contraction_events (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_contraction_events__drain ON sync_outbox_contraction_events (seq)`,

  `CREATE TABLE sync_outbox_medication_plans (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','update','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_medication_plans__drain ON sync_outbox_medication_plans (seq)`,

  // medication_logs is immutable-event: op is 'create'/'delete' only.
  `CREATE TABLE sync_outbox_medication_logs (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_medication_logs__drain ON sync_outbox_medication_logs (seq)`,

  `CREATE TABLE sync_outbox_reminders (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','update','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_reminders__drain ON sync_outbox_reminders (seq)`,

  `CREATE TABLE sync_outbox_checklist_items (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','update','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_checklist_items__drain ON sync_outbox_checklist_items (seq)`,

  // feeding_sessions is immutable-event: op is 'create'/'delete' only.
  `CREATE TABLE sync_outbox_feeding_sessions (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_feeding_sessions__drain ON sync_outbox_feeding_sessions (seq)`,

  `CREATE TABLE sync_outbox_consumption_mappings (
    seq              INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id        TEXT NOT NULL,
    op               TEXT NOT NULL CHECK (op IN ('create','update','delete')),
    base_version     INTEGER,
    enqueued_at_ms   INTEGER NOT NULL,
    attempt_count    INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_consumption_mappings__drain ON sync_outbox_consumption_mappings (seq)`,

  // §3.1 sync_outbox_reminder_occurrences — special shape: carries status +
  // status_at_enqueue (W-A guard: only 'done'/'snoozed' are ever enqueued —
  // due/missed are NEVER pushed via this outbox).
  `CREATE TABLE sync_outbox_reminder_occurrences (
    seq                INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id          TEXT NOT NULL,
    op                 TEXT NOT NULL CHECK (op IN ('create','update','delete')),
    base_version       INTEGER,
    status_at_enqueue  TEXT NOT NULL CHECK (status_at_enqueue IN ('done','snoozed')),
    enqueued_at_ms     INTEGER NOT NULL,
    attempt_count      INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_sync_outbox_reminder_occurrences__drain ON sync_outbox_reminder_occurrences (seq)`,

  // §3.2 Watermark table (per-collection cursor, single key-value table)
  `CREATE TABLE sync_watermark (
    collection  TEXT PRIMARY KEY,
    watermark   TEXT
  ) STRICT`,

  // ═══════════════════════════════════════════════════════════════════════
  // §4 Direct-REST outbox (F2 — separate replay path from §3, never shared)
  // ═══════════════════════════════════════════════════════════════════════

  `CREATE TABLE direct_rest_outbox (
    id                   TEXT PRIMARY KEY,
    verb                 TEXT NOT NULL,
    seq                  INTEGER NOT NULL,
    target_profile_id    TEXT NOT NULL,
    base_version         INTEGER NOT NULL,
    idempotency_key      TEXT NOT NULL,
    body_cipher          BLOB,
    client_date          TEXT NOT NULL,
    intended_lifecycle   TEXT CHECK (intended_lifecycle IN ('pregnant','postpartum','ended') OR intended_lifecycle IS NULL),
    added_at_ms          INTEGER NOT NULL,
    attempt_count        INTEGER NOT NULL DEFAULT 0,
    next_retry_at_ms     INTEGER NOT NULL DEFAULT 0,
    status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','given_up'))
  ) STRICT`,
  `CREATE INDEX ix_direct_rest_outbox__due ON direct_rest_outbox (status, next_retry_at_ms)`,
  `CREATE INDEX ix_direct_rest_outbox__profile_seq ON direct_rest_outbox (target_profile_id, seq)`,

  `CREATE TABLE consent_outbox (
    id                TEXT PRIMARY KEY,
    consent_type      TEXT NOT NULL,
    granted           INTEGER NOT NULL,
    consent_text_version  TEXT NOT NULL,
    added_at_ms       INTEGER NOT NULL,
    retry_count       INTEGER NOT NULL DEFAULT 0,
    next_retry_at_ms  INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE INDEX ix_consent_outbox__due ON consent_outbox (next_retry_at_ms)`,

  // ═══════════════════════════════════════════════════════════════════════
  // §7.2 Per-collection query indexes
  // ═══════════════════════════════════════════════════════════════════════

  `CREATE INDEX ix_supply_items__live_name ON supply_items (name) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_expenses__live_incurred_on ON expenses (incurred_on) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_self_logs__logged_at ON self_logs (logged_at DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_medication_logs__occurrence_time ON medication_logs (occurrence_time DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_kick_count_sessions__started_at ON kick_count_sessions (started_at DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_contraction_events__started_at ON contraction_events (started_at DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_feeding_sessions__started_at ON feeding_sessions (started_at DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_medication_logs__plan ON medication_logs (medication_plan_id, occurrence_time DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_reminders__active ON reminders (active) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_reminder_occurrences__reminder_time ON reminder_occurrences (reminder_id, scheduled_local_time)`,
  `CREATE INDEX ix_reminder_occurrences__status ON reminder_occurrences (status, scheduled_local_time)`,
  `CREATE INDEX ix_checklist_items__scheduled_at ON checklist_items (scheduled_at) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_checklist_items__done ON checklist_items (done) WHERE deleted_at IS NULL`,
  `CREATE INDEX ix_consumption_mappings__activity ON consumption_mappings (activity_type) WHERE deleted_at IS NULL`,
];

/**
 * The 25 SQLite tables counted per doc §6.1 (11 record + 11 sync-outbox + 1
 * watermark + 2 direct-REST/consent outbox). Excludes `schema_meta` (the
 * version table itself, doc §6.1 last row: "ห้าม wipe").
 *
 * Exported so the migration-runner's teardown-registry cross-check (owned by
 * rn-mobile-dev, step 2 / task #37) and this package's own smoke test can
 * both assert against a single list instead of re-typing table names.
 */
export const V1_WIPE_ELIGIBLE_TABLES: readonly string[] = [
  // Record tables (12 — +contraction_events, TASK #123/#128/#133)
  'supply_items',
  'expenses',
  'self_logs',
  'kick_count_sessions',
  'contraction_events',
  'medication_plans',
  'medication_logs',
  'reminders',
  'reminder_occurrences',
  'checklist_items',
  'feeding_sessions',
  'consumption_mappings',
  // Sync outbox tables (12 — +sync_outbox_contraction_events)
  'sync_outbox_supply_items',
  'sync_outbox_expenses',
  'sync_outbox_self_logs',
  'sync_outbox_kick_count_sessions',
  'sync_outbox_contraction_events',
  'sync_outbox_medication_plans',
  'sync_outbox_medication_logs',
  'sync_outbox_reminders',
  'sync_outbox_reminder_occurrences',
  'sync_outbox_checklist_items',
  'sync_outbox_feeding_sessions',
  'sync_outbox_consumption_mappings',
  // Watermark (1)
  'sync_watermark',
  // Direct-REST / consent outbox (2)
  'direct_rest_outbox',
  'consent_outbox',
];

/** `schema_meta` — the version table itself. MUST be excluded from logout wipe. */
export const SCHEMA_META_TABLE = 'schema_meta';

/** Names of the 5 immutable-row triggers this migration creates (for the smoke test). */
export const V1_IMMUTABLE_TRIGGERS: readonly string[] = [
  'trg_self_logs__immutable_value',
  'trg_kick_count_sessions__immutable_value',
  'trg_medication_logs__immutable_value',
  'trg_feeding_sessions__immutable_value',
  'trg_contraction_events__immutable_value',
];
