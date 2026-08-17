/**
 * kickCountCountingScreen.consentFailSafe.c1_1.test.tsx
 *
 * TDD — stop-pregnancy-tracking-change-spec.md C-1.1 / AC-STOP-9c (Gate 2):
 *   the in-screen loss guard must ALSO fire (full-page replacement, no live
 *   counting UI) when lifecycle='pregnant' but general_health consent is
 *   missing/withdrawn — the consent trigger is independent of lifecycle and
 *   must not require waiting for a stop-tracking action.
 *
 * Same harness convention as kickCountCountingScreen.lossGate.b3.test.tsx.
 */

// ─── Mocks (hoisted) ──────────────────────────────────────────────────────────

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  Modal: 'Modal',
  StyleSheet: { create: (o: unknown) => o },
  Alert: { alert: jest.fn() },
  AccessibilityInfo: { announceForAccessibility: jest.fn() },
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: jest.fn(() => ({ top: 0, bottom: 0, left: 0, right: 0 })),
}));

jest.mock('react', () => {
  const r = jest.requireActual('react') as typeof import('react');
  return {
    ...r,
    useState: jest.fn((i: unknown) => [i, jest.fn()]),
    useCallback: jest.fn((f: unknown) => f),
    useRef: jest.fn((v: unknown) => ({ current: v })),
    useEffect: jest.fn(),
    useMemo: jest.fn((f: unknown) => typeof f === 'function' ? (f as () => unknown)() : f),
  };
});

jest.mock('@react-navigation/native', () => ({
  useNavigation: jest.fn(() => ({ navigate: jest.fn(), goBack: jest.fn() })),
}));

jest.mock('@react-navigation/native-stack', () => ({}));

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

jest.mock('../i18n/messages', () => ({
  interpolate: jest.fn((k: string) => k),
}));

const mockLoadDraft = jest.fn().mockResolvedValue(null);
const mockSaveDraft = jest.fn().mockResolvedValue(undefined);
const mockClearDraft = jest.fn().mockResolvedValue(undefined);
jest.mock('./kickCountDraftStore', () => ({
  loadDraft: mockLoadDraft,
  saveDraft: mockSaveDraft,
  clearDraft: mockClearDraft,
}));

jest.mock('./serialSaveQueue', () => ({
  createSerialSaveQueue: () => (fn: () => Promise<void>) => fn(),
}));

jest.mock('./kickCountSyncStore', () => ({
  kickCountSyncStore: {
    getWatermark: jest.fn(() => ''),
    addSession: jest.fn(),
    enqueueCreate: jest.fn(),
    reset: jest.fn(),
  },
}));

jest.mock('../sync/syncClient', () => ({
  createKickCountSyncClient: jest.fn(() => ({ push: jest.fn(), pull: jest.fn() })),
}));

jest.mock('../sync/pushOrchestrator', () => ({
  executePush: jest.fn(),
}));

const mockUseProfileSnapshot = jest.fn();
jest.mock('../pregnancy/PregnancyProfileContext', () => ({
  useProfileSnapshot: mockUseProfileSnapshot,
}));

jest.mock('./kickCountTimerStyleTokens', () => ({
  timerStyleTokens: {
    timerFontSize: 36,
    countDisplay: {},
    countLabel: {},
    timerDisplay: {},
  },
}));

jest.mock('./kickCountLogic', () => ({
  isLossState: jest.requireActual('./kickCountLogic').isLossState,
  shouldShowModule: jest.fn(() => true),
  isStartAllowedByWeek: jest.fn(() => true),
  finalizeSession: jest.fn(() => ({ id: 'test-session-id' })),
  cancelSession: jest.fn(),
  computeGestationalWeekAtStart: jest.fn(() => 34),
  getProgressDisplay: jest.fn(() => ({ count: 0, targetCount: 10 })),
  createTapHandler: jest.fn(() => jest.fn()),
  createUndoHandler: jest.fn(() => jest.fn()),
  isConsentGateOpen: jest.fn(() => true),
  newDraftId: jest.fn(() => 'test-draft-id'),
}));

jest.mock('./KickCountHomeScreen', () => ({
  SafetyStrip: 'SafetyStrip',
}));

// ─── Imports ──────────────────────────────────────────────────────────────────

import React from 'react';
import { KickCountCountingScreen } from './KickCountCountingScreen';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function findAll(node: unknown, pred: (el: React.ReactElement) => boolean): React.ReactElement[] {
  const acc: React.ReactElement[] = [];
  function walk(n: unknown): void {
    if (n == null || n === false || n === true) return;
    if (typeof n === 'string' || typeof n === 'number') return;
    if (Array.isArray(n)) { (n as unknown[]).forEach(walk); return; }
    if (!React.isValidElement(n)) return;
    const el = n as React.ReactElement;
    if (pred(el)) acc.push(el);
    walk((el.props as { children?: unknown }).children);
  }
  walk(node);
  return acc;
}

function findByTestId(tree: unknown, testID: string): React.ReactElement | null {
  const hits = findAll(tree, (el) =>
    (el.props as Record<string, unknown>).testID === testID,
  );
  return hits.length > 0 ? hits[0] : null;
}

const baseProps = {
  edd: '2026-10-08',
  todayCivil: '2026-07-10',
  generalHealthConsented: true,
  getCivilNow: () => '2026-07-10T09:00',
  getMonotonicMs: () => 0,
};

// Pregnant lifecycle, consent WITHDRAWN — the C-1.1 GAP-A case: the fail-safe
// must fire WITHOUT lifecycle ever becoming 'ended'.
const PREGNANT_NO_CONSENT_SNAPSHOT = {
  lifecycle: 'pregnant' as const,
  gestationalWeek: 34,
  edd: '2026-10-08',
  todayCivil: '2026-07-10',
  generalHealthConsented: false,
};

describe('[C-1.1 / AC-STOP-9c] KickCountCountingScreen Gate 2 — consent-missing fail-safe', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the loss/guard replacement when pregnant but general_health consent is withdrawn', () => {
    mockUseProfileSnapshot.mockReturnValue(PREGNANT_NO_CONSENT_SNAPSHOT);
    const tree = KickCountCountingScreen(baseProps) as React.ReactElement;
    expect(findByTestId(tree, 'kick-counting-loss')).not.toBeNull();
  });

  it('does NOT render the tap area when pregnant but consent is withdrawn', () => {
    mockUseProfileSnapshot.mockReturnValue(PREGNANT_NO_CONSENT_SNAPSHOT);
    const tree = KickCountCountingScreen(baseProps) as React.ReactElement;
    expect(findByTestId(tree, 'kick-tap-btn')).toBeNull();
  });

  it('proves the trigger is independent of lifecycle: lifecycle is literally "pregnant" yet content is suppressed', () => {
    expect(PREGNANT_NO_CONSENT_SNAPSHOT.lifecycle).toBe('pregnant');
    mockUseProfileSnapshot.mockReturnValue(PREGNANT_NO_CONSENT_SNAPSHOT);
    const tree = KickCountCountingScreen(baseProps) as React.ReactElement;
    expect(findByTestId(tree, 'kick-counting-screen')).toBeNull();
    expect(findByTestId(tree, 'kick-counting-loss')).not.toBeNull();
  });
});
