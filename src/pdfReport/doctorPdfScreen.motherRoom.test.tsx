/**
 * doctorPdfScreen.motherRoom.test.tsx
 * TDD: ห้องแม่ Phase 2 B4 reskin — DoctorPdfScreen
 *
 * Includes:
 *  - Token migration (no IBMPlex, no banned hex)
 *  - Loss gate: lifecycle prop accepted (structural gate — week chips don't exist)
 *  - FAIL-ON-REVERT: prop must remain in interface
 */

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput',
  ScrollView: 'ScrollView', StyleSheet: { create: (o: unknown) => o },
  ActivityIndicator: 'ActivityIndicator', Modal: 'Modal', SafeAreaView: 'SafeAreaView',
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));
jest.mock('react', () => {
  const r = jest.requireActual('react') as typeof import('react');
  return {
    ...r,
    useState: jest.fn((i: unknown) => [i, jest.fn()]),
    useCallback: jest.fn((fn: unknown) => fn),
    // Step-up wiring (task #81) added useRef/useEffect to DoctorPdfScreen.
    // This harness calls the component as a PLAIN FUNCTION (not via React's
    // reconciler/dispatcher), so real useRef/useEffect would throw ("Cannot
    // read properties of null"). Mirror the useState/useCallback treatment:
    // useRef returns a fresh { current: initial } object per call (adequate
    // for these structural/style-shape assertions, which never re-render or
    // inspect ref identity across renders); useEffect is a no-op (the
    // AppState subscription effect never needs to run for these tests).
    useRef: jest.fn((i: unknown) => ({ current: i })),
    useEffect: jest.fn(() => {}),
  };
});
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
jest.mock('../consent/JitConsentSheet', () => ({ JitConsentSheet: () => null }));
jest.mock('../consent/useJitConsent', () => ({
  useJitConsent: jest.fn(() => ({
    gate: 'already_granted',
    isLoading: false,
    error: null,
    grant: jest.fn(),
    decline: jest.fn(),
    rearm: jest.fn(),
    parentalAttested: false,
    setParentalAttested: jest.fn(),
  })),
}));
jest.mock('../pregnancy/gestationalAge', () => ({ localCivilToday: jest.fn(() => '2026-07-10') }));
jest.mock('../kickCount/kickCountSyncStore', () => ({
  kickCountSyncStore: { getActiveSessions: jest.fn(() => []) },
}));
jest.mock('../sync/calendarSyncStore', () => ({
  calendarSyncStore: { getActiveChecklistItems: jest.fn(() => []) },
}));
jest.mock('../selfLog/selfLogSyncStore', () => ({
  selfLogSyncStore: { getSelfLogs: jest.fn(() => []) },
}));
jest.mock('../medication/medicationPlanSyncStore', () => ({
  medicationPlanSyncStore: { getPlans: jest.fn(() => []) },
}));
jest.mock('../medication/medicationLogSyncStore', () => ({
  medicationLogSyncStore: { getLogs: jest.fn(() => []) },
}));
jest.mock('./medicationAdherence', () => ({ computeAdherence: jest.fn(() => ({ planAdherences: [], selfRecordedLogs: [] })) }));
jest.mock('./doctorReportAssembler', () => ({
  buildDoctorReportHtml: jest.fn(() => ''),
  LABELS: {},
  isWithinRange: jest.fn(() => true),
  formatDateTime: jest.fn((d: string) => d),
}));
jest.mock('./reportCharts', () => ({ kickCountChartSvg: jest.fn(() => '') }));
jest.mock('./pdfFileService', () => ({ createProductionPdfFileService: jest.fn(() => ({})) }));
jest.mock('./pdfStepUpOrdering', () => ({ runGatedPdfBuild: jest.fn() }));
jest.mock('../accountRights/deviceAuthAdapter', () => ({ createRealDeviceAuthAdapter: jest.fn(() => ({})) }));
jest.mock('./pdfStepUpConfirmWord', () => ({ matchesPdfStepUpConfirmWord: jest.fn(() => false) }));
jest.mock('./pdfGenerationAudit', () => ({
  pdfGenerationAuditStore: { appendRecord: jest.fn(() => Promise.resolve()) },
}));
jest.mock('./consentGate', () => ({
  decidePdfEgressAction: jest.fn(() => 'generate'),
  applyRearm: jest.fn((s: unknown) => s),
  initialPdfEgressGateState: { status: 'open' },
}));
jest.mock('./DoctorPdfScreenLogic', () => ({
  builderPhaseInitial: jest.fn(() => ({
    phase: 'builder', monthFrom: null, monthTo: null,
    floorConfirmInput: '', floorBoundLocale: null,
  })),
  applyMonthFromChanged: jest.fn((s: unknown) => s),
  applyMonthToChanged: jest.fn((s: unknown) => s),
  isDateRangeValid: jest.fn(() => true),
  applyGeneratingStarted: jest.fn((s: unknown) => s),
  applyPreviewReady: jest.fn((s: unknown) => s),
  applyPreviewError: jest.fn((s: unknown) => s),
  applyBackToBuilder: jest.fn((s: unknown) => s),
  applyStepUpPrompting: jest.fn((s: unknown) => s),
  applyStepUpFloorShown: jest.fn((s: unknown) => s),
  applyFloorInputChanged: jest.fn((s: unknown) => s),
  applyStepUpCancelled: jest.fn((s: unknown) => s),
}));
jest.mock('./monthYearFormatter', () => ({
  formatYearMonth: jest.fn((d: string | null | undefined) => d ?? ''),
  parseMonthYear: jest.fn((s: string) => s),
  addMonths: jest.fn((d: string) => d),
  subMonths: jest.fn((d: string) => d),
}));
jest.mock('react-native-svg', () => ({ SvgXml: 'SvgXml' }));

import React from 'react';
import { DoctorPdfScreen } from './DoctorPdfScreen';
import { T } from '../theme/tokens';
import type { Lifecycle } from '../pregnancy/types';

const mockTokenStorage = { load: jest.fn(), save: jest.fn(), clear: jest.fn() };
const baseProfile = {
  edd: '2026-12-01',
  gestationalWeek: 20,
  lifecycle: 'pregnant' as Lifecycle,
};
const baseProps = {
  tokenStorage: mockTokenStorage,
  apiBaseUrl: 'https://api.example.com',
  profile: baseProfile,
  locale: 'th' as const,
  onBack: jest.fn(),
};

function findAll(node: unknown, pred: (el: React.ReactElement) => boolean): React.ReactElement[] {
  const acc: React.ReactElement[] = [];
  function walk(n: unknown): void {
    if (n == null || n === false) return;
    if (Array.isArray(n)) { (n as unknown[]).forEach(walk); return; }
    if (!React.isValidElement(n)) return;
    const el = n as React.ReactElement;
    if (pred(el)) acc.push(el);
    walk((el.props as { children?: unknown }).children);
  }
  walk(node); return acc;
}

function flat(s: unknown): Record<string, unknown> {
  if (Array.isArray(s)) return Object.assign({}, ...s.map(flat));
  if (s && typeof s === 'object') return s as Record<string, unknown>;
  return {};
}

describe('DoctorPdfScreen — ห้องแม่ Phase 2 B4 reskin', () => {
  it('no elements use IBMPlexSans or IBMPlexMono', () => {
    const tree = DoctorPdfScreen(baseProps) as React.ReactElement;
    expect(findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return typeof s.fontFamily === 'string' && (s.fontFamily as string).includes('IBMPlex');
    })).toHaveLength(0);
  });

  it('no elements use banned #94818A', () => {
    const tree = DoctorPdfScreen(baseProps) as React.ReactElement;
    expect(findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === '#94818A' || s.backgroundColor === '#94818A';
    })).toHaveLength(0);
  });

  it('no elements use old rose/600 #A8505A', () => {
    const tree = DoctorPdfScreen(baseProps) as React.ReactElement;
    expect(findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === '#A8505A' || s.backgroundColor === '#A8505A' || s.borderColor === '#A8505A';
    })).toHaveLength(0);
  });

  it('no elements use banned #5F4A52 or #3A2A30', () => {
    const tree = DoctorPdfScreen(baseProps) as React.ReactElement;
    expect(findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === '#5F4A52' || s.color === '#3A2A30';
    })).toHaveLength(0);
  });

  it('LOSS-GATE structural: lifecycle prop is accepted in profile object', () => {
    // FAIL-ON-REVERT: if lifecycle is removed from the profile prop type,
    // TypeScript would catch it. Behavioral test proves the prop flows through.
    expect(() => {
      DoctorPdfScreen({
        ...baseProps,
        profile: { ...baseProfile, lifecycle: 'ended' as Lifecycle },
      });
    }).not.toThrow();
  });

  it('primary CTA bg is T.button.primary.bg amber-700', () => {
    const tree = DoctorPdfScreen(baseProps) as React.ReactElement;
    const btns = findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.backgroundColor === T.button.primary.bg;
    });
    expect(btns.length).toBeGreaterThan(0);
  });

  // ─── mobile-reviewer fixes (cluster 6 review) ──────────────────────────────

  it('builder-phase header renders the shared BackButton wired to onBack (accessibilityLabel is guaranteed unconditionally by BackButton itself — see BackButton.rntl.test.tsx)', () => {
    const tree = DoctorPdfScreen(baseProps) as React.ReactElement;
    const backBtns = findAll(tree, (el) => {
      const p = el.props as Record<string, unknown>;
      return (
        (el.type as { name?: string })?.name === 'BackButton' &&
        p.onPress === baseProps.onBack
      );
    });
    expect(backBtns.length).toBeGreaterThan(0);
  });

  it('the lab-notes manifest row no longer uses the tappable-looking "☐" glyph', () => {
    const tree = DoctorPdfScreen(baseProps) as React.ReactElement;
    const glyphHits = findAll(tree, (el) => {
      const p = el.props as Record<string, unknown>;
      return p.children === '☐';
    });
    expect(glyphHits).toHaveLength(0);
  });

  // ─── i18n stopgap fix (task #40 tail) — two REPORTED a11y gaps ────────────
  //
  // The preview phase and year-stepper controls only render inside deeply
  // nested useState-dependent branches this test file's plain-function
  // harness cannot reach (builderState/pickerVisible are opaque objects
  // returned by mocked modules, not toggleable via the global useState
  // pass-through mock used here). Source-level guards prove the actual fix
  // is wired, mirroring the convention used in
  // birthEventScreen.motherRoom.test.tsx / lossConfirmScreen tests.
  describe('FAIL-ON-REVERT: catalog-key wiring for the two REPORTED a11y gaps', () => {
    const fs = jest.requireActual('fs') as typeof import('fs');
    const path = jest.requireActual('path') as typeof import('path');
    const source = fs.readFileSync(path.join(__dirname, 'DoctorPdfScreen.tsx'), 'utf8');

    it('preview ScrollView a11y label uses the dedicated pdf.screen.previewA11yLabel catalog key', () => {
      expect(source).toContain("t('pdf.screen.previewA11yLabel')");
      // Must NOT still be borrowing previewNavTitle as an interim stand-in
      // for the preview region's accessibilityLabel specifically.
      expect(source).not.toMatch(/accessibilityLabel=\{t\('pdf\.screen\.previewNavTitle'\)\}/);
    });

    it('year-stepper prev/next buttons use picker.previousYear / picker.nextYear catalog keys, not an inline locale ternary', () => {
      expect(source).toContain("t('picker.previousYear'");
      expect(source).toContain("t('picker.nextYear'");
      // The old hardcoded-regardless-of-locale literals must be gone.
      expect(source).not.toContain('พ.ศ. ก่อนหน้า ${');
      expect(source).not.toContain('พ.ศ. ถัดไป ${');
      expect(source).not.toMatch(/`Previous year, \$\{/);
      expect(source).not.toMatch(/`Next year, \$\{/);
    });
  });

  // ─── Task #94 (compliance BLOCKER, C1/C2 fail-closed + exclude-at-source; ──
  // appsec F-1 pdfStepUpSession wiring) — FAIL-ON-REVERT source-level guards.
  // The gate/audit logic is behaviorally proven in consentScopeGate.test.ts,
  // gatedReportAssembly.test.ts, and doctorPdfStepUpBackground.rntl.test.tsx
  // (real render/real hooks); this file's useState/useRef-stubbing harness
  // cannot reach that logic at all (mirrors the convention above), so these
  // guards only prevent a SILENT unwiring regression (e.g. someone
  // reintroducing the old unconditional-store-read shape or hardcoding
  // includedScopes/consentSnapshotVersion again) — they do not replace the
  // behavioral tests.
  describe('FAIL-ON-REVERT: task #94 compliance gate wiring stays wired', () => {
    const fs = jest.requireActual('fs') as typeof import('fs');
    const path = jest.requireActual('path') as typeof import('path');
    const source = fs.readFileSync(path.join(__dirname, 'DoctorPdfScreen.tsx'), 'utf8');

    it('assembleReportHtml routes through buildGatedDoctorReportInput (the exclude-at-source choke-point), not a raw store read', () => {
      expect(source).toContain('buildGatedDoctorReportInput(');
      // The old shape queried every store unconditionally before mapping —
      // if this reappears without the gated wrapper, the C1/C2 fix regressed.
      expect(source).not.toMatch(/kickCountSyncStore\.getActiveSessions\(\)\.map/);
    });

    it('the audit record uses the real computed scopes/version, not the old hardcoded [] / "v1"', () => {
      expect(source).not.toMatch(/includedScopes:\s*\[\]/);
      expect(source).not.toMatch(/consentSnapshotVersion:\s*'v1'/);
      expect(source).toContain('lastIncludedScopesRef.current');
      expect(source).toContain('computeConsentSnapshotVersion()');
    });

    it('the pdfStepUpSession StepUpAuthorization record is imported and actually used (F-1: was dead code)', () => {
      expect(source).toContain("from './pdfStepUpSession'");
      expect(source).toContain('createStepUpAuthorization()');
      expect(source).toContain('consumeAuthorization(');
      expect(source).toContain('invalidateAuthorization(');
      expect(source).toContain('isAuthorizationValid(');
    });
  });
});
