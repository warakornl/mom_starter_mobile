/**
 * calendarReanchorWiring — extracted, directly-testable builder for the args
 * CalendarScreen.reanchorNotifications passes to reanchor() (src/notifications).
 *
 * Extracted (same convention as homeTabAdoptOnDrain.ts / lossOfflineApplyWiring.ts)
 * so the C-1.1 push-cancellation wiring is exercised by a real unit test
 * against real store-shaped inputs, not just visually inspected inside a
 * large component.
 *
 * Fixes the confirmed push-after-stop bug (AC-STOP-10 / AC-STOP-INV-PUSH /
 * AC-STOP-10c, stop-pregnancy-tracking-change-spec.md): CalendarScreen used
 * to call reanchor() with the RAW active-reminder list — never filtered by
 * lifecycle or general_health consent. This module runs
 * filterSchedulableReminders FIRST, so a pregnancy-progress (kick_count)
 * reminder is excluded from both the reminder list AND its occurrences the
 * moment lifecycle !== 'pregnant' (incl. 'ended') OR consent is missing —
 * letting reanchor()'s own cancel-stale pass cancel any already-pending OS
 * alarm for it.
 */

import type { ReminderRecord, ReminderOccurrenceRecord } from '../sync/syncTypes';
import { filterSchedulableReminders } from '../notifications/lifecycleGate';

export interface BuildReanchorArgsParams {
  getActiveReminders: () => ReminderRecord[];
  getOccurrencesForReminder: (reminderId: string) => ReminderOccurrenceRecord[];
  /** Raw lifecycle — pass `lifecycle ?? null` from the caller (undefined = unknown). */
  lifecycle: 'pregnant' | 'postpartum' | 'ended' | null;
  /** Raw general_health consent — never pre-defaulted by the caller. */
  generalHealthConsented: boolean;
}

export interface ReanchorArgs {
  reminders: ReminderRecord[];
  occurrences: ReminderOccurrenceRecord[];
}

export function buildReanchorArgs(params: BuildReanchorArgsParams): ReanchorArgs {
  const allReminders = params.getActiveReminders();
  const reminders = filterSchedulableReminders(
    allReminders,
    params.lifecycle,
    params.generalHealthConsented,
  );
  const occurrences = reminders.flatMap((r) => params.getOccurrencesForReminder(r.id));
  return { reminders, occurrences };
}
