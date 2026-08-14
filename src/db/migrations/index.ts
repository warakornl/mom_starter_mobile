/**
 * Ordered migration registry. Append new migrations here (higher version
 * number, forward-only — see migrationRunner.ts). Never edit a shipped
 * migration's `up()` body once released; ship a new version instead.
 */
import type { Migration, SqliteExecutor } from '../migrationRunner';
import { V1_INITIAL_SCHEMA_STATEMENTS } from './v1_initial_schema';
import { V2_CONTRACTION_EVENTS_STATEMENTS } from './v2_contraction_events';

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    description: 'initial schema — 25 tables (11 record + 11 sync-outbox + watermark + 2 direct-REST/consent outbox) + 4 immutable-row triggers',
    up: (db: SqliteExecutor) => {
      for (const statement of V1_INITIAL_SCHEMA_STATEMENTS) {
        db.exec(statement);
      }
    },
  },
  {
    version: 2,
    description: 'contraction_events (ท้องแข็ง logging) — TASK #135 (#123 Phase 3b), converted out of v1 so an already-v1 device picks it up',
    up: (db: SqliteExecutor) => {
      for (const statement of V2_CONTRACTION_EVENTS_STATEMENTS) {
        db.exec(statement);
      }
    },
  },
];
