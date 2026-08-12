/**
 * lifecycleGate.pushCancellation.test.ts
 *
 * REAL end-to-end proof (not a comment, not a tautological re-implementation
 * of the predicate under test) that piping filterSchedulableReminders'
 * output into the REAL notificationScheduler.reanchor() actually cancels a
 * pending OS notification for a pregnancy-progress (kick_count) reminder
 * when the C-1.1 gate suppresses it — AC-STOP-10 / AC-STOP-INV-PUSH /
 * AC-STOP-10c.
 *
 * Exercises the REAL reanchor()/buildScheduleSet() from
 * notificationScheduler.ts (native-free core) against a mock
 * NotificationsAdapter boundary — the only mocked boundary is the OS call,
 * per the mock-boundaries-only testing rule.
 */

import { reanchor, buildScheduleSet, WINDOW_DAYS, PENDING_BUDGET } from './notificationScheduler';
import { filterSchedulableReminders } from './lifecycleGate';
import type { NotificationsAdapter } from './notificationsAdapter';
import type { ReminderRecord } from '../sync/syncTypes';

function makeMockAdapter(
  overrides: Partial<NotificationsAdapter> = {},
): jest.Mocked<NotificationsAdapter> {
  return {
    requestPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
    scheduleAsync: jest.fn().mockResolvedValue(undefined),
    cancelAsync: jest.fn().mockResolvedValue(undefined),
    getAllScheduledIdsAsync: jest.fn().mockResolvedValue([]),
    ...overrides,
  } as jest.Mocked<NotificationsAdapter>;
}

function makeKickCountReminder(id: string): ReminderRecord {
  return {
    id,
    type: 'kick_count',
    displayTitle: 'นับลูกดิ้น',
    active: true,
    version: 1,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
    deletedAt: null,
    startAt: '2026-07-01T09:00',
    recurrenceRule: { freq: 'daily', timesOfDay: ['09:00'] },
  } as ReminderRecord;
}

function makeMedicationReminder(id: string): ReminderRecord {
  return {
    id,
    type: 'medication',
    displayTitle: 'ยา',
    active: true,
    version: 1,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
    deletedAt: null,
    startAt: '2026-07-01T08:00',
    recurrenceRule: { freq: 'daily', timesOfDay: ['08:00'] },
  } as ReminderRecord;
}

const NOW_LOCAL = new Date(2026, 6, 4, 12, 0, 0, 0);

describe('C-1.1 / AC-STOP-10 / AC-STOP-INV-PUSH — real push cancellation on stop/consent-missing', () => {
  it('lifecycle=ended: a previously-scheduled kick_count OS notification is CANCELLED on the next reanchor pass', async () => {
    const reminder = makeKickCountReminder('kc-real-1');

    // 1. Compute what WOULD be scheduled while still pregnant, to obtain the
    //    real deterministic occurrence id the OS currently holds.
    const preStopEntries = buildScheduleSet([reminder], new Set(), NOW_LOCAL, WINDOW_DAYS, PENDING_BUDGET);
    expect(preStopEntries.length).toBeGreaterThan(0);
    const scheduledOccurrenceId = preStopEntries[0].occurrenceId;

    // 2. Simulate the OS currently holding that pending notification.
    const adapter = makeMockAdapter({
      getAllScheduledIdsAsync: jest.fn().mockResolvedValue([scheduledOccurrenceId]),
    });

    // 3. Apply the REAL C-1.1 gate — lifecycle is now 'ended' post-stop.
    const filtered = filterSchedulableReminders([reminder], 'ended', true);
    expect(filtered).toEqual([]); // proves the reminder itself is filtered out

    // 4. Run the REAL reanchor() with the filtered (now-empty) reminder list —
    //    this is exactly what the stop-tracking cancellation pass must do.
    await reanchor(filtered, new Set(), NOW_LOCAL, adapter);

    // 5. PROOF: the OS was actually told to cancel the stale pregnancy-progress
    //    notification — push=0, not merely "not re-scheduled".
    expect(adapter.cancelAsync).toHaveBeenCalledWith(scheduledOccurrenceId);
    // And nothing new was scheduled for it.
    expect(adapter.scheduleAsync).not.toHaveBeenCalled();
  });

  it('pregnant but general_health consent withdrawn (C-1.1 GAP-A): kick_count notification is cancelled WITHOUT lifecycle becoming ended', async () => {
    const reminder = makeKickCountReminder('kc-real-2');
    const preEntries = buildScheduleSet([reminder], new Set(), NOW_LOCAL, WINDOW_DAYS, PENDING_BUDGET);
    const scheduledOccurrenceId = preEntries[0].occurrenceId;

    const adapter = makeMockAdapter({
      getAllScheduledIdsAsync: jest.fn().mockResolvedValue([scheduledOccurrenceId]),
    });

    // lifecycle is STILL 'pregnant' — only consent is missing.
    const filtered = filterSchedulableReminders([reminder], 'pregnant', false);
    expect(filtered).toEqual([]);

    await reanchor(filtered, new Set(), NOW_LOCAL, adapter);

    expect(adapter.cancelAsync).toHaveBeenCalledWith(scheduledOccurrenceId);
    expect(adapter.scheduleAsync).not.toHaveBeenCalled();
  });

  it('mixed reminders: stop cancels the kick_count push but a medication push is preserved (S-KEEP-11 data-not-lost)', async () => {
    const kick = makeKickCountReminder('kc-real-3');
    const med = makeMedicationReminder('med-real-3');

    const preEntries = buildScheduleSet([kick, med], new Set(), NOW_LOCAL, WINDOW_DAYS, PENDING_BUDGET);
    const kickOccId = preEntries.find((e) => e.reminderId === 'kc-real-3')!.occurrenceId;
    const medOccId = preEntries.find((e) => e.reminderId === 'med-real-3')!.occurrenceId;

    const adapter = makeMockAdapter({
      getAllScheduledIdsAsync: jest.fn().mockResolvedValue([kickOccId, medOccId]),
    });

    const filtered = filterSchedulableReminders([kick, med], 'ended', true);
    expect(filtered.map((r) => r.id)).toEqual(['med-real-3']);

    await reanchor(filtered, new Set(), NOW_LOCAL, adapter);

    // Kick-count push cancelled...
    expect(adapter.cancelAsync).toHaveBeenCalledWith(kickOccId);
    // ...but the medication push is NOT cancelled (still in the target set,
    // scheduleAsync re-schedules/replaces it — idempotent).
    const cancelledIds = (adapter.cancelAsync as jest.Mock).mock.calls.map((c) => c[0]);
    expect(cancelledIds).not.toContain(medOccId);
  });

  it('FAIL-ON-REVERT: without the C-1.1 filter (raw reminders passed straight through), the kick_count push would NOT be cancelled — proves the filter is load-bearing', async () => {
    const reminder = makeKickCountReminder('kc-real-4');
    const preEntries = buildScheduleSet([reminder], new Set(), NOW_LOCAL, WINDOW_DAYS, PENDING_BUDGET);
    const scheduledOccurrenceId = preEntries[0].occurrenceId;

    const adapter = makeMockAdapter({
      getAllScheduledIdsAsync: jest.fn().mockResolvedValue([scheduledOccurrenceId]),
    });

    // Simulates the PRE-FIX bug: reanchor called with the raw (unfiltered)
    // reminder list even though lifecycle is 'ended'.
    await reanchor([reminder], new Set(), NOW_LOCAL, adapter);

    // The bug reproduces: the stale push survives reanchor because nothing
    // told the scheduler lifecycle had changed.
    expect(adapter.cancelAsync).not.toHaveBeenCalledWith(scheduledOccurrenceId);
  });
});
