/**
 * stopTrackingPushCancellation — the immediate OS-notification cancellation
 * pass run the moment a mother's pregnancy content is suppressed by C-1.1
 * (lifecycle -> 'ended' via stop-tracking, OR general_health consent
 * withdrawn while still 'pregnant') — S-KEEP-6 / AC-STOP-10 / AC-STOP-10c /
 * AC-STOP-INV-PUSH.
 *
 * CONFIRMED bug this fixes: RootNavigator's onLossRecorded/onStopped handler
 * (server-confirmed success) and lossOfflineApplyWiring's runLossOfflineApply
 * (offline optimistic apply) previously ONLY called navigation.reset() /
 * setSnapshot() — neither ran a notification cancellation pass. Pregnancy-
 * progress (kick_count) OS notifications scheduled before the stop stayed
 * pending until the NEXT foreground reanchor (which, before the
 * CalendarScreen.reanchorNotifications fix, was itself unfiltered — a
 * second independent instance of the same bug class). This module closes
 * the gap at the STOP-ACTION site itself, so push=0 immediately, not just
 * "eventually on next reanchor."
 *
 * Pure orchestration — the caller injects the store/adapter reads so this
 * is unit-testable without native modules.
 */

import { filterSchedulableReminders } from '../notifications/lifecycleGate';
import type { ReminderRecord, ReminderOccurrenceRecord } from '../sync/syncTypes';

export interface RunStopTrackingCancellationPassParams {
  getActiveReminders: () => ReminderRecord[];
  getOccurrencesForReminder: (reminderId: string) => ReminderOccurrenceRecord[];
  /** Raw lifecycle AFTER the stop/consent-change has been applied locally. */
  lifecycle: 'pregnant' | 'postpartum' | 'ended' | null;
  /** Raw general_health consent AFTER the change — never pre-defaulted. */
  generalHealthConsented: boolean;
  /** Injected so this stays native-free/testable — production passes the real reanchor(). */
  reanchor: (
    reminders: ReminderRecord[],
    occurrences: ReminderOccurrenceRecord[],
  ) => Promise<void>;
}

/**
 * Runs the C-1.1 filter + the real reanchor() so any already-scheduled
 * pregnancy-progress OS notification is cancelled immediately. Non-fatal —
 * any native error is swallowed inside the injected reanchor() (same
 * contract as every other reanchor call site in this app).
 */
export async function runStopTrackingCancellationPass(
  params: RunStopTrackingCancellationPassParams,
): Promise<void> {
  const allReminders = params.getActiveReminders();
  const reminders = filterSchedulableReminders(
    allReminders,
    params.lifecycle,
    params.generalHealthConsented,
  );
  const occurrences = reminders.flatMap((r) => params.getOccurrencesForReminder(r.id));
  await params.reanchor(reminders, occurrences);
}
