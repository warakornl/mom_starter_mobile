/**
 * suggestionFlowScreen.consentFailSafe.c1_1.test.tsx
 *
 * TDD — stop-pregnancy-tracking-change-spec.md C-1.1 / AC-STOP-9c (Gate 3):
 *   SuggestionFlowScreen ("View all suggestions") must render the empty
 *   state (no offerable suggestions) when lifecycle='pregnant' but
 *   general_health consent is missing/withdrawn — the same suppression the
 *   engine already applies for lifecycle='ended', now ALSO triggered by
 *   consent-missing, independent of lifecycle (GAP-A fail-safe).
 *
 * Uses the REAL suggestionEngine (not mocked) — same convention as
 * suggestionFlowScreen.motherRoom.test.tsx's "ENGINE LOSS-GATE PRESERVED"
 * tests.
 */

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg', Svg: 'Svg', Path: 'Path', Circle: 'Circle', Rect: 'Rect',
  Line: 'Line', G: 'G', Ellipse: 'Ellipse',
}));
jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity',
  ScrollView: 'ScrollView', StyleSheet: { create: (o: unknown) => o },
  Alert: { alert: jest.fn() }, Platform: { OS: 'ios' },
}));
jest.mock('react', () => {
  const r = jest.requireActual('react') as typeof import('react');
  return {
    ...r,
    useState: jest.fn((i: unknown) => [i, jest.fn()]),
    useCallback: jest.fn((fn: unknown) => fn),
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

// Suggestion store returns a state where at least one catalog entry would
// normally be offerable for a pregnant T2 context (default 'offered' state —
// no dismiss/snooze/start record — matches suggestionFlowScreen.motherRoom's
// "returns non-empty array when lifecycle=pregnant" fixture).
jest.mock('./suggestionStore', () => ({
  suggestionStore: {
    getState: jest.fn(() => ({})),
    getDismissedKeys: jest.fn(() => []),
    start: jest.fn(),
    snooze: jest.fn(),
    dismiss: jest.fn(),
    reenable: jest.fn(),
    getUserStates: jest.fn(() => ({})),
  },
}));
jest.mock('./ancHandleStart', () => ({ buildAncStartPayload: jest.fn(() => null) }));
jest.mock('./ancConfig', () => ({
  ANC_PREFILL_DATE: true,
  ANC_CATALOG_COPY: { title: { th: '', en: '' }, cardDisclaimer: { th: '', en: '' }, sourceRibbon: { th: '', en: '' } },
  ANC_TARGET_WEEKS: [12, 16, 20, 24, 28, 32, 36, 38, 40],
  ANC_OFFER_LEAD_WEEKS: 2,
}));

// getOfferable is NOT mocked — the real engine is exercised (proves the fix
// is real, not a test-level simulation of the predicate).

import React from 'react';
import { SuggestionFlowScreen } from './SuggestionFlowScreen';
import type { Lifecycle } from '../pregnancy/types';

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
  walk(node);
  return acc;
}

const baseProps = {
  lifecycle: 'pregnant' as Lifecycle,
  stage: 'T2' as const,
  gestationalWeek: 20,
  onBack: jest.fn(),
};

describe('[C-1.1 / AC-STOP-9c] SuggestionFlowScreen Gate 3 — consent-missing fail-safe', () => {
  it('shows the empty state (no cards) when pregnant but general_health consent is withdrawn', () => {
    const tree = SuggestionFlowScreen({
      ...baseProps,
      generalHealthConsented: false,
    } as unknown as Parameters<typeof SuggestionFlowScreen>[0]) as React.ReactElement;

    const cards = findAll(tree, (el) =>
      typeof (el.props as Record<string, unknown>).testID === 'string' &&
      ((el.props as Record<string, unknown>).testID as string).startsWith('suggestion-card-start-'),
    );
    expect(cards.length).toBe(0);

    const empty = findAll(tree, (el) => (el.props as Record<string, unknown>).testID === 'suggestion-flow-empty');
    expect(empty.length).toBeGreaterThan(0);
  });

  it('proves the trigger is independent of lifecycle: lifecycle is literally "pregnant" yet the list is empty', () => {
    expect(baseProps.lifecycle).toBe('pregnant');
    const tree = SuggestionFlowScreen({
      ...baseProps,
      generalHealthConsented: false,
    } as unknown as Parameters<typeof SuggestionFlowScreen>[0]) as React.ReactElement;

    const empty = findAll(tree, (el) => (el.props as Record<string, unknown>).testID === 'suggestion-flow-empty');
    expect(empty.length).toBeGreaterThan(0);
  });

  it('still shows cards when pregnant AND consent granted (no regression)', () => {
    const tree = SuggestionFlowScreen({
      ...baseProps,
      generalHealthConsented: true,
    } as unknown as Parameters<typeof SuggestionFlowScreen>[0]) as React.ReactElement;

    const empty = findAll(tree, (el) => (el.props as Record<string, unknown>).testID === 'suggestion-flow-empty');
    expect(empty.length).toBe(0);
  });
});
