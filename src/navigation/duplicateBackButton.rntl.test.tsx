/**
 * duplicateBackButton.rntl.test.tsx
 *
 * Owner-reported bugs #1/#2 (2026-07): "ซิงค์ปฏิทินในเครื่อง" (CalendarSyncSettings)
 * and "จัดการความยินยอม" (ManageConsents) each showed TWO back affordances — a
 * custom in-screen back button AND the native-stack header's own back button.
 *
 * ROOT CAUSE: both routes were registered in RootNavigator with only
 * `title` + `headerBackTitle` (headerShown defaults to TRUE → react-navigation's
 * native-stack header renders, WITH its own back button), while the screen
 * component ALSO renders a custom in-screen back TouchableOpacity. The app's
 * established convention (verified against AutoDecrementSettingsScreen,
 * SubUnitSetupScreen, SupplyItemPickerScreen, FeedingLogScreen, CaptureScreen —
 * all full-bleed custom screens with their own back button) is: a screen that
 * renders its own back control MUST be registered with `headerShown: false`.
 * ManageConsents/CalendarSyncSettings were missing that flag.
 *
 * This test renders the REAL RootNavigator through a real NavigationContainer
 * (mirroring App.tsx's exact provider nesting) and navigates via the real
 * imperative nav ref (the same API App.tsx itself uses for deep links). It
 * proves duplication two ways:
 *   1. The visible in-screen back text renders (React Native Testing Library
 *      query — a real render, real text node).
 *   2. react-native-screens' native header config for the CURRENT screen
 *      (scoped by its `title`) must have `hidden: true` — i.e. the entire
 *      native header (and its own back button) is suppressed via
 *      headerShown: false. Before the fix, `hidden` was `false`, meaning
 *      react-navigation painted a full native header WITH its own back
 *      button on top of the screen's custom back button — the duplicate the
 *      owner saw.
 *
 * Task #117 update: RootNavigator's initialRouteName is now `AppLock` (the
 * cold-start bootstrap gate, AC-AL-30) instead of `Welcome` — a bare
 * `ref.navigate(initialRoute)` fired from `onReady` now races the gate's own
 * `navigation.reset()` (which wins, since the gate resolves via a real async
 * refresh call). To keep testing the SAME duplicate-back-button question
 * (unrelated to the auth gate), this harness seeds a valid stored session
 * + a device-auth/refresh mock that resolves immediately, so the gate
 * reaches `authed_entry` -> MainTabs BEFORE `ref.navigate(initialRoute)`
 * pushes the target screen on top of the (now-settled) stack.
 */
import React from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { render, screen, waitFor, act } from '@testing-library/react-native';

import { RootNavigator } from './RootNavigator';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import type { RootStackParamList } from './types';
import type { TokenStorage } from '../auth/tokenStorage';
import type { AuthTokens } from '../auth/types';

const STORED_TOKENS: AuthTokens = {
  accessToken: 'at.seed',
  refreshToken: 'rt.seed',
  accessTokenExpiresIn: 900,
  refreshTokenExpiresIn: 2_592_000,
};

// Task #117 — seed a valid session so the AppLock cold-start gate resolves
// to authed_entry (MainTabs) quickly, instead of routing to Welcome (which
// would clobber this test's own ref.navigate(initialRoute) call, AC-AL-30).
const mockTokenStorage: TokenStorage = {
  save: jest.fn().mockResolvedValue(undefined),
  load: jest.fn().mockResolvedValue(STORED_TOKENS),
  clear: jest.fn().mockResolvedValue(undefined),
};

jest.mock('../accountRights/deviceAuthAdapter', () => {
  const actual = jest.requireActual('../accountRights/deviceAuthAdapter');
  return {
    ...actual,
    createRealDeviceAuthAdapter: () => ({
      getEnrolledLevel: jest.fn(async () => 3),
      authenticate: jest.fn(async () => ({ success: true })),
    }),
  };
});

jest.mock('../auth/authApiClient', () => {
  const actual = jest.requireActual('../auth/authApiClient');
  return {
    ...actual,
    createAuthClient: () => ({
      refresh: jest.fn(async () => ({
        ok: true,
        tokens: STORED_TOKENS,
      })),
    }),
  };
});

// Reaching past the AppLock gate mounts MainTabs -> HomeTabScreen, which
// performs its own real `fetch` GET profile call on mount — unrelated to
// this test's duplicate-back-button assertions. Stub global fetch with a
// resolved 404 Response (NOT a rejected promise — a reject becomes an
// unhandled rejection that fails the currently-running test even though it
// is unrelated) so HomeTabScreen's normal not-found branch (-> ProfileSetup)
// handles it via its own .ok check, same as every other client mocked above.
// Landing on ProfileSetup instead of Home is irrelevant here — renderAt()
// only waits for the gate to move OFF "AppLock", then imperatively
// navigates to this test's actual target screen regardless.
beforeAll(() => {
  jest.spyOn(global, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify({ code: 'not_found', message: 'stubbed' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
});
afterAll(() => {
  (global.fetch as jest.Mock).mockRestore?.();
});

function renderAt(initialRoute: keyof RootStackParamList) {
  const ref = createNavigationContainerRef<RootStackParamList>();
  const utils = render(
    <ThemeProvider>
      <LanguageProvider>
      <NavigationContainer ref={ref}>
        <RootNavigator tokenStorage={mockTokenStorage} apiBaseUrl="https://api.test.invalid" />
      </NavigationContainer>
    </LanguageProvider>
      </ThemeProvider>,
  );

  // Wait for the AppLock gate to resolve ALL THE WAY to its final terminal
  // route before pushing the test's target screen — mirrors a real cold
  // start where the gate always resolves before any further navigation is
  // possible (AC-AL-30). With the stubbed 404 profile response (below),
  // HomeTabScreen's OWN async onNeedsProfile navigate always lands on
  // "ProfileSetup" (a PUSH on top of the gate's "MainTabs" reset) — waiting
  // only for "MainTabs" races that second, HomeTabScreen-driven navigate:
  // this test's own ref.navigate(initialRoute) could fire in the gap AFTER
  // MainTabs settles but BEFORE HomeTabScreen's navigate('ProfileSetup')
  // fires, and the later call then clobbers this test's push. Waiting
  // specifically for the FINAL "ProfileSetup" state (the only terminal
  // state this stubbed setup ever reaches) avoids that race entirely.
  return waitFor(
    () => {
      if (!ref.isReady()) {
        throw new Error('gate not yet resolved (container not ready)');
      }
      const rootState = ref.getRootState();
      const currentRootRoute = rootState?.routes[rootState.index ?? 0]?.name;
      if (currentRootRoute !== 'ProfileSetup') {
        throw new Error(`gate not yet settled (currentRootRoute=${String(currentRootRoute)})`);
      }
    },
    { timeout: 8000, interval: 25 },
  ).then(async () => {
    await act(async () => {
      ref.navigate(initialRoute as never);
    });
    return utils;
  });
}

/**
 * Returns the react-native-screens native header config host element(s)
 * whose `title` matches the given screen title — i.e. scoped to ONE screen's
 * own header, not every screen ever pushed onto the stack. Filters to the
 * host `RNSScreenStackHeaderConfig` node (react-native-screens also renders
 * a composite wrapper with the same `title` prop but no `hidden` prop set).
 */
function headerConfigsForTitle(title: string) {
  return screen
    .UNSAFE_getAllByProps({ title })
    .filter((el) => el.props.hidden !== undefined);
}

describe('exactly one back affordance per screen (no duplicate back buttons)', () => {
  it('CalendarSyncSettings: native header back button must be hidden (screen owns its own back button)', async () => {
    await renderAt('CalendarSyncSettings');

    await waitFor(() => {
      expect(screen.getByTestId('calendar-sync-settings-screen')).toBeTruthy();
    });

    // 1. The screen's own visible back button is present (by design).
    expect(screen.getByTestId('calendar-sync-back-btn')).toBeTruthy();
    expect(screen.getByText('ย้อนกลับ')).toBeTruthy();

    // 2. The native header for THIS screen must be fully hidden — otherwise
    //    react-navigation paints its own back button alongside the screen's
    //    custom one. Scoped by this screen's own header title (react-native-
    //    screens renders one RNSScreenStackHeaderConfig per screen).
    const headerConfigs = headerConfigsForTitle('ซิงก์ปฏิทินในเครื่อง');
    expect(headerConfigs.length).toBeGreaterThan(0);
    for (const cfg of headerConfigs) {
      expect(cfg.props.hidden).toBe(true);
    }
  });

  it('ManageConsents: native header back button must be hidden (screen owns its own back button)', async () => {
    await renderAt('ManageConsents');

    await waitFor(() => {
      expect(
        screen.queryByTestId('consent-manage-screen') ??
          screen.queryByTestId('consent-manage-screen-skeleton') ??
          screen.queryByTestId('consent-manage-screen-load-error'),
      ).toBeTruthy();
    });

    // 1. The screen's own visible back button/text is present (by design).
    expect(screen.getByText('กลับ')).toBeTruthy();

    // 2. The native header for THIS screen must be fully hidden.
    const headerConfigs = headerConfigsForTitle('จัดการความยินยอม');
    expect(headerConfigs.length).toBeGreaterThan(0);
    for (const cfg of headerConfigs) {
      expect(cfg.props.hidden).toBe(true);
    }
  });

  // Regression: the SAME duplicate-back-button class recurred on the adjacent
  // CalendarSyncPrivacyLevel screen (full-app UX review 2026-07) — it renders
  // its own back button + H1 but its route omitted headerShown:false.
  it('CalendarSyncPrivacyLevel: native header back button must be hidden (screen owns its own back button)', async () => {
    await renderAt('CalendarSyncPrivacyLevel');

    await waitFor(() => {
      expect(screen.getByTestId('calendar-sync-privacy-level-screen')).toBeTruthy();
    });

    // 1. The screen's own visible back button is present (by design).
    expect(screen.getByTestId('privacy-level-back-btn')).toBeTruthy();

    // 2. The native header for THIS screen must be fully hidden.
    const headerConfigs = headerConfigsForTitle('ระดับความเป็นส่วนตัว');
    expect(headerConfigs.length).toBeGreaterThan(0);
    for (const cfg of headerConfigs) {
      expect(cfg.props.hidden).toBe(true);
    }
  });
});
