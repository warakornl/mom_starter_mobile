/**
 * pregnancyContentGate — the canonical C-1.1 two-trigger pregnancy-content
 * suppression predicate (stop-pregnancy-tracking-change-spec.md §0.1).
 *
 * Pregnancy content (Gate 1 Home hero/kick, Gate 2 KickCountCountingScreen,
 * Gate 3 Suggestion engine, calendar milestone/countdown, baby-size /
 * gestational-age surfaces, the lifecycle-aware scheduler) renders/schedules
 * ONLY when ALL three hold:
 *   1. snapshot != null
 *   2. lifecycle === 'pregnant'
 *   3. hasGeneralHealthConsent === true
 *
 * Either suppression trigger silences content independently:
 *   - lifecycle !== 'pregnant' (includes 'ended' — the stop-tracking result)
 *   - hasGeneralHealthConsent !== true (GAP-A fail-safe — consent-missing
 *     silences content immediately, without waiting for a stop action)
 *
 * RED-LINE (non-negotiable): this predicate is RAW / null-preserving.
 * A null/unknown snapshot or a non-`true` consent value NEVER defaults to
 * permitting content — there is no `?? true` / `?? 'pregnant'` anywhere in
 * this module or in any caller. See stop-pregnancy-tracking-change-spec.md
 * §0.1 / AC-STOP-9c / AC-STOP-14a.
 */

export interface PregnancyContentGateSnapshot {
  lifecycle: 'pregnant' | 'postpartum' | 'ended';
  /** Raw general_health consent value — NEVER defaulted to true by a caller. */
  generalHealthConsented: boolean;
}

/**
 * Canonical C-1.1 predicate. Accepts the raw snapshot (or null/undefined for
 * "not yet loaded") — callers must NOT pre-default any field before calling
 * this function, or the fail-safe guarantee is silently defeated.
 */
export function showPregnancyContent(
  snapshot: PregnancyContentGateSnapshot | null | undefined,
): boolean {
  if (snapshot == null) return false;
  if (snapshot.lifecycle !== 'pregnant') return false;
  return snapshot.generalHealthConsented === true;
}
