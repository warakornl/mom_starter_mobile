/**
 * pdfStepUpGate — pure device-authentication step-up state machine for the
 * Doctor-PDF build flow.
 *
 * Spec: docs/frontend-spec/pdf-doctor-stepup-behavior.md (§2, §3, §6, §9).
 * Pattern mirrors src/accountRights/deleteFlowLogic.ts (C-2 retry-once ~250ms,
 * THROW-vs-non-success split, anti-degrade rule) — see that spec's §8
 * "Deliberate divergences" for what is intentionally DIFFERENT here:
 *   (a) there is no floor STACKED before step-up (the floor here is the
 *       NONE/THROW fallback only, not an always-on co-gate);
 *   (b) this module does ZERO I/O beyond the injected DeviceAuthAdapter —
 *       no SQLite read, no *_cipher decrypt, no consent read (anti-reorder
 *       invariant, §3/§5). Callers MUST NOT touch health data until the
 *       returned outcome is 'authenticated'.
 *
 * States (§3): IDLE (caller-owned, not represented here) -> PROBING ->
 *   PROMPTING | LOCKLESS_FLOOR -> AUTHENTICATED | CANCELLED.
 * `runPdfStepUpGate` performs ONE traversal (S-4: one call = one build
 * attempt) and returns a terminal PdfStepUpOutcome. AUTHENTICATED itself is
 * never a resting/observable state (§3) — it is represented only as the
 * `authenticated` outcome, immediately consumable by the caller's GENERATING
 * transition (S-6: single-use, invalidated by background/nav/timeout, which
 * the CALLER — the screen/hook — is responsible for enforcing since this
 * pure function has no lifecycle awareness).
 */

import type { DeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { SECURITY_LEVEL_NONE } from '../accountRights/deviceAuthAdapter';
import { matchesPdfStepUpConfirmWord, type SupportedLocale } from './pdfStepUpConfirmWord';

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Intermediate machine states, fired via onStateChange so the UI can render
 * the right sheet / disable the Preview affordance for the whole window
 * (F-1: disabled across PROBING/PROMPTING/LOCKLESS_FLOOR).
 */
export type PdfStepUpMachineState = 'PROBING' | 'PROMPTING' | 'LOCKLESS_FLOOR';

/**
 * Terminal outcome of one step-up traversal.
 *
 *   authenticated   — proceed to GENERATING (single-use, consume immediately).
 *   cancelled       — no build; Builder unchanged (S-1..S-6, E-1/E-2/E-3/E-12-fail).
 *   floor_required  — the LOCKLESS_FLOOR is showing and awaiting either an
 *                      exact-match input or an explicit cancel; the CALLER
 *                      re-invokes runPdfStepUpGate with the updated
 *                      floorConfirmInput/floorCancelled on each keystroke/tap
 *                      (this function is stateless/pure — no internal timers
 *                      or listeners survive between calls).
 */
export type PdfStepUpOutcome =
  | { outcome: 'authenticated' }
  | { outcome: 'cancelled' }
  | { outcome: 'floor_required' };

/**
 * Telemetry payload for the THROW-degrade signal (§2.3, §6 "step-up
 * telemetry beyond THROW" — the ONLY step-up telemetry that exists).
 * STRICT constraint: error-class, platform, throw-site ONLY. No PII, no
 * health data, no user id, no error message content.
 */
export interface PdfStepUpDegradeTelemetryData {
  errorClass: string;
  platform: string;
  throwSite: 'probe' | 'authenticate';
}

/** Injectable dependencies for `runPdfStepUpGate`. */
export interface RunPdfStepUpGateDeps {
  /** Injectable device-auth adapter (same seam as delete-account step-up). */
  deviceAuth: DeviceAuthAdapter;

  /** Emits the THROW-degrade telemetry event (metadata-only). */
  telemetry: (event: string, data: PdfStepUpDegradeTelemetryData) => void;

  /**
   * Async sleep — injectable so tests skip the real ~250ms backoff.
   * Default: real 250ms setTimeout-based sleep.
   */
  sleepMs?: (ms: number) => Promise<void>;

  /**
   * Current value of the LOCKLESS_FLOOR type-to-confirm input. Only
   * consulted when the probe resolves NONE or fail-opens from a persistent
   * THROW. Default '' (no match — floor stays inert, F-2).
   */
  floorConfirmInput?: string;

  /**
   * Locale bound at floor RENDER time (frozen for this floor instance,
   * C-4/AC-20). The caller captures this once when the floor first appears
   * and must NOT update it on a later live-locale change for the SAME floor
   * instance — passing the live locale on every call would silently
   * re-bind the required word, defeating AC-20.
   */
  floorLocale?: SupportedLocale;

  /**
   * True when the mother explicitly tapped Cancel on the LOCKLESS_FLOOR
   * sheet. Exact-match input takes priority only if floorCancelled is
   * false; an explicit cancel always wins (§3: "the ONLY two exits").
   */
  floorCancelled?: boolean;

  /** Message shown to the user in the biometric/passcode dialog. */
  promptMessage?: string;

  /** Fired on each intermediate state transition (drives the UI). */
  onStateChange?: (state: PdfStepUpMachineState) => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_PROMPT_MESSAGE = 'Confirm to build the doctor report';
const THROW_BACKOFF_MS = 250;
const PROBE_TELEMETRY_EVENT = 'pdf_stepup_probe_throw_degraded';
const AUTH_TELEMETRY_EVENT = 'pdf_stepup_authenticate_throw_degraded';

// ─── Private helpers ──────────────────────────────────────────────────────────

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Constructor name ONLY — never the message (may contain PII, §2.3). */
function getErrorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor.name || 'Error';
  if (typeof e === 'string') return 'StringError';
  return 'UnknownError';
}

function resolvePlatform(): string {
  if (typeof process !== 'undefined' && process.env['EXPO_OS']) {
    return process.env['EXPO_OS'];
  }
  return 'unknown';
}

/** Evaluates the LOCKLESS_FLOOR's two-exit rule (§3, F-2, AC-9/AC-20). */
function evaluateFloor(deps: RunPdfStepUpGateDeps): PdfStepUpOutcome {
  if (deps.floorCancelled) {
    return { outcome: 'cancelled' };
  }
  const input = deps.floorConfirmInput ?? '';
  const locale = deps.floorLocale ?? 'en';
  if (matchesPdfStepUpConfirmWord(input, locale)) {
    return { outcome: 'authenticated' };
  }
  // Inert — no submit on empty/partial/mismatch (F-2). Caller keeps the
  // LOCKLESS_FLOOR sheet open and re-invokes on the next keystroke/tap.
  return { outcome: 'floor_required' };
}

// ─── State machine ────────────────────────────────────────────────────────────

/**
 * runPdfStepUpGate — drives PROBING -> PROMPTING|LOCKLESS_FLOOR -> terminal
 * outcome for ONE step-up traversal (S-4).
 *
 * Precondition (caller enforces, F-1): the Preview/Generate affordance is
 * disabled for the entire duration this promise is pending.
 * Postcondition: NO health data has been touched by this function under any
 * outcome (anti-reorder invariant, §3/§5) — the caller may proceed to
 * SQLite/consent/decrypt ONLY when outcome === 'authenticated'.
 */
export async function runPdfStepUpGate(deps: RunPdfStepUpGateDeps): Promise<PdfStepUpOutcome> {
  const {
    deviceAuth,
    telemetry,
    sleepMs = defaultSleep,
    promptMessage = DEFAULT_PROMPT_MESSAGE,
    onStateChange,
  } = deps;

  // ── PROBING ──────────────────────────────────────────────────────────────
  onStateChange?.('PROBING');

  let level: number;
  try {
    level = await deviceAuth.getEnrolledLevel();
  } catch (e1) {
    // First probe throw -> retry once after ~250ms (still PROBING for the
    // whole backoff window — F-1: no re-tap can launch a second probe).
    await sleepMs(THROW_BACKOFF_MS);
    try {
      level = await deviceAuth.getEnrolledLevel();
      // Retry resolved (blip cleared) — fall through to the normal branch.
    } catch (e2) {
      // Retry still throws -> fail-OPEN to the floor, NON-SILENT (§2.3, AC-10).
      telemetry(PROBE_TELEMETRY_EVENT, {
        errorClass: getErrorClass(e2),
        platform: resolvePlatform(),
        throwSite: 'probe',
      });
      onStateChange?.('LOCKLESS_FLOOR');
      return evaluateFloor(deps);
    }
  }

  // ── Route on enrolled level (§2 precedence) ─────────────────────────────
  if (level === SECURITY_LEVEL_NONE) {
    // E-5: skip the OS prompt entirely; the floor is the sole gate.
    onStateChange?.('LOCKLESS_FLOOR');
    return evaluateFloor(deps);
  }

  // BIOMETRIC or SECRET -> PROMPTING (authenticateAsync, disableDeviceFallback:false).
  onStateChange?.('PROMPTING');

  let authResult: { success: boolean; error?: string };
  try {
    authResult = await deviceAuth.authenticate(promptMessage);
  } catch (e1) {
    // First authenticate throw -> retry once after ~250ms.
    await sleepMs(THROW_BACKOFF_MS);
    try {
      authResult = await deviceAuth.authenticate(promptMessage);
      // Retry returned a result — fall through to the success check below.
    } catch (e2) {
      // Retry still throws -> fail-OPEN to the floor, NON-SILENT (§2.3, AC-10).
      telemetry(AUTH_TELEMETRY_EVENT, {
        errorClass: getErrorClass(e2),
        platform: resolvePlatform(),
        throwSite: 'authenticate',
      });
      onStateChange?.('LOCKLESS_FLOOR');
      return evaluateFloor(deps);
    }
  }

  // ── Anti-degrade rule (§2.2, AC-6/AC-12): success===true is the ONLY pass.
  // Every non-success (cancel/system_cancel/app_cancel/user_fallback/
  // lockout/generic fail) is CANCELLED — NEVER the floor.
  if (!authResult.success) {
    return { outcome: 'cancelled' };
  }

  return { outcome: 'authenticated' };
}
