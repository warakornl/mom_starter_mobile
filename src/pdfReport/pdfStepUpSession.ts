/**
 * pdfStepUpSession — GENERATING timeout ceiling + AUTHENTICATED single-use
 * authorization bookkeeping (pdf-doctor-stepup-behavior.md §3 S-6, §6 E-6,
 * §9 AC-7/AC-7b/AC-8/AC-18/AC-19/AC-22).
 *
 * Orthogonal to pdfStepUpGate.ts (which only drives the PROBING/PROMPTING/
 * LOCKLESS_FLOOR traversal). This module owns what happens AFTER a
 * successful step-up: the single-use authorization record, and the finite
 * timeout that bounds the GENERATING phase.
 */

// ─── GENERATING timeout ────────────────────────────────────────────────────────

/**
 * OQ-B1: the NUMERIC value is open (flagged for confirmation against real
 * device render times); its EXISTENCE and expiry behavior are BINDING
 * (E-6). ~10s is the spec's suggested safety-net default — not a UX wait,
 * since on-device assembly is near-instant with no network involved.
 */
export const PDF_GENERATING_TIMEOUT_MS = 10_000;

export type GeneratingResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'timeout' | 'error' };

/**
 * runGeneratingWithTimeout — races `build()` against a finite ceiling.
 *
 * E-6 (binding): GENERATING must NEVER be allowed to hang unbounded. On
 * ceiling expiry, returns `{ok:false, reason:'timeout'}` — the caller
 * transitions to ERROR and invalidates the AUTHENTICATED authorization
 * (AC-19). A build failure that is NOT a timeout (e.g. expo-print throws)
 * returns `{ok:false, reason:'error'}` (E-7) — same ERROR panel, different
 * cause, both non-step-up states.
 */
export function runGeneratingWithTimeout<T>(
  build: () => Promise<T>,
  timeoutMs: number = PDF_GENERATING_TIMEOUT_MS,
): Promise<GeneratingResult<T>> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, reason: 'timeout' });
    }, timeoutMs);

    build().then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: true, value });
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, reason: 'error' });
      },
    );
  });
}

// ─── AUTHENTICATED single-use authorization (S-6) ──────────────────────────────

export type InvalidationReason = 'background' | 'nav_away' | 'timeout';

/**
 * A single-use build authorization. Represents the transient, never-
 * observable AUTHENTICATED state (§3) as an immutable record the caller
 * threads through the GENERATING attempt.
 */
export interface StepUpAuthorization {
  readonly consumed: boolean;
  readonly invalidatedReason: InvalidationReason | null;
}

/** Creates a fresh, valid, not-yet-consumed authorization. */
export function createStepUpAuthorization(): StepUpAuthorization {
  return { consumed: false, invalidatedReason: null };
}

/**
 * True iff the authorization may still be used to enter/remain in
 * GENERATING. False once consumed OR invalidated (S-6 items 1-4).
 */
export function isAuthorizationValid(auth: StepUpAuthorization): boolean {
  return !auth.consumed && auth.invalidatedReason === null;
}

/**
 * Consumes the authorization (S-6 item 1 — normal transition into
 * GENERATING). Idempotent / single-use (F-3): calling this on an
 * already-consumed record returns the SAME logical state, never
 * re-authorizing a second build from one step-up.
 */
export function consumeAuthorization(auth: StepUpAuthorization): StepUpAuthorization {
  if (auth.consumed) return auth;
  return { consumed: true, invalidatedReason: auth.invalidatedReason };
}

/**
 * Invalidates a NOT-YET-CONSUMED authorization (S-6 items 2-4: background
 * before GENERATING completes, navigation away, or a GENERATING timeout).
 * A no-op on an already-consumed authorization — once GENERATING has begun
 * from a valid authorization, the in-flight build's own outcome (success/
 * ERROR/timeout) governs it; this record does not retroactively revoke it.
 */
export function invalidateAuthorization(
  auth: StepUpAuthorization,
  reason: InvalidationReason,
): StepUpAuthorization {
  if (auth.consumed) return auth;
  return { consumed: auth.consumed, invalidatedReason: reason };
}
