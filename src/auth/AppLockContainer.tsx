/**
 * AppLockContainer — React wiring for the cold-start bootstrap gate
 * (Task #117 Phase 1).
 *
 * Drives `runColdStartBootstrap` (coldStartBootstrap.ts, pure logic) on
 * mount and on every `Retry` tap, renders `AppLockScreen` (a pure,
 * health-data-free shell, SEC-AL-7) for every transient/resting state, and
 * invokes exactly ONE of the two navigation callbacks on a terminal
 * outcome:
 *   - `onAuthed()`  — outcome.kind === 'authed_entry'   -> caller resets to MainTabs
 *   - `onUnauth()`  — outcome.kind === 'unauth_entry'   -> caller resets to Welcome/Login
 *
 * SEC-AL-2 / INV-AL-1 (gate-before-data): `onAuthed` fires ONLY after
 * `runColdStartBootstrap` resolves with `authed_entry` — i.e. strictly
 * after the biometric gate AND the silent refresh have both completed. No
 * health screen may be reachable before this container calls `onAuthed`
 * (RootNavigator.tsx wires `onAuthed` to a `navigation.reset` — no earlier
 * path exists).
 *
 * `onUsePassword` (the "sign in with password" escape hatch, §4.6.1) is
 * exposed as a THIRD callback distinct from `onUnauth`: `onUnauth` is
 * reserved for AUTOMATIC terminal transitions (no-token / latch / NONE /
 * THROW / 401) so callers can tell "the gate itself decided this session is
 * over" apart from "the mother explicitly chose the password path while a
 * still-valid stored session exists" (§4.6.1 — tokens are NOT cleared on
 * the manual password escape, unlike the automatic teardown-and-clear 401
 * path). Both ultimately navigate to the SAME Login screen at the call
 * site, but keeping them distinct preserves the semantic difference the
 * spec draws (§4.5 step 4 vs §4.6).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppLockScreen, type AppLockVisualState } from './AppLockScreen';
import { runColdStartBootstrap, type ColdStartState, type RunColdStartBootstrapDeps } from './coldStartBootstrap';
import type { TokenStorage } from './tokenStorage';
import type { DeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { createRealDeviceAuthAdapter } from '../accountRights/deviceAuthAdapter';
import { createAuthClient, type AuthClient } from './authApiClient';
import { performLogout } from './performLogout';
import { buildCommonLogoutDeps } from './buildLogoutDeps';

// ─── Lazy production singletons (mirrors DoctorPdfScreen.tsx's pattern —
// dynamic-require-backed native modules must not construct at module-eval
// time, which would crash Jest) ────────────────────────────────────────────

let _deviceAuth: DeviceAuthAdapter | null = null;
function getDeviceAuth(): DeviceAuthAdapter {
  if (!_deviceAuth) _deviceAuth = createRealDeviceAuthAdapter();
  return _deviceAuth;
}

export interface AppLockContainerProps {
  tokenStorage: TokenStorage;
  apiBaseUrl: string;
  /** Called ONCE, exactly when the silent restore completes (refresh 200). Caller resets to MainTabs. */
  onAuthed: () => void;
  /** Called ONCE on an AUTOMATIC terminal unauth transition (no-token/latch/NONE/THROW/401). Caller resets to Welcome/Login. */
  onUnauth: () => void;
  /** Injectable device-auth adapter — defaults to the real singleton. Tests inject a mock. */
  deviceAuth?: DeviceAuthAdapter;
  /** Injectable auth client subset — defaults to createAuthClient(apiBaseUrl). Tests inject a mock. */
  authClient?: Pick<AuthClient, 'refresh'>;
  /** Injectable full-teardown runner (SEC-AL-4) — defaults to the real performLogout + buildCommonLogoutDeps. */
  performFullTeardown?: () => Promise<void>;
  /** Metadata-only THROW-degrade telemetry sink (§8). Defaults to a no-op (wire a real sink at the app root if/when one exists). */
  telemetry?: RunColdStartBootstrapDeps['telemetry'];
}

/** Maps the pure coldStartBootstrap intermediate state to the screen's visual state. */
function toVisualState(state: ColdStartState): AppLockVisualState {
  return state;
}

export function AppLockContainer({
  tokenStorage,
  apiBaseUrl,
  onAuthed,
  onUnauth,
  deviceAuth,
  authClient,
  performFullTeardown,
  telemetry,
}: AppLockContainerProps): React.JSX.Element {
  const [visualState, setVisualState] = useState<AppLockVisualState>('BOOTSTRAP');
  const [lockoutPromoted, setLockoutPromoted] = useState(false);
  const [busy, setBusy] = useState(true);
  const failCountRef = useRef(0);
  // Guards against a stale/late traversal racing a newer Retry tap or an
  // unmount (INV-AL-5 — no double-prompt/double-refresh; also avoids
  // setState-after-unmount warnings).
  const traversalIdRef = useRef(0);
  const mountedRef = useRef(true);

  const authClientRef = useRef<Pick<AuthClient, 'refresh'> | null>(authClient ?? null);
  if (!authClientRef.current) {
    authClientRef.current = createAuthClient(apiBaseUrl);
  }

  const performFullTeardownRef = useRef<(() => Promise<void>) | null>(performFullTeardown ?? null);
  if (!performFullTeardownRef.current) {
    performFullTeardownRef.current = async () => {
      await new Promise<void>((resolve) => {
        void performLogout({
          clearTokens: () => tokenStorage.clear(),
          ...buildCommonLogoutDeps(),
          onComplete: () => resolve(),
        });
      });
    };
  }

  const runTraversal = useCallback(async () => {
    const myId = ++traversalIdRef.current;
    setBusy(true);
    // Task #117 robustness fix (appsec 🟡, defense-in-depth backstop): the
    // pure state machine already wraps its own known-throwable I/O (e.g.
    // tokenStorage.save() after a refresh 200), but this try/catch ensures
    // that ANY unexpected throw escaping runColdStartBootstrap still routes
    // to the lock_error surface (Retry/password) instead of leaving the
    // caller stuck on the REFRESHING spinner forever (busy=true, Retry
    // disabled = a dead state). Never resolves to authed_entry on a throw —
    // stays fail-CLOSED.
    let outcome: Awaited<ReturnType<typeof runColdStartBootstrap>>;
    try {
      outcome = await runColdStartBootstrap({
        tokenStorage,
        deviceAuth: deviceAuth ?? getDeviceAuth(),
        authClient: authClientRef.current!,
        telemetry: telemetry ?? (() => {}),
        performFullTeardown: performFullTeardownRef.current!,
        priorFailCount: failCountRef.current,
        onStateChange: (s) => {
          if (myId !== traversalIdRef.current || !mountedRef.current) return;
          setVisualState(toVisualState(s));
        },
      });
    } catch {
      if (myId !== traversalIdRef.current || !mountedRef.current) return;
      setVisualState('ERROR');
      setBusy(false);
      return;
    }

    if (myId !== traversalIdRef.current || !mountedRef.current) return;

    switch (outcome.kind) {
      case 'authed_entry':
        failCountRef.current = 0;
        setBusy(false);
        onAuthed();
        return;
      case 'unauth_entry':
        failCountRef.current = 0;
        setBusy(false);
        onUnauth();
        return;
      case 'lock_cancelled':
        failCountRef.current = outcome.failCount;
        setLockoutPromoted(outcome.primaryAction === 'password');
        setVisualState('CANCELLED');
        setBusy(false);
        return;
      case 'lock_offline':
        setVisualState('OFFLINE');
        setBusy(false);
        return;
      case 'lock_error':
        setVisualState('ERROR');
        setBusy(false);
        return;
    }
  }, [tokenStorage, deviceAuth, telemetry, onAuthed, onUnauth]);

  useEffect(() => {
    mountedRef.current = true;
    void runTraversal();
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRetry = useCallback(() => {
    if (busy) return; // INV-AL-5 — disabled while a prompt/refresh is in flight
    void runTraversal();
  }, [busy, runTraversal]);

  const handleUsePassword = useCallback(() => {
    // §4.6.1 — navigates to Login WITHOUT clearing stored tokens.
    onUnauth();
  }, [onUnauth]);

  return (
    <AppLockScreen
      state={visualState}
      lockoutPromoted={lockoutPromoted}
      busy={busy}
      onRetry={handleRetry}
      onUsePassword={handleUsePassword}
    />
  );
}
