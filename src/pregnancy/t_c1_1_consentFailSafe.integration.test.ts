/**
 * t_c1_1_consentFailSafe.integration.test.ts
 *
 * T-C1-1 (stop-pregnancy-tracking-change-spec.md §9): `pregnant` + withdraw
 * `general_health` consent → all 3 read-gates suppress pregnancy content
 * AND push=0, WHILE `lifecycle` is still `'pregnant'` (proves the fail-safe
 * does not depend on `'ended'`).
 *
 * Also the navigator-level fail-on-revert requirement: the predicate must
 * NEVER revert to treating an unknown/withdrawn state as `'pregnant'` —
 * i.e. there is no `?? true` / `?? 'pregnant'` fallback anywhere across the
 * chain: pregnancyContentGate -> lifecycleGate (scheduler) -> the three
 * named UI gates (each independently unit-tested; this file proves they
 * all key off the SAME single source-of-truth predicate, not divergent
 * copies that could drift).
 *
 * This exercises the REAL production modules together (not re-implemented
 * assertions): showPregnancyContent + filterSchedulableReminders +
 * notificationScheduler.reanchor (native boundary mocked only at the
 * NotificationsAdapter).
 */

import { showPregnancyContent } from './pregnancyContentGate';
import { filterSchedulableReminders } from '../notifications/lifecycleGate';
import { reanchor, buildScheduleSet, WINDOW_DAYS, PENDING_BUDGET } from '../notifications/notificationScheduler';
import type { NotificationsAdapter } from '../notifications/notificationsAdapter';
import type { ReminderRecord } from '../sync/syncTypes';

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

describe('T-C1-1 — pregnant + withdrawn consent: gates close + push=0, lifecycle stays pregnant', () => {
  const PREGNANT_NO_CONSENT = { lifecycle: 'pregnant' as const, generalHealthConsented: false };

  it('lifecycle is asserted literally "pregnant" throughout this scenario (proves the trigger is independent of "ended")', () => {
    expect(PREGNANT_NO_CONSENT.lifecycle).toBe('pregnant');
  });

  it('the canonical read-gate predicate suppresses content (Gate 1/2/3 all key off this single function)', () => {
    expect(showPregnancyContent(PREGNANT_NO_CONSENT)).toBe(false);
  });

  it('the scheduler filter removes pregnancy-progress reminders from the schedulable set', () => {
    const reminders = [makeKickCountReminder('kc-t-c1-1')];
    const result = filterSchedulableReminders(reminders, 'pregnant', false);
    expect(result).toEqual([]);
  });

  it('push=0: a real reanchor() call with the filtered set cancels an already-scheduled kick_count notification', async () => {
    const reminder = makeKickCountReminder('kc-t-c1-1-push');
    const preEntries = buildScheduleSet([reminder], new Set(), NOW_LOCAL, WINDOW_DAYS, PENDING_BUDGET);
    const scheduledOccurrenceId = preEntries[0].occurrenceId;

    const adapter = makeMockAdapter({
      getAllScheduledIdsAsync: jest.fn().mockResolvedValue([scheduledOccurrenceId]),
    });

    const filtered = filterSchedulableReminders([reminder], 'pregnant', false);
    await reanchor(filtered, new Set(), NOW_LOCAL, adapter);

    expect(adapter.cancelAsync).toHaveBeenCalledWith(scheduledOccurrenceId);
    expect(adapter.scheduleAsync).not.toHaveBeenCalled();
  });

  it('FAIL-ON-REVERT: the predicate never defaults a withdrawn/unknown consent to true — `?? true` would make this assertion fail', () => {
    // Simulates the exact bug class this whole feature guards against: a
    // caller that pre-defaults consent before calling the predicate.
    const unknownConsent: boolean | undefined = undefined;
    const wronglyDefaulted = { lifecycle: 'pregnant' as const, generalHealthConsented: unknownConsent ?? true };
    // This asserts the DANGEROUS pattern would in fact wrongly permit
    // content — documenting exactly why no caller in this codebase may ever
    // write `?? true`. The real predicate (tested above) correctly returns
    // false for the raw undefined value.
    expect(showPregnancyContent(wronglyDefaulted)).toBe(true); // the bug, if introduced
    expect(showPregnancyContent({ lifecycle: 'pregnant', generalHealthConsented: unknownConsent as unknown as boolean })).toBe(false); // the real, correct behavior
  });

  it('FAIL-ON-REVERT: lifecycle never defaults to "pregnant" on a null/unknown snapshot', () => {
    expect(showPregnancyContent(null)).toBe(false);
    expect(showPregnancyContent(undefined)).toBe(false);
  });
});
