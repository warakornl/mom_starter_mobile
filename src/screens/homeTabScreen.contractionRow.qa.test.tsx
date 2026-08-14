/**
 * homeTabScreen.contractionRow.qa.test.tsx
 *
 * INDEPENDENT QA regression coverage (Phase 4 / task #139, feature #123) for
 * two gaps found in HomeTabScreen's contraction (ท้องแข็ง) row wiring that
 * the dev's own suite does not catch:
 *
 *  1. WRONG SUBTITLE STRING (defect): the contraction AccentRow's `value`
 *     prop is wired to `t('home.kickCountToday')` (a copy-paste leftover
 *     from the kick-count row above it) instead of the dedicated
 *     `contraction.homeRowSubtitle` / `contraction.homeRowEmpty` keys that
 *     ALREADY EXIST in messages.ts and are unused dead strings. Per
 *     contraction-logging-ui.md §5.1, the row subtitle must be a plain
 *     descriptive count ("วันนี้บันทึกแล้ว N ครั้ง" / "N logged today", or
 *     the empty-state invitation "ยังไม่มีบันทึกวันนี้" / "Nothing logged
 *     today yet") — NOT the static kick-count placeholder "วันนี้"/"today".
 *
 *  2. MISSING POSTPARTUM READ-ONLY ROW (defect): behavior spec §5.2 /
 *     AC-GATE-3 requires the Home entry row to "stay visible but
 *     read-only-history" during postpartum (tap → history, no "+"/timer
 *     entry point). HomeTabScreen's postpartum branch (state.kind ===
 *     'postpartum') renders no contraction row at all — existing contraction
 *     history becomes undiscoverable from Home once the mother gives birth,
 *     even though the data is retained and still PDF-eligible.
 *
 * Both tests are written to the SAME conventions as
 * homeTabScreen.motherRoom.test.tsx (plain-function-call render via the
 * `react` hook mock, expand/findAll helpers) so they exercise the REAL
 * HomeTabScreen render tree, not a re-implementation.
 *
 * Status: these tests assert the SPEC-CORRECT behavior and are expected to
 * FAIL against the current implementation — reported to rn-mobile-dev as
 * defects, not fixed here (QA does not patch production logic).
 */

// ─── Mocks (mirrors homeTabScreen.motherRoom.test.tsx exactly) ───────────────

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

// Real message catalog — the whole point of these tests is to check that
// the CORRECT keys (contraction.homeRowSubtitle / homeRowEmpty) are used,
// not a stub `(k) => k` passthrough that would mask a wrong-key bug.
jest.mock('../i18n/LanguageContext', () => {
  const { catalog } = jest.requireActual<typeof import('../i18n/messages')>('../i18n/messages');
  function interpolate(template: string, vars?: Record<string, unknown>): string {
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? `{${key}}`));
  }
  return {
    useT: jest.fn(() => ({
      t: (k: string, vars?: Record<string, unknown>) =>
        interpolate((catalog.th as unknown as Record<string, string>)[k] ?? k, vars),
      locale: 'th',
    })),
  };
});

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

jest.mock('../consent/consentStore', () => ({
  consentStore: {
    loadFromStorage: jest.fn(),
    isGranted: jest.fn(() => true),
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

// Real resolveCalendarDashboardSections (NOT stubbed) — needed so
// showContractionCard reflects the real wk>=36 gate for the pregnant case,
// and so the postpartum-row gap is exercised against the real resolver too.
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

jest.mock('../i18n/messages', () => {
  const actual = jest.requireActual<typeof import('../i18n/messages')>('../i18n/messages');
  return { ...actual, formatCivilDate: jest.fn((d: string) => d) };
});

jest.mock('../icons', () => ({
  StageT1Icon: 'StageT1Icon',
  StageT2Icon: 'StageT2Icon',
  StageT3Icon: 'StageT3Icon',
  PostpartumStageIcon: 'PostpartumStageIcon',
}));

jest.mock('../illustrations/JasmineDivider', () => ({
  JasmineDivider: 'JasmineDivider',
}));

// AccentRow kept as a real string tag (not deep-rendered) — we inspect its
// PROPS directly, which is exactly where the wrong-key bug lives.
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

// ─── Helpers (identical to homeTabScreen.motherRoom.test.tsx) ────────────────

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

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const PREGNANT_WK36_PROFILE = {
  version: 1,
  edd: '2026-09-01',
  lifecycle: 'pregnant' as const,
  birthDate: null,
};

// wk >= 36 (CONTRACTION_MIN_WEEK) so the row is gate-eligible.
const GA_WK36_FIXTURE = {
  gestationalWeek: 36,
  gestationalDay: 0,
  displayedWeek: 36,
  suppressDayDisplay: false,
  currentStage: 'T3' as const,
  progress: 0.9,
};

// wk >= 36 but lifecycle='ended' (loss / stop-tracking) — mirrors the
// LOSS_PROFILE convention in homeTabScreen.feedingLog.test.tsx: `state.kind`
// stays 'pregnant' (loading branch unaffected) while `profile.lifecycle`
// carries the loss signal, since HomeTabScreen derives `isLoss` from
// `profile.lifecycle`, not from `state.kind`.
const LOSS_WK36_PROFILE = {
  version: 1,
  edd: '2026-09-01',
  lifecycle: 'ended' as const,
  birthDate: null,
};

const POSTPARTUM_PROFILE = {
  version: 1,
  edd: '2026-07-01',
  lifecycle: 'postpartum' as const,
  birthDate: '2026-07-01',
};

const PP_FIXTURE = {
  postpartumDays: 10,
  postpartumWeek: 1,
  postpartumDay: 3,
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
    onContraction: jest.fn(),
  };
}

// ─── DEFECT 1: wrong subtitle key on the pregnant-mode contraction row ───────

describe('HomeTabScreen contraction row — subtitle string (contraction-logging-ui.md §5.1)', () => {
  it('D1 (misleading-copy fix): pregnant wk>=36 contraction row shows the neutral, ' +
    "claim-free contraction.homeRowLabel caption — NOT the kick-count 'today'/'วันนี้' " +
    "placeholder (home.kickCountToday), and NOT the hardcoded contraction.homeRowEmpty " +
    "'ยังไม่มีบันทึกวันนี้' string, which would falsely assert nothing has been logged " +
    'even after a mother has logged contractions (no per-day count is plumbed to Home).', () => {
    forcedScreenState = { kind: 'pregnant', profile: PREGNANT_WK36_PROFILE, ga: GA_WK36_FIXTURE };
    const { HomeTabScreen } = require('./HomeTabScreen');
    const tree = HomeTabScreen(baseProps());

    const contractionRows = findAll(
      tree,
      (el) => el.type === 'AccentRow' && (el.props as Record<string, unknown>).title === 'ท้องแข็ง',
    );
    expect(contractionRows.length).toBe(1);

    const value = (contractionRows[0]!.props as Record<string, unknown>).value as string;

    // Real catalog lookups (not re-implemented literals) — asserts the row
    // renders the intended neutral label and is not the misleading
    // hardcoded-forever empty-state claim.
    const { catalog } = require('../i18n/messages') as typeof import('../i18n/messages');
    expect(value).toBe(catalog.th['contraction.homeRowLabel']);
    expect(value).not.toBe(catalog.th['contraction.homeRowEmpty']);
    expect(value).not.toBe(catalog.th['home.kickCountToday']);
  });
});

// ─── DEFECT 2: no contraction row at all in the postpartum branch ────────────

describe('HomeTabScreen contraction row — postpartum read-only visibility (behavior spec §5.2 / AC-GATE-3)', () => {
  it('DEFECT (expected FAIL): postpartum Home must still show a read-only contraction ' +
    'row (existing history stays discoverable + reachable) — HomeTabScreen currently ' +
    "renders NO contraction AccentRow at all in the 'postpartum' branch.", () => {
    forcedScreenState = { kind: 'postpartum', profile: POSTPARTUM_PROFILE, pp: PP_FIXTURE };
    const { HomeTabScreen } = require('./HomeTabScreen');
    const tree = HomeTabScreen(baseProps());

    const contractionRows = findAll(
      tree,
      (el) => el.type === 'AccentRow' && (el.props as Record<string, unknown>).title === 'ท้องแข็ง',
    );

    // AC-GATE-3: "postpartum ... Home/Calendar entry row stays visible but
    // read-only-history: tapping opens S3 (history) ... no S1/S2 entry point
    // is offered." Currently 0 rows render postpartum — this assertion
    // documents the gap.
    expect(contractionRows.length).toBe(1);
  });
});

// ─── PASSING regression: loss (lifecycle==='ended') correctly hides the row ──
//
// This is NOT a defect — it is FAIL-ON-REVERT coverage for the exact bug
// class recorded in project memory (loss-gate-wiring-discipline: gates keep
// shipping dead because of a wrong predicate or an unwired lifecycle prop).
// HomeTabScreen.tsx derives `isLoss` from `profile.lifecycle` (via
// showPregnancyContent) and gates the contraction row with
// `!isLoss && sections.showContractionCard` — this test asserts that wiring
// stays intact for the contraction row specifically, mirroring the existing
// homeTabScreen.feedingLog.test.tsx loss-gate-discipline test for the
// feeding-log row.

describe('HomeTabScreen contraction row — loss gate (lifecycle==="ended")', () => {
  it('FAIL-ON-REVERT: does NOT render the contraction row when lifecycle is "ended" (isLoss), even at wk>=36', () => {
    forcedScreenState = { kind: 'pregnant', profile: LOSS_WK36_PROFILE, ga: GA_WK36_FIXTURE };
    const { HomeTabScreen } = require('./HomeTabScreen');
    const tree = HomeTabScreen(baseProps());

    const contractionRows = findAll(
      tree,
      (el) => el.type === 'AccentRow' && (el.props as Record<string, unknown>).title === 'ท้องแข็ง',
    );
    expect(contractionRows).toHaveLength(0);
  });
});
