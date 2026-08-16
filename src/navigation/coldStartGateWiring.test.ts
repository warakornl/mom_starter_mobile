/**
 * coldStartGateWiring.test.ts — TDD guard for the Task #117 cold-start
 * bootstrap gate's NAVIGATOR-level wiring.
 *
 * Proves (AC-AL-30 / SEC-AL-2 wiring-level):
 *   1. `AppLock` is the Stack.Navigator's initialRouteName — the router
 *      NEVER mounts Welcome/Login/MainTabs as first paint; the gate
 *      resolves the initial route.
 *   2. The `AppLock` route is REGISTERED and its render-prop returns an
 *      `AppLockContainer` element (not a dead/unwired route).
 *   3. `onAuthed` navigates via `navigation.reset` to MainTabs ONLY.
 *   4. `onUnauth` navigates via `navigation.reset` to Welcome ONLY.
 *   5. FAIL-ON-REVERT: if `initialRouteName` reverts to "Welcome" (pre-#117
 *      state), assertion (1) goes RED.
 *
 * Pattern mirrors lossGateWiring.test.ts's getStackNavigatorFn() extraction
 * (StackNavigator is an unexported inner function of RootNavigator; we pull
 * its reference off the RootNavigator() render output and call it directly
 * — no NavigationContainer/RNTL needed for this structural proof).
 */

// ─── Module mocks (hoisted) — same set as lossGateWiring.test.ts ─────────────

jest.mock('react', () => {
  const actual = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: jest.fn((init: unknown) => [init, jest.fn()]),
    useRef: jest.fn((init: unknown) => ({ current: init })),
    useCallback: jest.fn((fn: unknown) => fn),
    useMemo: jest.fn((fn: () => unknown) => fn()),
    useEffect: jest.fn(),
  };
});

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg', Svg: 'Svg', Path: 'Path', Circle: 'Circle', Rect: 'Rect',
  Line: 'Line', G: 'G', Ellipse: 'Ellipse',
}));

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  SafeAreaView: 'SafeAreaView',
  ActivityIndicator: 'ActivityIndicator',
  Alert: { alert: jest.fn() },
  AppState: { addEventListener: jest.fn(), removeEventListener: jest.fn() },
  Modal: 'Modal',
  TextInput: 'TextInput',
  ScrollView: 'ScrollView',
  Switch: 'Switch',
  Platform: { OS: 'ios' },
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
}));

jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({ Navigator: 'Tab.Navigator', Screen: 'Tab.Screen' }),
}));

jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({ Navigator: 'Stack.Navigator', Screen: 'Stack.Screen' }),
}));

jest.mock('../pregnancy/PregnancyProfileContext', () => ({
  useProfileSnapshot: jest.fn(() => null),
  PregnancyProfileProvider: ({ children }: { children: unknown }) => children,
  useProfileSnapshotSetter: jest.fn(() => jest.fn()),
}));

jest.mock('../i18n/LanguageContext', () => ({
  useT: () => ({ t: (k: string) => k, locale: 'th' }),
}));
jest.mock('../theme/ThemeContext', () => ({
  useTheme: jest.fn(() => ({
    mode: 'light',
    setMode: jest.fn(),
    resolvedScheme: 'light',
    t: jest.requireActual('../theme/tokens').tokens.light,
  })),
}));

jest.mock('../icons', () => ({
  TabChecklistIcon: 'TabChecklistIcon',
  TabCoinsIcon: 'TabCoinsIcon',
  TabHomeIcon: 'TabHomeIcon',
  TabCalendarIcon: 'TabCalendarIcon',
  TabPillIcon: 'TabPillIcon',
  TabPersonIcon: 'TabPersonIcon',
}));

jest.mock('../pregnancy/gestationalAge', () => ({
  localCivilToday: jest.fn(() => '2024-01-01'),
}));

jest.mock('../screens/HomeTabScreen', () => ({ HomeTabScreen: jest.fn(() => null) }));
jest.mock('../calendar/CalendarScreen', () => ({
  CalendarScreen: jest.fn(() => null),
  filterLossStateItems: jest.fn((items: unknown) => items),
}));
jest.mock('../supplies/SuppliesScreen', () => ({ SuppliesScreen: jest.fn(() => null) }));
jest.mock('../expenses/ExpensesScreen', () => ({ ExpensesScreen: jest.fn(() => null) }));
jest.mock('../medication/MedicationPlanListScreen', () => ({ MedicationPlanListScreen: jest.fn(() => null) }));
jest.mock('../profile/ProfileHubScreen', () => ({ ProfileHubScreen: jest.fn(() => null) }));
jest.mock('../calendar/AppointmentFormScreen', () => ({ AppointmentFormScreen: jest.fn(() => null) }));
jest.mock('../calendar/ReminderFormScreen', () => ({ ReminderFormScreen: jest.fn(() => null) }));
// FeedingLogScreen pulls in react-native-keyboard-controller (real native/
// Reanimated code, keyboard-handling-ui.md rollout) — mock it like every
// other screen RootNavigator imports here, this test never renders it.
jest.mock('../autoStockDecrement/FeedingLogScreen', () => ({ FeedingLogScreen: jest.fn(() => null) }));

jest.mock('../calendar/calendarAddCaptureHandler', () => ({
  buildAddCaptureParams: jest.fn((date: unknown) => ({ loggedAtDate: date })),
}));
jest.mock('../medication/logDoseParams', () => ({
  buildLogDoseParams: jest.fn((id: unknown) => ({ planId: id })),
}));

jest.mock('../sync/calendarSyncStore', () => ({
  calendarSyncStore: {
    getChecklistItem: jest.fn(() => null),
    getReminder: jest.fn(() => null),
    getActiveChecklistItems: jest.fn(() => []),
    getActiveReminders: jest.fn(() => []),
    getOccurrencesForReminder: jest.fn(() => []),
    reset: jest.fn(),
  },
}));
jest.mock('../sync/supplySyncStore', () => ({ supplySyncStore: { reset: jest.fn() } }));
jest.mock('../kickCount/kickCountSyncStore', () => ({ kickCountSyncStore: { reset: jest.fn() } }));
jest.mock('../kickCount/kickCountDraftStore', () => ({ clearDraft: jest.fn() }));
// TASK #133: mirrors the kickCountDraftStore mock above (ESM-only expo-secure-store).
jest.mock('../contractions/contractionSyncStore', () => ({ contractionSyncStore: { reset: jest.fn() } }));
jest.mock('../contractions/contractionDraftStore', () => ({ clearDraft: jest.fn() }));
jest.mock('../consent/consentStore', () => ({
  consentStore: { reset: jest.fn(), isGranted: jest.fn(() => true) },
}));
jest.mock('../consent/consentSync', () => ({ resetConsentQueue: jest.fn() }));
jest.mock('../suggestion/suggestionStore', () => ({ suggestionStore: { reset: jest.fn() } }));
jest.mock('../expenses/expensesSyncStore', () => ({ expensesSyncStore: { reset: jest.fn() } }));
jest.mock('../selfLog/selfLogSyncStore', () => ({ selfLogSyncStore: { reset: jest.fn() } }));
jest.mock('../medication/medicationPlanSyncStore', () => ({ medicationPlanSyncStore: { reset: jest.fn() } }));
jest.mock('../medication/medicationLogSyncStore', () => ({ medicationLogSyncStore: { reset: jest.fn() } }));
jest.mock('../auth/performLogout', () => ({ performLogout: jest.fn() }));

jest.mock('../screens/WelcomeScreen', () => ({ WelcomeScreen: jest.fn(() => null) }));
// The screen under test — AppLockContainer — is mocked as a jest.fn() so
// element.type can be compared, mirroring every other screen mock in this
// file family (lossGateWiring.test.ts convention).
jest.mock('../auth/AppLockContainer', () => ({ AppLockContainer: jest.fn(() => null) }));
jest.mock('../auth/LoginScreen', () => ({ LoginScreen: jest.fn(() => null) }));
jest.mock('../auth/RegisterScreen', () => ({ RegisterScreen: jest.fn(() => null) }));
jest.mock('../auth/VerifyEmailScreen', () => ({ VerifyEmailScreen: jest.fn(() => null) }));
jest.mock('../auth/ForgotPasswordScreen', () => ({ ForgotPasswordScreen: jest.fn(() => null) }));
jest.mock('../auth/ResetPasswordScreen', () => ({ ResetPasswordScreen: jest.fn(() => null) }));
jest.mock('../auth/loginSuccessToast', () => ({ setPendingLoginSuccessToast: jest.fn() }));
jest.mock('../pregnancy/ProfileSetupScreen', () => ({ ProfileSetupScreen: jest.fn(() => null) }));
jest.mock('../pregnancy/ProfileEditScreen', () => ({ ProfileEditScreen: jest.fn(() => null) }));
jest.mock('../pregnancy/ProfileInfoEditScreen', () => ({ ProfileInfoEditScreen: jest.fn(() => null) }));
jest.mock('../vaccine/VaccineRecordListScreen', () => ({ VaccineRecordListScreen: jest.fn(() => null) }));
jest.mock('../pregnancy/BirthEventScreen', () => ({ BirthEventScreen: jest.fn(() => null) }));
jest.mock('../pregnancy/StopTrackingConfirmScreen', () => ({ StopTrackingConfirmScreen: jest.fn(() => null) }));
jest.mock('../notifications', () => ({
  reanchor: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../pregnancy/ReopenConfirmScreen', () => ({ ReopenConfirmScreen: jest.fn(() => null) }));
jest.mock('../settings/SettingsScreen', () => ({ SettingsScreen: jest.fn(() => null) }));
jest.mock('../kickCount/KickCountHomeScreen', () => ({ KickCountHomeScreen: jest.fn(() => null) }));
jest.mock('../kickCount/KickCountCountingScreen', () => ({ KickCountCountingScreen: jest.fn(() => null) }));
jest.mock('../kickCount/KickCountSummaryScreen', () => ({ KickCountSummaryScreen: jest.fn(() => null) }));
jest.mock('../kickCount/KickCountHistoryScreen', () => ({ KickCountHistoryScreen: jest.fn(() => null) }));
jest.mock('../kickCount/KickCountDetailScreen', () => ({ KickCountDetailScreen: jest.fn(() => null) }));
// TASK #135: ContractionManualEntryScreen imports @react-native-community/datetimepicker
// (ESM, untransformed under the "logic" jest project) — mock the whole
// contraction screen family, mirroring the kick-count mocks above.
jest.mock('../contractions/ContractionTimerScreen', () => ({ ContractionTimerScreen: jest.fn(() => null) }));
jest.mock('../contractions/ContractionManualEntryScreen', () => ({ ContractionManualEntryScreen: jest.fn(() => null) }));
jest.mock('../contractions/ContractionHistoryScreen', () => ({ ContractionHistoryScreen: jest.fn(() => null) }));
jest.mock('../contractions/ContractionDetailScreen', () => ({ ContractionDetailScreen: jest.fn(() => null) }));
jest.mock('../contractions/ContractionConfirmationScreen', () => ({ ContractionConfirmationScreen: jest.fn(() => null) }));
jest.mock('../deepLink/resetDeepLink', () => ({
  resetTokenStore: { current: null },
  clearResetToken: jest.fn(),
}));
jest.mock('../screens/ConsentScreen', () => ({ ConsentScreen: jest.fn(() => null) }));
jest.mock('../screens/ManageConsentsScreen', () => ({ ManageConsentsScreen: jest.fn(() => null) }));
jest.mock('../suggestion/SuggestionFlowScreen', () => ({ SuggestionFlowScreen: jest.fn(() => null) }));
jest.mock('../capture/CaptureScreen', () => ({ CaptureScreen: jest.fn(() => null) }));
jest.mock('../pdfReport/DoctorPdfScreen', () => ({ DoctorPdfScreen: jest.fn(() => null) }));
jest.mock('../pdfReport/pdfFileService', () => ({
  createProductionPdfFileService: jest.fn(() => ({
    sweepStrayPdfFiles: jest.fn(() => Promise.resolve({ sweptCount: 0 })),
    generateSharePrint: jest.fn(() => Promise.resolve({ ok: true, fileUri: '' })),
  })),
}));
jest.mock('../pregnancy/PregnancySummaryScreen', () => ({ PregnancySummaryScreen: jest.fn(() => null) }));
jest.mock('./doctorReportRouteOptions', () => ({ DOCTOR_REPORT_ROUTE_OPTIONS: {} }));
jest.mock('../pregnancy/pregnancyApiClient', () => ({ createPregnancyClient: jest.fn(() => ({})) }));
jest.mock('../pregnancy/hospitalStayCipher', () => ({
  decodeDateFromWire: jest.fn((d: unknown) => (d ?? null) as string | null),
}));
jest.mock('../suggestion/ancUpcomingApptSelector', () => ({
  hasUpcomingAncApptInWindow: jest.fn(() => false),
}));

jest.mock('expo-calendar', () => ({}));
jest.mock('../deviceCalendar/deviceCalendarSingleton', () => ({
  deviceCalendarBridge: {
    grantConsent: jest.fn().mockResolvedValue({ ok: true }),
    enableFeature: jest.fn().mockResolvedValue('ok'),
    disableAndWithdraw: jest.fn().mockResolvedValue(undefined),
    onPrivacyLevelChanged: jest.fn().mockResolvedValue({ failedCount: 0 }),
    updateConsentSnapshot: jest.fn(),
    updateFeatureToggle: jest.fn(),
    onConsentRefreshResult: jest.fn().mockResolvedValue(undefined),
  },
  syncCalendarBridgeConsentFromStore: jest.fn(),
  backfillCalendarFromStore: jest.fn().mockResolvedValue(undefined),
  changePrivacyLevel: jest.fn().mockResolvedValue({ failedCount: 0 }),
  getCalendarSyncSnapshot: jest.fn(() => ({
    featureEnabled: false,
    privacyLevel: 'generic',
    consentGranted: false,
    osPermissionGranted: false,
  })),
  attachCalendarObserver: jest.fn(() => () => {}),
  configureCalendarPostConsent: jest.fn(),
  checkAndUpdateOsPermission: jest.fn().mockResolvedValue(false),
  initCalendarPersistenceFromStorage: jest.fn().mockResolvedValue(undefined),
  refreshCalendarBridgeConsent: jest.fn().mockResolvedValue(undefined),
}));

// ─── Imports (after mock declarations) ───────────────────────────────────────

import React from 'react';
import * as fs from 'fs';
import * as path from 'path';
import { RootNavigator } from './RootNavigator';
import { AppLockContainer } from '../auth/AppLockContainer';

const MockAppLockContainer = AppLockContainer as unknown as jest.Mock;

const mockTokenStorage = {
  load: jest.fn(() => Promise.resolve(null)),
  save: jest.fn(),
  clear: jest.fn(),
};

type NavigatorFn = (props: { tokenStorage: typeof mockTokenStorage; apiBaseUrl: string }) => React.ReactElement;

function getStackNavigatorElement(): React.ReactElement {
  const rootElement = (RootNavigator as unknown as NavigatorFn)({
    tokenStorage: mockTokenStorage,
    apiBaseUrl: '',
  });
  const childElement = (rootElement.props as { children: React.ReactElement }).children;
  const stackNavigatorFn = childElement.type as unknown as NavigatorFn;
  return stackNavigatorFn({ tokenStorage: mockTokenStorage, apiBaseUrl: '' });
}

function findScreenRenderProp(
  navigatorElement: React.ReactElement,
  screenName: string,
): ((...args: unknown[]) => React.ReactElement) | null {
  const { children } = navigatorElement.props as { children: unknown };
  const childArray: React.ReactElement[] = Array.isArray(children)
    ? (children as React.ReactElement[])
    : children
      ? [children as React.ReactElement]
      : [];

  for (const child of childArray) {
    if (!React.isValidElement(child)) continue;
    const props = child.props as { name?: string; children?: (...args: unknown[]) => React.ReactElement };
    if (props.name === screenName && typeof props.children === 'function') {
      return props.children;
    }
  }
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
});

// ─── AC-AL-30 — router NEVER mounts Welcome/Login/MainTabs as first paint ────

describe('AC-AL-30 (initialRouteName is AppLock — the gate resolves the initial route, never Welcome/Login first)', () => {
  it('Stack.Navigator initialRouteName === "AppLock"', () => {
    const stackElement = getStackNavigatorElement();
    expect((stackElement.props as { initialRouteName?: string }).initialRouteName).toBe('AppLock');
  });

  it('FAIL-ON-REVERT: initialRouteName is NOT "Welcome" (the pre-#117 default)', () => {
    const stackElement = getStackNavigatorElement();
    expect((stackElement.props as { initialRouteName?: string }).initialRouteName).not.toBe('Welcome');
  });
});

// ─── AppLock route registration + wiring ─────────────────────────────────────

describe('AppLock route — registered and wired to AppLockContainer', () => {
  it('AppLock Stack.Screen is registered and its render-prop returns an AppLockContainer element', () => {
    const stackElement = getStackNavigatorElement();
    const renderProp = findScreenRenderProp(stackElement, 'AppLock');
    expect(renderProp).not.toBeNull();

    const resetSpy = jest.fn();
    const el = renderProp!({ navigation: { reset: resetSpy } });

    expect(el.type).toBe(MockAppLockContainer);
    expect((el.props as { tokenStorage: unknown }).tokenStorage).toBe(mockTokenStorage);
  });

  it('onAuthed resets to MainTabs ONLY (index 0, single route)', () => {
    const stackElement = getStackNavigatorElement();
    const renderProp = findScreenRenderProp(stackElement, 'AppLock');
    const resetSpy = jest.fn();
    const el = renderProp!({ navigation: { reset: resetSpy } });

    (el.props as { onAuthed: () => void }).onAuthed();
    expect(resetSpy).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'MainTabs' }] });
    expect(resetSpy).toHaveBeenCalledTimes(1);
  });

  it('onUnauth resets to Welcome ONLY (index 0, single route)', () => {
    const stackElement = getStackNavigatorElement();
    const renderProp = findScreenRenderProp(stackElement, 'AppLock');
    const resetSpy = jest.fn();
    const el = renderProp!({ navigation: { reset: resetSpy } });

    (el.props as { onUnauth: () => void }).onUnauth();
    expect(resetSpy).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Welcome' }] });
    expect(resetSpy).toHaveBeenCalledTimes(1);
  });

  it('FAIL-ON-REVERT: AppLock route disappears from the stack if removed (guards route registration)', () => {
    const stackElement = getStackNavigatorElement();
    expect(findScreenRenderProp(stackElement, 'AppLock')).not.toBeNull();
  });
});

// ─── Source-grep: no back-navigation into the gate, gestureEnabled:false ─────

describe('AppLock route — source-grep no-back-into-gate guard', () => {
  const ROOT_NAV_SRC = fs.readFileSync(path.join(__dirname, 'RootNavigator.tsx'), 'utf8');

  it('AppLock Stack.Screen sets gestureEnabled:false (no swipe-back into the gate)', () => {
    const marker = 'name="AppLock"';
    const startIdx = ROOT_NAV_SRC.indexOf(marker);
    expect(startIdx).toBeGreaterThan(-1);
    const block = ROOT_NAV_SRC.slice(startIdx, ROOT_NAV_SRC.indexOf('</Stack.Screen>', startIdx));
    expect(block).toContain('gestureEnabled: false');
  });
});
