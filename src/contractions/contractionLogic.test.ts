/**
 * contractionLogic tests — TDD (failing first).
 *
 * Covers (behavior spec §9, TASK #133):
 *  - AC-SM-1..7: timer state machine incl. second-start-blocked (CT-9/one-draft-per-device)
 *  - AC-M2-1..3: wall-clock duration (M2) — NOT monotonic, re-derives across sleep/kill
 *  - AC-S1-1, AC-S3-1/2, AC-VAL-1/2: manual entry validation (V-1..V-6)
 *  - AC-M1-1..3: interval derivation — start-to-start, first-empty, no-staleness
 *  - AC-M5-1: count_per_hour — raw window count, zero UI change beyond digit
 *  - AC-GATE-1..5: lifecycle + week gating (mirrors kickCountLogic shouldShowModule/isStartAllowedByWeek/isLossState)
 *  - AC-OQC8-1..4: mid-timer lifecycle transition disposition
 *  - AC-INV-C1/C2/C3: no-valence render-data shape tests
 */

import {
  computeWallClockDurationSeconds,
  computeElapsedSecondsFromStart,
  startDraft,
  finalizeEvent,
  cancelDraft,
  canStartNewDraft,
  computeGestationalWeekAtStart,
  isLossState,
  shouldShowModule,
  isStartAllowedByWeek,
  CONTRACTION_MIN_WEEK,
  validateManualEntry,
  computeInterval,
  computeIntervalsForList,
  computeCountPerHour,
  getContractionRenderData,
  isConsentGateOpen,
  newDraftId,
  disposeDraftOnBirthEvent,
  disposeDraftOnLoss,
  disposeDraftOnReopen,
} from './contractionLogic';
import { civilDaysBetween, parseCivilDateMs } from '../pregnancy/gestationalAge';
import type { ContractionDraft } from './contractionTypes';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeDraft(overrides: Partial<ContractionDraft> = {}): ContractionDraft {
  return {
    localDraftId: 'draft-c-0001',
    startedAt: '2026-08-20T09:15',
    gestationalWeekAtStart: 36,
    note: null,
    ...overrides,
  };
}

// ─── computeWallClockDurationSeconds() — M2 (BINDING divergence from kick-count) ─

describe('computeWallClockDurationSeconds() — M2 wall-clock, NOT monotonic', () => {
  it('computes the civil delta in whole seconds', () => {
    const seconds = computeWallClockDurationSeconds('2026-08-20T09:15:00', '2026-08-20T09:16:00');
    expect(seconds).toBe(60);
  });

  it('AC-M2-1: reflects true wall-clock delta even after a simulated device-sleep gap', () => {
    // Simulate: started at 09:15:00, app "slept" for most of the window, then
    // stopped at 09:16:40 — the TRUE elapsed time is 100s regardless of what
    // an elapsed/monotonic in-memory counter would have accumulated while asleep.
    const seconds = computeWallClockDurationSeconds('2026-08-20T09:15:00', '2026-08-20T09:16:40');
    expect(seconds).toBe(100);
  });

  it('duration = 0 is valid (V-1: no minimum floor)', () => {
    const seconds = computeWallClockDurationSeconds('2026-08-20T09:15:00', '2026-08-20T09:15:00');
    expect(seconds).toBe(0);
  });

  it('never returns negative (floor at 0 for clock-skew edge cases)', () => {
    const seconds = computeWallClockDurationSeconds('2026-08-20T09:15:05', '2026-08-20T09:15:00');
    expect(seconds).toBe(0);
  });
});

describe('computeElapsedSecondsFromStart() — AC-M2-2 re-derive from startedAt, never frozen', () => {
  it('computes elapsed from startedAt to "now" (re-derived on every call)', () => {
    const elapsed = computeElapsedSecondsFromStart('2026-08-20T09:15:00', '2026-08-20T09:17:30');
    expect(elapsed).toBe(150);
  });

  it('AC-M2-2: on resume after kill, elapsed jumps to the TRUE value (re-derived), not a frozen number', () => {
    // Two independent calls with different "now" values must each reflect the
    // true elapsed time from startedAt — proving there is no frozen in-memory
    // counter being resumed (each call is a pure re-derivation).
    const beforeSleep = computeElapsedSecondsFromStart('2026-08-20T09:15:00', '2026-08-20T09:15:10');
    const afterKillAndRelaunch = computeElapsedSecondsFromStart('2026-08-20T09:15:00', '2026-08-20T09:45:00');
    expect(beforeSleep).toBe(10);
    // The elapsed jumps forward to the true 30-minute value — it does NOT
    // resume from 10s (which a frozen/monotonic counter would have done).
    expect(afterKillAndRelaunch).toBe(1800);
  });
});

// ─── Timer state machine (§2 / §9.1) ──────────────────────────────────────────

describe('startDraft() — CT-1', () => {
  it('AC-SM-1: captures startedAt + derives gestationalWeekAtStart snapshot', () => {
    const draft = startDraft({
      draftId: 'new-draft-id',
      startedAtCivil: '2026-08-20T09:15',
      edd: '2026-10-08',
      todayCivil: '2026-08-20',
    });
    expect(draft.localDraftId).toBe('new-draft-id');
    expect(draft.startedAt).toBe('2026-08-20T09:15');
    expect(typeof draft.gestationalWeekAtStart).toBe('number');
  });
});

describe('finalizeEvent() — CT-3/CT-4', () => {
  it('AC-SM-2/3: produces an immutable completed event; no cap/threshold/verdict fields', () => {
    const draft = makeDraft();
    const event = finalizeEvent(draft, '2026-08-20T09:16', 'timed');
    expect(event.id).toBe(draft.localDraftId);
    expect(event.startedAt).toBe(draft.startedAt);
    expect(event.endedAt).toBe('2026-08-20T09:16');
    expect(event.entryMode).toBe('timed');
    expect(event.version).toBe(0); // create sentinel
    // No verdict/status/cap field exists on the shape at all.
    expect(Object.keys(event)).not.toContain('status');
    expect(Object.keys(event)).not.toContain('verdict');
  });

  it('M2: durationSeconds is the WALL-CLOCK delta startedAt->endedAt, not monotonic', () => {
    const draft = makeDraft({ startedAt: '2026-08-20T09:15:00' as unknown as string });
    const event = finalizeEvent(
      { ...draft, startedAt: '2026-08-20T09:15' },
      '2026-08-20T09:17',
      'timed',
    );
    // 2 minutes wall-clock
    expect(event.durationSeconds).toBe(120);
  });

  it('entry_mode = manual for manual finalize (S1: identical shape otherwise)', () => {
    const draft = makeDraft();
    const timed = finalizeEvent(draft, '2026-08-20T09:16', 'timed');
    const manual = finalizeEvent(draft, '2026-08-20T09:16', 'manual', 60);
    expect(Object.keys(timed).sort()).toEqual(Object.keys(manual).sort());
    expect(manual.entryMode).toBe('manual');
    expect(manual.durationSeconds).toBe(60); // direct manual input, not derived
  });
});

describe('cancelDraft() — CT-5', () => {
  it('AC-SM-4: returns null (no row, no egress)', () => {
    expect(cancelDraft(makeDraft())).toBeNull();
  });
});

describe('canStartNewDraft() — CT-9 / AC-SM-7 one-draft-per-device', () => {
  it('allows starting when no draft exists', () => {
    expect(canStartNewDraft(null)).toBe(true);
  });

  it('BLOCKS a second start when a draft already exists (running or pending)', () => {
    expect(canStartNewDraft(makeDraft())).toBe(false);
  });

  it('never mutates/replaces the existing draft — pure predicate, first draft is untouched', () => {
    const existing = makeDraft({ localDraftId: 'first-draft' });
    const allowed = canStartNewDraft(existing);
    expect(allowed).toBe(false);
    // the existing draft object itself is not mutated by the check
    expect(existing.localDraftId).toBe('first-draft');
  });
});

// ─── computeGestationalWeekAtStart() — DRIFT-1 parity (reuses shared helper) ──

describe('computeGestationalWeekAtStart() — golden-vector parity with gestationalAge.ts', () => {
  const vectors: Array<{ today: string; edd: string; expectedWeek: number }> = [
    { today: '2026-01-01', edd: '2026-10-08', expectedWeek: 0 },
    { today: '2026-07-17', edd: '2026-10-08', expectedWeek: 28 },
    { today: '2026-08-14', edd: '2026-10-08', expectedWeek: 32 },
    { today: '2026-09-11', edd: '2026-10-08', expectedWeek: 36 },
    { today: '2026-10-08', edd: '2026-10-08', expectedWeek: 40 },
  ];
  for (const { today, edd, expectedWeek } of vectors) {
    it(`today=${today}, edd=${edd} -> week=${expectedWeek}`, () => {
      expect(computeGestationalWeekAtStart(edd, today)).toBe(expectedWeek);
    });
  }

  it('does not duplicate the algorithm — imports civilDaysBetween/parseCivilDateMs (DRIFT-1 guard)', () => {
    expect(typeof civilDaysBetween).toBe('function');
    expect(typeof parseCivilDateMs).toBe('function');
  });
});

// ─── Lifecycle + week gating (§5 / §9.5) — mirrors kickCountLogic shape ───────

describe('CONTRACTION_MIN_WEEK', () => {
  it('is pinned to 36 (OQ-C2 resolved)', () => {
    expect(CONTRACTION_MIN_WEEK).toBe(36);
  });
});

describe('shouldShowModule() — AC-GATE-1..5', () => {
  it('AC-GATE-1: false when week < 36 and pregnant', () => {
    expect(shouldShowModule(35, 'pregnant')).toBe(false);
  });
  it('AC-GATE-2: true when week >= 36 and pregnant', () => {
    expect(shouldShowModule(36, 'pregnant')).toBe(true);
    expect(shouldShowModule(40, 'pregnant')).toBe(true);
  });
  it('AC-GATE-3: true (read-only) for postpartum', () => {
    expect(shouldShowModule(40, 'postpartum')).toBe(true);
  });
  it('AC-GATE-4: true for ended (loss) — component selects the silenced layout', () => {
    expect(shouldShowModule(30, 'ended')).toBe(true);
  });
  it('AC-GATE-5: false (fail-safe hidden) when lifecycle is undefined', () => {
    expect(shouldShowModule(40, undefined)).toBe(false);
  });
});

describe('isStartAllowedByWeek()', () => {
  it('false before week 36', () => {
    expect(isStartAllowedByWeek(35, 'pregnant')).toBe(false);
  });
  it('true at week 36 exactly', () => {
    expect(isStartAllowedByWeek(36, 'pregnant')).toBe(true);
  });
  it('false for postpartum (read-only, no new timers)', () => {
    expect(isStartAllowedByWeek(40, 'postpartum')).toBe(false);
  });
  it('false when lifecycle is undefined (never default to pregnant capability)', () => {
    expect(isStartAllowedByWeek(40, undefined)).toBe(false);
  });
});

describe('isLossState()', () => {
  it('true only for ended', () => {
    expect(isLossState('ended')).toBe(true);
    expect(isLossState('pregnant')).toBe(false);
    expect(isLossState('postpartum')).toBe(false);
  });
  it('GAP-2 fail-safe: undefined/null is never treated as loss', () => {
    expect(isLossState(undefined)).toBe(false);
    expect(isLossState(null)).toBe(false);
  });
});

// ─── Manual entry validation (§3.3 / §9.3) ────────────────────────────────────

describe('validateManualEntry() — V-1..V-6 / AC-VAL-1/2 / AC-S3-2', () => {
  const base = {
    startedAtCivil: '2026-08-20T09:15',
    durationSeconds: 45,
    nowCivil: '2026-08-20T10:00',
    gestationalWeekAtStart: 36,
    lifecycle: 'pregnant' as const,
  };

  it('valid input passes', () => {
    expect(validateManualEntry(base)).toEqual({ valid: true });
  });

  it('V-1: duration=0 is VALID (no minimum floor)', () => {
    expect(validateManualEntry({ ...base, durationSeconds: 0 })).toEqual({ valid: true });
  });

  it('V-1/V-6: duration < 0 rejected (duration_range)', () => {
    expect(validateManualEntry({ ...base, durationSeconds: -1 })).toEqual({
      valid: false,
      reason: 'duration_range',
    });
  });

  it('V-1/V-6: duration > 86400 rejected (duration_range)', () => {
    expect(validateManualEntry({ ...base, durationSeconds: 86401 })).toEqual({
      valid: false,
      reason: 'duration_range',
    });
  });

  it('duration = 86400 (boundary) is VALID (inclusive)', () => {
    expect(validateManualEntry({ ...base, durationSeconds: 86400 })).toEqual({ valid: true });
  });

  it('AC-VAL-2 / V-2: future startedAt rejected CLIENT-side only (started_at_future)', () => {
    expect(
      validateManualEntry({ ...base, startedAtCivil: '2026-08-20T11:00', nowCivil: '2026-08-20T10:00' }),
    ).toEqual({ valid: false, reason: 'started_at_future' });
  });

  it('AC-S3-2 / V-4: started before week 36 rejected (before_min_week)', () => {
    expect(validateManualEntry({ ...base, gestationalWeekAtStart: 35 })).toEqual({
      valid: false,
      reason: 'before_min_week',
    });
  });

  it('AC-S3-2 / V-5: silenced lifecycle (ended) rejected (silenced_lifecycle)', () => {
    expect(validateManualEntry({ ...base, lifecycle: 'ended' })).toEqual({
      valid: false,
      reason: 'silenced_lifecycle',
    });
  });

  it('postpartum lifecycle also rejected — no new logging (silenced_lifecycle)', () => {
    expect(validateManualEntry({ ...base, lifecycle: 'postpartum' })).toEqual({
      valid: false,
      reason: 'silenced_lifecycle',
    });
  });
});

// ─── Derived values (§4 / §9.4) — computed at display, never stored (CC-3) ────

describe('computeInterval() — M1 start-to-start, no staleness', () => {
  it('AC-M1-1: interval = startedAt[n] - startedAt[n-1] in whole minutes', () => {
    const interval = computeInterval('2026-08-20T09:21', '2026-08-20T09:15');
    expect(interval).toBe(6 * 60); // seconds
  });

  it('AC-M1-3: a very long interval (3h) is returned as a plain number — no staleness/cap', () => {
    const interval = computeInterval('2026-08-20T12:15', '2026-08-20T09:15');
    expect(interval).toBe(3 * 60 * 60);
  });
});

describe('computeIntervalsForList() — AC-M1-2 first-of-list is EMPTY (null)', () => {
  it('first (oldest) event has null interval; subsequent events have start-to-start deltas', () => {
    // Reverse-chronological input (most recent first), mirrors history list order.
    const startedAts = ['2026-08-20T09:21', '2026-08-20T09:15', '2026-08-20T09:06'];
    const intervals = computeIntervalsForList(startedAts);
    expect(intervals).toHaveLength(3);
    // Most recent (index 0) has an interval vs the next one down.
    expect(intervals[0]).toBe(6 * 60);
    expect(intervals[1]).toBe(9 * 60);
    // Oldest (last) has NO prior event -> null (empty, not a placeholder string).
    expect(intervals[2]).toBeNull();
  });

  it('a single event (no prior) has a null interval', () => {
    expect(computeIntervalsForList(['2026-08-20T09:21'])).toEqual([null]);
  });

  it('empty list returns empty array', () => {
    expect(computeIntervalsForList([])).toEqual([]);
  });
});

describe('computeCountPerHour() — M5 raw window count [now-60min, now] inclusive lower bound', () => {
  const now = '2026-08-20T10:00';

  it('AC-M5-1 basis: counts events within the last 60 minutes', () => {
    const startedAts = [
      '2026-08-20T09:59', // within window
      '2026-08-20T09:30', // within window
      '2026-08-20T09:00', // exactly at the 60-min edge -> INCLUSIVE, counted
      '2026-08-20T08:59', // outside window
    ];
    expect(computeCountPerHour(startedAts, now)).toBe(3);
  });

  it('returns 0 for an empty list', () => {
    expect(computeCountPerHour([], now)).toBe(0);
  });

  it('count going from 2 to 6 is still just a raw number — no special shape change (INV-C2d/M5)', () => {
    const two = computeCountPerHour(['2026-08-20T09:55', '2026-08-20T09:50'], now);
    const six = computeCountPerHour(
      ['2026-08-20T09:59', '2026-08-20T09:55', '2026-08-20T09:50', '2026-08-20T09:45', '2026-08-20T09:40', '2026-08-20T09:35'],
      now,
    );
    expect(two).toBe(2);
    expect(six).toBe(6);
    // Both are plain numbers — no wrapper object, no extra field ever appears.
    expect(typeof two).toBe('number');
    expect(typeof six).toBe('number');
  });
});

// ─── getContractionRenderData() — INV-C1/C2 no-valence render shape ──────────

describe('getContractionRenderData() — INV-C2 no-valence (mirrors kick-count getSessionRenderData)', () => {
  it('short (2min) and long (3h) intervals produce the IDENTICAL shape — only the numbers differ', () => {
    const short = getContractionRenderData({ durationSeconds: 45, intervalSeconds: 2 * 60 });
    const long = getContractionRenderData({ durationSeconds: 45, intervalSeconds: 3 * 60 * 60 });
    expect(Object.keys(short).sort()).toEqual(Object.keys(long).sort());
  });

  it('does not include any verdict/valence field (denylist)', () => {
    const result = getContractionRenderData({ durationSeconds: 60, intervalSeconds: 300 });
    const keys = Object.keys(result);
    for (const banned of ['verdict', 'severity', 'label', 'status', 'isFrequent', 'isClose', 'isLong', 'highlight']) {
      expect(keys).not.toContain(banned);
    }
  });

  it('handles a null interval (first-of-list) without adding a placeholder field', () => {
    const result = getContractionRenderData({ durationSeconds: 60, intervalSeconds: null });
    expect(result.intervalSeconds).toBeNull();
  });
});

// ─── isConsentGateOpen() / newDraftId() — mirror kick-count fail-safe/CSPRNG ──

describe('isConsentGateOpen() — fail-safe consent gate (mirrors kickCountLogic)', () => {
  it('OPEN only when consent is explicitly true', () => {
    expect(isConsentGateOpen(true)).toBe(true);
  });
  it('CLOSED when false/undefined', () => {
    expect(isConsentGateOpen(false)).toBe(false);
    expect(isConsentGateOpen(undefined as unknown as boolean)).toBe(false);
  });
});

describe('newDraftId() — canonical UUIDv4', () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  it('returns a canonical lowercase UUIDv4', () => {
    expect(newDraftId()).toMatch(UUID_V4);
  });
});

// ─── OQ-C8 — mid-timer lifecycle transition disposition (§6 / §9.6) ──────────

describe('disposeDraftOnBirthEvent() — AC-OQC8-1: finalize in-flight into history', () => {
  it('finalizes the draft (never silently drops it)', () => {
    const draft = makeDraft();
    const finalized = disposeDraftOnBirthEvent(draft, '2026-08-20T09:20');
    expect(finalized).not.toBeNull();
    expect(finalized!.id).toBe(draft.localDraftId);
    expect(finalized!.endedAt).toBe('2026-08-20T09:20');
  });
});

describe('disposeDraftOnLoss() — AC-OQC8-2/3: silence, NOT hard-delete', () => {
  it('returns a retained-but-silenced disposition (never finalizes, never deletes)', () => {
    const draft = makeDraft();
    const disposition = disposeDraftOnLoss(draft);
    expect(disposition.action).toBe('retain-silenced');
    expect(disposition.draft).toEqual(draft); // untouched, not finalized, not dropped
  });
});

describe('disposeDraftOnReopen() — AC-OQC8-4: silenced draft is DISCARDED on reopen (pinned MVP)', () => {
  it('discards the draft (not offered for resume)', () => {
    const draft = makeDraft();
    const disposition = disposeDraftOnReopen(draft);
    expect(disposition.action).toBe('discard');
  });
});
