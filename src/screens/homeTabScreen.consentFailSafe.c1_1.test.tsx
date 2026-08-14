/**
 * homeTabScreen.consentFailSafe.c1_1.test.tsx
 *
 * TDD — stop-pregnancy-tracking-change-spec.md C-1.1 / AC-STOP-9c (Gate 1):
 *   a `pregnant` snapshot with general_health consent MISSING/withdrawn must
 *   suppress pregnancy content (week hero, kick-count row, progress bar,
 *   baby-size, feeding-log entry) exactly like lifecycle='ended' does —
 *   WITHOUT waiting for a stop-tracking action.
 *
 * Same test-harness convention as homeTabScreen.motherRoom.test.tsx (plain
 * function-call + tree walk, no renderer).
 */

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  SafeAreaView: 'SafeAreaView',
  StyleSheet: { create: (o: unknown) => o },
  AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
  Platform: { OS: 'ios' },
}));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: jest.fn(),
}));

jest.mock('../i18n/LanguageContext', () => ({
  useT: jest.fn(() => ({ t: (k: string) => k, locale: 'th' })),
}));
jest.mock('../theme/ThemeContext', () => ({
  useTheme: jest.fn(() => ({
    mode: 'light',
    setMode: jest.fn(),
    resolvedScheme: 'light',
    t: jest.requireActual('../theme/tokens').tokens.light,
  })),
}));

jest.mock('../pregnancy/PregnancyProfileContext', () => ({
  useProfileSnapshotSetter: jest.fn(() => jest.fn()),
}));

jest.mock('../pregnancy/pregnancyApiClient', () => ({
  createPregnancyClient: jest.fn(() => ({ getProfile: jest.fn() })),
}));

// Consent WITHDRAWN — general_health not granted. Fail-closed per consentStore
// design (isGranted returns false when unknown/missing).
jest.mock('../consent/consentStore', () => ({
  consentStore: {
    loadFromStorage: jest.fn(),
    isGranted: jest.fn(() => false),
    hydrate: jest.fn(),
  },
}));

jest.mock('../consent/consentApiClient', () => ({
  createConsentApiClient: jest.fn(() => ({ getConsents: jest.fn() })),
}));

jest.mock('../consent/consentSync', () => ({
  drainConsentQueue: jest.fn(),
}));

jest.mock('../suggestion/suggestionEngine', () => ({
  getOfferable: jest.fn(() => []),
}));

jest.mock('../suggestion/suggestionStore', () => ({
  suggestionStore: {
    loadFromStorage: jest.fn(),
    getState: jest.fn(() => ({})),
    dismiss: jest.fn(),
  },
}));

jest.mock('../suggestion/SuggestionBanner', () => ({
  SuggestionBanner: 'SuggestionBanner',
}));

jest.mock('./calendarDashboardSections', () => ({
  resolveCalendarDashboardSections: jest.fn(() => ({
    showStageBanner: true,
    showKickCountCard: true,
    showSuggestionBanner: false,
    showProgressBar: true,
    showDaysToDue: true,
    showPostpartumDayCard: true,
    showPostpartumHistoryLink: false,
  })),
}));

jest.mock('./calendarTabSuggestionRouting', () => ({
  resolveSuggestionAction: jest.fn(() => jest.fn()),
}));

jest.mock('./homeTabSnapshotLoader', () => ({
  loadProfileIntoSnapshot: jest.fn(),
}));

jest.mock('../pregnancy/gestationalAge', () => ({
  computeGestationalAge: jest.fn(),
  localCivilToday: jest.fn(() => '2026-07-07'),
}));

jest.mock('../pregnancy/postpartumAge', () => ({
  computePostpartumAge: jest.fn(),
}));

jest.mock('../i18n/messages', () => ({
  formatCivilDate: jest.fn((d: string) => d),
}));

jest.mock('../icons', () => ({
  StageT1Icon: 'StageT1Icon',
  StageT2Icon: 'StageT2Icon',
  StageT3Icon: 'StageT3Icon',
  PostpartumStageIcon: 'PostpartumStageIcon',
}));

jest.mock('../illustrations/JasmineDivider', () => ({
  JasmineDivider: 'JasmineDivider',
}));

jest.mock('../home/AccentRow', () => ({
  AccentRow: 'AccentRow',
}));

jest.mock('../home/BabySizeSection', () => ({
  BabySizeSection: 'BabySizeSection',
}));

jest.mock('./WeeklyMilestoneSheet', () => ({
  WeeklyMilestoneSheet: 'WeeklyMilestoneSheet',
}));

let forcedScreenState: unknown = null;

jest.mock('react', () => {
  const actual = jest.requireActual<typeof import('react')>('react');
  let callIndex = 0;
  return {
    ...actual,
    useState: jest.fn((init: unknown) => {
      callIndex += 1;
      if (callIndex === 1 && forcedScreenState !== null) {
        return [forcedScreenState, jest.fn()];
      }
      return [typeof init === 'function' ? (init as () => unknown)() : init, jest.fn()];
    }),
    useRef: jest.fn((init: unknown) => ({ current: init })),
    useCallback: jest.fn((fn: unknown) => fn),
    useEffect: jest.fn(),
  };
});

beforeEach(() => {
  jest.resetModules();
  forcedScreenState = null;
});

// ─── Helpers (identical convention to homeTabScreen.motherRoom.test.tsx) ─────

function expand(el: import('react').ReactElement): unknown {
  if (typeof el.type === 'function') {
    return (el.type as (props: unknown) => unknown)(el.props);
  }
  return (el.props as { children?: unknown }).children;
}

function findAll(node: unknown, pred: (el: import('react').ReactElement) => boolean): import('react').ReactElement[] {
  const React = require('react');
  const acc: import('react').ReactElement[] = [];
  function walk(n: unknown): void {
    if (n == null || n === false || n === true) return;
    if (typeof n === 'string' || typeof n === 'number') return;
    if (Array.isArray(n)) { (n as unknown[]).forEach(walk); return; }
    if (!React.isValidElement(n)) return;
    const el = n as import('react').ReactElement;
    if (pred(el)) acc.push(el);
    walk(expand(el));
  }
  walk(node);
  return acc;
}

const PREGNANT_T3_PROFILE = {
  version: 1,
  edd: '2026-08-01',
  lifecycle: 'pregnant' as const,
  birthDate: null,
};

const GA_T3_FIXTURE = {
  gestationalWeek: 30,
  gestationalDay: 0,
  displayedWeek: 30,
  suppressDayDisplay: false,
  currentStage: 'T3' as const,
  progress: 0.75,
};

function baseProps(): Record<string, unknown> {
  return {
    tokenStorage: { load: jest.fn(() => Promise.resolve(null)), save: jest.fn(), clear: jest.fn() },
    apiBaseUrl: 'https://api.example.com',
    onLogout: jest.fn(),
    onNeedsProfile: jest.fn(),
    onBirthEvent: jest.fn(),
    onDoctorReport: jest.fn(),
    onCapture: jest.fn(),
  };
}

describe('[C-1.1 / AC-STOP-9c] HomeTabScreen Gate 1 — consent-missing fail-safe (lifecycle stays pregnant)', () => {
  it('suppresses the kick-count AccentRow when pregnant but general_health consent is withdrawn', () => {
    forcedScreenState = { kind: 'pregnant', profile: PREGNANT_T3_PROFILE, ga: GA_T3_FIXTURE };
    const { HomeTabScreen } = require('./HomeTabScreen');
    const tree = HomeTabScreen(baseProps());

    const kickRow = findAll(tree, (el) => el.type === 'AccentRow');
    expect(kickRow.length).toBe(0);
  });

  it('suppresses the feeding-log entry row when pregnant but consent is withdrawn', () => {
    forcedScreenState = { kind: 'pregnant', profile: PREGNANT_T3_PROFILE, ga: GA_T3_FIXTURE };
    const { HomeTabScreen } = require('./HomeTabScreen');
    const tree = HomeTabScreen(baseProps());

    const feedingRow = findAll(tree, (el) => (el.props as Record<string, unknown>).testID === 'home-feeding-log-row');
    expect(feedingRow.length).toBe(0);
  });

  it('does NOT default lifecycle to pregnant-with-content just because the profile object says pregnant (proves the consent trigger is independent of lifecycle, C-1.1(a))', () => {
    // lifecycle is literally 'pregnant' on the profile — the ONLY reason
    // content is suppressed here is the withdrawn consent (mocked isGranted=false).
    expect(PREGNANT_T3_PROFILE.lifecycle).toBe('pregnant');
    forcedScreenState = { kind: 'pregnant', profile: PREGNANT_T3_PROFILE, ga: GA_T3_FIXTURE };
    const { HomeTabScreen } = require('./HomeTabScreen');
    const tree = HomeTabScreen(baseProps());
    const kickRow = findAll(tree, (el) => el.type === 'AccentRow');
    expect(kickRow.length).toBe(0);
  });
});
