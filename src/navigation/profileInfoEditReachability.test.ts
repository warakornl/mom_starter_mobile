/**
 * profileInfoEditReachability.test.ts — dead-feature / broken-back-button
 * regression guard for ProfileInfoEdit (แก้ไขชื่อ / ข้อมูลส่วนตัว).
 *
 * Mirrors vaccineHistoryReachability.test.ts 1:1 (same bug class — commit
 * 054e713 fixed the identical issue for VaccineHistory; this pins the fix
 * for ProfileInfoEdit, the confirmed bucket-D gap in
 * docs/frontend-spec/back-button-standard.md §0).
 *
 * Verifies ProfileInfoEditScreen is REACHABLE via the ProfileHub row:
 *
 *   ProfileHubScreen (editPersonalInfoBtn row)
 *     → BottomTabNavigator (onEditPersonalInfo handler)
 *     → RootNavigator (Stack.Screen name="ProfileInfoEdit")
 *     → ProfileInfoEditScreen (own top bar + BackButton, headerShown:false)
 *
 * This test FAILS if any link in the chain is removed, OR if the native
 * stack header is relied on again instead of the shared BackButton.
 *
 * Approach: pure-node source inspection (no RNTL; same pattern as
 * vaccineHistoryReachability.test.ts).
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

const PROFILE_INFO_EDIT_SCREEN_SRC = fs.readFileSync(
  path.join(__dirname, '../pregnancy/ProfileInfoEditScreen.tsx'),
  'utf8',
);

// ─── Helper ───────────────────────────────────────────────────────────────────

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

describe('[Reachability] ProfileInfoEdit route in RootStackParamList', () => {
  it('types.ts declares ProfileInfoEdit in RootStackParamList', () => {
    expect(NAV_TYPES_SRC).toContain('ProfileInfoEdit');
  });

  it('TypeScript key ProfileInfoEdit exists in RootStackParamList (compile-time proof)', () => {
    type HasKey = 'ProfileInfoEdit' extends keyof RootStackParamList ? true : false;
    const check: HasKey = true;
    expect(check).toBe(true);
  });
});

// ─── B: Screen registered in RootNavigator ────────────────────────────────────

describe('[Reachability] ProfileInfoEdit registered as a Stack.Screen', () => {
  it('RootNavigator.tsx contains ProfileInfoEdit screen name', () => {
    expect(ROOT_NAVIGATOR_SRC).toContain('ProfileInfoEdit');
  });

  it('RootNavigator.tsx has a Stack.Screen with name="ProfileInfoEdit"', () => {
    expect(ROOT_NAVIGATOR_SRC).toContain('name="ProfileInfoEdit"');
  });

  it('RootNavigator.tsx imports or references ProfileInfoEditScreen', () => {
    expect(ROOT_NAVIGATOR_SRC).toContain('ProfileInfoEditScreen');
  });

  it('BUG FIX: ProfileInfoEdit uses headerShown: false (custom in-screen back button, not the native stack header)', () => {
    // Same bug class as VaccineHistory (commit 054e713): relying on
    // headerBackTitle here left the screen with the OS-native "‹ Back"
    // chrome instead of the app's own BackButton — or, since the app hides
    // the native header globally on pushed routes, NO back affordance at all.
    const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, 'ProfileInfoEdit');
    expect(block).toContain('headerShown: false');
  });

  it('BUG FIX: ProfileInfoEdit registration does NOT carry a leftover headerBackTitle option', () => {
    const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, 'ProfileInfoEdit');
    expect(block).not.toContain('headerBackTitle');
  });

  it('BUG FIX: ProfileInfoEdit registration wires onBack={() => navigation.goBack()} into ProfileInfoEditScreen', () => {
    // FAIL-ON-REVERT: without this prop wired, ProfileInfoEditScreen's
    // BackButton has no way to call goBack() and the user gets stuck.
    const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, 'ProfileInfoEdit');
    expect(block).toMatch(/onBack=\{\(\)\s*=>\s*navigation\.goBack\(\)\}/);
  });
});

// ─── C: Handler wired in BottomTabNavigator ───────────────────────────────────

describe('[Reachability] onEditPersonalInfo handler wired in BottomTabNavigator', () => {
  it('BottomTabNavigator.tsx passes onEditPersonalInfo prop to ProfileHubScreen', () => {
    expect(BOTTOM_TAB_SRC).toContain('onEditPersonalInfo');
  });

  it("BottomTabNavigator.tsx wires onEditPersonalInfo to navigate('ProfileInfoEdit')", () => {
    expect(BOTTOM_TAB_SRC).toContain("navigate('ProfileInfoEdit')");
  });
});

// ─── D: ProfileHubScreen renders the row when handler is provided ─────────────

describe('[Reachability] ProfileHubScreen editPersonalInfoBtn row conditional rendering', () => {
  it('ProfileHubScreen.tsx uses editPersonalInfoBtn testID', () => {
    expect(PROFILE_HUB_SRC).toContain('editPersonalInfoBtn');
  });

  it('ProfileHubScreen.tsx accepts and uses onEditPersonalInfo prop', () => {
    expect(PROFILE_HUB_SRC).toContain('onEditPersonalInfo');
  });
});

// ─── E: ProfileInfoEditScreen renders its own BackButton in every state ──────

describe('[Reachability] ProfileInfoEditScreen renders a BackButton in every render state', () => {
  it('imports the shared BackButton component', () => {
    expect(PROFILE_INFO_EDIT_SCREEN_SRC).toMatch(
      /import\s*\{\s*BackButton\s*\}\s*from\s*['"].*components\/BackButton['"]/,
    );
  });

  it('declares an onBack prop', () => {
    expect(PROFILE_INFO_EDIT_SCREEN_SRC).toContain('onBack');
  });

  it('renders <BackButton in the loading state', () => {
    const loadingBlockStart = PROFILE_INFO_EDIT_SCREEN_SRC.indexOf('profile-info-edit-loading');
    const nextBlockStart = PROFILE_INFO_EDIT_SCREEN_SRC.indexOf('profile-info-edit-not-found');
    const block = PROFILE_INFO_EDIT_SCREEN_SRC.slice(loadingBlockStart, nextBlockStart);
    expect(block).toContain('<BackButton');
  });

  it('renders <BackButton in the not-found state', () => {
    const start = PROFILE_INFO_EDIT_SCREEN_SRC.indexOf('profile-info-edit-not-found');
    const end = PROFILE_INFO_EDIT_SCREEN_SRC.indexOf('profile-info-edit-error');
    const block = PROFILE_INFO_EDIT_SCREEN_SRC.slice(start, end);
    expect(block).toContain('<BackButton');
  });

  it('renders <BackButton in the error state', () => {
    const start = PROFILE_INFO_EDIT_SCREEN_SRC.indexOf('profile-info-edit-error"');
    const end = PROFILE_INFO_EDIT_SCREEN_SRC.indexOf('Render: form');
    const block = PROFILE_INFO_EDIT_SCREEN_SRC.slice(start, end);
    expect(block).toContain('<BackButton');
  });

  it('renders <BackButton in the form state', () => {
    const start = PROFILE_INFO_EDIT_SCREEN_SRC.indexOf('Render: form');
    const block = PROFILE_INFO_EDIT_SCREEN_SRC.slice(start);
    expect(block).toContain('<BackButton');
  });
});
