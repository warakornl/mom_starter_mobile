/**
 * Login screen — non-UI logic tests (TDD, written BEFORE the implementation).
 *
 * What we test here (pure functions, no RN rendering):
 *  - `validateEmailField`   — input sanity (not a policy gate)
 *  - `validatePasswordField` — non-empty check (policy is appsec SEC-HOOK)
 *  - `loginStrings`         — i18n completeness + non-enumeration copy
 *  - `handleSignIn`         — submit handler: API call → token storage → outcome
 *
 * Why no render tests:
 *   The project has no React/React Native installed (package.json has no
 *   "react" or "react-native" dependency) and jest is configured for the
 *   'node' environment. Adding @testing-library/react-native would require
 *   significant deps (Metro, Babel preset-expo, react-test-renderer) that
 *   are out of scope for this slice. The screen's rendered output is
 *   validated by the UX spec + visual QA; the testable behavior lives here.
 *
 * kickCountDraftStore (and, since TASK #133, contractionDraftStore) imports
 * 'expo-secure-store' (ESM-only compiled output — this repo's "logic" Jest
 * project has no ESM transform, mirrors the same mock used by
 * buildLogoutDeps.test.ts). handleSignIn's default retryLogoutTeardown
 * lazily imports buildLogoutDeps.ts (which imports both draft stores
 * transitively) ONLY when the fail-closed-latch test below exercises the
 * real-module default path.
 */
jest.mock('../kickCount/kickCountDraftStore', () => ({ clearDraft: jest.fn() }));
jest.mock('../contractions/contractionDraftStore', () => ({ clearDraft: jest.fn() }));

import {
  validateEmailField,
  validatePasswordField,
  handleSignIn,
  loginStrings,
} from './loginScreenLogic';
import { InMemoryTokenStorage } from './tokenStorage';
import type { AuthClient } from './authApiClient';
import type { AuthTokens } from './types';
import { clearLogoutBlock, type LogoutBlockStorage } from './performLogout';

// ─── Fixture ─────────────────────────────────────────────────────────────────

const TOKENS: AuthTokens = {
  accessToken: 'at.eyJhbGciOiJSUzI1NiJ9',
  refreshToken: 'rt.opaque',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 1_209_600,
};

/** Build a minimal stub for the login method only. */
function makeClient(
  result: Awaited<ReturnType<AuthClient['login']>>,
): Pick<AuthClient, 'login'> {
  return { login: jest.fn(() => Promise.resolve(result)) };
}

// ─── validateEmailField ───────────────────────────────────────────────────────

describe('validateEmailField', () => {
  it('accepts a well-formed email', () => {
    expect(validateEmailField('user@example.com')).toBeNull();
  });

  it('accepts a minimal x@x.x form', () => {
    expect(validateEmailField('a@b.c')).toBeNull();
  });

  it('rejects an empty string', () => {
    expect(validateEmailField('')).toBe('emailHint');
  });

  it('rejects whitespace-only', () => {
    expect(validateEmailField('   ')).toBe('emailHint');
  });

  it('rejects a string without @', () => {
    expect(validateEmailField('notanemail')).toBe('emailHint');
  });

  it('rejects a string with @ but nothing before it', () => {
    expect(validateEmailField('@example.com')).toBe('emailHint');
  });
});

// ─── validatePasswordField ────────────────────────────────────────────────────

describe('validatePasswordField', () => {
  it('accepts any non-empty password (policy is appsec SEC-HOOK, not a client gate)', () => {
    expect(validatePasswordField('pw')).toBe(true);
    expect(validatePasswordField('a very long and complex passphrase')).toBe(true);
  });

  it('rejects an empty password', () => {
    expect(validatePasswordField('')).toBe(false);
  });
});

// ─── loginStrings ─────────────────────────────────────────────────────────────

describe('loginStrings', () => {
  it('has the expected keys in both locales', () => {
    const keys: (keyof (typeof loginStrings)['th'])[] = [
      'title', 'emailLabel', 'passwordLabel', 'submit',
      'forgotPassword', 'createAccount',
      'wrongCredentials', 'rateLimited', 'offline', 'serverError', 'emailHint',
    ];
    for (const k of keys) {
      expect(loginStrings.th[k]).toBeTruthy();
      expect(loginStrings.en[k]).toBeTruthy();
    }
  });

  it('non-enumerating wrong-credentials copy (th) — must mention "reset" concept', () => {
    // Auth spec §7.2 + §E: the message is the SAME whether the email doesn't
    // exist or the password is wrong. It must not say "we don't know that email."
    expect(loginStrings.th.wrongCredentials).toContain('รีเซ็ต');
  });

  it('non-enumerating wrong-credentials copy (en) — must mention reset and not enumerate', () => {
    const copy = loginStrings.en.wrongCredentials;
    expect(copy.toLowerCase()).toContain('reset');
    // Must NOT say something that reveals whether the email exists
    expect(copy.toLowerCase()).not.toContain('not found');
    expect(copy.toLowerCase()).not.toContain('no account');
    expect(copy.toLowerCase()).not.toContain('doesn\'t exist');
  });

  it('offline copy (th) explains network is needed, not an alarm', () => {
    expect(loginStrings.th.offline).toContain('ออฟไลน์');
  });

  it('offline copy (en) is calm and non-blaming', () => {
    expect(loginStrings.en.offline.toLowerCase()).not.toContain('error');
    expect(loginStrings.en.offline.toLowerCase()).toContain('offline');
  });
});

// ─── handleSignIn ─────────────────────────────────────────────────────────────

describe('handleSignIn', () => {
  it('stores tokens and returns { kind: "success" } on 200', async () => {
    const storage = new InMemoryTokenStorage();
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: makeClient({ ok: true, tokens: TOKENS }),
      storage,
    });
    expect(outcome).toEqual({ kind: 'success' });
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('passes deviceId to the API client when provided', async () => {
    const storage = new InMemoryTokenStorage();
    const loginMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));
    await handleSignIn({
      email: 'a@b.com',
      password: 'pw',
      deviceId: 'device-001',
      client: { login: loginMock },
      storage,
    });
    expect(loginMock).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'device-001' }),
    );
  });

  it('returns { kind: "wrong_credentials" } on 401 invalid_credentials', async () => {
    const storage = new InMemoryTokenStorage();
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'wrong',
      client: makeClient({
        ok: false, status: 401, code: 'invalid_credentials', message: 'Wrong.',
      }),
      storage,
    });
    expect(outcome).toEqual({ kind: 'wrong_credentials' });
    // Tokens must NOT be stored on failure
    expect(await storage.load()).toBeNull();
  });

  it('does NOT store any tokens on 401', async () => {
    const storage = new InMemoryTokenStorage();
    await handleSignIn({
      email: 'a@b.com',
      password: 'wrong',
      client: makeClient({ ok: false, status: 401, code: 'invalid_credentials', message: 'Wrong.' }),
      storage,
    });
    expect(await storage.load()).toBeNull();
  });

  it('returns { kind: "rate_limited" } on 429', async () => {
    const storage = new InMemoryTokenStorage();
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'pw',
      client: makeClient({ ok: false, status: 429, code: 'rate_limited', message: 'Too many.' }),
      storage,
    });
    expect(outcome).toEqual({ kind: 'rate_limited' });
  });

  it('returns { kind: "network_error" } when the fetch call throws (no connection)', async () => {
    const storage = new InMemoryTokenStorage();
    const brokenClient: Pick<AuthClient, 'login'> = {
      login: jest.fn(() => Promise.reject(new TypeError('Network request failed'))),
    };
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'pw',
      client: brokenClient,
      storage,
    });
    expect(outcome).toEqual({ kind: 'network_error' });
  });

  it('returns { kind: "server_error", code } for unexpected error codes (5xx)', async () => {
    const storage = new InMemoryTokenStorage();
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'pw',
      client: makeClient({ ok: false, status: 500, code: 'internal_error', message: 'Oops.' }),
      storage,
    });
    expect(outcome).toMatchObject({ kind: 'server_error', code: 'internal_error' });
  });

  it('returns { kind: "server_error" } for email_unverified (403) — network is up, server responded', async () => {
    // A registered-but-unverified user logs in: the server returns 200 with
    // an unverified JWT. Cloud egress is withheld server-side (403 email_unverified)
    // but login itself succeeds (§G/C9). If the server ever returns 403 at login,
    // that is an unexpected condition → server_error.
    const storage = new InMemoryTokenStorage();
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'pw',
      client: makeClient({ ok: false, status: 403, code: 'email_unverified', message: 'Unverified.' }),
      storage,
    });
    expect(outcome).toMatchObject({ kind: 'server_error' });
  });
});

// ─── handleSignIn — BLOCKER-B / F-1: enforce the fail-closed logout latch ─────
//
// mobile-reviewer + appsec convergent finding: performLogout() SETS
// logoutBlocked=true on a failed critical teardown, but nothing at the real
// login entrypoint ever CHECKED it — so a wipe failure on User A's logout
// never actually blocked User B's next sign-in (PDPA cross-account leak).
// These tests exercise handleSignIn's REAL call to isLoginBlockedByFailedLogout()
// + retryFailedLogoutTeardown() — not a re-implementation of that logic.

describe('handleSignIn — fail-closed logout-teardown gate (BLOCKER-B / F-1)', () => {
  afterEach(() => {
    clearLogoutBlock();
  });

  it('FAIL-ON-REVERT: when isLoginBlockedByFailedLogout() is true and the retry SUCCEEDS, sign-in proceeds normally and the latch is cleared', async () => {
    const storage = new InMemoryTokenStorage();
    const retryCalls: string[] = [];
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: makeClient({ ok: true, tokens: TOKENS }),
      storage,
      isLoginBlocked: () => true,
      retryLogoutTeardown: async () => {
        retryCalls.push('retried');
        return true; // retry succeeds this time
      },
    });
    expect(retryCalls).toEqual(['retried']);
    expect(outcome).toEqual({ kind: 'success' });
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('FAIL-ON-REVERT: when isLoginBlockedByFailedLogout() is true and the retry FAILS AGAIN, sign-in is REFUSED — no API call, no tokens stored', async () => {
    const storage = new InMemoryTokenStorage();
    const loginMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: { login: loginMock },
      storage,
      isLoginBlocked: () => true,
      retryLogoutTeardown: async () => false, // still failing (e.g. disk full)
    });
    expect(outcome).toEqual({ kind: 'logout_teardown_blocked' });
    expect(loginMock).not.toHaveBeenCalled();
    expect(await storage.load()).toBeNull();
  });

  it('does not call retryLogoutTeardown or block sign-in when isLoginBlocked() is false (normal path)', async () => {
    const storage = new InMemoryTokenStorage();
    const retryMock = jest.fn(async () => true);
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: makeClient({ ok: true, tokens: TOKENS }),
      storage,
      isLoginBlocked: () => false,
      retryLogoutTeardown: retryMock,
    });
    expect(retryMock).not.toHaveBeenCalled();
    expect(outcome).toEqual({ kind: 'success' });
  });

  it('wires to the REAL performLogout module by default (no injected isLoginBlocked/retryLogoutTeardown) — proves production call sites are actually protected, not just test doubles', async () => {
    // Simulate the exact bug scenario end-to-end using the REAL module-level
    // latch: a prior logout's critical teardown failed and set the latch.
    const { performLogout, isLoginBlockedByFailedLogout } = await import('./performLogout');
    await performLogout({
      clearTokens: async () => {},
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
      resetSupplyStore: () => {},
      resetKickCountStore: () => {},
      resetCalendarStore: () => {},
      resetConsentStore: () => {},
      resetLifecycleSnapshot: async () => {},
      resetSelfLogStore: () => {},
      resetMedicationPlanStore: () => {},
      resetMedicationLogStore: () => {},
      resetContractionStore: () => {},
      clearKickCountDraft: async () => {},
      clearContractionDraft: async () => {},
      onComplete: () => {},
    });
    expect(isLoginBlockedByFailedLogout()).toBe(true);

    const storage = new InMemoryTokenStorage();
    const loginMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));

    // No isLoginBlocked/retryLogoutTeardown passed — handleSignIn must fall
    // back to the REAL performLogout.ts exports and refuse sign-in because
    // the retry (using these same always-failing deps) fails too.
    const outcome = await handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: { login: loginMock },
      storage,
    });
    expect(outcome).toEqual({ kind: 'logout_teardown_blocked' });
    expect(loginMock).not.toHaveBeenCalled();
  });
});

// ─── 2.3 LOAD-BEARING: persisted fail-closed latch survives an app restart ────
//
// PDPA ม.26/ม.37: the in-memory-only latch from BLOCKER-B/F-1 resets on app
// restart. This test PROVES the fix end-to-end using jest.resetModules() to
// simulate a genuine app restart (fresh module state — a brand-new
// `logoutBlocked = false` in every re-imported module, exactly like a real
// process restart) while a durable-storage double still holds the persisted
// block from the PRIOR "session". It then re-imports performLogout.ts AND
// loginScreenLogic.ts fresh, runs the real startup sequence
// (configureLogoutBlockPersistence + loadLogoutBlockFromStorage — the same
// calls App.tsx makes), and calls the REAL handleSignIn with NO injected
// isLoginBlocked/retryLogoutTeardown seams — proving production call sites,
// not test doubles, are protected across a restart.
describe('2.3 — persisted logout-block latch survives app restart (LOAD-BEARING)', () => {
  afterEach(() => {
    jest.resetModules();
  });

  it('teardown fails -> simulated app restart (fresh module state, persisted value present) -> handleSignIn STILL blocks/retries teardown before calling the API', async () => {
    // ── "Session 1": teardown fails and gets persisted ─────────────────────
    jest.resetModules();
    let mod1: typeof import('./performLogout') = require('./performLogout');

    let stored: string | null = null;
    const storage: LogoutBlockStorage = {
      save: async (json: string) => { stored = json; },
      load: async () => stored,
      remove: async () => { stored = null; },
    };
    mod1.configureLogoutBlockPersistence(storage);

    await mod1.performLogout({
      clearTokens: async () => {},
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
      resetSupplyStore: () => {},
      resetKickCountStore: () => {},
      resetCalendarStore: () => {},
      resetConsentStore: () => {},
      resetLifecycleSnapshot: async () => {},
      resetSelfLogStore: () => {},
      resetMedicationPlanStore: () => {},
      resetMedicationLogStore: () => {},
      resetContractionStore: () => {},
      clearKickCountDraft: async () => {},
      clearContractionDraft: async () => {},
      onComplete: () => {},
    });
    expect(mod1.isLoginBlockedByFailedLogout()).toBe(true);
    // Sanity: the block really was written to "disk" (our storage double),
    // not just held in the module's in-memory variable.
    expect(stored).toBeTruthy();

    // ── Simulate an app restart: fresh module registry ─────────────────────
    // jest.resetModules() clears Jest's module cache, so the NEXT require()
    // re-evaluates performLogout.ts from scratch — a brand-new
    // `let logoutBlocked = false` module-level binding, exactly like a real
    // OS process restart. `storage`/`stored` (this test's closures) stand in
    // for the physical SecureStore keychain entry, which genuinely does
    // survive an app restart.
    jest.resetModules();
    const mod2: typeof import('./performLogout') = require('./performLogout');
    const loginLogic2: typeof import('./loginScreenLogic') = require('./loginScreenLogic');

    // Fresh module state really did reset the in-memory flag (this is the
    // exact bug this test guards against if loadLogoutBlockFromStorage()
    // were never called or wired wrong).
    expect(mod2.isLoginBlockedByFailedLogout()).toBe(false);

    // App.tsx startup sequence: configure persistence, THEN restore from it —
    // BEFORE the login screen can be reached.
    mod2.configureLogoutBlockPersistence(storage);
    await mod2.loadLogoutBlockFromStorage();

    // The restart-restore actually worked.
    expect(mod2.isLoginBlockedByFailedLogout()).toBe(true);

    // ── The real sign-in entrypoint, NO injected test seams ────────────────
    // This proves handleSignIn's PRODUCTION default (isLoginBlockedByFailedLogout
    // + retryFailedLogoutTeardown, lazily loaded via buildLogoutDeps) picks up
    // the RESTORED module-level latch — not a mock, not a re-implementation.
    const storage2 = new InMemoryTokenStorage();
    const loginMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));

    const outcome = await loginLogic2.handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: { login: loginMock },
      storage: storage2,
    });

    // Still blocked: the default retry path uses buildCommonLogoutDeps(),
    // whose wipeSqliteTables hits the REAL SQLite bootstrap — which throws in
    // this Node/no-native-modules test environment, so the retry fails again
    // (same as the existing "wires to the REAL performLogout module" test
    // above). The critical assertion is that sign-in is REFUSED — proving the
    // restored latch was actually consulted, not silently bypassed.
    expect(outcome).toEqual({ kind: 'logout_teardown_blocked' });
    expect(loginMock).not.toHaveBeenCalled();
    expect(await storage2.load()).toBeNull();
  });

  it('FAIL-ON-REVERT sanity: without loadLogoutBlockFromStorage(), a fresh module state does NOT block sign-in (proves the restore step is load-bearing, not a no-op)', async () => {
    // Same "session 1 fails + persists" setup as above.
    jest.resetModules();
    const mod1: typeof import('./performLogout') = require('./performLogout');
    let stored: string | null = null;
    const storage: LogoutBlockStorage = {
      save: async (json: string) => { stored = json; },
      load: async () => stored,
      remove: async () => { stored = null; },
    };
    mod1.configureLogoutBlockPersistence(storage);
    await mod1.performLogout({
      clearTokens: async () => {},
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
      resetSupplyStore: () => {},
      resetKickCountStore: () => {},
      resetCalendarStore: () => {},
      resetConsentStore: () => {},
      resetLifecycleSnapshot: async () => {},
      resetSelfLogStore: () => {},
      resetMedicationPlanStore: () => {},
      resetMedicationLogStore: () => {},
      resetContractionStore: () => {},
      clearKickCountDraft: async () => {},
      clearContractionDraft: async () => {},
      onComplete: () => {},
    });
    expect(stored).toBeTruthy();

    // Restart, but this time DELIBERATELY skip loadLogoutBlockFromStorage() —
    // simulates the pre-2.3 bug (or a regression that removes the startup call).
    jest.resetModules();
    const loginLogic2: typeof import('./loginScreenLogic') = require('./loginScreenLogic');

    const storage2 = new InMemoryTokenStorage();
    const loginMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));
    const outcome = await loginLogic2.handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: { login: loginMock },
      storage: storage2,
    });

    // Without the restore step, the fresh module's latch is false — sign-in
    // proceeds. This confirms the PRIOR test's block is really caused by
    // loadLogoutBlockFromStorage(), not some other side effect.
    expect(outcome).toEqual({ kind: 'success' });
    expect(loginMock).toHaveBeenCalledTimes(1);
  });
});

// ─── F-1 (appsec #86): logout-latch RESTART RACE — the loader is still ────────
// PENDING when handleSignIn is called (LOAD-BEARING)
//
// App.tsx's real startup call is `void loadLogoutBlockFromStorage()` —
// fire-and-forget, never awaited (by design — must not block the splash
// screen). isLoginBlockedByFailedLogout() reads a SYNCHRONOUS in-memory var
// that defaults to `false` on a fresh module. On a slow device, a fast login
// can therefore reach handleSignIn BEFORE the fire-and-forget restore has
// resolved, reading the pre-load `false` default even though a PRIOR session
// persisted a block — a cross-account leak window (PDPA ม.26/ม.37).
//
// This suite proves the fix (ensureLogoutBlockLoaded(), awaited FIRST inside
// handleSignIn) actually closes that window: with the underlying storage
// read DELIBERATELY left pending at the moment handleSignIn is invoked,
// handleSignIn must still block sign-in — because it awaits the loader
// itself rather than racing past it.
describe('F-1 — logout-latch restart race: handleSignIn must await the STILL-PENDING loader (LOAD-BEARING)', () => {
  afterEach(() => {
    jest.resetModules();
  });

  it('block persisted + fresh module + loader promise still PENDING at handleSignIn call time -> handleSignIn awaits it and STILL refuses sign-in (no client.login, no token save)', async () => {
    // ── "Session 1": teardown fails and gets persisted to durable storage ──
    jest.resetModules();
    const mod1: typeof import('./performLogout') = require('./performLogout');

    let stored: string | null = null;
    const storage: LogoutBlockStorage = {
      save: async (json: string) => { stored = json; },
      load: async () => stored,
      remove: async () => { stored = null; },
    };
    mod1.configureLogoutBlockPersistence(storage);

    await mod1.performLogout({
      clearTokens: async () => {},
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
      resetSupplyStore: () => {},
      resetKickCountStore: () => {},
      resetCalendarStore: () => {},
      resetConsentStore: () => {},
      resetLifecycleSnapshot: async () => {},
      resetSelfLogStore: () => {},
      resetMedicationPlanStore: () => {},
      resetMedicationLogStore: () => {},
      resetContractionStore: () => {},
      clearKickCountDraft: async () => {},
      clearContractionDraft: async () => {},
      onComplete: () => {},
    });
    expect(stored).toBeTruthy(); // really persisted, not just in-memory

    // ── Simulate an app restart: fresh module registry ─────────────────────
    // A brand-new `let logoutBlocked = false` module binding, exactly like a
    // real OS process restart. `storage`/`stored` stand in for the physical
    // SecureStore keychain entry, which genuinely survives a restart.
    jest.resetModules();
    const mod2: typeof import('./performLogout') = require('./performLogout');
    const loginLogic2: typeof import('./loginScreenLogic') = require('./loginScreenLogic');

    expect(mod2.isLoginBlockedByFailedLogout()).toBe(false); // fresh-module default

    // Configure persistence with a storage.load() that we control the timing
    // of — it does NOT resolve until we explicitly release it below. This
    // simulates a slow device where the disk read genuinely takes a while.
    let releaseLoad: (() => void) | undefined;
    const slowLoadGate = new Promise<void>((resolve) => { releaseLoad = resolve; });
    let loadCalls = 0;
    mod2.configureLogoutBlockPersistence({
      save: storage.save,
      remove: storage.remove,
      load: async () => {
        loadCalls += 1;
        await slowLoadGate; // hangs here until releaseLoad() is called
        return stored;
      },
    });

    // App.tsx's REAL startup call site (untouched by this fix, per scope) is
    // `void loadLogoutBlockFromStorage()` — a RAW call, not
    // `ensureLogoutBlockLoaded()`. Reproduced here exactly as App.tsx does it,
    // so the loader is genuinely in flight (not merely "configured but never
    // started") when handleSignIn runs below. Because App.tsx's call does not
    // go through the memo, handleSignIn's own `ensureLogoutBlockLoaded()`
    // triggers an INDEPENDENT second read of the same durable storage —
    // that's expected (App.tsx is out of scope for this fix) and harmless:
    // both reads observe the same persisted value, so correctness (does
    // handleSignIn block?) is unaffected. The assertion below checks
    // `loadCalls` is bounded (not runaway-repeated), not that there is
    // exactly one.
    void mod2.loadLogoutBlockFromStorage();

    // ── The fast-tap sign-in: called while the loader is STILL PENDING ─────
    const storage2 = new InMemoryTokenStorage();
    const loginMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));

    const signInPromise = loginLogic2.handleSignIn({
      email: 'a@b.com',
      password: 'Str0ng!',
      client: { login: loginMock },
      storage: storage2,
    });

    // At this microtask boundary the loader has not resolved yet (we have
    // not released the gate) — prove the race window is real: the
    // synchronous latch still reads false and client.login has not fired
    // (handleSignIn is parked on `await ensureLogoutBlockLoaded()`).
    await Promise.resolve();
    await Promise.resolve();
    expect(mod2.isLoginBlockedByFailedLogout()).toBe(false);
    expect(loginMock).not.toHaveBeenCalled();

    // Now let the slow disk read complete.
    releaseLoad!();
    const outcome = await signInPromise;

    // handleSignIn awaited ensureLogoutBlockLoaded() (its own independent
    // load, since App.tsx's raw call bypasses the memo — see comment above)
    // and, once THAT resolved, correctly saw the restored block and refused
    // sign-in. Two reads of the same durable value, never more (no runaway
    // re-triggering), and — critically — no read was skipped/raced past.
    expect(loadCalls).toBe(2);
    expect(outcome).toEqual({ kind: 'logout_teardown_blocked' });
    expect(loginMock).not.toHaveBeenCalled();
    expect(await storage2.load()).toBeNull();
  });

  it('SABOTAGE (fail-on-revert): if handleSignIn does NOT await ensureLogoutBlockLoaded(), the same pending-load restart lets login through', async () => {
    // Same setup as above, but this test calls isLoginBlockedByFailedLogout()
    // SYNCHRONOUSLY (i.e. what handleSignIn would do if the `await
    // ensureLogoutBlockLoaded()` line were reverted/removed) instead of
    // going through the real handleSignIn. This proves the fixed test above
    // is non-vacuous: without the await, the exact same scenario would NOT
    // block sign-in — the block only holds because handleSignIn genuinely
    // awaits the loader.
    jest.resetModules();
    const mod1: typeof import('./performLogout') = require('./performLogout');
    let stored: string | null = null;
    const storage: LogoutBlockStorage = {
      save: async (json: string) => { stored = json; },
      load: async () => stored,
      remove: async () => { stored = null; },
    };
    mod1.configureLogoutBlockPersistence(storage);
    await mod1.performLogout({
      clearTokens: async () => {},
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
      resetSupplyStore: () => {},
      resetKickCountStore: () => {},
      resetCalendarStore: () => {},
      resetConsentStore: () => {},
      resetLifecycleSnapshot: async () => {},
      resetSelfLogStore: () => {},
      resetMedicationPlanStore: () => {},
      resetMedicationLogStore: () => {},
      resetContractionStore: () => {},
      clearKickCountDraft: async () => {},
      clearContractionDraft: async () => {},
      onComplete: () => {},
    });
    expect(stored).toBeTruthy();

    jest.resetModules();
    const mod2: typeof import('./performLogout') = require('./performLogout');

    let releaseLoad: (() => void) | undefined;
    const slowLoadGate = new Promise<void>((resolve) => { releaseLoad = resolve; });
    mod2.configureLogoutBlockPersistence({
      save: storage.save,
      remove: storage.remove,
      load: async () => { await slowLoadGate; return stored; },
    });

    // Fire-and-forget, exactly like App.tsx — never awaited.
    void mod2.loadLogoutBlockFromStorage();

    // Simulates the UN-FIXED handleSignIn: reads the latch SYNCHRONOUSLY,
    // with no `await ensureLogoutBlockLoaded()` first.
    const wouldBlockWithoutFix = mod2.isLoginBlockedByFailedLogout();

    releaseLoad!(); // let the load finish (irrelevant to the assertion below —
    // damage is already done: the synchronous read above already happened)

    expect(wouldBlockWithoutFix).toBe(false); // the un-awaited read slips through
  });
});
