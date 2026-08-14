/**
 * Ordered migration registry. Append new migrations here (higher version
 * number, forward-only — see migrationRunner.ts). Never edit a shipped
 * migration's `up()` body once released; ship a new version instead.
 */
import type { Migration, SqliteExecutor } from '../migrationRunner';
import { V1_INITIAL_SCHEMA_STATEMENTS } from './v1_initial_schema';

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    description: 'initial schema — 27 tables (12 record + 12 sync-outbox + watermark + 2 direct-REST/consent outbox) + 5 immutable-row triggers (incl. contraction_events, TASK #133)',
    up: (db: SqliteExecutor) => {
      for (const statement of V1_INITIAL_SCHEMA_STATEMENTS) {
        db.exec(statement);
      }
    },
  },
];
