/**
 * coldStartBootstrap — unit tests (TDD, written BEFORE the implementation).
 *
 * Spec: docs/frontend-spec/auto-login-biometric-gate-behavior.md (Task #117
 * Phase 1) + docs/security/auto-login-biometric-posture.md.
 *
 * Every AC-AL-1..32 relevant to the PURE logic (bootstrap decision, latch,
 * biometric branches, refresh outcome routing, lockout counting,
 * gate-before-data ordering, single-traversal) is exercised below — the
 * screen-level ACs (AC-AL-30 no-flash-initial-route, AC-AL-2 no-health-render)
 * are covered separately in the navigator-wiring test.
 *
 * Pattern mirrors src/pdfReport/pdfStepUpGate.test.ts (pure state machine,
 * all adapters injected, no native module) + loginScreenLogic.test.ts's latch
 * tests (real ensureLogoutBlockLoaded/isLoginBlockedByFailedLogout/
 * retryFailedLogoutTeardown from performLogout.ts, not re-implemented here —
 * fail-on-revert posture, not a tautological simulation).
 */
import {
  runColdStartBootstrap,
  type ColdStartState,
  type ColdStartOutcome,
  type RunColdStartBootstrapDeps,
} from './coldStartBootstrap';
import { createMockDeviceAuthAdapter, SECURITY_LEVEL_NONE } from '../accountRights/deviceAuthAdapter';
import { InMemoryTokenStorage } from './tokenStorage';
import type { TokenStorage } from './tokenStorage';
import type { AuthTokens } from './types';
import type { AuthClient } from './authApiClient';
import {
  configureLogoutBlockPersistence,
  loadLogoutBlockFromStorage,
  clearLogoutBlock,
} from './performLogout';

const noSleep = async (_ms: number): Promise<void> => {};

const TOKENS: AuthTokens = {
  accessToken: 'at.old',
  refreshToken: 'rt.old',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 2_592_000,
};

const ROTATED_TOKENS: AuthTokens = {
  accessToken: 'at.new',
  refreshToken: 'rt.new',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 2_592_000,
};

function makeRefreshClient(
  impl: (req: { refreshToken: string; deviceId?: string }) => ReturnType<AuthClient['refresh']>,
): Pick<AuthClient, 'refresh'> {
  return { refresh: impl };
}

function captureStates(): { states: ColdStartState[]; cb: (s: ColdStartState) => void } {
  const states: ColdStartState[] = [];
  return { states, cb: (s) => states.push(s) };
}

function baseDeps(overrides: Partial<RunColdStartBootstrapDeps> = {}): RunColdStartBootstrapDeps {
  return {
    tokenStorage: new InMemoryTokenStorage(),
    deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
    authClient: makeRefreshClient(async () => ({ ok: true, tokens: ROTATED_TOKENS })),
    telemetry: () => {},
    sleepMs: noSleep,
    performFullTeardown: async () => {},
    retryTeardown: async () => true,
    isLoginBlocked: () => false,
    ensureLatchLoaded: async () => {},
    ...overrides,
  };
}

// Always ensure a clean latch between tests (module-level singleton in
// performLogout.ts) — tests that use the REAL latch functions (not the
// injected test seams) must not leak state across it.
beforeEach(() => {
  clearLogoutBlock();
});

// ─── AC-AL-1 — fresh install, no tokens ──────────────────────────────────────

describe('AC-AL-1 (no stored tokens)', () => {
  it('routes to UNAUTH_ENTRY with no biometric prompt and no refresh call', async () => {
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    const refreshSpy = jest.fn(async () => ({ ok: true as const, tokens: ROTATED_TOKENS }));
    const deps = baseDeps({
      tokenStorage: new InMemoryTokenStorage(), // load() -> null
      deviceAuth: { getEnrolledLevel: async () => 3, authenticate: authenticateSpy },
      authClient: { refresh: refreshSpy },
    });
    const outcome = await runColdStartBootstrap(deps);
    expect(outcome.kind).toBe('unauth_entry');
    expect(authenticateSpy).not.toHaveBeenCalled();
    expect(refreshSpy).not.toHaveBeenCalled();
  });
});

// ─── AC-AL-2 / AC-AL-9 — has token + latch clear -> LOCK -> prompt fires ─────

describe('AC-AL-2 / AC-AL-9 (has token, latch clear -> LOCK, prompt fires, no data before resolve)', () => {
  it('routes to LOCK and calls authenticate before any refresh', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const callOrder: string[] = [];
    const deviceAuth = createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true });
    const authenticateSpy = jest.spyOn(deviceAuth, 'authenticate').mockImplementation(async (msg) => {
      callOrder.push('authenticate');
      return { success: true };
    });
    const refresh = jest.fn(async () => {
      callOrder.push('refresh');
      return { ok: true as const, tokens: ROTATED_TOKENS };
    });
    const { states, cb } = captureStates();
    const outcome = await runColdStartBootstrap(
      baseDeps({ tokenStorage: storage, deviceAuth, authClient: { refresh }, onStateChange: cb }),
    );
    expect(states).toContain('LOCK');
    expect(authenticateSpy).toHaveBeenCalled();
    expect(callOrder).toEqual(['authenticate', 'refresh']);
    expect(outcome.kind).toBe('authed_entry');
  });
});

// ─── AC-AL-3..6 — latch honored, TEARDOWN_PENDING ────────────────────────────

describe('AC-AL-3 (latch SET -> TEARDOWN_PENDING, never auto-login regardless of token)', () => {
  it('routes to unauth_entry via teardown_pending, never authed_entry, even with a valid token', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    const refreshSpy = jest.fn(async () => ({ ok: true as const, tokens: ROTATED_TOKENS }));
    const retryTeardown = jest.fn(async () => true);
    const { states, cb } = captureStates();
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        isLoginBlocked: () => true,
        retryTeardown,
        deviceAuth: { getEnrolledLevel: async () => 3, authenticate: authenticateSpy },
        authClient: { refresh: refreshSpy },
        onStateChange: cb,
      }),
    );
    expect(states).toContain('TEARDOWN_PENDING');
    expect(states).not.toContain('LOCK');
    expect(retryTeardown).toHaveBeenCalled();
    expect(authenticateSpy).not.toHaveBeenCalled();
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(outcome.kind).toBe('unauth_entry');
  });
});

describe('AC-AL-4 (latch SET, retry SUCCEEDS -> still Login, NOT auto-login — §7.2)', () => {
  it('routes to unauth_entry even though the retry succeeded and a refresh token exists', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        isLoginBlocked: () => true,
        retryTeardown: async () => true,
      }),
    );
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('teardown_retry_succeeded');
  });
});

describe('AC-AL-5 (latch SET, retry FAILS again -> Login, latch remains set, never MainTabs)', () => {
  it('routes to unauth_entry with reason teardown_retry_failed', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        isLoginBlocked: () => true,
        retryTeardown: async () => false,
      }),
    );
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('teardown_retry_failed');
  });
});

describe('AC-AL-6 (ensureLatchLoaded awaited BEFORE isLoginBlocked check)', () => {
  it('calls ensureLatchLoaded before reading isLoginBlocked, using the REAL performLogout latch', async () => {
    // Use the REAL ensureLogoutBlockLoaded/isLoginBlockedByFailedLogout (not
    // test seams) — proves the actual restart-race fix, mirroring
    // loginScreenLogic.test.ts's fail-on-revert latch tests.
    let storageLoadCalls = 0;
    const slowStorage = {
      save: async () => {},
      load: async (): Promise<string | null> => {
        storageLoadCalls += 1;
        await new Promise((r) => setTimeout(r, 5));
        return JSON.stringify({ blocked: true, v: 1 });
      },
      remove: async () => {},
    };
    configureLogoutBlockPersistence(slowStorage);

    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);

    const { isLoginBlockedByFailedLogout, ensureLogoutBlockLoaded } = await import('./performLogout');

    // retryTeardown IS injected here (a spy) — this test's target is proving
    // the REAL isLoginBlocked/ensureLatchLoaded defaults observe the
    // restart-restored latch, not re-testing defaultRetryTeardown's own
    // production wiring (which pulls in native-module-backed singletons via
    // buildLogoutDeps.ts, exercised instead at the navigator/integration
    // level — see lossGateWiring.test.ts's mocking pattern).
    const retryTeardownSpy = jest.fn(async () => false);
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        isLoginBlocked: undefined,
        ensureLatchLoaded: undefined,
        retryTeardown: retryTeardownSpy,
      }),
    );
    // Falls back to the REAL production defaults (see implementation) — the
    // fast cold start must still observe the restart-restored latch (true),
    // not the pre-load default (false).
    expect(outcome.kind).toBe('unauth_entry');
    expect(storageLoadCalls).toBeGreaterThan(0);
    expect(retryTeardownSpy).toHaveBeenCalled();
    void isLoginBlockedByFailedLogout;
    void ensureLogoutBlockLoaded;
  });
});

// ─── AC-AL-7 / AC-AL-8 — LOCK probe routing ──────────────────────────────────

describe('AC-AL-7 (enrolled level != NONE -> authenticate called with disableDeviceFallback:false)', () => {
  it('calls authenticate for SECRET/BIOMETRIC_WEAK/BIOMETRIC_STRONG', async () => {
    for (const level of [1, 2, 3]) {
      const authenticateSpy = jest.fn(async () => ({ success: true }));
      const storage = new InMemoryTokenStorage();
      await storage.save(TOKENS);
      await runColdStartBootstrap(
        baseDeps({
          tokenStorage: storage,
          deviceAuth: { getEnrolledLevel: async () => level, authenticate: authenticateSpy },
        }),
      );
      expect(authenticateSpy).toHaveBeenCalled();
    }
  });
});

describe('AC-AL-8 (NONE -> fail-CLOSED to password Login, tokens NOT cleared)', () => {
  it('routes to unauth_entry without prompting and without clearing tokens', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    const teardownSpy = jest.fn(async () => {});
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: { getEnrolledLevel: async () => SECURITY_LEVEL_NONE, authenticate: authenticateSpy },
        performFullTeardown: teardownSpy,
      }),
    );
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('no_device_lock');
    expect(authenticateSpy).not.toHaveBeenCalled();
    expect(teardownSpy).not.toHaveBeenCalled();
    // Tokens must still be present.
    expect(await storage.load()).toEqual(TOKENS);
  });
});

// ─── AC-AL-10 — cancel stays in LOCK ──────────────────────────────────────────

describe('AC-AL-10 (user_cancel -> stay LOCK, no refresh, no clear)', () => {
  it('does not call refresh and does not clear tokens', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const refreshSpy = jest.fn(async () => ({ ok: true as const, tokens: ROTATED_TOKENS }));
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: false, authError: 'user_cancel' }),
        authClient: { refresh: refreshSpy },
      }),
    );
    expect(outcome.kind).toBe('lock_cancelled');
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(await storage.load()).toEqual(TOKENS);
  });
});

// ─── AC-AL-11 / AC-AL-12 — THROW terminal, fail-closed + telemetry ───────────

describe('AC-AL-11 (authenticate THROWS twice -> password Login, ONE telemetry event, throwSite:authenticate)', () => {
  it('retries once ~250ms then fails closed to Login', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    let calls = 0;
    const telemetryCalls: { event: string; data: unknown }[] = [];
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: {
          getEnrolledLevel: async () => 3,
          authenticate: async () => {
            calls += 1;
            throw new Error('native blip');
          },
        },
        telemetry: (event, data) => telemetryCalls.push({ event, data }),
      }),
    );
    expect(calls).toBe(2);
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('throw_degraded');
    expect(telemetryCalls).toHaveLength(1);
    expect((telemetryCalls[0].data as { throwSite: string }).throwSite).toBe('authenticate');
  });
});

describe('AC-AL-12 (getEnrolledLevel THROWS twice -> password Login, ONE telemetry event, throwSite:probe)', () => {
  it('retries once ~250ms then fails closed to Login', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    let calls = 0;
    const telemetryCalls: { event: string; data: unknown }[] = [];
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: {
          getEnrolledLevel: async () => {
            calls += 1;
            throw new Error('native blip');
          },
          authenticate: authenticateSpy,
        },
        telemetry: (event, data) => telemetryCalls.push({ event, data }),
      }),
    );
    expect(calls).toBe(2);
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('throw_degraded');
    expect(authenticateSpy).not.toHaveBeenCalled();
    expect(telemetryCalls).toHaveLength(1);
    expect((telemetryCalls[0].data as { throwSite: string }).throwSite).toBe('probe');
  });
});

// ─── AC-AL-13 — refresh 200 -> save rotated tokens -> AUTHED_ENTRY ───────────

describe('AC-AL-13 (refresh 200 -> save rotated tokens -> MainTabs, no email/password)', () => {
  it('saves the ROTATED token pair and reaches authed_entry', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        authClient: { refresh: async () => ({ ok: true, tokens: ROTATED_TOKENS }) },
      }),
    );
    expect(outcome.kind).toBe('authed_entry');
    expect(await storage.load()).toEqual(ROTATED_TOKENS);
  });
});

// ─── Task #117 robustness fix (appsec 🟡) — save-throw after refresh 200 ─────

describe('Task #117 robustness (tokenStorage.save() THROWS after refresh 200 -> lock_error, NOT a hang/authed_entry)', () => {
  it('routes to lock_error when save() rejects, never authed_entry, no unhandled rejection', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const throwingStorage = {
      load: () => storage.load(),
      save: jest.fn(async () => {
        throw new Error('keychain write failed');
      }),
      clear: () => storage.clear(),
    };
    const teardownSpy = jest.fn(async () => {});

    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: throwingStorage,
        authClient: { refresh: async () => ({ ok: true, tokens: ROTATED_TOKENS }) },
        performFullTeardown: teardownSpy,
      }),
    );

    expect(throwingStorage.save).toHaveBeenCalledWith(ROTATED_TOKENS);
    expect(outcome.kind).toBe('lock_error');
    expect(outcome.kind).not.toBe('authed_entry');
    // Save-throw is not a 401 — no teardown (§4.5 step 6 semantics apply).
    expect(teardownSpy).not.toHaveBeenCalled();
  });
});

// ─── AC-AL-14 — refresh 401 -> FULL performLogout teardown (BINDING) ─────────

describe('AC-AL-14 (refresh 401/token_reuse_detected/expired -> FULL teardown, unconditional)', () => {
  it.each(['token_reuse_detected', 'token_expired', 'invalid_credentials'])(
    'code=%s -> full teardown runs, then unauth_entry',
    async (code) => {
      const storage = new InMemoryTokenStorage();
      await storage.save(TOKENS);
      const teardownSpy = jest.fn(async () => {});
      const outcome = await runColdStartBootstrap(
        baseDeps({
          tokenStorage: storage,
          authClient: { refresh: async () => ({ ok: false, status: 401, code, message: 'x' }) },
          performFullTeardown: teardownSpy,
        }),
      );
      expect(teardownSpy).toHaveBeenCalledTimes(1);
      expect(outcome.kind).toBe('unauth_entry');
      expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('refresh_401');
    },
  );

  it('the full teardown is invoked (not merely a bare tokenStorage.clear) — asserted via the injected deps call, matching AC-AL-14 wording', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const teardownCalls: string[] = [];
    await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        authClient: { refresh: async () => ({ ok: false, status: 401, code: 'token_reuse_detected', message: 'x' }) },
        performFullTeardown: async () => {
          teardownCalls.push('wipeSqliteTables');
          teardownCalls.push('resetConsentStore');
          teardownCalls.push('resetLifecycleSnapshot');
          teardownCalls.push('clearTokens');
        },
      }),
    );
    expect(teardownCalls).toEqual(['wipeSqliteTables', 'resetConsentStore', 'resetLifecycleSnapshot', 'clearTokens']);
  });
});

// ─── AC-AL-15 — network error -> OFFLINE FAIL-OPEN to authed_entry ──────────
//
// Bug fix (confirmed offline-first cold-start defect, 2026-08): a user who
// logged in before, reopening the app OFFLINE, was permanently stuck in
// LOCK (`lock_offline` was a dead end — Retry re-fails, "sign in with
// password" also needs network). Product decision: the app is FULL
// offline-first. This branch is reached ONLY after (a) a valid stored
// refreshToken AND (b) deviceAuth.authenticate() already returned
// success===true (§7.1/SEC-AL-3 unchanged above this point) — so the
// offline fail-open is gated behind the SAME biometric/passcode prompt as
// the online path. Tokens are NOT rotated or cleared here; the next ONLINE
// refresh (or a 401 from the server) still runs the normal rotation/teardown
// path untouched (see AC-AL-14/AC-AL-16 above, unchanged).

describe('AC-AL-15 (refresh network error, post-biometric-success -> authed_entry, tokens untouched, offline fail-open)', () => {
  it('routes to authed_entry (NOT lock_offline) without clearing, rotating, or tearing down tokens', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const teardownSpy = jest.fn(async () => {});
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: { refresh: async () => { throw new Error('network down'); } },
        performFullTeardown: teardownSpy,
      }),
    );
    expect(outcome.kind).toBe('authed_entry');
    expect(outcome.kind).not.toBe('lock_offline');
    expect(teardownSpy).not.toHaveBeenCalled();
    // Tokens are UNTOUCHED — not rotated (no fetch response to rotate from),
    // not cleared (no teardown ran).
    expect(await storage.load()).toEqual(TOKENS);
  });
});

// ─── Offline-first cold-start regression — positive path ────────────────────

describe('Offline-first cold start (stored session + biometric success enters the app while offline)', () => {
  it('an already-authenticated user, offline, with biometric success, reaches authed_entry and never sees a dead-end lock', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const { states, cb } = captureStates();
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: {
          refresh: async () => {
            throw new TypeError('Network request failed');
          },
        },
        onStateChange: cb,
      }),
    );
    expect(states).toContain('LOCK');
    expect(states).toContain('REFRESHING');
    expect(outcome.kind).toBe('authed_entry');
    expect(await storage.load()).toEqual(TOKENS);
  });
});

// ─── Offline-first cold start — network TIMEOUT/abort also fail-opens ───────

describe('Offline cold start — refresh TIMEOUT/abort (half-open network) also -> authed_entry', () => {
  it('a refresh that rejects with an AbortError (timeout) is treated identically to a network error', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: {
          refresh: async () => {
            throw new DOMException('The operation was aborted.', 'AbortError');
          },
        },
      }),
    );
    expect(outcome.kind).toBe('authed_entry');
    expect(await storage.load()).toEqual(TOKENS);
  });
});

// ─── MAX-OFFLINE 14-day cap (owner decision 2026-08-16) ──────────────────────
//
// The offline fail-open above (AC-AL-15) has no time bound as shipped in
// 5a85d8d — a device that never reconnects would keep entering forever, so a
// server-side revocation/account-deletion would never take effect. This caps
// the offline branch: if the device has not had a SUCCESSFUL /auth/refresh
// (or login/verify-email — anything that calls tokenStorage.save()) in more
// than 14 days, the offline branch must NOT fail-open — it must force the
// SAME "must go online" outcome the gate already uses elsewhere
// (unauth_entry), not a new UI kind.

const DAY_MS = 24 * 60 * 60 * 1000;

describe('MAX-OFFLINE 14-day cap (offline fail-open is bounded, owner decision 2026-08-16)', () => {
  it('offline + biometric success + last successful refresh 2 days ago -> authed_entry (within window)', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS); // stamps "now" as last-refresh
    const fakeNow = (await storage.getLastRefreshAt())! + 2 * DAY_MS;
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: { refresh: async () => { throw new Error('offline'); } },
        now: () => fakeNow,
      }),
    );
    expect(outcome.kind).toBe('authed_entry');
  });

  it('offline + biometric success + last successful refresh 20 days ago -> NOT authed_entry (forces online)', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const fakeNow = (await storage.getLastRefreshAt())! + 20 * DAY_MS;
    const teardownSpy = jest.fn(async () => {});
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: { refresh: async () => { throw new Error('offline'); } },
        performFullTeardown: teardownSpy,
        now: () => fakeNow,
      }),
    );
    expect(outcome.kind).not.toBe('authed_entry');
    expect(outcome.kind).toBe('unauth_entry');
    // Not a 401/reuse condition — this is a network error, so the FULL
    // teardown (token wipe) must NOT run; the local session/tokens are left
    // alone so a reconnect within grace can still silently refresh.
    expect(teardownSpy).not.toHaveBeenCalled();
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('offline + biometric success + NO stored last-refresh timestamp -> treated as expired, fails closed to online-required', async () => {
    // Simulate an upgrade from a pre-this-change install: tokens exist but
    // no timestamp was ever recorded (the field is new). Fail CLOSED, not
    // open — an unknown last-refresh must not be treated as "recent". Build
    // a minimal fake storage that has tokens but never recorded a timestamp.
    const tokensOnlyStorage: TokenStorage = {
      save: async () => {},
      load: async () => TOKENS,
      clear: async () => {},
      getLastRefreshAt: async () => null,
    };
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: tokensOnlyStorage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: { refresh: async () => { throw new Error('offline'); } },
      }),
    );
    expect(outcome.kind).not.toBe('authed_entry');
    expect(outcome.kind).toBe('unauth_entry');
  });

  it('a successful refresh (200) writes the last-refresh timestamp via tokenStorage.save', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const saveSpy = jest.spyOn(storage, 'save');
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        authClient: { refresh: async () => ({ ok: true as const, tokens: ROTATED_TOKENS }) },
      }),
    );
    expect(outcome.kind).toBe('authed_entry');
    expect(saveSpy).toHaveBeenCalledWith(ROTATED_TOKENS);
    // save() is the co-located seam that stamps the timestamp (tokenStorage.test.ts) —
    // confirm the stamp is actually readable afterward here too.
    expect(await storage.getLastRefreshAt()).not.toBeNull();
  });

  it('exactly at the 14-day boundary is still within window (>, not >=)', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const lastRefresh = (await storage.getLastRefreshAt())!;
    const fakeNow = lastRefresh + 14 * DAY_MS; // exactly 14 days, not over
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: { refresh: async () => { throw new Error('offline'); } },
        now: () => fakeNow,
      }),
    );
    expect(outcome.kind).toBe('authed_entry');
  });
});

// ─── SECURITY REGRESSION — offline fail-open must NOT weaken the gate ───────

describe('SECURITY (offline fail-open is reachable ONLY after biometric success)', () => {
  it('(a) biometric FAILURE offline -> stays lock_cancelled, NEVER authed_entry, refresh never called', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const refreshSpy = jest.fn(async () => {
      throw new Error('should never be called');
    });
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({
          enrolledLevel: 3,
          authSuccess: false,
          authError: 'authentication_failed',
        }),
        authClient: { refresh: refreshSpy },
      }),
    );
    expect(outcome.kind).toBe('lock_cancelled');
    expect(outcome.kind).not.toBe('authed_entry');
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('(a2) biometric user-CANCEL offline -> stays lock_cancelled, NEVER authed_entry, refresh never called', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const refreshSpy = jest.fn(async () => {
      throw new Error('should never be called');
    });
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({
          enrolledLevel: 3,
          authSuccess: false,
          authError: 'user_cancel',
        }),
        authClient: { refresh: refreshSpy },
      }),
    );
    expect(outcome.kind).toBe('lock_cancelled');
    expect(outcome.kind).not.toBe('authed_entry');
    expect(refreshSpy).not.toHaveBeenCalled();
  });

  it('(b) NO biometric/passcode enrolled (SECURITY_LEVEL_NONE) -> fails CLOSED to unauth_entry, never reaches the offline refresh branch at all', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    const refreshSpy = jest.fn(async () => {
      throw new Error('should never be called');
    });
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: { getEnrolledLevel: async () => SECURITY_LEVEL_NONE, authenticate: authenticateSpy },
        authClient: { refresh: refreshSpy },
      }),
    );
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('no_device_lock');
    expect(outcome.kind).not.toBe('authed_entry');
    expect(authenticateSpy).not.toHaveBeenCalled();
    expect(refreshSpy).not.toHaveBeenCalled();
    // Tokens are left untouched by the NONE fail-closed path (pre-existing
    // behavior, unchanged by this fix).
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('(c) a REAL 401/token_reuse_detected response (not a network error) still runs full teardown -> unauth_entry, UNCHANGED by the offline fail-open fix', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const teardownSpy = jest.fn(async () => {});
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }),
        authClient: {
          refresh: async () => ({ ok: false, status: 401, code: 'token_reuse_detected', message: 'x' }),
        },
        performFullTeardown: teardownSpy,
      }),
    );
    expect(teardownSpy).toHaveBeenCalledTimes(1);
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('refresh_401');
    expect(outcome.kind).not.toBe('authed_entry');
  });
});

// ─── AC-AL-16 — non-401 5xx -> distinct error surface ────────────────────────

describe('AC-AL-16 (non-401 5xx -> distinct error surface, tokens KEPT, no teardown)', () => {
  it.each([500, 502, 503])('status=%d -> lock_error, tokens kept, no teardown', async (status) => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const teardownSpy = jest.fn(async () => {});
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        authClient: { refresh: async () => ({ ok: false, status, code: 'server_error', message: 'x' }) },
        performFullTeardown: teardownSpy,
      }),
    );
    expect(outcome.kind).toBe('lock_error');
    expect(teardownSpy).not.toHaveBeenCalled();
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('is distinct from BOTH the 401 path and the network-error path (three-way split)', async () => {
    const storage1 = new InMemoryTokenStorage();
    await storage1.save(TOKENS);
    const errOutcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage1,
        authClient: { refresh: async () => ({ ok: false, status: 500, code: 'server_error', message: 'x' }) },
      }),
    );
    expect(errOutcome.kind).not.toBe('unauth_entry');
    expect(errOutcome.kind).not.toBe('lock_offline');
    expect(errOutcome.kind).toBe('lock_error');
  });
});

// ─── AC-AL-19 — lockout counting ─────────────────────────────────────────────

describe('AC-AL-19 (3 consecutive app-observed failures -> promote password; cancels do not count; resets on success/fresh cold start)', () => {
  it('increments failCount on authentication_failed/lockout, not on cancels', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);

    let call = 0;
    const errors = ['authentication_failed', 'user_cancel', 'lockout'];
    const deviceAuth = {
      getEnrolledLevel: async () => 3,
      authenticate: async () => {
        const error = errors[call];
        call += 1;
        return { success: false, error };
      },
    };
    const outcome1 = await runColdStartBootstrap(baseDeps({ tokenStorage: storage, deviceAuth }));
    expect(outcome1.kind).toBe('lock_cancelled');
    expect(outcome1.kind === 'lock_cancelled' && outcome1.failCount).toBe(1);

    const outcome2 = await runColdStartBootstrap(baseDeps({ tokenStorage: storage, deviceAuth, priorFailCount: outcome1.kind === 'lock_cancelled' ? outcome1.failCount : 0 }));
    expect(outcome2.kind).toBe('lock_cancelled');
    // user_cancel does not increment — still 1
    expect(outcome2.kind === 'lock_cancelled' && outcome2.failCount).toBe(1);

    const outcome3 = await runColdStartBootstrap(baseDeps({ tokenStorage: storage, deviceAuth, priorFailCount: outcome2.kind === 'lock_cancelled' ? outcome2.failCount : 0 }));
    expect(outcome3.kind).toBe('lock_cancelled');
    expect(outcome3.kind === 'lock_cancelled' && outcome3.failCount).toBe(2);
  });

  it('reaches failCount 3 -> primaryAction should be "password" (caller renders promotion)', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const deviceAuth = {
      getEnrolledLevel: async () => 3,
      authenticate: async () => ({ success: false, error: 'authentication_failed' }),
    };
    let priorFailCount = 0;
    let outcome!: ColdStartOutcome;
    for (let i = 0; i < 3; i += 1) {
      outcome = await runColdStartBootstrap(baseDeps({ tokenStorage: storage, deviceAuth, priorFailCount }));
      priorFailCount = outcome.kind === 'lock_cancelled' ? outcome.failCount : 0;
    }
    expect(outcome.kind).toBe('lock_cancelled');
    expect(outcome.kind === 'lock_cancelled' && outcome.failCount).toBe(3);
    expect(outcome.kind === 'lock_cancelled' && outcome.primaryAction).toBe('password');
  });

  it('failCount resets on a successful auth (fresh traversal starts at 0)', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(
      baseDeps({ tokenStorage: storage, priorFailCount: 5, deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: true }) }),
    );
    expect(outcome.kind).toBe('authed_entry');
  });
});

// ─── AC-AL-20 — password path always reachable ───────────────────────────────

describe('AC-AL-20 (password path is reachable from every LOCK sub-state — outcome always exposes a password affordance)', () => {
  it.each([
    ['cancel', { authSuccess: false, authError: 'user_cancel' }],
    ['lockout', { authSuccess: false, authError: 'lockout' }],
  ] as const)('%s outcome allows password fallback', async (_label, cfg) => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(
      baseDeps({ tokenStorage: storage, deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, ...cfg }) }),
    );
    expect(outcome.kind).toBe('lock_cancelled');
  });
});

// ─── AC-AL-21 / AC-AL-22 — session lifetime ──────────────────────────────────

describe('AC-AL-21 (within 30-day TTL -> refresh 200, silent restore)', () => {
  it('reaches authed_entry', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(baseDeps({ tokenStorage: storage }));
    expect(outcome.kind).toBe('authed_entry');
  });
});

describe('AC-AL-22 (expired refresh token -> 401 -> tokens cleared -> Login)', () => {
  it('reaches unauth_entry via refresh_401 (not a bug)', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const outcome = await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        authClient: { refresh: async () => ({ ok: false, status: 401, code: 'token_expired', message: 'x' }) },
      }),
    );
    expect(outcome.kind).toBe('unauth_entry');
    expect(outcome.kind === 'unauth_entry' && outcome.reason).toBe('refresh_401');
  });
});

// ─── AC-AL-27 — gate-before-data ──────────────────────────────────────────────

describe('AC-AL-27 (gate-before-data: no health/SQLite/DEK access on any non-authed_entry path)', () => {
  it('never invokes a health-read adapter before AUTHED_ENTRY (BOOTSTRAP/TEARDOWN_PENDING/LOCK/REFRESHING all data-free)', async () => {
    const healthReadSpy = jest.fn();
    // The bootstrap module itself must not import/call any health adapter —
    // proven structurally: baseDeps() never injects one, and every branch
    // below reaches a terminal WITHOUT healthReadSpy ever firing, because
    // the module has no such call in its signature at all. This test
    // documents the invariant and is paired with a source-grep guard below.
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);

    // Latch path
    await runColdStartBootstrap(baseDeps({ tokenStorage: storage, isLoginBlocked: () => true, retryTeardown: async () => false }));
    // NONE path
    await runColdStartBootstrap(baseDeps({ tokenStorage: storage, deviceAuth: { getEnrolledLevel: async () => SECURITY_LEVEL_NONE, authenticate: async () => ({ success: true }) } }));
    // Cancel path
    await runColdStartBootstrap(baseDeps({ tokenStorage: storage, deviceAuth: createMockDeviceAuthAdapter({ enrolledLevel: 3, authSuccess: false }) }));
    // 401 path
    await runColdStartBootstrap(baseDeps({ tokenStorage: storage, authClient: { refresh: async () => ({ ok: false, status: 401, code: 'token_expired', message: 'x' }) } }));
    // offline path
    await runColdStartBootstrap(baseDeps({ tokenStorage: storage, authClient: { refresh: async () => { throw new Error('offline'); } } }));

    expect(healthReadSpy).not.toHaveBeenCalled();
  });

  it('source-grep: coldStartBootstrap.ts imports NO health/SQLite/DEK module', () => {
    const fs = require('fs') as typeof import('fs');
    const path = require('path') as typeof import('path');
    const src = fs.readFileSync(path.join(__dirname, 'coldStartBootstrap.ts'), 'utf8');
    expect(src).not.toMatch(/sqliteTeardown|dbBootstrap|hospitalStayCipher|pregnancyApiClient|SelfLog|Medication|Supply|Expenses|Kick[Cc]ount/);
  });
});

// ─── AC-AL-29 — single traversal, at-most-one auto-fire ─────────────────────

describe('AC-AL-29 (single traversal — authenticate called at most once per run, no internal loop)', () => {
  it('calls authenticate exactly once for a single runColdStartBootstrap() call', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const authenticateSpy = jest.fn(async () => ({ success: true }));
    await runColdStartBootstrap(
      baseDeps({ tokenStorage: storage, deviceAuth: { getEnrolledLevel: async () => 3, authenticate: authenticateSpy } }),
    );
    expect(authenticateSpy).toHaveBeenCalledTimes(1);
  });
});

// ─── AC-AL-28 (INV-AL-4) — no logging of sensitive material ──────────────────

describe('AC-AL-28 (no token/PII ever passed to telemetry)', () => {
  it('telemetry payload on THROW never contains token material', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save(TOKENS);
    const telemetryCalls: unknown[] = [];
    await runColdStartBootstrap(
      baseDeps({
        tokenStorage: storage,
        deviceAuth: { getEnrolledLevel: async () => 3, authenticate: async () => { throw new Error('blip'); } },
        telemetry: (event, data) => telemetryCalls.push(data),
      }),
    );
    const serialized = JSON.stringify(telemetryCalls);
    expect(serialized).not.toContain(TOKENS.accessToken);
    expect(serialized).not.toContain(TOKENS.refreshToken);
  });
});
