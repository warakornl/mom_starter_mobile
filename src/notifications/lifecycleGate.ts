/**
 * lifecycleGate — C-1.1 lifecycle-aware pregnancy-progress reminder filter
 * for the notification scheduler (stop-pregnancy-tracking-change-spec.md
 * §7, AC-STOP-10 / AC-STOP-10c, S-KEEP-6).
 *
 * The scheduler must NEVER schedule (or keep scheduled via reanchor)
 * pregnancy-progress notifications when EITHER:
 *   - lifecycle !== 'pregnant' (includes 'ended' — the stop-tracking result)
 *   - general_health consent is missing/withdrawn (C-1.1 GAP-A fail-safe —
 *     fires immediately, without waiting for a stop-tracking action)
 *
 * "Pregnancy-progress" reminder type classification is the SAME single
 * source of truth CalendarScreen.filterLossStateItems already uses for
 * display suppression (kick_count) — kept here as PREGNANCY_PROGRESS_TYPES
 * so both layers never diverge.
 *
 * Non-pregnancy-progress reminders (medication, feeding, appointment,
 * supply_restock, custom) are NEVER touched by this gate — they keep firing
 * regardless of pregnancy lifecycle/consent (Account Rights / user data
 * integrity, S-KEEP-11).
 *
 * RED-LINE: raw / null-preserving — a null/unknown lifecycle or a
 * non-`true` consent value NEVER defaults to "keep scheduling". No
 * `?? 'pregnant'` / `?? true` anywhere in this module.
 */

import type { ReminderRecord, ReminderType } from '../sync/syncTypes';
import { showPregnancyContent } from '../pregnancy/pregnancyContentGate';

/**
 * Reminder types considered "pregnancy-progress" content — the only types
 * this gate ever removes. Mirrors CalendarScreen.filterLossStateItems'
 * `reminderType !== 'kick_count'` classification (single source of truth).
 */
export const PREGNANCY_PROGRESS_REMINDER_TYPES: ReadonlySet<ReminderType> = new Set([
  'kick_count',
]);

/**
 * Filter a reminder list down to the set that should actually be scheduled
 * (or kept scheduled on reanchor) given the current lifecycle + consent.
 *
 * @param reminders                All reminders (active + inactive; caller
 *                                  should already have applied active/tombstone
 *                                  filtering — this function only removes
 *                                  pregnancy-progress types on suppression).
 * @param lifecycle                Raw lifecycle value, or null when the
 *                                  profile snapshot is not yet loaded/unknown.
 * @param generalHealthConsented   Raw general_health consent value — MUST
 *                                  NOT be pre-defaulted by the caller.
 */
export function filterSchedulableReminders(
  reminders: ReminderRecord[],
  lifecycle: 'pregnant' | 'postpartum' | 'ended' | null,
  generalHealthConsented: boolean,
): ReminderRecord[] {
  const contentAllowed =
    lifecycle !== null &&
    showPregnancyContent({ lifecycle, generalHealthConsented });

  if (contentAllowed) {
    return reminders;
  }

  return reminders.filter(
    (r) => !PREGNANCY_PROGRESS_REMINDER_TYPES.has(r.type),
  );
}
