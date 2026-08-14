/**
 * StopTrackingConfirmScreen.test.tsx — TDD for the neutral stop-tracking
 * confirmation screen (AC-STOP-8/9/11/12/13).
 *
 * Renamed from LossConfirmScreen (stop-pregnancy-tracking-change-spec.md
 * §3.4/§7): no date field, no clinical framing, calls the canonical
 * stopTracking() verb (no body), uses stopTracking.* copy.
 *
 * Same harness convention as lossConfirmScreen.motherRoom.test.tsx.
 */

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput',
  ScrollView: 'ScrollView', StyleSheet: { create: (o: unknown) => o },
  Alert: { alert: jest.fn() }, ActivityIndicator: 'ActivityIndicator',
  Modal: 'Modal', SafeAreaView: 'SafeAreaView', Platform: { OS: 'ios' },
}));
jest.mock('react', () => {
  const r = jest.requireActual('react') as typeof import('react');
  return { ...r, useState: jest.fn((i: unknown) => [i, jest.fn()]) };
});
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
jest.mock('./pregnancyApiClient', () => ({ createPregnancyClient: jest.fn(() => ({})) }));

import React from 'react';
import { StopTrackingConfirmScreen } from './StopTrackingConfirmScreen';

const mockTokenStorage = { load: jest.fn(), save: jest.fn(), clear: jest.fn() };
const baseProps = {
  tokenStorage: mockTokenStorage,
  apiBaseUrl: 'https://api.example.com',
  profileVersion: 3,
  onStopped: jest.fn(),
  onGoBack: jest.fn(),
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
  walk(node);
  return acc;
}

function byTestId(tree: unknown, id: string): React.ReactElement | undefined {
  return findAll(tree, (el) => (el.props as { testID?: string }).testID === id)[0];
}

describe('StopTrackingConfirmScreen — AC-STOP-8/9/11/12/13', () => {
  beforeEach(() => jest.clearAllMocks());

  it('AC-STOP-8: has NO date field / date input at all', () => {
    const tree = StopTrackingConfirmScreen(baseProps);
    const dateField = byTestId(tree, 'loss-confirm-date') ?? byTestId(tree, 'stop-tracking-confirm-date');
    expect(dateField).toBeUndefined();
  });

  it('renders "ยกเลิก" (primaryBack) as the prominent button and "หยุดติดตาม" (quietConfirm) as a quiet link', () => {
    const tree = StopTrackingConfirmScreen(baseProps);
    const back = byTestId(tree, 'stop-tracking-confirm-goback');
    const confirm = byTestId(tree, 'stop-tracking-confirm-quiet');
    expect(back).toBeDefined();
    expect(confirm).toBeDefined();
    expect((back!.props as { accessibilityRole?: string }).accessibilityRole).toBe('button');
    expect((confirm!.props as { accessibilityRole?: string }).accessibilityRole).toBe('link');
  });

  it('AC-STOP-13(b): the back button uses accessibilityLabel from stopTracking.confirm.primaryBack, confirm uses stopTracking.confirm.quietConfirm', () => {
    const tree = StopTrackingConfirmScreen(baseProps);
    const back = byTestId(tree, 'stop-tracking-confirm-goback');
    const confirm = byTestId(tree, 'stop-tracking-confirm-quiet');
    expect((back!.props as { accessibilityLabel?: string }).accessibilityLabel).toBe('stopTracking.confirm.primaryBack');
    expect((confirm!.props as { accessibilityLabel?: string }).accessibilityLabel).toBe('stopTracking.confirm.quietConfirm');
  });

  it('"ยกเลิก" tap calls onGoBack — dismiss, nothing recorded', () => {
    const tree = StopTrackingConfirmScreen(baseProps);
    const back = byTestId(tree, 'stop-tracking-confirm-goback');
    (back!.props as { onPress: () => void }).onPress();
    expect(baseProps.onGoBack).toHaveBeenCalledTimes(1);
  });

  it('AC-STOP-11: tapping the REAL quiet confirm calls the canonical stopTracking() verb with If-Match, no body/date param, and a stable Idempotency-Key', async () => {
    const stopTracking = jest.fn().mockResolvedValue({
      ok: true,
      profile: { lifecycle: 'ended', version: 4 },
    });
    (
      jest.requireMock('./pregnancyApiClient') as { createPregnancyClient: jest.Mock }
    ).createPregnancyClient.mockReturnValue({ stopTracking });
    mockTokenStorage.load.mockResolvedValue({ accessToken: 'tok-abc' });

    const onStopped = jest.fn();
    const tree = StopTrackingConfirmScreen({ ...baseProps, onStopped });
    const confirm = byTestId(tree, 'stop-tracking-confirm-quiet');

    await (confirm!.props as { onPress: () => Promise<void> }).onPress();

    expect(stopTracking).toHaveBeenCalledTimes(1);
    const [token, ifMatch, idempotencyKey] = stopTracking.mock.calls[0] as [string, string, string];
    expect(token).toBe('tok-abc');
    expect(ifMatch).toBe('3');
    expect(typeof idempotencyKey).toBe('string');
    expect(idempotencyKey.length).toBeGreaterThan(0);
    expect(onStopped).toHaveBeenCalledWith({ lifecycle: 'ended', version: 4 });
  });

  it('AC-STOP-11: the Idempotency-Key is STABLE per intent — a retry (same profileVersion) reuses the same key, never mints a new one', async () => {
    const stopTracking = jest.fn().mockResolvedValue({
      ok: true,
      profile: { lifecycle: 'ended', version: 4 },
    });
    (
      jest.requireMock('./pregnancyApiClient') as { createPregnancyClient: jest.Mock }
    ).createPregnancyClient.mockReturnValue({ stopTracking });
    mockTokenStorage.load.mockResolvedValue({ accessToken: 'tok-abc' });

    const tree = StopTrackingConfirmScreen(baseProps);
    const confirm = byTestId(tree, 'stop-tracking-confirm-quiet');

    await (confirm!.props as { onPress: () => Promise<void> }).onPress();
    await (confirm!.props as { onPress: () => Promise<void> }).onPress();

    expect(stopTracking).toHaveBeenCalledTimes(2);
    const firstKey = (stopTracking.mock.calls[0] as [string, string, string])[2];
    const secondKey = (stopTracking.mock.calls[1] as [string, string, string])[2];
    expect(secondKey).toBe(firstKey);
  });

  it('AC-STOP-11: a DIFFERENT profileVersion (different intent) derives a DIFFERENT Idempotency-Key', async () => {
    const stopTracking = jest.fn().mockResolvedValue({
      ok: true,
      profile: { lifecycle: 'ended', version: 4 },
    });
    (
      jest.requireMock('./pregnancyApiClient') as { createPregnancyClient: jest.Mock }
    ).createPregnancyClient.mockReturnValue({ stopTracking });
    mockTokenStorage.load.mockResolvedValue({ accessToken: 'tok-abc' });

    const treeA = StopTrackingConfirmScreen({ ...baseProps, profileVersion: 3 });
    const confirmA = byTestId(treeA, 'stop-tracking-confirm-quiet');
    await (confirmA!.props as { onPress: () => Promise<void> }).onPress();

    const treeB = StopTrackingConfirmScreen({ ...baseProps, profileVersion: 9 });
    const confirmB = byTestId(treeB, 'stop-tracking-confirm-quiet');
    await (confirmB!.props as { onPress: () => Promise<void> }).onPress();

    const keyA = (stopTracking.mock.calls[0] as [string, string, string])[2];
    const keyB = (stopTracking.mock.calls[1] as [string, string, string])[2];
    expect(keyA).not.toBe(keyB);
  });

  it('renders title/body from stopTracking.confirm.* keys (no clinical framing keys)', () => {
    const tree = StopTrackingConfirmScreen(baseProps);
    const texts = findAll(tree, (el) => el.type === 'Text').map(
      (el) => (el.props as { children?: unknown }).children,
    );
    expect(texts).toContain('stopTracking.confirm.title');
    expect(texts).toContain('stopTracking.confirm.body');
    // Must NOT reference any old loss.* key.
    expect(texts.some((t) => typeof t === 'string' && t.startsWith('loss.'))).toBe(false);
  });
});
