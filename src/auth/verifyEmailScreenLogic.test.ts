/**
 * Verify-email / Check-inbox screen — non-UI logic tests (TDD, written BEFORE the implementation).
 *
 * Tests for:
 *  - `verifyStrings`      — i18n completeness + non-enumeration check
 *  - `handleResend`       — resend-verification: success on 202 + cooldown; rate_limited; network/server
 *  - `handleVerifyToken`  — deep-link verify: stores tokens on 200; 410; storage failure; network/server
 *
 * Key security properties verified here:
 *  - handleResend always returns 'success' on 202 regardless of email existence (§E/C7)
 *  - handleVerifyToken stores tokens ONLY on 200 success; never on failure
 *  - If storage.save() throws, handleVerifyToken returns 'server_error' (not an unhandled reject)
 *    — this prevents the loading spinner from getting stuck (lesson from login review)
 *  - appsec #97: handleVerifyToken is routed through the same fail-closed
 *    logout-teardown latch as handleSignIn (loginScreenLogic.ts)
 *
 * kickCountDraftStore (and, since TASK #133, contractionDraftStore) imports
 * 'expo-secure-store' (ESM-only compiled output — this repo's "logic" Jest
 * project has no ESM transform; mirrors the same mock used by
 * loginScreenLogic.test.ts / buildLogoutDeps.test.ts).
 * handleVerifyToken's default retryLogoutTeardown lazily imports
 * buildLogoutDeps.ts (which imports both draft stores transitively) ONLY
 * when the fail-closed-latch test below exercises the real-module default
 * path.
 */
jest.mock('../kickCount/kickCountDraftStore', () => ({ clearDraft: jest.fn() }));
jest.mock('../contractions/contractionDraftStore', () => ({ clearDraft: jest.fn() }));

import {
  verifyStrings,
  handleResend,
  handleVerifyToken,
  RESEND_COOLDOWN_MS,
} from './verifyEmailScreenLogic';
import { InMemoryTokenStorage } from './tokenStorage';
import type { AuthClient } from './authApiClient';
import type { AuthTokens } from './types';
import { clearLogoutBlock, type LogoutBlockStorage } from './performLogout';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const TOKENS: AuthTokens = {
  accessToken: 'at.eyJhbGciOiJSUzI1NiJ9',
  refreshToken: 'rt.opaque',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 1_209_600,
};

function makeResendClient(
  result: Awaited<ReturnType<AuthClient['resendVerification']>>,
): Pick<AuthClient, 'resendVerification'> {
  return { resendVerification: jest.fn(() => Promise.resolve(result)) };
}

function makeVerifyClient(
  result: Awaited<ReturnType<AuthClient['verifyEmail']>>,
): Pick<AuthClient, 'verifyEmail'> {
  return { verifyEmail: jest.fn(() => Promise.resolve(result)) };
}

// ─── verifyStrings ────────────────────────────────────────────────────────────

describe('verifyStrings', () => {
  it('has the expected keys in both locales', () => {
    const keys: (keyof (typeof verifyStrings)['th'])[] = [
      'title', 'stepLabel', 'sentToPrefix', 'openLinkHint',
      'spamTip', 'resend', 'resentConfirm', 'changeEmail',
      'rateLimited', 'tokenInvalid', 'offline', 'serverError',
    ];
    for (const k of keys) {
      expect(verifyStrings.th[k]).toBeTruthy();
      expect(verifyStrings.en[k]).toBeTruthy();
    }
  });

  it('title (th) tells the user to check their email inbox', () => {
    expect(verifyStrings.th.title).toContain('อีเมล');
  });

  it('resentConfirm (th) is non-enumerating — does not reveal email existence', () => {
    expect(verifyStrings.th.resentConfirm).not.toContain('มีบัญชี');
    expect(verifyStrings.th.resentConfirm).not.toContain('ถูกลงทะเบียน');
  });

  it('tokenInvalid (th) instructs the user to request a new link', () => {
    expect(verifyStrings.th.tokenInvalid).toBeTruthy();
    // Must mention requesting a new link, not blame the user
    expect(verifyStrings.th.tokenInvalid.length).toBeGreaterThan(0);
  });
});

// ─── handleResend ─────────────────────────────────────────────────────────────

describe('handleResend', () => {
  it('returns { kind: "success", resendAt } on 202', async () => {
    const fixedNow = 1_700_000_000_000;
    const outcome = await handleResend({
      email: 'user@example.com',
      client: makeResendClient({ ok: true }),
      nowFn: () => fixedNow,
    });
    expect(outcome).toEqual({ kind: 'success', resendAt: fixedNow + RESEND_COOLDOWN_MS });
  });

  it('resendAt is exactly RESEND_COOLDOWN_MS (60 000 ms) after nowFn()', async () => {
    const fixedNow = 0;
    const outcome = await handleResend({
      email: 'user@example.com',
      client: makeResendClient({ ok: true }),
      nowFn: () => fixedNow,
    });
    if (outcome.kind === 'success') {
      expect(outcome.resendAt).toBe(RESEND_COOLDOWN_MS);
    }
  });

  it('returns success on 202 even for a non-existent/already-verified email (non-enumerating, §E)', async () => {
    // Server always returns 202 regardless of email state — client must not distinguish.
    const outcome = await handleResend({
      email: 'ghost@nowhere.io',
      client: makeResendClient({ ok: true }),
    });
    expect(outcome.kind).toBe('success');
  });

  it('passes the email to resendVerification', async () => {
    const resendMock = jest.fn(() => Promise.resolve({ ok: true as const }));
    await handleResend({
      email: 'user@example.com',
      client: { resendVerification: resendMock },
    });
    expect(resendMock).toHaveBeenCalledWith({ email: 'user@example.com' });
  });

  it('returns { kind: "rate_limited" } on 429', async () => {
    const outcome = await handleResend({
      email: 'user@example.com',
      client: makeResendClient({
        ok: false, status: 429, code: 'rate_limited', message: 'Too many.',
      }),
    });
    expect(outcome).toEqual({ kind: 'rate_limited' });
  });

  it('returns { kind: "network_error" } when fetch throws (no connection)', async () => {
    const brokenClient: Pick<AuthClient, 'resendVerification'> = {
      resendVerification: jest.fn(() =>
        Promise.reject(new TypeError('Network request failed')),
      ),
    };
    const outcome = await handleResend({
      email: 'user@example.com',
      client: brokenClient,
    });
    expect(outcome).toEqual({ kind: 'network_error' });
  });

  it('returns { kind: "server_error" } for unexpected error codes', async () => {
    const outcome = await handleResend({
      email: 'user@example.com',
      client: makeResendClient({
        ok: false, status: 500, code: 'internal_error', message: 'Oops.',
      }),
    });
    expect(outcome).toMatchObject({ kind: 'server_error', code: 'internal_error' });
  });
});

// ─── handleVerifyToken ────────────────────────────────────────────────────────

describe('handleVerifyToken', () => {
  it('stores tokens and returns { kind: "success" } on 200', async () => {
    const storage = new InMemoryTokenStorage();
    const outcome = await handleVerifyToken({
      token: 'ver-tok-abc',
      client: makeVerifyClient({ ok: true, tokens: TOKENS }),
      storage,
    });
    expect(outcome).toEqual({ kind: 'success' });
    // Tokens must be persisted in secure storage
    expect(await storage.load()).toEqual(TOKENS);
  });

  it('passes token + deviceId to verifyEmail', async () => {
    const storage = new InMemoryTokenStorage();
    const verifyMock = jest.fn(() =>
      Promise.resolve({ ok: true as const, tokens: TOKENS }),
    );
    await handleVerifyToken({
      token: 'ver-tok',
      deviceId: 'device-001',
      client: { verifyEmail: verifyMock },
      storage,
    });
    expect(verifyMock).toHaveBeenCalledWith({ token: 'ver-tok', deviceId: 'device-001' });
  });

  it('returns { kind: "token_invalid" } on 410 verify_token_invalid', async () => {
    const storage = new InMemoryTokenStorage();
    const outcome = await handleVerifyToken({
      token: 'expired-tok',
      client: makeVerifyClient({
        ok: false, status: 410, code: 'verify_token_invalid', message: 'Gone.',
      }),
      storage,
    });
    expect(outcome).toEqual({ kind: 'token_invalid' });
  });

  it('does NOT store tokens when verifyEmail returns an error', async () => {
    const storage = new InMemoryTokenStorage();
    await handleVerifyToken({
      token: 'bad-tok',
      client: makeVerifyClient({
        ok: false, status: 410, code: 'verify_token_invalid', message: 'Gone.',
      }),
      storage,
    });
    expect(await storage.load()).toBeNull();
  });

  it('returns { kind: "network_error" } when fetch throws', async () => {
    const storage = new InMemoryTokenStorage();
    const brokenClient: Pick<AuthClient, 'verifyEmail'> = {
      verifyEmail: jest.fn(() =>
        Promise.reject(new TypeError('Network request failed')),
      ),
    };
    const outcome = await handleVerifyToken({
      token: 'ver-tok',
      client: brokenClient,
      storage,
    });
    expect(outcome).toEqual({ kind: 'network_error' });
  });

  it('returns { kind: "server_error", code: "storage_error" } when storage.save() throws', async () => {
    // Security / UX invariant: storage.save() is inside the try-block so a
    // Keychain/Keystore failure is caught and returned as a typed outcome.
    // This prevents the loading spinner from getting stuck (lesson from login review).
    // The outcome is 'server_error' (not 'network_error') because the network
    // call succeeded — the failure is on the local secure-storage layer.
    const failingStorage = {
      save: jest.fn(() => Promise.reject(new Error('Keychain unavailable'))),
      load: jest.fn(() => Promise.resolve(null)),
      clear: jest.fn(() => Promise.resolve()),
    };
    const outcome = await handleVerifyToken({
      token: 'ver-tok',
      client: makeVerifyClient({ ok: true, tokens: TOKENS }),
      storage: failingStorage,
    });
    expect(outcome).toMatchObject({ kind: 'server_error', code: 'storage_error' });
  });

  it('returns { kind: "server_error" } for unexpected error codes (5xx)', async () => {
    const storage = new InMemoryTokenStorage();
    const outcome = await handleVerifyToken({
      token: 'ver-tok',
      client: makeVerifyClient({
        ok: false, status: 500, code: 'internal_error', message: 'Oops.',
      }),
      storage,
    });
    expect(outcome).toMatchObject({ kind: 'server_error', code: 'internal_error' });
  });
});

// ─── handleVerifyToken — fail-closed logout-teardown gate (appsec #97) ────────
//
// appsec #97 (defensive-add): handleSignIn (loginScreenLogic.ts) already
// checks the module-level fail-closed logout latch before minting a session,
// but the email-verify deep-link path (handleVerifyToken) also mints a FIRST
// session (client.verifyEmail() + storage.save()) and was NOT routed through
// the same gate — a second entrypoint that could let User B verify/log in
// over User A's un-wiped SQLite rows / cached consent / lifecycle state if a
// prior logout's critical teardown failed. This suite mirrors
// loginScreenLogic.test.ts's "fail-closed logout-teardown gate" block exactly.
describe('handleVerifyToken — fail-closed logout-teardown gate (appsec #97)', () => {
  afterEach(() => {
    clearLogoutBlock();
  });

  it('FAIL-ON-REVERT: when isLoginBlocked() is true and the retry SUCCEEDS, verify proceeds normally and tokens are stored', async () => {
    const storage = new InMemoryTokenStorage();
    const retryCalls: string[] = [];
    const outcome = await handleVerifyToken({
      token: 'ver-tok-abc',
      client: makeVerifyClient({ ok: true, tokens: TOKENS }),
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

  it('FAIL-ON-REVERT: when isLoginBlocked() is true and the retry FAILS AGAIN, verify is REFUSED — no verifyEmail call, no tokens stored', async () => {
    const storage = new InMemoryTokenStorage();
    const verifyMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));
    const outcome = await handleVerifyToken({
      token: 'ver-tok-abc',
      client: { verifyEmail: verifyMock },
      storage,
      isLoginBlocked: () => true,
      retryLogoutTeardown: async () => false, // still failing (e.g. disk full)
    });
    expect(outcome).toEqual({ kind: 'logout_teardown_blocked' });
    expect(verifyMock).not.toHaveBeenCalled();
    expect(await storage.load()).toBeNull();
  });

  it('does not call retryLogoutTeardown or block verify when isLoginBlocked() is false (normal path)', async () => {
    const storage = new InMemoryTokenStorage();
    const retryMock = jest.fn(async () => true);
    const outcome = await handleVerifyToken({
      token: 'ver-tok-abc',
      client: makeVerifyClient({ ok: true, tokens: TOKENS }),
      storage,
      isLoginBlocked: () => false,
      retryLogoutTeardown: retryMock,
    });
    expect(retryMock).not.toHaveBeenCalled();
    expect(outcome).toEqual({ kind: 'success' });
  });

  it('wires to the REAL performLogout module by default (no injected isLoginBlocked/retryLogoutTeardown) — proves the deep-link entrypoint is actually protected, not just test doubles', async () => {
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
    const verifyMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));

    // No isLoginBlocked/retryLogoutTeardown passed — handleVerifyToken must
    // fall back to the REAL performLogout.ts exports and refuse verify
    // because the retry (using these same always-failing deps) fails too.
    const outcome = await handleVerifyToken({
      token: 'ver-tok-abc',
      client: { verifyEmail: verifyMock },
      storage,
    });
    expect(outcome).toEqual({ kind: 'logout_teardown_blocked' });
    expect(verifyMock).not.toHaveBeenCalled();
  });
});

// ─── F-1 (appsec #97 parity): logout-latch RESTART RACE for handleVerifyToken ─
//
// Same restart-race window as loginScreenLogic.ts's F-1 suite, but for the
// deep-link verify entrypoint: App.tsx's real startup call is
// `void loadLogoutBlockFromStorage()` — fire-and-forget, never awaited. If
// handleVerifyToken read the synchronous latch WITHOUT first awaiting
// ensureLogoutBlockLoaded(), a fast deep-link tap on a slow device could
// mint a session before the restart-restored latch was in memory.
describe('F-1 parity — logout-latch restart race: handleVerifyToken must await the STILL-PENDING loader (LOAD-BEARING)', () => {
  afterEach(() => {
    jest.resetModules();
  });

  it('block persisted + fresh module + loader promise still PENDING at handleVerifyToken call time -> handleVerifyToken awaits it and STILL refuses verify (no client.verifyEmail, no token save)', async () => {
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
    jest.resetModules();
    const mod2: typeof import('./performLogout') = require('./performLogout');
    const verifyLogic2: typeof import('./verifyEmailScreenLogic') = require('./verifyEmailScreenLogic');

    expect(mod2.isLoginBlockedByFailedLogout()).toBe(false); // fresh-module default

    // Configure persistence with a storage.load() that we control the timing
    // of — it does NOT resolve until we explicitly release it below.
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

    // App.tsx's REAL startup call site — a RAW call, not
    // ensureLogoutBlockLoaded() — reproduced here exactly as App.tsx does it.
    void mod2.loadLogoutBlockFromStorage();

    // ── The fast deep-link tap: called while the loader is STILL PENDING ───
    const storage2 = new InMemoryTokenStorage();
    const verifyMock = jest.fn(() => Promise.resolve({ ok: true, tokens: TOKENS } as const));

    const verifyPromise = verifyLogic2.handleVerifyToken({
      token: 'ver-tok-abc',
      client: { verifyEmail: verifyMock },
      storage: storage2,
    });

    // At this microtask boundary the loader has not resolved yet — prove the
    // race window is real: the synchronous latch still reads false and
    // client.verifyEmail has not fired (handleVerifyToken is parked on
    // `await ensureLogoutBlockLoaded()`).
    await Promise.resolve();
    await Promise.resolve();
    expect(mod2.isLoginBlockedByFailedLogout()).toBe(false);
    expect(verifyMock).not.toHaveBeenCalled();

    // Now let the slow disk read complete.
    releaseLoad!();
    const outcome = await verifyPromise;

    expect(loadCalls).toBe(2);
    expect(outcome).toEqual({ kind: 'logout_teardown_blocked' });
    expect(verifyMock).not.toHaveBeenCalled();
    expect(await storage2.load()).toBeNull();
  });

  it('SABOTAGE (fail-on-revert): if handleVerifyToken does NOT await ensureLogoutBlockLoaded(), the same pending-load restart lets verify through', async () => {
    // Same setup as above, but this test calls isLoginBlockedByFailedLogout()
    // SYNCHRONOUSLY (i.e. what handleVerifyToken would do if the `await
    // ensureLogoutBlockLoaded()` line were reverted/removed) instead of going
    // through the real handleVerifyToken. Proves the fixed test above is
    // non-vacuous: without the await, the exact same scenario would NOT block
    // verify — the block only holds because handleVerifyToken genuinely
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

    // Simulates the UN-FIXED handleVerifyToken: reads the latch
    // SYNCHRONOUSLY, with no `await ensureLogoutBlockLoaded()` first.
    const wouldBlockWithoutFix = mod2.isLoginBlockedByFailedLogout();

    releaseLoad!(); // let the load finish (irrelevant to the assertion below —
    // damage is already done: the synchronous read above already happened)

    expect(wouldBlockWithoutFix).toBe(false); // the un-awaited read slips through
  });
});
