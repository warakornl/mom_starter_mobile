/**
 * contractionLogic — pure business logic for the contraction/ท้องแข็ง feature.
 *
 * All functions are pure (immutable input/output) — no side effects.
 * Side effects (persist draft, insert completed row) are in the caller screens.
 *
 * Source of truth:
 *   docs/frontend-spec/contraction-logging-behavior.md (state machine §2,
 *     M2 wall-clock §2.4, manual entry §3, derivations §4/M1/M5, gating §5,
 *     OQ-C8 §6, INV-C1..C7 §8, AC table §9)
 *   api-contract.md §"Contraction logging" + ContractionEventInput + frozen
 *     validation_error sub-code enum
 *
 * 1:1 TEMPLATE: kickCountLogic.ts. TWO DELIBERATE DIVERGENCES (do not copy
 * kick-count blindly — behavior spec §0.3):
 *   M2 — duration_seconds is a WALL-CLOCK civil delta, NOT monotonic. A
 *        monotonic/elapsed clock freezes during device sleep/kill, which
 *        would UNDER-COUNT a real contraction — a descriptively wrong health
 *        datum. The elapsed display re-derives from startedAt on every
 *        render/resume (computeElapsedSecondsFromStart), never trusts an
 *        in-memory tick alone.
 *   M1 — interval has NO staleness/threshold semantics: any interval value,
 *        however long, renders as a plain descriptive number. The first
 *        event of a list has an EMPTY (null) interval, never a
 *        meaning-implying placeholder.
 *
 * Safety invariants (all testable):
 *   INV-C1: no generated/interpreted string from duration/interval/count.
 *   INV-C2: no verdict/valence — getContractionRenderData(short) and (long)
 *            produce identical shape; only the numbers differ.
 *   INV-C3: no conditional UI by value; interval has no staleness state.
 *
 * Security: never log duration/interval/count/note or any draft/event field
 * (mirrors kick-count K-8 / this module's CC-6).
 */

import { v4 as uuidv4 } from 'uuid';
import type { ContractionDraft, ContractionEventRecord, ContractionEntryMode } from './contractionTypes';
import type { Lifecycle } from '../pregnancy/types';
import { civilDaysBetween, parseCivilDateMs } from '../pregnancy/gestationalAge';

// ─── Re-export for callers ────────────────────────────────────────────────────

export type { Lifecycle };
export { civilDaysBetween, parseCivilDateMs };

// ─── Gestational week derivation — DRIFT-1 parity (reuses shared helper) ──────

/**
 * Derive the gestational week at event start from the stored EDD and a civil
 * "today" (the device's local date at the event's started_at).
 *
 * Byte-identical to kickCountLogic.computeGestationalWeekAtStart /
 * computeGestationalAge() (data-model §3.1) — imports the canonical helpers
 * rather than re-deriving them, to prevent algorithm drift (DRIFT-1).
 *
 * Server stores this value verbatim, never recomputes (DRIFT parity).
 */
export function computeGestationalWeekAtStart(edd: string, today: string): number {
  const daysUntilEdd = civilDaysBetween(today, edd);
  const daysPregnant = 280 - daysUntilEdd;
  return Math.floor(daysPregnant / 7);
}

// ─── M2 — WALL-CLOCK duration (BINDING divergence from kick-count) ───────────

/**
 * Parse a floating-civil "YYYY-MM-DDTHH:mm" or "YYYY-MM-DDTHH:mm:ss" string
 * into milliseconds since epoch, treated as UTC wall-clock (civil arithmetic
 * only — never applies device timezone offset, consistent with the rest of
 * the app's floating-civil convention).
 */
function parseCivilDateTimeMs(civil: string): number {
  const [datePart, timePart = '00:00'] = civil.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const timeParts = timePart.split(':').map(Number);
  const hh = timeParts[0] ?? 0;
  const mm = timeParts[1] ?? 0;
  const ss = timeParts[2] ?? 0;
  return Date.UTC(y, m - 1, d, hh, mm, ss);
}

/**
 * computeWallClockDurationSeconds — M2 BINDING decision.
 *
 * duration_seconds = the civil (wall-clock) delta between startedAt and
 * endedAt, NOT a monotonic/elapsed timer that only ticks while the app runs.
 *
 * Why NOT monotonic (kick-count's model does NOT transfer here): a monotonic
 * clock can freeze during deep sleep/process death, which would record a
 * SHORTER-than-real duration — a descriptively wrong health datum. This
 * function is called ONCE at "หยุด" (CT-3) using the floating-civil
 * startedAt/endedAt already captured — never re-derived from a frozen
 * in-memory counter.
 *
 * Floors at 0 for defensive clock-skew edge cases (never negative).
 *
 * M2 DST note (non-blocking, behavior spec §2.4 AC-M2-3): this civil
 * subtraction (Date.UTC-based, floating-civil — never applies device tz
 * offset) is DST-safe for Thailand's ICT locale specifically BECAUSE
 * Thailand observes NO daylight-saving time (fixed UTC+7 year-round, no
 * fold/gap). A naive civil subtraction like this one would mis-measure
 * duration across a real DST boundary in a DST-observing locale; the
 * behavior spec's recommended fix (an internal-absolute-instant captured at
 * start/stop, kept separate from the floating-civil bucket keys) is
 * deferred — not needed for the ICT-only MVP, but required before this
 * function is reused for any DST-observing locale.
 */
export function computeWallClockDurationSeconds(startedAtCivil: string, endedAtCivil: string): number {
  const startMs = parseCivilDateTimeMs(startedAtCivil);
  const endMs = parseCivilDateTimeMs(endedAtCivil);
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

/**
 * computeElapsedSecondsFromStart — AC-M2-2: the LIVE "elapsed" display value.
 *
 * Re-derived as (now - startedAt) on every call — NEVER an in-memory counter
 * that pauses on background. Callers (the running-timer screen) must call
 * this on every render/foreground, not maintain their own tick-based state,
 * so a mother who backgrounds the app mid-contraction sees the correct
 * wall-clock-derived number when she returns (never frozen/under-counted).
 */
export function computeElapsedSecondsFromStart(startedAtCivil: string, nowCivil: string): number {
  return computeWallClockDurationSeconds(startedAtCivil, nowCivil);
}

// ─── Timer state machine (§2) ─────────────────────────────────────────────────

export interface StartDraftParams {
  draftId: string;
  /** Floating-civil "now" at start (CT-1). */
  startedAtCivil: string;
  edd: string;
  /** Device's local civil date at start, for gestational-week derivation. */
  todayCivil: string;
  note?: string | null;
}

/**
 * startDraft() — CT-1: create a new in-progress draft.
 *
 * Caller is responsible for the consent gate (CT-2/isConsentGateOpen) and for
 * persisting the returned draft to the encrypted store (contractionDraftStore).
 */
export function startDraft(params: StartDraftParams): ContractionDraft {
  return {
    localDraftId: params.draftId,
    startedAt: params.startedAtCivil,
    gestationalWeekAtStart: computeGestationalWeekAtStart(params.edd, params.todayCivil),
    note: params.note ?? null,
  };
}

/**
 * finalizeEvent() — CT-3/CT-4: finalize a draft (timed or manual) into an
 * immutable completed ContractionEventRecord.
 *
 * Timed mode (entryMode='timed'): durationSeconds is derived via M2
 * wall-clock delta (startedAt -> endedAtCivil). Manual mode
 * (entryMode='manual'): durationSeconds is the DIRECT input value (already
 * validated by validateManualEntry — no re-derivation from a start/end pair
 * unless the caller chooses to derive endedAt from it).
 *
 * S1: the two modes produce the SAME shape — entry_mode is internal-only and
 * never changes any other field's presence.
 */
export function finalizeEvent(
  draft: ContractionDraft,
  endedAtCivil: string,
  entryMode: ContractionEntryMode,
  manualDurationSeconds?: number,
): ContractionEventRecord {
  const durationSeconds =
    entryMode === 'manual' && manualDurationSeconds !== undefined
      ? manualDurationSeconds
      : computeWallClockDurationSeconds(draft.startedAt, endedAtCivil);
  const now = new Date().toISOString();

  return {
    id: draft.localDraftId,
    startedAt: draft.startedAt,
    endedAt: endedAtCivil,
    durationSeconds,
    entryMode,
    gestationalWeekAtStart: draft.gestationalWeekAtStart,
    note: draft.note ?? null,
    // create sentinel: version=0 -> server assigns >= 1 in applied[]
    version: 0,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

/**
 * cancelDraft() — CT-5: cancel an in-progress draft — returns null (no row
 * produced). Caller calls clearDraft() after this returns null (crypto-shred,
 * no queue entry, no egress).
 */
export function cancelDraft(_draft: ContractionDraft): null {
  return null;
}

/**
 * canStartNewDraft() — CT-9 / AC-SM-7: one-draft-per-device.
 *
 * Returns false whenever a draft already exists (running OR pending-resumable)
 * — the second "เริ่ม" is BLOCKED, never creates a second draft, never
 * overwrites/replaces, and NEVER silently drops the existing first draft
 * (Y4). Pure predicate — does not mutate the existing draft.
 */
export function canStartNewDraft(existingDraft: ContractionDraft | null): boolean {
  return existingDraft === null;
}

// ─── Loss-state predicate (mirror kickCountLogic 1:1) ────────────────────────

/**
 * isLossState() — canonical loss-state predicate (mirrors kickCountLogic /
 * loss-gates-functional.md §1).
 *
 * True IFF lifecycle === 'ended'. GAP-2 fail-safe: undefined/null is NEVER
 * treated as loss.
 */
export function isLossState(lifecycle: Lifecycle | null | undefined): boolean {
  return lifecycle === 'ended';
}

// ─── Module visibility gate (§5.1, mirror kickCountLogic shouldShowModule) ───

/**
 * Minimum gestational week at which the contraction MODULE becomes visible
 * (OQ-C2 resolved = 36 — behavior spec §5.1). Single source of truth for
 * shouldShowModule() AND isStartAllowedByWeek().
 */
export const CONTRACTION_MIN_WEEK = 36;

/**
 * shouldShowModule() — §5.2 per-lifecycle behavior table.
 *
 *  - lifecycle undefined (snapshot not loaded) -> false (fail-safe hidden, AC-GATE-5)
 *  - lifecycle='ended' -> true (module renders; component selects the SILENCED
 *    layout — mirrors kick-count's explicit branch so loss deterministically
 *    renders, GAP-1 parity)
 *  - lifecycle='postpartum' -> true (read-only history, AC-GATE-3)
 *  - lifecycle='pregnant' -> true iff gestationalWeek >= CONTRACTION_MIN_WEEK
 *
 * Returns a BOOLEAN only — does not select a layout (component's job).
 */
export function shouldShowModule(gestationalWeek: number, lifecycle: Lifecycle | undefined): boolean {
  if (lifecycle === undefined) return false; // AC-GATE-5
  if (lifecycle === 'ended') return true; // AC-GATE-4 (silenced layout selected by caller)
  if (lifecycle === 'postpartum') return true; // AC-GATE-3 (read-only)
  return gestationalWeek >= CONTRACTION_MIN_WEEK; // AC-GATE-1/2
}

/**
 * isStartAllowedByWeek() — whether "เริ่มจับเวลา" / manual-entry-for-now is
 * allowed. Only pregnant + week >= 36. Postpartum/ended/undefined are never
 * start-allowed (read-only or hidden).
 */
export function isStartAllowedByWeek(gestationalWeek: number, lifecycle: Lifecycle | undefined): boolean {
  if (lifecycle === undefined) return false;
  return lifecycle === 'pregnant' && gestationalWeek >= CONTRACTION_MIN_WEEK;
}

// ─── Manual back-entry validation (§3.3 V-1..V-6 / §9.3) ─────────────────────

export type ManualEntryRejectReason =
  | 'duration_range'
  | 'started_at_future'
  | 'before_min_week'
  | 'silenced_lifecycle';

export type ManualEntryValidationResult =
  | { valid: true }
  | { valid: false; reason: ManualEntryRejectReason };

export interface ValidateManualEntryParams {
  startedAtCivil: string;
  durationSeconds: number;
  /** Device's floating-civil "now" — used for the client-only V-2 not-future check. */
  nowCivil: string;
  gestationalWeekAtStart: number;
  lifecycle: Lifecycle | null | undefined;
}

/**
 * validateManualEntry() — client-side validation BEFORE commit (§3.3).
 *
 * Checked in this fixed order (first failure wins, matches the frozen
 * validation_error sub-code enum ordering intuition — not a wire contract,
 * just deterministic testability):
 *   V-1/V-6 duration range: 0 <= durationSeconds <= 86400 inclusive.
 *   V-2 not-future (CLIENT-ONLY — no server sub-code, DRIFT/no-recompute posture).
 *   V-4 not before the week-36 gate.
 *   V-5 not into a silenced lifecycle (ended OR postpartum — no new logging).
 *
 * V-3 (end >= start) is trivially true when V-1 holds for a duration-based
 * manual entry (duration >= 0 implies ended_at >= started_at) — not
 * separately checked here; an end-time-input UI variant would derive
 * durationSeconds first and route through the same V-1 check.
 */
export function validateManualEntry(params: ValidateManualEntryParams): ManualEntryValidationResult {
  const { startedAtCivil, durationSeconds, nowCivil, gestationalWeekAtStart, lifecycle } = params;

  if (durationSeconds < 0 || durationSeconds > 86400) {
    return { valid: false, reason: 'duration_range' };
  }

  if (startedAtCivil > nowCivil) {
    return { valid: false, reason: 'started_at_future' };
  }

  if (gestationalWeekAtStart < CONTRACTION_MIN_WEEK) {
    return { valid: false, reason: 'before_min_week' };
  }

  if (lifecycle !== 'pregnant') {
    // Covers 'ended' (loss silence) AND 'postpartum' (no new logging) AND
    // undefined/null (fail-safe: never allow a commit into an unknown state).
    return { valid: false, reason: 'silenced_lifecycle' };
  }

  return { valid: true };
}

// ─── Derived values (§4) — computed at display, NEVER stored (CC-3) ──────────

/**
 * computeInterval() — M1: start-to-start delta in whole seconds.
 *
 * Pure descriptive echo — NO staleness suppression, no threshold, no "too
 * long ago" state (INV-C3/AC-M1-3). Any value, however large, is returned
 * as-is.
 */
export function computeInterval(currentStartedAtCivil: string, previousStartedAtCivil: string): number {
  return computeWallClockDurationSeconds(previousStartedAtCivil, currentStartedAtCivil);
}

/**
 * computeIntervalsForList() — AC-M1-2: the first (oldest / no-prior) event's
 * interval is EMPTY (null) — never a meaning-implying placeholder.
 *
 * Input: startedAt values in REVERSE-CHRONOLOGICAL order (most recent first —
 * matches the history list's natural render order). Output: parallel array,
 * same order, same length. intervals[i] = interval between startedAts[i] and
 * startedAts[i+1] (the next older event); the LAST element (oldest) is null.
 */
export function computeIntervalsForList(startedAtsDescending: readonly string[]): Array<number | null> {
  return startedAtsDescending.map((startedAt, i) => {
    const previous = startedAtsDescending[i + 1];
    if (previous === undefined) return null; // AC-M1-2: first-of-list (oldest) -> empty
    return computeInterval(startedAt, previous);
  });
}

/**
 * computeCountPerHour() — M5: raw count of events whose startedAt falls
 * within [now-60min, now], INCLUSIVE lower bound (pinned for determinism —
 * non-clinical, §4.2). Never stored (CC-3); recomputed at render.
 *
 * A change in this value produces ZERO UI change beyond the digit itself
 * (M5/INV-C2d) — enforced by callers never branching on the returned number,
 * only displaying it. This function itself returns a plain number, which is
 * the structural guarantee that no extra "shape" can attach to the value.
 */
export function computeCountPerHour(startedAtsCivil: readonly string[], nowCivil: string): number {
  const nowMs = parseCivilDateTimeMs(nowCivil);
  const windowStartMs = nowMs - 60 * 60 * 1000;
  let count = 0;
  for (const startedAt of startedAtsCivil) {
    const ms = parseCivilDateTimeMs(startedAt);
    if (ms >= windowStartMs && ms <= nowMs) count++;
  }
  return count;
}

// ─── Render data — INV-C1/C2 no-valence (mirror kick-count getSessionRenderData) ─

/**
 * ContractionRenderData — the shape passed to a history row / summary /
 * detail view.
 *
 * INV-C2 (testable): getContractionRenderData({duration:45, interval:120})
 * and getContractionRenderData({duration:45, interval:10800}) MUST have the
 * identical shape — no extra key appears for a "long"/"short" interval. Only
 * the field VALUES differ. No verdict/severity/label/status/highlight field
 * ever exists on this shape (denylist, INV-C2/M5).
 */
export interface ContractionRenderData {
  durationSeconds: number;
  /** null for the first-of-list event (M1) — never a placeholder string. */
  intervalSeconds: number | null;
}

export function getContractionRenderData(input: {
  durationSeconds: number;
  intervalSeconds: number | null;
}): ContractionRenderData {
  return { durationSeconds: input.durationSeconds, intervalSeconds: input.intervalSeconds };
}

// ─── isConsentGateOpen() / newDraftId() — mirror kick-count fail-safe/CSPRNG ──

/**
 * The general_health consent gate is OPEN only when consent is explicitly
 * true. Absent/false -> CLOSED (fail-safe, mirrors kickCountLogic 1:1).
 */
export function isConsentGateOpen(generalHealthConsented: boolean): boolean {
  return generalHealthConsented === true;
}

/** Canonical lowercase UUIDv4 for local draft/event ids (CSPRNG-backed). */
export function newDraftId(): string {
  return uuidv4();
}

// ─── OQ-C8 — mid-timer lifecycle transition disposition (§6 / §9.6) ──────────

/**
 * disposeDraftOnBirthEvent() — AC-OQC8-1: a birth-event is recorded while a
 * timer is in-flight (running or stopped). The in-flight event is FINALIZED
 * into history (never silently dropped) using the already-captured
 * startedAt and the provided finalization instant (either "now" if still
 * running, or the already-captured stopped_at if already stopped — caller
 * decides which to pass).
 *
 * After this call the caller clears the draft store (finalized, not pending)
 * and transitions the module to postpartum read-only (§5.2).
 */
export function disposeDraftOnBirthEvent(
  draft: ContractionDraft,
  finalizationInstantCivil: string,
): ContractionEventRecord {
  return finalizeEvent(draft, finalizationInstantCivil, 'timed');
}

export type DraftLossDisposition = { action: 'retain-silenced'; draft: ContractionDraft };

/**
 * disposeDraftOnLoss() — AC-OQC8-2/3: loss (lifecycle='ended') recorded while
 * a timer is in-flight. SILENCE the display immediately; do NOT hard-delete
 * and do NOT finalize into visible history (that would surface content in a
 * silenced lifecycle). The draft is retained-but-silenced, reaped only by the
 * normal retention/crypto-shred path — never by the loss switch itself, and
 * never pushed (it never was, CD-5).
 */
export function disposeDraftOnLoss(draft: ContractionDraft): DraftLossDisposition {
  return { action: 'retain-silenced', draft };
}

export type DraftReopenDisposition = { action: 'discard' };

/**
 * disposeDraftOnReopen() — AC-OQC8-4: pinned MVP behavior. A previously
 * silenced in_progress draft is DISCARDED on reopen (lifecycle back to
 * pregnant, week >= 36) — it is NOT offered for resume. Finalized history is
 * unaffected (it was preserved all along, not touched by this function).
 */
export function disposeDraftOnReopen(_draft: ContractionDraft): DraftReopenDisposition {
  return { action: 'discard' };
}
