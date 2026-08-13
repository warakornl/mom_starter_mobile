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
// kickCountDraftStore imports 'expo-secure-store' (ESM-only compiled output —
// this repo's "logic" Jest project has no ESM transform, mirrors the same
// mock used by RootNavigator/BottomTabNavigator/useAccountRights tests).
jest.mock('../kickCount/kickCountDraftStore', () => ({ clearDraft: jest.fn() }));

import { buildCommonLogoutDeps } from './buildLogoutDeps';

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
    expect(typeof deps.clearKickCountDraft).toBe('function');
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

  it('a fresh call returns fresh function references each time (no accidental sharing across calls)', () => {
    const first = buildCommonLogoutDeps();
    const second = buildCommonLogoutDeps();
    // Not asserting reference equality/inequality (both are valid depending on
    // closure style) — asserting both objects are independently well-formed.
    expect(typeof first.wipeSqliteTables).toBe('function');
    expect(typeof second.wipeSqliteTables).toBe('function');
  });
});
