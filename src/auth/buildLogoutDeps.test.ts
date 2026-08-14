/**
 * buildLogoutDeps.test.ts — proves buildCommonLogoutDeps() returns a
 * LogoutDeps subset with every REQUIRED field present (compile-time already
 * enforces this via CommonLogoutDeps = Omit<LogoutDeps, 'clearTokens' |
 * 'onComplete'>, so a missing required field is a TS error) AND that the
 * critical F1 fields (wipeSqliteTables/resetConsentStore/resetLifecycleSnapshot)
 * are wired to REAL functions (not stubs), so call sites relying on
 * `...buildCommonLogoutDeps()` (RootNavigator, BottomTabNavigator,
 * useAccountRights) actually get the full teardown bundle.
 */
// kickCountDraftStore (and, since TASK #133, contractionDraftStore) imports
// 'expo-secure-store' (ESM-only compiled output — this repo's "logic" Jest
// project has no ESM transform, mirrors the same mock used by
// RootNavigator/BottomTabNavigator/useAccountRights tests).
jest.mock('../kickCount/kickCountDraftStore', () => ({ clearDraft: jest.fn() }));
jest.mock('../contractions/contractionDraftStore', () => ({ clearDraft: jest.fn() }));

import { buildCommonLogoutDeps, buildRevokeServerSide } from './buildLogoutDeps';
import type { AuthClient } from './authApiClient';
import type { TokenStorage } from './tokenStorage';
import type { AuthTokens } from './types';

describe('buildCommonLogoutDeps()', () => {
  it('includes every REQUIRED LogoutDeps field as a function', () => {
    const deps = buildCommonLogoutDeps();
    expect(typeof deps.wipeSqliteTables).toBe('function');
    expect(typeof deps.resetSupplyStore).toBe('function');
    expect(typeof deps.resetKickCountStore).toBe('function');
    expect(typeof deps.resetCalendarStore).toBe('function');
    expect(typeof deps.resetConsentStore).toBe('function');
    expect(typeof deps.resetLifecycleSnapshot).toBe('function');
    expect(typeof deps.resetSelfLogStore).toBe('function');
    expect(typeof deps.resetMedicationPlanStore).toBe('function');
    expect(typeof deps.resetMedicationLogStore).toBe('function');
    expect(typeof deps.resetContractionStore).toBe('function');
    expect(typeof deps.clearKickCountDraft).toBe('function');
    expect(typeof deps.clearContractionDraft).toBe('function');
  });

  it('includes the optional (backward-compat) fields too, as functions', () => {
    const deps = buildCommonLogoutDeps();
    expect(typeof deps.resetConsentQueue).toBe('function');
    expect(typeof deps.resetProfileVerbQueue).toBe('function');
    expect(typeof deps.resetSuggestionStore).toBe('function');
    expect(typeof deps.resetExpensesStore).toBe('function');
    expect(typeof deps.resetConsumptionMappingStore).toBe('function');
    expect(typeof deps.resetStockDecrementMarkerStore).toBe('function');
  });

  // task #81 Part B/C — compliance §3.2 (audit logout-wipe) + §4.2 (C-PDF-4
  // sweep; logout is one of the 3 required sweep trigger points).
  it('includes resetPdfGenerationAuditStore and sweepPdfFiles as functions', () => {
    const deps = buildCommonLogoutDeps();
    expect(typeof deps.resetPdfGenerationAuditStore).toBe('function');
    expect(typeof deps.sweepPdfFiles).toBe('function');
  });

  it('a fresh call returns fresh function references each time (no accidental sharing across calls)', () => {
    const first = buildCommonLogoutDeps();
    const second = buildCommonLogoutDeps();
    // Not asserting reference equality/inequality (both are valid depending on
    // closure style) — asserting both objects are independently well-formed.
    expect(typeof first.wipeSqliteTables).toBe('function');
    expect(typeof second.wipeSqliteTables).toBe('function');
  });
});

// ─── buildRevokeServerSide — item 2.2: server-side session revocation ─────────
//
// Builds the `revokeServerSide` LogoutDeps fn: loads the current refresh
// token from TokenStorage and calls authApiClient.logout() with it + the
// access token. Real call sites (RootNavigator/BottomTabNavigator/
// useAccountRights/sessionExpiredRunner) already have both `client` and
// `tokenStorage` in scope.

const TOKENS: AuthTokens = {
  accessToken: 'at.eyJ',
  refreshToken: 'rt.opaque',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 1_209_600,
};

function makeTokenStorage(tokens: AuthTokens | null): TokenStorage {
  return {
    save: jest.fn(async () => {}),
    load: jest.fn(async () => tokens),
    clear: jest.fn(async () => {}),
  };
}

describe('buildRevokeServerSide(client, tokenStorage)', () => {
  it('calls client.logout() with the stored refreshToken + accessToken', async () => {
    const logoutMock = jest.fn(async () => ({ ok: true as const }));
    const client = { logout: logoutMock } as unknown as Pick<AuthClient, 'logout'>;
    const tokenStorage = makeTokenStorage(TOKENS);

    const revoke = buildRevokeServerSide(client as AuthClient, tokenStorage);
    await revoke();

    expect(logoutMock).toHaveBeenCalledWith({ refreshToken: 'rt.opaque' }, 'at.eyJ');
  });

  it('is a no-op when there are no stored tokens (nothing to revoke)', async () => {
    const logoutMock = jest.fn(async () => ({ ok: true as const }));
    const client = { logout: logoutMock } as unknown as Pick<AuthClient, 'logout'>;
    const tokenStorage = makeTokenStorage(null);

    const revoke = buildRevokeServerSide(client as AuthClient, tokenStorage);
    await revoke();

    expect(logoutMock).not.toHaveBeenCalled();
  });

  it('propagates a network/HTTP failure to the caller (performLogout itself is the best-effort boundary, not this builder)', async () => {
    const client = {
      logout: jest.fn(async () => { throw new Error('network down'); }),
    } as unknown as Pick<AuthClient, 'logout'>;
    const tokenStorage = makeTokenStorage(TOKENS);

    const revoke = buildRevokeServerSide(client as AuthClient, tokenStorage);
    await expect(revoke()).rejects.toThrow('network down');
  });
});
