/**
 * performLogout — shared logout side-effect runner (TDD, failing first).
 *
 * Extracted from HomeScreen.handleLogout so the wiring (which stores get reset)
 * is unit-tested — the homeScreenLogout.test.ts suite notes this wiring was
 * previously only covered by tsc + manual device testing. Now the logout button
 * lives in SettingsScreen; both call performLogout with the real singletons.
 *
 * PDPA 1.1 (appsec): logout MUST clear tokens + EVERY health store so user A's
 * data cannot leak to user B in the same JS session. onComplete (navigate to
 * Welcome) must run LAST and must run even if a clear step rejects.
 */

import {
  performLogout,
  isLoginBlockedByFailedLogout,
  clearLogoutBlock,
  retryFailedLogoutTeardown,
  configureLogoutBlockPersistence,
  loadLogoutBlockFromStorage,
  ensureLogoutBlockLoaded,
  type LogoutDeps,
  type LogoutBlockStorage,
} from './performLogout';

function makeDeps(overrides: Partial<LogoutDeps> = {}): {
  deps: LogoutDeps;
  calls: string[];
} {
  const calls: string[] = [];
  const deps: LogoutDeps = {
    clearTokens: async () => { calls.push('clearTokens'); },
    wipeSqliteTables: async () => { calls.push('wipeSqliteTables'); },
    resetSupplyStore: () => { calls.push('resetSupplyStore'); },
    resetKickCountStore: () => { calls.push('resetKickCountStore'); },
    resetCalendarStore: () => { calls.push('resetCalendarStore'); },
    resetConsentStore: () => { calls.push('resetConsentStore'); },
    resetLifecycleSnapshot: async () => { calls.push('resetLifecycleSnapshot'); },
    resetSelfLogStore: () => { calls.push('resetSelfLogStore'); },
    resetMedicationPlanStore: () => { calls.push('resetMedicationPlanStore'); },
    resetMedicationLogStore: () => { calls.push('resetMedicationLogStore'); },
    resetContractionStore: () => { calls.push('resetContractionStore'); },
    clearKickCountDraft: async () => { calls.push('clearKickCountDraft'); },
    clearContractionDraft: async () => { calls.push('clearContractionDraft'); },
    onComplete: () => { calls.push('onComplete'); },
    ...overrides,
  };
  return { deps, calls };
}

// ─── revokeServerSide — item 2.2: server-side session revocation on logout ────
//
// Logout previously only cleared LOCAL tokens/state — the server-side refresh-
// token family was never revoked (POST /auth/logout, authApiClient.logout()).
// A stolen/leaked refresh token therefore stayed valid after the user "logged
// out" on their own device. `revokeServerSide` is a BEST-EFFORT dep called
// FIRST (before clearTokens/teardown) — a network/HTTP failure must NEVER
// block or fail the local logout.

describe('performLogout — revokeServerSide (2.2: server-side session revocation)', () => {
  it('calls revokeServerSide as the FIRST step, before clearTokens', async () => {
    const { deps, calls } = makeDeps({
      revokeServerSide: async () => { calls.push('revokeServerSide'); },
    });
    await performLogout(deps);
    expect(calls[0]).toBe('revokeServerSide');
    expect(calls.indexOf('revokeServerSide')).toBeLessThan(calls.indexOf('clearTokens'));
  });

  it('still completes local logout (clearTokens, teardown, onComplete) when revokeServerSide rejects (network/HTTP failure is non-fatal)', async () => {
    const { deps, calls } = makeDeps({
      revokeServerSide: async () => { throw new Error('network error / 401 / 500'); },
    });
    await performLogout(deps);
    expect(calls).toEqual(
      expect.arrayContaining(['clearTokens', 'wipeSqliteTables', 'onComplete']),
    );
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still completes local logout when revokeServerSide is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps(); // no revokeServerSide
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

describe('performLogout — clears tokens + all health stores, then navigates', () => {
  it('calls every clear/reset step and onComplete', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls).toEqual(
      expect.arrayContaining([
        'clearTokens',
        'wipeSqliteTables',
        'resetSupplyStore',
        'resetKickCountStore',
        'resetCalendarStore',
        'resetConsentStore',
        'resetLifecycleSnapshot',
        'resetSelfLogStore',
        'resetContractionStore',
        'clearKickCountDraft',
        'clearContractionDraft',
        'onComplete',
      ]),
    );
  });

  it('runs onComplete LAST (navigation only after data is cleared)', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still resets stores + navigates even if clearTokens rejects (non-fatal)', async () => {
    const { deps, calls } = makeDeps({
      clearTokens: async () => { throw new Error('keychain unavailable'); },
    });
    await performLogout(deps);
    expect(calls).toEqual(
      expect.arrayContaining([
        'resetSupplyStore',
        'resetKickCountStore',
        'resetCalendarStore',
        'onComplete',
      ]),
    );
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates even if clearKickCountDraft rejects (best-effort)', async () => {
    const { deps, calls } = makeDeps({
      clearKickCountDraft: async () => { throw new Error('secure-store fail'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  // TASK #133: contraction store isolation mirrors resetKickCountStore/
  // clearKickCountDraft 1:1 — a missed reset is a cross-account health-data
  // leak (MOTHER-health, same class as kick-count K-8).
  it('calls resetContractionStore and clearContractionDraft (TASK #133 cross-account leak guard)', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls).toEqual(
      expect.arrayContaining(['resetContractionStore', 'clearContractionDraft']),
    );
  });

  it('still navigates even if clearContractionDraft rejects (best-effort)', async () => {
    const { deps, calls } = makeDeps({
      clearContractionDraft: async () => { throw new Error('secure-store fail'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still resets other stores + navigates even if resetContractionStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetContractionStore: () => { throw new Error('contraction reset blew up'); },
    });
    await performLogout(deps);
    expect(calls).toEqual(
      expect.arrayContaining(['resetKickCountStore', 'resetCalendarStore', 'onComplete']),
    );
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + attempts every store even if one reset throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetSupplyStore: () => { throw new Error('supply reset blew up'); },
    });
    await performLogout(deps);
    // the throwing reset must not strand the user or skip the other stores
    expect(calls).toEqual(
      expect.arrayContaining(['resetKickCountStore', 'resetCalendarStore', 'onComplete']),
    );
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('calls resetConsentQueue when provided (N1 — durable queue cleared on logout)', async () => {
    const { deps, calls } = makeDeps({
      resetConsentQueue: async () => { calls.push('resetConsentQueue'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetConsentQueue');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetConsentQueue is omitted (backward-compat, optional dep)', async () => {
    // No resetConsentQueue provided → must not break existing callers
    const { deps, calls } = makeDeps(); // no resetConsentQueue
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates even if resetConsentQueue rejects (best-effort)', async () => {
    const { deps, calls } = makeDeps({
      resetConsentQueue: async () => { throw new Error('secure-store full'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('calls resetProfileVerbQueue when provided (N1-parity — durable profile-verb queue cleared on logout, direct-rest-offline-resilience OR-INV cross-user guard)', async () => {
    const { deps, calls } = makeDeps({
      resetProfileVerbQueue: async () => { calls.push('resetProfileVerbQueue'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetProfileVerbQueue');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetProfileVerbQueue is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps(); // no resetProfileVerbQueue
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates even if resetProfileVerbQueue rejects (best-effort)', async () => {
    const { deps, calls } = makeDeps({
      resetProfileVerbQueue: async () => { throw new Error('secure-store full'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('calls resetSuggestionStore when provided (PDPA: no cross-account suggestion leak)', async () => {
    const { deps, calls } = makeDeps({
      resetSuggestionStore: () => { calls.push('resetSuggestionStore'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetSuggestionStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetSuggestionStore is omitted (backward-compat, optional dep)', async () => {
    // No resetSuggestionStore provided → must not break existing callers
    const { deps, calls } = makeDeps(); // no resetSuggestionStore
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetSuggestionStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetSuggestionStore: () => { throw new Error('store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── resetExpensesStore — PDPA: no cross-account expense leak ─────────────────

describe('performLogout — resetExpensesStore (PDPA: no cross-account expense leak)', () => {
  it('calls resetExpensesStore when provided', async () => {
    const { deps, calls } = makeDeps({
      resetExpensesStore: () => { calls.push('resetExpensesStore'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetExpensesStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetExpensesStore is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps(); // no resetExpensesStore
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetExpensesStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetExpensesStore: () => { throw new Error('expenses store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── resetVaccineRecordStore — PDPA: no cross-account vaccine-history leak ────

describe('performLogout — resetVaccineRecordStore (PDPA: no cross-account vaccine-history leak)', () => {
  it('calls resetVaccineRecordStore when provided', async () => {
    const { deps, calls } = makeDeps({
      resetVaccineRecordStore: () => { calls.push('resetVaccineRecordStore'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetVaccineRecordStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetVaccineRecordStore is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps(); // no resetVaccineRecordStore
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetVaccineRecordStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetVaccineRecordStore: () => { throw new Error('vaccine record store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── resetPdfGenerationAuditStore + sweepPdfFiles — task #81 Part B/C ─────────
// Compliance on-device-pdf-doctor-pdpa.md §3.2 (audit logout-wipe posture)
// + §4.2 (C-PDF-4 sweep OWNED by rn-mobile-dev, "logout" is one of the 3
// required sweep trigger points).

describe('performLogout — resetPdfGenerationAuditStore (compliance §3.2 logout-wipe)', () => {
  it('calls resetPdfGenerationAuditStore when provided', async () => {
    const { deps, calls } = makeDeps({
      resetPdfGenerationAuditStore: async () => { calls.push('resetPdfGenerationAuditStore'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetPdfGenerationAuditStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetPdfGenerationAuditStore is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetPdfGenerationAuditStore rejects', async () => {
    const { deps, calls } = makeDeps({
      resetPdfGenerationAuditStore: async () => { throw new Error('wipe failed'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

describe('performLogout — sweepPdfFiles (compliance §4.2 C-PDF-4, logout is a required trigger)', () => {
  it('calls sweepPdfFiles when provided', async () => {
    const { deps, calls } = makeDeps({
      sweepPdfFiles: async () => { calls.push('sweepPdfFiles'); },
    });
    await performLogout(deps);
    expect(calls).toContain('sweepPdfFiles');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when sweepPdfFiles is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if sweepPdfFiles rejects', async () => {
    const { deps, calls } = makeDeps({
      sweepPdfFiles: async () => { throw new Error('sweep failed'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── resetSelfLogStore — PDPA SD-5: no cross-account self-log leak ────────────
//
// BLOCKER 2: resetSelfLogStore must be REQUIRED (not optional) in LogoutDeps —
// a health-data isolation guard, not a backward-compat nicety.
// These tests are parity with the resetExpensesStore suite above.

describe('performLogout — resetSelfLogStore (PDPA SD-5: no cross-account self-log leak)', () => {
  it('calls resetSelfLogStore when logout runs', async () => {
    // RED: makeDeps() does not yet include resetSelfLogStore (currently optional and
    // omitted from the baseline helper). After BLOCKER 2 fix: makeDeps() includes it
    // as a required field and the implementation unconditionally calls it.
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls).toContain('resetSelfLogStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetSelfLogStore throws synchronously', async () => {
    // A throw in resetSelfLogStore must never strand the user before onComplete.
    const { deps, calls } = makeDeps({
      resetSelfLogStore: () => { throw new Error('self-log store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── resetMedicationPlanStore + resetMedicationLogStore — PDPA: no cross-account medication leak ──
//
// Both are REQUIRED deps (not optional) — medication plans and logs are MOTHER-health data
// (general_health gated). A missing reset() is a cross-account-leak bug (SD-5).
// Pattern mirrors resetSelfLogStore (required) and resetExpensesStore (optional→required).

describe('performLogout — resetMedicationPlanStore (PDPA: no cross-account medication plan leak)', () => {
  it('calls resetMedicationPlanStore when logout runs', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls).toContain('resetMedicationPlanStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetMedicationPlanStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetMedicationPlanStore: () => { throw new Error('medication plan store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

describe('performLogout — resetMedicationLogStore (PDPA: no cross-account medication log leak)', () => {
  it('calls resetMedicationLogStore when logout runs', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    expect(calls).toContain('resetMedicationLogStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetMedicationLogStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetMedicationLogStore: () => { throw new Error('medication log store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── resetConsumptionMappingStore — PDPA SD-5: no cross-account mapping leak ──
//
// consumptionMappingStore holds which activities link to which supply items
// (health→supply, INV-ASD-9). It is health-adjacent data and MUST be cleared on
// logout so User A's mapping config cannot leak to User B in the same JS session.
// Optional dep (backward-compat) — same posture as resetSuggestionStore.

describe('performLogout — resetConsumptionMappingStore (PDPA SD-5: no cross-account mapping leak)', () => {
  it('calls resetConsumptionMappingStore when provided', async () => {
    const { deps, calls } = makeDeps({
      resetConsumptionMappingStore: () => { calls.push('resetConsumptionMappingStore'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetConsumptionMappingStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetConsumptionMappingStore is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps(); // no resetConsumptionMappingStore
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetConsumptionMappingStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetConsumptionMappingStore: () => { throw new Error('consumption mapping store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── resetStockDecrementMarkerStore — INV-ASD-8: on-device-only idempotency ──
//
// stockDecrementMarkerStore is health-adjacent (completionEventId = FeedingSession/
// ReminderOccurrence id). It NEVER leaves the device (INV-ASD-8) and MUST be
// cleared on logout so User A's skip-if-seen markers cannot suppress User B's
// first auto-decrement for the same supply event id (E-10 cross-account fence).
// Optional dep (backward-compat) — same posture as resetSuggestionStore.

describe('performLogout — resetStockDecrementMarkerStore (INV-ASD-8: E-10 cross-account fence)', () => {
  it('calls resetStockDecrementMarkerStore when provided', async () => {
    const { deps, calls } = makeDeps({
      resetStockDecrementMarkerStore: () => { calls.push('resetStockDecrementMarkerStore'); },
    });
    await performLogout(deps);
    expect(calls).toContain('resetStockDecrementMarkerStore');
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates when resetStockDecrementMarkerStore is omitted (backward-compat, optional dep)', async () => {
    const { deps, calls } = makeDeps(); // no resetStockDecrementMarkerStore
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('still navigates + continues even if resetStockDecrementMarkerStore throws synchronously', async () => {
    const { deps, calls } = makeDeps({
      resetStockDecrementMarkerStore: () => { throw new Error('marker store reset failure'); },
    });
    await performLogout(deps);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });
});

// ─── F1 §6.3 CRITICAL teardown — fail-closed (wipeSqliteTables / resetConsentStore / resetLifecycleSnapshot) ──
//
// 🔴 PDPA cross-account leak gate: these three feed the SQLite teardown
// registry and the C-1.1 gate's raw inputs. A failure in ANY of them must
// set the module-level fail-closed latch so the login flow can block the
// next sign-in — User B must never log in over User A's un-wiped residue.

describe('performLogout — F1 fail-closed CRITICAL teardown', () => {
  afterEach(() => {
    clearLogoutBlock();
  });

  it('wipeSqliteTables runs BEFORE resetConsentStore/resetLifecycleSnapshot (§6.3 sequencing)', async () => {
    const { deps, calls } = makeDeps();
    await performLogout(deps);
    const sqliteIdx = calls.indexOf('wipeSqliteTables');
    const consentIdx = calls.indexOf('resetConsentStore');
    const lifecycleIdx = calls.indexOf('resetLifecycleSnapshot');
    expect(sqliteIdx).toBeGreaterThanOrEqual(0);
    expect(sqliteIdx).toBeLessThan(consentIdx);
    expect(sqliteIdx).toBeLessThan(lifecycleIdx);
  });

  it('a successful critical teardown leaves isLoginBlockedByFailedLogout() false', async () => {
    const { deps } = makeDeps();
    await performLogout(deps);
    expect(isLoginBlockedByFailedLogout()).toBe(false);
  });

  it('FAIL-CLOSED: wipeSqliteTables rejecting sets isLoginBlockedByFailedLogout() true (still completes logout — never strands the user)', async () => {
    const { deps, calls } = makeDeps({
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
    });
    await performLogout(deps);
    expect(isLoginBlockedByFailedLogout()).toBe(true);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('FAIL-CLOSED: resetConsentStore throwing sets isLoginBlockedByFailedLogout() true', async () => {
    const { deps, calls } = makeDeps({
      resetConsentStore: () => { throw new Error('consent store reset failed'); },
    });
    await performLogout(deps);
    expect(isLoginBlockedByFailedLogout()).toBe(true);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('FAIL-CLOSED: resetLifecycleSnapshot rejecting sets isLoginBlockedByFailedLogout() true', async () => {
    const { deps, calls } = makeDeps({
      resetLifecycleSnapshot: async () => { throw new Error('lifecycle snapshot wipe failed'); },
    });
    await performLogout(deps);
    expect(isLoginBlockedByFailedLogout()).toBe(true);
    expect(calls[calls.length - 1]).toBe('onComplete');
  });

  it('a subsequent successful logout clears a prior fail-closed latch', async () => {
    const failing = makeDeps({
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
    });
    await performLogout(failing.deps);
    expect(isLoginBlockedByFailedLogout()).toBe(true);

    const succeeding = makeDeps();
    await performLogout(succeeding.deps);
    expect(isLoginBlockedByFailedLogout()).toBe(false);
  });
});

// ─── 2.3: persisted fail-closed latch (SecureStore) — survives app restart ────
//
// PDPA ม.26/ม.37: the in-memory `logoutBlocked` latch RESETS on app restart —
// if teardown fails and the user restarts the app, the latch clears while
// User A's data still sits in SQLite, so User B can log in over it
// (cross-account leak). Fix: persist the block to durable storage (device-only,
// same posture as consentStore/lifecycleSnapshotStore) the moment teardown
// fails; restore it into the in-memory latch on the NEXT app startup via
// loadLogoutBlockFromStorage(); clear the persisted value on a successful retry.

function makeInMemoryLogoutBlockStorage(): LogoutBlockStorage & { calls: string[] } {
  let stored: string | null = null;
  const calls: string[] = [];
  return {
    calls,
    save: async (json: string) => { calls.push(`save:${json}`); stored = json; },
    load: async () => { calls.push('load'); return stored; },
    remove: async () => { calls.push('remove'); stored = null; },
  };
}

describe('performLogout — persisted fail-closed latch (2.3)', () => {
  afterEach(() => {
    clearLogoutBlock();
    // Reset persistence wiring between tests so suites don't leak storage.
    configureLogoutBlockPersistence(makeInMemoryLogoutBlockStorage());
  });

  it('persists the block to storage the moment critical teardown fails', async () => {
    const storage = makeInMemoryLogoutBlockStorage();
    configureLogoutBlockPersistence(storage);

    const { deps } = makeDeps({
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
    });
    await performLogout(deps);

    expect(isLoginBlockedByFailedLogout()).toBe(true);
    // The persisted value must reflect the block (some truthy marker).
    const persisted = await storage.load();
    expect(persisted).toBeTruthy();
  });

  it('clears the persisted block when a retry succeeds', async () => {
    const storage = makeInMemoryLogoutBlockStorage();
    configureLogoutBlockPersistence(storage);

    const failing = makeDeps({
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
    });
    await performLogout(failing.deps);
    expect(await storage.load()).toBeTruthy();

    const succeeding = makeDeps();
    const ok = await retryFailedLogoutTeardown(succeeding.deps);
    expect(ok).toBe(true);
    expect(await storage.load()).toBeFalsy();
  });

  it('loadLogoutBlockFromStorage() restores the in-memory latch from a persisted block (simulates app restart reading disk)', async () => {
    const storage = makeInMemoryLogoutBlockStorage();
    // Seed storage as if a PRIOR app session had failed teardown and persisted it.
    await storage.save('blocked');
    configureLogoutBlockPersistence(storage);

    // Before loading, a truly fresh module would have logoutBlocked=false —
    // loadLogoutBlockFromStorage() is the startup call that restores it.
    await loadLogoutBlockFromStorage();

    expect(isLoginBlockedByFailedLogout()).toBe(true);
  });

  it('loadLogoutBlockFromStorage() leaves the latch false when storage has no persisted block', async () => {
    const storage = makeInMemoryLogoutBlockStorage();
    configureLogoutBlockPersistence(storage);

    await loadLogoutBlockFromStorage();

    expect(isLoginBlockedByFailedLogout()).toBe(false);
  });

  it('a successful (non-retry) performLogout clears any persisted block', async () => {
    const storage = makeInMemoryLogoutBlockStorage();
    configureLogoutBlockPersistence(storage);

    const failing = makeDeps({
      wipeSqliteTables: async () => { throw new Error('sqlite wipe failed'); },
    });
    await performLogout(failing.deps);
    expect(await storage.load()).toBeTruthy();

    const succeeding = makeDeps();
    await performLogout(succeeding.deps);
    expect(await storage.load()).toBeFalsy();
  });
});

// ─── ensureLogoutBlockLoaded — memoized loader (F-1 restart-race fix) ─────────
//
// appsec #86 finding F-1: App.tsx's startup call is `void
// loadLogoutBlockFromStorage()` — fire-and-forget. ensureLogoutBlockLoaded()
// gives handleSignIn() a single point to `await` the SAME load (whether it
// was already kicked off by App.tsx or is being triggered for the first time
// by this call), closing the restart-race window without touching App.tsx's
// splash gate.

describe('ensureLogoutBlockLoaded (F-1 restart-race fix — memoized loader)', () => {
  afterEach(() => {
    jest.resetModules();
  });

  it('starts loadLogoutBlockFromStorage() and resolves once storage has been read', async () => {
    jest.resetModules();
    const mod: typeof import('./performLogout') = require('./performLogout');
    let stored: string | null = 'blocked-marker';
    const storage: LogoutBlockStorage = {
      save: async (json: string) => { stored = json; },
      load: async () => stored,
      remove: async () => { stored = null; },
    };
    mod.configureLogoutBlockPersistence(storage);

    expect(mod.isLoginBlockedByFailedLogout()).toBe(false); // pre-load default

    await mod.ensureLogoutBlockLoaded();

    expect(mod.isLoginBlockedByFailedLogout()).toBe(true); // restored
  });

  it('returns the SAME promise on repeated calls (memoized, not a fresh load each time)', async () => {
    jest.resetModules();
    const mod: typeof import('./performLogout') = require('./performLogout');
    let loadCount = 0;
    const storage: LogoutBlockStorage = {
      save: async () => {},
      load: async () => { loadCount += 1; return null; },
      remove: async () => {},
    };
    mod.configureLogoutBlockPersistence(storage);

    const p1 = mod.ensureLogoutBlockLoaded();
    const p2 = mod.ensureLogoutBlockLoaded();
    expect(p1).toBe(p2);

    await p1;
    await mod.ensureLogoutBlockLoaded(); // called again after settling

    expect(loadCount).toBe(1); // storage.load() was only ever hit once
  });

  it('a call that starts WHILE the load is still in flight joins the same in-flight load (no lost restore)', async () => {
    jest.resetModules();
    const mod: typeof import('./performLogout') = require('./performLogout');
    let resolveLoad: (value: string | null) => void;
    const loadPromise = new Promise<string | null>((resolve) => { resolveLoad = resolve; });
    const storage: LogoutBlockStorage = {
      save: async () => {},
      load: () => loadPromise,
      remove: async () => {},
    };
    mod.configureLogoutBlockPersistence(storage);

    // Simulates App.tsx's fire-and-forget kickoff — NOT awaited here.
    void mod.ensureLogoutBlockLoaded();

    // A "fast tap" caller joins the still-in-flight load.
    const joined = mod.ensureLogoutBlockLoaded();

    // Resolve the underlying storage read AFTER both calls have been made.
    resolveLoad!('blocked-marker');
    await joined;

    expect(mod.isLoginBlockedByFailedLogout()).toBe(true);
  });
});

// ─── retryFailedLogoutTeardown — retry path for the login-blocked latch ───────
//
// BLOCKER-B / F-1: the login flow must be able to RETRY the critical
// teardown trio (wipeSqliteTables/resetConsentStore/resetLifecycleSnapshot)
// when isLoginBlockedByFailedLogout() is true, and only clear the latch once
// the retry actually succeeds — never optimistically.

describe('retryFailedLogoutTeardown — retries the critical trio, only clears the latch on success', () => {
  afterEach(() => {
    clearLogoutBlock();
  });

  it('re-runs wipeSqliteTables -> resetConsentStore -> resetLifecycleSnapshot in order and clears the latch on success', async () => {
    const { deps, calls } = makeDeps();
    const ok = await retryFailedLogoutTeardown(deps);
    expect(ok).toBe(true);
    expect(calls).toEqual(['wipeSqliteTables', 'resetConsentStore', 'resetLifecycleSnapshot']);
    expect(isLoginBlockedByFailedLogout()).toBe(false);
  });

  it('returns false and keeps the latch set when the retry ALSO fails', async () => {
    const { deps } = makeDeps({
      wipeSqliteTables: async () => { throw new Error('sqlite still locked'); },
    });
    const ok = await retryFailedLogoutTeardown(deps);
    expect(ok).toBe(false);
    expect(isLoginBlockedByFailedLogout()).toBe(true);
  });

  it('resetConsentStore throwing during retry keeps the latch set (fail-closed)', async () => {
    const { deps } = makeDeps({
      resetConsentStore: () => { throw new Error('consent reset failed again'); },
    });
    const ok = await retryFailedLogoutTeardown(deps);
    expect(ok).toBe(false);
    expect(isLoginBlockedByFailedLogout()).toBe(true);
  });
});
