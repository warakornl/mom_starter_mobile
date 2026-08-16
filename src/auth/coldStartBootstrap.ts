/**
 * coldStartBootstrap — pure cold-start auth-decision state machine for the
 * Face-ID-gated auto-login / persistent-session gate (Task #117, Phase 1).
 *
 * Spec: docs/frontend-spec/auto-login-biometric-gate-behavior.md (state
 * machine §4, invariants §2, ACs §11).
 * Security floor: docs/security/auto-login-biometric-posture.md (SEC-AL-1..7).
 *
 * States (§4.1): BOOTSTRAP -> {TEARDOWN_PENDING | UNAUTH_ENTRY | LOCK} ->
 *   REFRESHING -> {AUTHED_ENTRY | error}.
 *
 * Pattern mirrors src/pdfReport/pdfStepUpGate.ts (pure state machine, all
 * adapters injected, THROW/retry-once/~250ms, enum-agnostic
 * level !== SECURITY_LEVEL_NONE predicate) and src/auth/loginScreenLogic.ts's
 * handleSignIn (latch check ordering: ensureLatchLoaded -> isLoginBlocked ->
 * retryTeardown). Deliberate divergence from pdfStepUpGate (§7 of the spec):
 * NONE and THROW-terminal fail CLOSED to password Login here, NOT open to a
 * type-to-confirm floor — there is no floor in this module at all.
 *
 * INV-AL-1 / SEC-AL-2 (gate-before-data): this module does ZERO I/O beyond
 * the injected TokenStorage / DeviceAuthAdapter / AuthClient / teardown deps.
 * No SQLite read, no *_cipher decrypt, no health store read, no health
 * screen reference exists anywhere in this file (guarded by a source-grep
 * test in coldStartBootstrap.test.ts). Callers MUST NOT touch health data
 * until the returned outcome.kind === 'authed_entry'.
 *
 * INV-AL-5 (single traversal): `runColdStartBootstrap` performs ONE
 * traversal per call — it does not loop or re-prompt internally. The
 * caller's explicit `Retry` affordance is a NEW call with `priorFailCount`
 * threaded through (§4.7 lockout counting) so failures accumulate across
 * calls within the same LOCK "session" and reset on a fresh cold start
 * (caller simply omits priorFailCount) or a successful auth (this module
 * returns no failCount on authed_entry, so callers naturally drop it).
 */
import type { TokenStorage } from './tokenStorage';
import type { DeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { SECURITY_LEVEL_NONE } from '../accountRights/deviceAuthAdapter';
import type { AuthClient } from './authApiClient';
import {
  isLoginBlockedByFailedLogout,
  retryFailedLogoutTeardown,
  ensureLogoutBlockLoaded,
} from './performLogout';

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Transient states fired via onStateChange (screen-level rendering hook).
 * Matches spec §4.1's TRANSIENT gate states — none of these render health
 * data (INV-AL-1). AUTHED_ENTRY/UNAUTH_ENTRY are terminal and represented
 * only via the returned ColdStartOutcome, not as an onStateChange event
 * (mirrors pdfStepUpGate's AUTHENTICATED-is-never-a-resting-state pattern).
 */
export type ColdStartState = 'BOOTSTRAP' | 'TEARDOWN_PENDING' | 'LOCK' | 'REFRESHING';

/**
 * The reason string carried on an 'unauth_entry' outcome — lets the caller
 * choose the right calm copy (§4.3/§4.4/§4.5) without re-deriving it.
 */
export type UnauthEntryReason =
  | 'no_token'
  | 'teardown_retry_succeeded'
  | 'teardown_retry_failed'
  | 'no_device_lock'
  | 'throw_degraded'
  | 'refresh_401'
  | 'max_offline_exceeded';

/**
 * Terminal outcome of ONE runColdStartBootstrap traversal.
 *
 *   authed_entry   — MainTabs. Rotated tokens already saved.
 *   unauth_entry   — Welcome/Login. `reason` selects the calm copy variant.
 *   lock_cancelled — stay in LOCK; Retry | password. `failCount` = the
 *                    NEW app-observed-failure count for THIS LOCK session
 *                    (cancels do not increment, §4.7); `primaryAction`
 *                    tells the caller whether to promote password (>=3).
 *   lock_offline   — RESERVED / no longer returned by the network-error
 *                    branch as of the offline-first cold-start fix (2026-08):
 *                    a refresh network-error/timeout AFTER biometric success
 *                    now returns `authed_entry` instead (§7.4 revised — the
 *                    app is FULL offline-first; a dead-end offline lock
 *                    screen contradicted that product decision). Kept in the
 *                    type/AppLockContainer switch as a defensive no-op
 *                    surface in case a future caller needs a distinct
 *                    "reachable but refresh unavailable" state; currently
 *                    unreachable from this module's production code path.
 *   lock_error     — stay in LOCK; distinct calm "ลองใหม่อีกครั้ง" card;
 *                    non-401 5xx from refresh (§4.5 step 6) — tokens KEPT,
 *                    no teardown, NOT the offline strip, NOT unauth_entry.
 */
export type ColdStartOutcome =
  | { kind: 'authed_entry' }
  | { kind: 'unauth_entry'; reason: UnauthEntryReason }
  | { kind: 'lock_cancelled'; failCount: number; primaryAction: 'biometric' | 'password' }
  | { kind: 'lock_offline' }
  | { kind: 'lock_error' };

/** Metadata-only THROW-degrade telemetry payload (§8, IDENTICAL constraint to PdfStepUpDegradeTelemetryData). */
export interface ColdStartDegradeTelemetryData {
  errorClass: string;
  platform: string;
  throwSite: 'probe' | 'authenticate';
}

/** Injectable dependencies for `runColdStartBootstrap`. */
export interface RunColdStartBootstrapDeps {
  /** Secure token storage (same instance used across the app — App.tsx). */
  tokenStorage: TokenStorage;
  /** Injectable device-auth adapter (same seam as delete-account / PDF step-up). */
  deviceAuth: DeviceAuthAdapter;
  /** Injectable auth API client subset — only `refresh` is needed here. */
  authClient: Pick<AuthClient, 'refresh'>;
  /** Emits the THROW-degrade telemetry event (metadata-only, §8). */
  telemetry: (event: string, data: ColdStartDegradeTelemetryData) => void;
  /** Async sleep — injectable so tests skip the real ~250ms backoff. */
  sleepMs?: (ms: number) => Promise<void>;
  /**
   * Clock seam — injectable so tests can simulate "N days since last
   * refresh" without real elapsed time. Defaults to `Date.now`. Drives the
   * MAX_OFFLINE_MS cap (offline branch below) only; no other branch in this
   * module reads the clock.
   */
  now?: () => number;
  /**
   * Runs the FULL performLogout teardown (SEC-AL-4 / §4.5.4 BINDING) on a
   * refresh 401/token_reuse_detected/token_expired. MUST invoke the same
   * deps trio (wipeSqliteTables/resetConsentStore/resetLifecycleSnapshot)
   * plus tokenStorage.clear() — production callers pass
   * `() => performLogout({ clearTokens: () => tokenStorage.clear(),
   * ...buildCommonLogoutDeps(), onComplete: () => {} })` (onComplete is a
   * no-op here; THIS module returns the outcome and the caller navigates).
   */
  performFullTeardown: () => Promise<void>;
  /**
   * Test seam for the teardown retry (TEARDOWN_PENDING, §4.3). Defaults to
   * the real `retryFailedLogoutTeardown` against buildCommonLogoutDeps()
   * lazily (mirrors handleSignIn's default in loginScreenLogic.ts) so pure
   * unit tests that never hit the blocked path don't need to touch
   * expo-secure-store-backed modules. Production callers never need to pass
   * this.
   */
  retryTeardown?: () => Promise<boolean>;
  /**
   * Test seam for the latch check. Defaults to the real
   * performLogout.ts singleton latch. Production callers never need to
   * pass this.
   */
  isLoginBlocked?: () => boolean;
  /**
   * Test seam for `ensureLogoutBlockLoaded()`. Defaults to the real
   * memoized loader. Production callers never need to pass this.
   */
  ensureLatchLoaded?: () => Promise<void>;
  /** Message shown to the user in the biometric/passcode dialog. */
  promptMessage?: string;
  /** Fired on each intermediate state transition (drives the UI). */
  onStateChange?: (state: ColdStartState) => void;
  /**
   * The app-observed consecutive-failure count carried over from a PRIOR
   * `lock_cancelled` outcome in the SAME LOCK "session" (§4.7). Omit (or 0)
   * on a fresh cold start or after a successful auth — the caller's own
   * LOCK-session-scoped state is the source of truth; this module is
   * otherwise stateless between calls (INV-AL-5).
   */
  priorFailCount?: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const THROW_BACKOFF_MS = 250;
const PROBE_TELEMETRY_EVENT = 'coldstart_probe_throw_degraded';
const AUTH_TELEMETRY_EVENT = 'coldstart_authenticate_throw_degraded';
const LOCKOUT_PROMOTE_THRESHOLD = 3;

/**
 * MAX-OFFLINE cap (owner decision 2026-08-16): the offline fail-open branch
 * below (refresh network-error/timeout after biometric success) must NOT
 * enter indefinitely — if the device has gone more than this long since its
 * last SUCCESSFUL /auth/refresh (or login/verify-email), it is forced back
 * to `unauth_entry` instead, so a server-side revocation/account-deletion is
 * guaranteed to take effect within 14 days even for a device that never
 * reconnects. Chosen to align with the deferred auto-login prod-gate's
 * session TTL target of 14 days (see auto-login-faceid-shipped memory).
 */
const MAX_OFFLINE_MS = 14 * 24 * 60 * 60 * 1000;

// Non-success biometric error strings that count as an app-observed FAILURE
// (§4.7) — everything else (cancels/fallback) does NOT increment the counter.
const COUNTED_FAILURE_ERRORS = new Set(['authentication_failed', 'lockout']);

// ─── Private helpers ──────────────────────────────────────────────────────────

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Constructor name ONLY — never the message (may contain PII, §8/INV-AL-4). */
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

function defaultRetryTeardown(): Promise<boolean> {
  return (async () => {
    const { buildCommonLogoutDeps } = await import('./buildLogoutDeps');
    return retryFailedLogoutTeardown(buildCommonLogoutDeps());
  })();
}

// ─── State machine ────────────────────────────────────────────────────────────

/**
 * runColdStartBootstrap — drives BOOTSTRAP -> {TEARDOWN_PENDING|UNAUTH_ENTRY|
 * LOCK} -> REFRESHING -> terminal outcome for ONE cold-start traversal.
 *
 * Precondition: caller has NOT yet mounted any health screen / read any
 * health store (SEC-AL-2). Postcondition: this function performs ZERO
 * health I/O under any outcome; the caller may proceed to health data
 * ONLY when outcome.kind === 'authed_entry' (INV-AL-1, AC-AL-27).
 */
export async function runColdStartBootstrap(
  deps: RunColdStartBootstrapDeps,
): Promise<ColdStartOutcome> {
  const {
    tokenStorage,
    deviceAuth,
    authClient,
    telemetry,
    sleepMs = defaultSleep,
    now = Date.now,
    performFullTeardown,
    retryTeardown = defaultRetryTeardown,
    isLoginBlocked = isLoginBlockedByFailedLogout,
    ensureLatchLoaded = ensureLogoutBlockLoaded,
    promptMessage = 'ปลดล็อกเพื่อเข้าใช้แอป',
    onStateChange,
    priorFailCount = 0,
  } = deps;

  // ── BOOTSTRAP (§4.2) ────────────────────────────────────────────────────
  onStateChange?.('BOOTSTRAP');

  // Step 1 — MUST be first, before ANY token read (INV-AL-2 / SEC-AL-1).
  await ensureLatchLoaded();

  // Step 2 — read stored tokens (SecureStore).
  const tokens = await tokenStorage.load();

  // Step 3 — latch check BEFORE the no-token check (ordering is binding,
  // §4.2 rationale: resolve a stranded teardown failure before ANY
  // authenticated path is considered, even if no token exists).
  if (isLoginBlocked()) {
    onStateChange?.('TEARDOWN_PENDING');
    const recovered = await retryTeardown();
    return {
      kind: 'unauth_entry',
      reason: recovered ? 'teardown_retry_succeeded' : 'teardown_retry_failed',
    };
  }

  // Step 4 — no-token check.
  if (!tokens?.refreshToken) {
    return { kind: 'unauth_entry', reason: 'no_token' };
  }

  // Step 5 — has-token path -> LOCK (§4.4).
  onStateChange?.('LOCK');

  let level: number;
  try {
    level = await deviceAuth.getEnrolledLevel();
  } catch (e1) {
    await sleepMs(THROW_BACKOFF_MS);
    try {
      level = await deviceAuth.getEnrolledLevel();
    } catch (e2) {
      telemetry(PROBE_TELEMETRY_EVENT, {
        errorClass: getErrorClass(e2),
        platform: resolvePlatform(),
        throwSite: 'probe',
      });
      return { kind: 'unauth_entry', reason: 'throw_degraded' };
    }
  }

  // NONE -> fail-CLOSED to password Login (INV-AL-3 / §7.1). Tokens untouched.
  if (level === SECURITY_LEVEL_NONE) {
    return { kind: 'unauth_entry', reason: 'no_device_lock' };
  }

  // BIOMETRIC or SECRET -> prompt (disableDeviceFallback:false, §4.4 step 2).
  let authResult: { success: boolean; error?: string };
  try {
    authResult = await deviceAuth.authenticate(promptMessage);
  } catch (e1) {
    await sleepMs(THROW_BACKOFF_MS);
    try {
      authResult = await deviceAuth.authenticate(promptMessage);
    } catch (e2) {
      telemetry(AUTH_TELEMETRY_EVENT, {
        errorClass: getErrorClass(e2),
        platform: resolvePlatform(),
        throwSite: 'authenticate',
      });
      return { kind: 'unauth_entry', reason: 'throw_degraded' };
    }
  }

  // Anti-degrade rule (SEC-AL-3): success===true is the ONLY pass.
  if (!authResult.success) {
    const isCountedFailure = COUNTED_FAILURE_ERRORS.has(authResult.error ?? '');
    const failCount = isCountedFailure ? priorFailCount + 1 : priorFailCount;
    return {
      kind: 'lock_cancelled',
      failCount,
      primaryAction: failCount >= LOCKOUT_PROMOTE_THRESHOLD ? 'password' : 'biometric',
    };
  }

  // ── REFRESHING (§4.5) — device auth succeeded ───────────────────────────
  onStateChange?.('REFRESHING');

  // Re-read the token (it has not been cleared) to avoid a stale in-memory
  // copy held across the async prompt (§4.5 step 1).
  const freshTokens = await tokenStorage.load();
  if (!freshTokens?.refreshToken) {
    // Extremely defensive: the token vanished between LOCK and REFRESHING
    // (e.g. concurrent logout elsewhere in the same JS session). Treat as
    // the no-token terminal — never proceed to refresh with an empty token.
    return { kind: 'unauth_entry', reason: 'no_token' };
  }

  let refreshResult: Awaited<ReturnType<AuthClient['refresh']>>;
  try {
    refreshResult = await authClient.refresh({ refreshToken: freshTokens.refreshToken });
  } catch {
    // fetch threw — no HTTP response at all: offline (or a bounded timeout/
    // abort from authApiClient's refresh, which throws the SAME way as a
    // raw network error — see authApiClient.ts). This is NOT an HTTP 401/
    // reuse/expiry response (those are handled below, unchanged) — it means
    // we could not reach the server at all.
    //
    // Offline fail-OPEN (product decision: FULL offline-first, confirmed
    // bug fix): this branch is reachable ONLY after deviceAuth.authenticate()
    // already returned success===true above (device biometric/passcode
    // gate) AND a valid stored refreshToken was present (Step 4/5 above) —
    // SECURITY_LEVEL_NONE devices never reach here (§7.1 fail-closed,
    // unchanged), and a failed/cancelled biometric prompt never reaches here
    // either (returns lock_cancelled above, unchanged). So entering the app
    // here still required proving device possession + biometric/passcode
    // for THIS traversal. The existing local session + on-device SQLite data
    // (already decrypted only after authed_entry, INV-AL-1) is what the
    // mother sees — no token rotation happens (there is no HTTP response to
    // rotate from) and NOTHING is cleared. The next ONLINE refresh, or a
    // genuine 401/token_reuse_detected response, still runs the unchanged
    // rotation (line ~321) / full-teardown (line ~343) paths below.
    //
    // MAX-OFFLINE cap (owner decision 2026-08-16, MAX_OFFLINE_MS): the fail-
    // open above is bounded — if this device has not had a SUCCESSFUL
    // refresh/login/verify-email in > 14 days, force the same "must go
    // online" outcome the gate already uses (unauth_entry) instead of
    // entering. A MISSING timestamp (e.g. pre-upgrade install that never
    // recorded one) is treated as expired — fail CLOSED, never open, on an
    // unknown last-refresh time. This is NOT a 401/reuse condition: tokens
    // are left untouched (no teardown) so a reconnect within grace can still
    // silently refresh — only the ENTRY decision for this traversal changes.
    // Optional on the interface (tokenStorage.ts) — a caller-supplied
    // TokenStorage that doesn't implement it is treated exactly like one
    // that resolves null (fail CLOSED / forces online), never like "no cap".
    const lastRefreshAt = (await tokenStorage.getLastRefreshAt?.()) ?? null;
    const isWithinMaxOffline =
      lastRefreshAt !== null && now() - lastRefreshAt <= MAX_OFFLINE_MS;
    if (!isWithinMaxOffline) {
      return { kind: 'unauth_entry', reason: 'max_offline_exceeded' };
    }
    return { kind: 'authed_entry' };
  }

  if (refreshResult.ok) {
    // 200 — persist the ROTATED pair (MUST — SEC-AL-4), then AUTHED_ENTRY.
    // Task #117 robustness fix (appsec 🟡): tokenStorage.save() can THROW
    // (e.g. a keychain write failure). An unhandled throw here would
    // propagate out of this function and leave the caller's REFRESHING
    // spinner permanently stuck (Retry disabled, busy=true) — a soft-locked
    // dead state, even though nothing insecure happened. Route a save
    // failure to the SAME lock_error surface as a non-401 5xx refresh
    // response: tokens may or may not be persisted, but the user gets
    // Retry/password instead of a frozen spinner. This is still fail-CLOSED
    // — authed_entry is NEVER returned when the save didn't provably
    // succeed, and an un-persisted-but-rotated token simply means the next
    // cold start presents the now-stale old token, which the refresh_401
    // path already handles safely.
    try {
      await tokenStorage.save(refreshResult.tokens);
    } catch {
      return { kind: 'lock_error' };
    }
    return { kind: 'authed_entry' };
  }

  if (refreshResult.status === 401) {
    // Genuinely expired/revoked/reused -> FULL performLogout teardown,
    // UNCONDITIONALLY, BEFORE routing to Login (SEC-AL-4 / §4.5.4 BINDING).
    await performFullTeardown();
    return { kind: 'unauth_entry', reason: 'refresh_401' };
  }

  // Non-401 (server responded, e.g. 500/502/503) — distinct `error` surface.
  // NOT a network error, NOT a 401: tokens kept, no teardown (§4.5 step 6).
  return { kind: 'lock_error' };
}
