/**
 * stopTrackingPushCancellation.test.ts — real proof that
 * runStopTrackingCancellationPass actually cancels a pending OS
 * notification when injected with the REAL notificationScheduler.reanchor()
 * (mocked only at the NotificationsAdapter boundary) — AC-STOP-10 /
 * AC-STOP-INV-PUSH.
 */

import { runStopTrackingCancellationPass } from './stopTrackingPushCancellation';
import { reanchor as reanchorImpl, buildScheduleSet, WINDOW_DAYS, PENDING_BUDGET } from '../notifications/notificationScheduler';
import type { NotificationsAdapter } from '../notifications/notificationsAdapter';
import type { ReminderRecord } from '../sync/syncTypes';

/** Mirrors src/notifications/index.ts's reanchor() signature (occurrences, not excludedIds directly). */
function makeRealReanchor(adapter: NotificationsAdapter) {
  return async (reminders: ReminderRecord[]): Promise<void> => {
    // Test fixtures never pass occurrences (excludedIds is always empty here).
    await reanchorImpl(reminders, new Set(), NOW_LOCAL, adapter);
  };
}

function makeMockAdapter(overrides: Partial<NotificationsAdapter> = {}): jest.Mocked<NotificationsAdapter> {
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

const NOW_LOCAL = new Date(2026, 6, 4, 12, 0, 0, 0);

describe('runStopTrackingCancellationPass — real push cancellation at the stop-action site', () => {
  it('cancels a pending kick_count OS notification the moment lifecycle becomes ended', async () => {
    const reminder = makeKickCountReminder('kc-nav-1');
    const preEntries = buildScheduleSet([reminder], new Set(), NOW_LOCAL, WINDOW_DAYS, PENDING_BUDGET);
    const scheduledOccurrenceId = preEntries[0].occurrenceId;

    const adapter = makeMockAdapter({
      getAllScheduledIdsAsync: jest.fn().mockResolvedValue([scheduledOccurrenceId]),
    });

    await runStopTrackingCancellationPass({
      getActiveReminders: () => [reminder],
      getOccurrencesForReminder: () => [],
      lifecycle: 'ended',
      generalHealthConsented: true,
      reanchor: makeRealReanchor(adapter),
    });

    expect(adapter.cancelAsync).toHaveBeenCalledWith(scheduledOccurrenceId);
  });

  it('cancels the push on consent-withdrawal alone, lifecycle staying pregnant (C-1.1 GAP-A)', async () => {
    const reminder = makeKickCountReminder('kc-nav-2');
    const preEntries = buildScheduleSet([reminder], new Set(), NOW_LOCAL, WINDOW_DAYS, PENDING_BUDGET);
    const scheduledOccurrenceId = preEntries[0].occurrenceId;

    const adapter = makeMockAdapter({
      getAllScheduledIdsAsync: jest.fn().mockResolvedValue([scheduledOccurrenceId]),
    });

    await runStopTrackingCancellationPass({
      getActiveReminders: () => [reminder],
      getOccurrencesForReminder: () => [],
      lifecycle: 'pregnant',
      generalHealthConsented: false,
      reanchor: makeRealReanchor(adapter),
    });

    expect(adapter.cancelAsync).toHaveBeenCalledWith(scheduledOccurrenceId);
  });
});
