/**
 * vaccineHistoryReachability.test.ts — dead-feature regression guard for
 * VaccineHistory (mother's vaccine history, ประวัติการฉีดวัคซีน).
 *
 * Verifies that VaccineRecordListScreen is REACHABLE via the ProfileHub row:
 *
 *   ProfileHubScreen (vaccineHistoryBtn row)
 *     → BottomTabNavigator (onVaccineHistory handler)
 *     → RootNavigator (Stack.Screen name="VaccineHistory")
 *     → VaccineRecordListScreen (reads vaccineRecordSyncStore directly — SD-9-safe)
 *
 * This test FAILS if any link in the chain is removed (mirrors
 * pregnancySummaryReachability.test.ts's pattern 1:1 — same class of
 * dead-feature regression it exists to catch: screen + ProfileHub row exist
 * but are unreachable because a future refactor drops one wiring link).
 *
 * Approach: pure-node source inspection (no RNTL; same pattern as
 * doctorReportRouteOptions.test.ts / pregnancySummaryReachability.test.ts).
 *
 * SD-9: asserts route params are `undefined` — health data MUST NOT go in
 * route params. The screen reads records directly from vaccineRecordSyncStore.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { RootStackParamList } from './types';

// ─── Source files under test ──────────────────────────────────────────────────

const ROOT_NAVIGATOR_SRC = fs.readFileSync(
  path.join(__dirname, 'RootNavigator.tsx'),
  'utf8',
);

const BOTTOM_TAB_SRC = fs.readFileSync(
  path.join(__dirname, 'BottomTabNavigator.tsx'),
  'utf8',
);

const NAV_TYPES_SRC = fs.readFileSync(
  path.join(__dirname, 'types.ts'),
  'utf8',
);

const PROFILE_HUB_SRC = fs.readFileSync(
  path.join(__dirname, '../profile/ProfileHubScreen.tsx'),
  'utf8',
);

// ─── Helper ───────────────────────────────────────────────────────────────────

/**
 * Extract the source block for a named Stack.Screen registration.
 * Returns the text from the `name="<screenName>"` marker through the
 * following `</Stack.Screen>` close tag (rough but sufficient for SD-9 guard).
 */
function extractScreenBlock(src: string, screenName: string): string {
  const marker = `name="${screenName}"`;
  const startIdx = src.indexOf(marker);
  if (startIdx === -1) return '';
  const endMarker = '</Stack.Screen>';
  const endIdx = src.indexOf(endMarker, startIdx);
  if (endIdx === -1) return src.slice(startIdx);
  return src.slice(startIdx, endIdx + endMarker.length);
}

// ─── A: Route registered in RootStackParamList (types.ts) ────────────────────

describe('[Reachability] VaccineHistory route in RootStackParamList', () => {
  it('types.ts declares VaccineHistory in RootStackParamList', () => {
    expect(NAV_TYPES_SRC).toContain('VaccineHistory');
  });

  it('VaccineHistory route params are undefined (SD-9: no health data in route params)', () => {
    // Health data (vaccineName/brand/dose/administeredOn) must NOT be in params.
    // The screen reads records directly from vaccineRecordSyncStore.
    expect(NAV_TYPES_SRC).toContain('VaccineHistory: undefined');
  });

  it('TypeScript key VaccineHistory exists in RootStackParamList (compile-time proof)', () => {
    // If the key is removed from types.ts this line fails to compile (TS2345).
    type HasKey = 'VaccineHistory' extends keyof RootStackParamList ? true : false;
    const check: HasKey = true;
    expect(check).toBe(true);
  });
});

// ─── B: Screen registered in RootNavigator ────────────────────────────────────

describe('[Reachability] VaccineHistory registered as a Stack.Screen', () => {
  it('RootNavigator.tsx contains VaccineHistory screen name', () => {
    expect(ROOT_NAVIGATOR_SRC).toContain('VaccineHistory');
  });

  it('RootNavigator.tsx has a Stack.Screen with name="VaccineHistory"', () => {
    expect(ROOT_NAVIGATOR_SRC).toContain('name="VaccineHistory"');
  });

  it('RootNavigator.tsx imports or references VaccineRecordListScreen', () => {
    // The navigator (or a wrapper inside it) must reference the actual screen component.
    expect(ROOT_NAVIGATOR_SRC).toContain('VaccineRecordListScreen');
  });

  it('[SD-9] VaccineHistory registration does NOT pass health data in route params', () => {
    // Screen must read vaccineRecordSyncStore directly — NOT forwarded as route params.
    const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, 'VaccineHistory');
    expect(block).not.toContain('route.params.vaccineName');
    expect(block).not.toContain('route.params.brand');
    expect(block).not.toContain('route.params.dose');
    expect(block).not.toContain('route.params.administeredOn');
  });

  it('BUG FIX: VaccineHistory uses headerShown: false (custom in-screen back button, not the native stack header)', () => {
    // Every other pushed screen with a custom top bar (ManageConsents,
    // AutoDecrementSettingsScreen, SubUnitSetupScreen) hides the native
    // header so there is exactly ONE back affordance, rendered by the screen
    // itself. Relying on headerBackTitle here left the screen with NO back
    // button at all (native header is hidden app-wide via the stack default).
    const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, 'VaccineHistory');
    expect(block).toContain('headerShown: false');
  });

  it('BUG FIX: VaccineHistory registration wires onBack={() => vaccineNav.goBack()} into VaccineRecordListScreen', () => {
    // FAIL-ON-REVERT: without this prop wired, VaccineRecordListScreen has no
    // way to call goBack() and the user gets stuck on the screen.
    const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, 'VaccineHistory');
    expect(block).toMatch(/onBack=\{\(\)\s*=>\s*vaccineNav\.goBack\(\)\}/);
  });
});

// ─── C: Handler wired in BottomTabNavigator ───────────────────────────────────

describe('[Reachability] onVaccineHistory handler wired in BottomTabNavigator', () => {
  it('BottomTabNavigator.tsx passes onVaccineHistory prop to ProfileHubScreen', () => {
    // Without this prop, ProfileHubScreen hides the vaccineHistoryBtn row.
    expect(BOTTOM_TAB_SRC).toContain('onVaccineHistory');
  });

  it("BottomTabNavigator.tsx wires onVaccineHistory to navigate('VaccineHistory')", () => {
    // The handler must call navigate to the registered route name.
    expect(BOTTOM_TAB_SRC).toContain("navigate('VaccineHistory')");
  });
});

// ─── D: ProfileHubScreen renders the row when handler is provided ─────────────

describe('[Reachability] ProfileHubScreen vaccineHistoryBtn row conditional rendering', () => {
  it('ProfileHubScreen.tsx uses vaccineHistoryBtn testID', () => {
    // The row must carry the testID for automation and test targeting.
    expect(PROFILE_HUB_SRC).toContain('vaccineHistoryBtn');
  });

  it('ProfileHubScreen.tsx accepts and uses onVaccineHistory prop', () => {
    // Row is conditional — only rendered when the handler prop is provided.
    expect(PROFILE_HUB_SRC).toContain('onVaccineHistory');
  });
});
