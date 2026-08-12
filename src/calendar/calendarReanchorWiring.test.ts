/**
 * calendarReanchorWiring.test.ts — TDD for the extracted, directly-testable
 * reanchor-args builder used by CalendarScreen.reanchorNotifications.
 *
 * Proves the REAL production wiring (not a re-implementation) applies the
 * C-1.1 lifecycle/consent gate BEFORE building the reminder+occurrence args
 * passed to reanchor() — this is the fix for the confirmed push-after-stop
 * bug (AC-STOP-10 / AC-STOP-INV-PUSH): CalendarScreen.reanchorNotifications
 * previously called reanchor() with the raw, unfiltered active-reminder list.
 */

import { buildReanchorArgs } from './calendarReanchorWiring';
import type { ReminderRecord, ReminderOccurrenceRecord } from '../sync/syncTypes';

function kickReminder(id: string): ReminderRecord {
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

function medReminder(id: string): ReminderRecord {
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

function occ(reminderId: string, id: string): ReminderOccurrenceRecord {
  return {
    id,
    reminderId,
    scheduledLocalTime: '2026-07-05T09:00',
    status: 'due',
  } as ReminderOccurrenceRecord;
}

describe('buildReanchorArgs (C-1.1 push-cancellation wiring)', () => {
  it('drops a kick_count reminder AND its occurrences when lifecycle=ended', () => {
    const kick = kickReminder('kc1');
    const med = medReminder('med1');
    const result = buildReanchorArgs({
      getActiveReminders: () => [kick, med],
      getOccurrencesForReminder: (id) => (id === 'kc1' ? [occ('kc1', 'o1')] : [occ('med1', 'o2')]),
      lifecycle: 'ended',
      generalHealthConsented: true,
    });
    expect(result.reminders.map((r) => r.id)).toEqual(['med1']);
    expect(result.occurrences.map((o) => o.id)).toEqual(['o2']);
  });

  it('drops a kick_count reminder when pregnant but consent withdrawn (C-1.1 GAP-A, lifecycle stays pregnant)', () => {
    const kick = kickReminder('kc2');
    const result = buildReanchorArgs({
      getActiveReminders: () => [kick],
      getOccurrencesForReminder: () => [occ('kc2', 'o3')],
      lifecycle: 'pregnant',
      generalHealthConsented: false,
    });
    expect(result.reminders).toEqual([]);
    expect(result.occurrences).toEqual([]);
  });

  it('keeps the kick_count reminder when pregnant and consent granted (no regression)', () => {
    const kick = kickReminder('kc3');
    const result = buildReanchorArgs({
      getActiveReminders: () => [kick],
      getOccurrencesForReminder: () => [occ('kc3', 'o4')],
      lifecycle: 'pregnant',
      generalHealthConsented: true,
    });
    expect(result.reminders.map((r) => r.id)).toEqual(['kc3']);
    expect(result.occurrences.map((o) => o.id)).toEqual(['o4']);
  });

  it('fail-safe: undefined/unknown lifecycle (null) drops pregnancy-progress reminders too', () => {
    const kick = kickReminder('kc4');
    const result = buildReanchorArgs({
      getActiveReminders: () => [kick],
      getOccurrencesForReminder: () => [occ('kc4', 'o5')],
      lifecycle: null,
      generalHealthConsented: true,
    });
    expect(result.reminders).toEqual([]);
  });
});
