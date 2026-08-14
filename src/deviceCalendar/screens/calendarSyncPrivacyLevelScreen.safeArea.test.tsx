/**
 * calendarSyncPrivacyLevelScreen.safeArea.test.tsx
 *
 * UAT bug #120 (owner, real iPhone): the calendar-related back buttons sat
 * jammed at the very TOP, overlapping the device status-bar clock, and were
 * not tappable (touch target under the status bar).
 *
 * ROOT CAUSE for THIS screen: the root element was a plain react-native
 * `View` with ZERO safe-area handling (no SafeAreaView, no
 * useSafeAreaInsets() padding) — unlike its sibling CalendarSyncSettingsScreen,
 * which at least renders a context-lib SafeAreaView (just scoped to the wrong
 * edges). The custom in-screen back button (`privacy-level-back-btn`) is the
 * FIRST child, so with zero top inset it renders directly under the status
 * bar / notch, both visually overlapping the clock and receiving no top
 * safe-area padding to grow its hit area clear of the status bar.
 *
 * FAIL-ON-REVERT: this test asserts the root is a SafeAreaView (context-lib)
 * that includes the 'top' edge — reverting to a plain View, or a
 * SafeAreaView missing 'top' from `edges`, fails this test.
 *
 * Pattern mirrors calendarSyncSettingsScreen.motherRoom.test.tsx /
 * calendarSyncPrivacyLevelScreen.i18n.test.tsx (call the screen component as
 * a plain function; hooks mocked pass-through; SafeAreaView mocked to a
 * plain string tag so we can assert on `.type`/`.props` without a real
 * native host).
 */

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity',
  StyleSheet: { create: (o: unknown) => o },
  ScrollView: 'ScrollView', Modal: 'Modal',
}));

jest.mock('react', () => {
  const r = jest.requireActual('react') as typeof import('react');
  return { ...r, useState: jest.fn((i: unknown) => [i, jest.fn()]) };
});

jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

jest.mock('../../i18n/LanguageContext', () => ({
  useT: () => ({ t: (k: string) => k, locale: 'th', setLocale: jest.fn() }),
}));

jest.mock('../../theme/ThemeContext', () => ({
  useTheme: jest.fn(() => ({
    mode: 'light',
    setMode: jest.fn(),
    resolvedScheme: 'light',
    t: jest.requireActual('../../theme/tokens').tokens.light,
  })),
}));

import React from 'react';
import { CalendarSyncPrivacyLevelScreen } from './CalendarSyncPrivacyLevelScreen';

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

const baseProps = {
  currentLevel: 'generic' as const,
  onLevelSelected: jest.fn(),
  onBack: jest.fn(),
};

describe('CalendarSyncPrivacyLevelScreen — bug #120: status-bar overlap / unreachable back button', () => {
  it('FAIL-ON-REVERT: root element is SafeAreaView (context-lib) with "top" in edges', () => {
    const tree = CalendarSyncPrivacyLevelScreen(baseProps) as React.ReactElement;
    expect(tree.type).toBe('SafeAreaView');
    const props = tree.props as Record<string, unknown>;
    expect(props.edges).toEqual(expect.arrayContaining(['top']));
  });

  it('back button remains pressable and calls onBack (tappability not regressed by the inset fix)', () => {
    const onBack = jest.fn();
    const tree = CalendarSyncPrivacyLevelScreen({ ...baseProps, onBack }) as React.ReactElement;
    const btns = findAll(
      tree,
      (el) => (el.props as Record<string, unknown>).testID === 'privacy-level-back-btn',
    );
    expect(btns).toHaveLength(1);
    const onPress = (btns[0].props as { onPress?: () => void }).onPress;
    expect(typeof onPress).toBe('function');
    onPress!();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
