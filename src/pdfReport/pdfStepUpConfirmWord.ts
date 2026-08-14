/**
 * pdfStepUpConfirmWord — type-to-confirm floor match semantics for the
 * Doctor-PDF step-up LOCKLESS_FLOOR (pdf-doctor-stepup-behavior.md §2.1/§3,
 * AC-9/AC-20, C-4 floor-locale binding).
 *
 * Mirrors src/accountRights/confirmWordMatch.ts exactly (M-1 match rule):
 *   the floor is satisfied iff the typed input, after trimming LEADING and
 *   TRAILING whitespace, is case-insensitively equal to the confirm word of
 *   the LOCALE BOUND AT FLOOR RENDER (not necessarily the current locale —
 *   see AC-20 / spec §3 "Floor confirm-word locale binding").
 *
 * A SEPARATE word map from the delete-account floor is used deliberately —
 * the two floors protect different actions and must not share a confirm
 * word (a mother should not be able to reuse muscle-memory from one
 * destructive-adjacent flow to bypass intent-checking on the other).
 *
 * [verify-current-docs] Illustrative confirm words per spec §3 — the PDF
 * floor asks for "ยืนยัน" (Thai) / "CONFIRM" (English), distinct from the
 * delete-account floor's "ลบ"/"DELETE". Update when 0d/0e deliver final copy.
 */

export type SupportedLocale = 'th' | 'en';

export const PDF_STEPUP_CONFIRM_WORDS: Record<SupportedLocale, string> = {
  th: 'ยืนยัน',
  en: 'CONFIRM',
};

/**
 * Returns true iff `input` satisfies the PDF step-up type-to-confirm floor
 * for `boundLocale` — the locale captured at the moment the floor was
 * RENDERED (frozen for that floor instance, C-4/AC-20). Callers must NOT
 * re-evaluate against a live/current locale after render.
 */
export function matchesPdfStepUpConfirmWord(input: string, boundLocale: SupportedLocale): boolean {
  const trimmed = input.trim();
  const word = PDF_STEPUP_CONFIRM_WORDS[boundLocale];
  return trimmed.toLowerCase() === word.toLowerCase();
}
