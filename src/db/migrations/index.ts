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
    description: 'initial schema — 25 tables (11 record + 11 sync-outbox + watermark + 2 direct-REST/consent outbox) + 4 immutable-row triggers',
    up: (db: SqliteExecutor) => {
      for (const statement of V1_INITIAL_SCHEMA_STATEMENTS) {
        db.exec(statement);
      }
    },
  },
];
