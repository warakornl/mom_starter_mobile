/**
 * expensesSqliteRepo.test.ts — proves the expenses / sync_outbox_expenses
 * persistence round-trips through REAL SQLite, including the BLOB
 * note_cipher round-trip (raw bytes, not base64/text-coerced — mirrors the
 * adapter smoke conditions gate).
 */
import { createInMemorySqliteExecutor } from '../db/nodeSqliteTestDriver';
import { runMigrations } from '../db/migrationRunner';
import { MIGRATIONS } from '../db/migrations';
import {
  upsertExpenseRow,
  loadAllExpenses,
  enqueueExpenseOutbox,
  loadExpenseOutbox,
  clearExpenseOutbox,
} from './expensesSqliteRepo';
import type { ExpenseRecord } from './syncTypes';
import { encodeFieldToBase64, decodeFieldFromBase64 } from '../capture/captureScreenLogic';

function makeDb() {
  const db = createInMemorySqliteExecutor();
  runMigrations(db, MIGRATIONS);
  return db;
}

const EXPENSE: ExpenseRecord = {
  id: 'exp-1',
  clientId: 'client-1',
  amount: 15000,
  category: 'baby-supplies',
  incurredOn: '2026-08-13',
  version: 0,
  createdAt: '',
  updatedAt: '',
};

describe('expensesSqliteRepo — record persistence', () => {
  it('upsertExpenseRow then loadAllExpenses round-trips the record', () => {
    const db = makeDb();
    try {
      upsertExpenseRow(db, EXPENSE, true);
      const all = loadAllExpenses(db);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({
        id: 'exp-1',
        clientId: 'client-1',
        amount: 15000,
        category: 'baby-supplies',
        incurredOn: '2026-08-13',
      });
    } finally {
      db.close();
    }
  });

  it('a second upsert with the same id UPDATES the existing row (does not duplicate)', () => {
    const db = makeDb();
    try {
      upsertExpenseRow(db, EXPENSE, true);
      upsertExpenseRow(db, { ...EXPENSE, amount: 20000, version: 1 }, false);
      const all = loadAllExpenses(db);
      expect(all).toHaveLength(1);
      expect(all[0].amount).toBe(20000);
      expect(all[0].version).toBe(1);
    } finally {
      db.close();
    }
  });

  it('BLOB round-trip: note (base64-passthrough-cipher-stub) survives as the SAME base64 string after decode->BLOB->encode', () => {
    const db = makeDb();
    try {
      const plaintextNote = 'ค่านมผง'; // Thai text
      const base64Stub = Buffer.from(plaintextNote, 'utf8').toString('base64');
      upsertExpenseRow(db, { ...EXPENSE, note: base64Stub }, true);

      const all = loadAllExpenses(db);
      expect(all[0].note).toBe(base64Stub);

      // Also assert the underlying column is genuinely a BLOB (bytes), not TEXT.
      const raw = db.queryAll<{ note_cipher: Uint8Array }>(
        `SELECT note_cipher FROM expenses WHERE id = 'exp-1'`,
      );
      expect(typeof raw[0].note_cipher).not.toBe('string');
      const decodedPlaintext = Buffer.from(raw[0].note_cipher as unknown as Uint8Array).toString('utf8');
      expect(decodedPlaintext).toBe(plaintextNote);
    } finally {
      db.close();
    }
  });

  it('handles a note containing a single quote (SQL-injection-shaped input) safely via clientId/category text fields', () => {
    const db = makeDb();
    try {
      upsertExpenseRow(db, { ...EXPENSE, clientId: "client's-id" }, true);
      const all = loadAllExpenses(db);
      expect(all[0].clientId).toBe("client's-id");
    } finally {
      db.close();
    }
  });

  it('persists a tombstone (deletedAt set) and it is still readable (soft-delete, not gone)', () => {
    const db = makeDb();
    try {
      upsertExpenseRow(db, { ...EXPENSE, deletedAt: '2026-08-13T09:00:00.000Z', version: 2 }, false);
      const all = loadAllExpenses(db);
      expect(all[0].deletedAt).toBe('2026-08-13T09:00:00.000Z');
    } finally {
      db.close();
    }
  });
});

describe('expensesSqliteRepo — F-3: numeric SQL interpolation is hardened (sqlNum throws on non-finite)', () => {
  it('upsertExpenseRow THROWS (does not silently write raw SQL) when amount is NaN', () => {
    const db = makeDb();
    try {
      const badAmount = Number('not-a-number'); // NaN — TS types vanish at runtime
      expect(() => upsertExpenseRow(db, { ...EXPENSE, amount: badAmount }, true)).toThrow(
        /non-finite/,
      );
    } finally {
      db.close();
    }
  });

  it('upsertExpenseRow THROWS when version is Infinity', () => {
    const db = makeDb();
    try {
      expect(() => upsertExpenseRow(db, { ...EXPENSE, version: Infinity }, true)).toThrow(/non-finite/);
    } finally {
      db.close();
    }
  });

  it('a well-formed finite amount/version still round-trips normally (no false-positive throw)', () => {
    const db = makeDb();
    try {
      expect(() => upsertExpenseRow(db, { ...EXPENSE, amount: 12345, version: 2 }, true)).not.toThrow();
      const all = loadAllExpenses(db);
      expect(all[0].amount).toBe(12345);
      expect(all[0].version).toBe(2);
    } finally {
      db.close();
    }
  });
});

describe('expensesSqliteRepo — Hermes-safe byte codec (BLOCKER-A: no raw Buffer)', () => {
  // Hermes/React Native has NO global Buffer (Node-only global). Jest's node
  // testEnvironment provides Buffer, so a raw `Buffer.from(...)` call passes
  // in CI but throws `ReferenceError: Buffer is not defined` on a real
  // device. Temporarily deleting global.Buffer proves the fallback path
  // (atob/btoa/TextDecoder — see captureScreenLogic.ts's guarded pattern)
  // actually works, not just that Buffer happens to be present in Jest.
  //
  // FAIL-ON-REVERT: if upsertExpenseRow/loadAllExpenses go back to calling
  // Buffer directly (unguarded), this suite throws ReferenceError and fails.
  let realBuffer: typeof Buffer;

  beforeEach(() => {
    realBuffer = global.Buffer;
    // @ts-expect-error — intentionally simulating the Hermes environment (no Buffer global)
    delete global.Buffer;
  });

  afterEach(() => {
    global.Buffer = realBuffer;
  });

  it('upsertExpenseRow + loadAllExpenses round-trip a Thai-text note WITHOUT global.Buffer (real device path)', () => {
    const db = makeDb();
    try {
      const plaintextNote = 'ค่านมผง'; // Thai text — multi-byte UTF-8
      const base64Stub = realBuffer.from(plaintextNote, 'utf8').toString('base64');

      expect(() => upsertExpenseRow(db, { ...EXPENSE, note: base64Stub }, true)).not.toThrow();

      let all: ExpenseRecord[] = [];
      expect(() => {
        all = loadAllExpenses(db);
      }).not.toThrow();

      expect(all[0].note).toBe(base64Stub);
    } finally {
      db.close();
    }
  });

  it('upsertExpenseRow + loadAllExpenses round-trip an ASCII note WITHOUT global.Buffer', () => {
    const db = makeDb();
    try {
      const base64Stub = 'aGVsbG8='; // "hello"
      upsertExpenseRow(db, { ...EXPENSE, note: base64Stub }, true);
      const all = loadAllExpenses(db);
      expect(all[0].note).toBe(base64Stub);
    } finally {
      db.close();
    }
  });
});

describe('expensesSqliteRepo — CRASH BUG: producer must encode the note before it reaches upsertExpenseRow', () => {
  // ExpensesScreen.handleSave used to store `form.note.trim() || null` — RAW
  // PLAINTEXT — while upsertExpenseRow's note_cipher column always expects a
  // base64 string (it calls base64ToBytes/atob() on whatever `item.note` is).
  // Any plaintext note (Thai text, spaces, wrong length) throws
  // "Not a valid base64 encoded string length" out of Hermes atob(), and
  // because this same path runs on cold-start outbox replay
  // (hydrateExpensesFromSqlite -> store.upsertExpense -> upsertExpenseRow),
  // a single bad record boot-loops the whole app.
  //
  // The fix is at the PRODUCER (ExpensesScreen must call encodeFieldToBase64
  // before the note enters the store) — this test proves the contract: only
  // a base64-encoded note may reach upsertExpenseRow without throwing, and it
  // must round-trip back to the original plaintext via decodeFieldFromBase64.

  it('a Thai-text note run through the REAL encodeFieldToBase64 (the producer-side fix) does NOT throw and round-trips to readable text', () => {
    const db = makeDb();
    try {
      const plaintext = 'ค่าฝากครรภ์';
      const encoded = encodeFieldToBase64(plaintext);

      expect(() => upsertExpenseRow(db, { ...EXPENSE, note: encoded }, true)).not.toThrow();

      const all = loadAllExpenses(db);
      expect(decodeFieldFromBase64(all[0].note)).toBe(plaintext);
    } finally {
      db.close();
    }
  });

  it('a short ASCII note ("hi") run through encodeFieldToBase64 does NOT throw and round-trips', () => {
    const db = makeDb();
    try {
      const plaintext = 'hi';
      const encoded = encodeFieldToBase64(plaintext);

      expect(() => upsertExpenseRow(db, { ...EXPENSE, note: encoded }, true)).not.toThrow();

      const all = loadAllExpenses(db);
      expect(decodeFieldFromBase64(all[0].note)).toBe(plaintext);
    } finally {
      db.close();
    }
  });

  // ─── Real-device (Hermes atob) crash reproduction ───────────────────────
  //
  // Node's `Buffer.from(x, 'base64')` is LENIENT — it silently decodes
  // invalid-length/invalid-alphabet input into garbage bytes instead of
  // throwing (verified: Buffer.from('hi','base64') / Buffer.from(raw Thai
  // text,'base64') both succeed in Node). This is the SAME Buffer-vs-Hermes
  // divergence this file's own header comment (BLOCKER-A, line ~40) already
  // warns about. Jest's node testEnvironment provides Buffer, masking the
  // crash that Hermes's atob() throws on real devices ("Not a valid base64
  // encoded string length"). These two tests delete global.Buffer (mirrors
  // the "Hermes-safe byte codec" suite above) to force the real atob() path
  // and reproduce the actual on-device crash.
  describe('on the real device (Hermes atob) path — global.Buffer deleted', () => {
    let realBuffer: typeof Buffer;

    beforeEach(() => {
      realBuffer = global.Buffer;
      // @ts-expect-error — intentionally simulating the Hermes environment (no Buffer global)
      delete global.Buffer;
    });

    afterEach(() => {
      global.Buffer = realBuffer;
    });

    it('REGRESSION (documents the bug this fix closes): raw, un-encoded Thai plaintext reaching upsertExpenseRow THROWS on the Hermes atob() path — proves why the producer MUST encode first', () => {
      const db = makeDb();
      try {
        // This is exactly what the OLD ExpensesScreen.handleSave produced:
        // `form.note.trim() || null` — no encoding step.
        const rawPlaintextNote = 'ค่าฝากครรภ์';
        expect(() => upsertExpenseRow(db, { ...EXPENSE, note: rawPlaintextNote }, true)).toThrow();
      } finally {
        db.close();
      }
    });

    it('REGRESSION: plain ASCII plaintext containing a space ("hi mom") throws on the atob() path when not encoded first (a space is not in the base64 alphabet)', () => {
      const db = makeDb();
      try {
        expect(() => upsertExpenseRow(db, { ...EXPENSE, note: 'hi mom' }, true)).toThrow();
      } finally {
        db.close();
      }
    });
  });
});

describe('expensesSqliteRepo — Part (b) defense-in-depth: loadAllExpenses quarantines a row that throws during mapping', () => {
  // rowToRecord() cannot throw for any input possible through the CURRENT
  // codec (bytesToBase64 has no fallible decode step — btoa succeeds on any
  // byte sequence). But a future change (e.g. real AES-GCM decryption, which
  // CAN throw on a corrupt/legacy row) must never be allowed to abort
  // reading the rest of the table on cold-start hydrate. This test proves
  // the per-row try/catch mechanism itself, using an injected executor whose
  // queryAll() returns one row shaped to blow up the mapper (non-array
  // note_cipher breaks bytesToBase64/Array.from) alongside two good rows —
  // it is the direct regression test for the quarantine wrapper, independent
  // of whether today's codec happens to be throw-proof.
  it('a row that throws while mapping is skipped (logged, not thrown); the other rows still load in order', () => {
    const db = makeDb();
    try {
      upsertExpenseRow(db, { ...EXPENSE, id: 'exp-a', note: encodeFieldToBase64('หนึ่ง') }, true);
      upsertExpenseRow(db, { ...EXPENSE, id: 'exp-b', note: encodeFieldToBase64('สอง') }, true);

      const realQueryAll = db.queryAll.bind(db);
      const poisonedDb: typeof db = {
        ...db,
        queryAll: ((sql: string) => {
          const rows = realQueryAll(sql) as Array<Record<string, unknown>>;
          if (sql.includes('FROM expenses')) {
            // Inject one row whose note_cipher is a shape bytesToBase64 cannot
            // handle (a plain object has no .length / is not byte-iterable),
            // simulating a future fallible decode throwing mid-mapping.
            return [...rows, { ...rows[0], id: 'exp-poison', note_cipher: { poisoned: true } }];
          }
          return rows;
        }) as typeof db.queryAll,
      };

      let all: ReturnType<typeof loadAllExpenses> = [];
      expect(() => {
        all = loadAllExpenses(poisonedDb);
      }).not.toThrow();

      expect(all.map((r) => r.id).sort()).toEqual(['exp-a', 'exp-b']);
      expect(all.find((r) => r.id === 'exp-poison')).toBeUndefined();
    } finally {
      db.close();
    }
  });
});

describe('expensesSqliteRepo — outbox persistence (survives app close)', () => {
  it('enqueueExpenseOutbox then loadExpenseOutbox returns rows in FIFO (seq) order', () => {
    const db = makeDb();
    try {
      enqueueExpenseOutbox(db, 'exp-1', 'create', null);
      enqueueExpenseOutbox(db, 'exp-1', 'update', 0);
      const pending = loadExpenseOutbox(db);
      expect(pending.map((p) => p.op)).toEqual(['create', 'update']);
    } finally {
      db.close();
    }
  });

  it('clearExpenseOutbox empties the queue (drainQueue() semantics)', () => {
    const db = makeDb();
    try {
      enqueueExpenseOutbox(db, 'exp-1', 'create', null);
      clearExpenseOutbox(db);
      expect(loadExpenseOutbox(db)).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
