/**
 * ThemeContext.test.tsx — TDD tests for Task #67 (dark-mode full toggle).
 *
 * Behavior spec: docs/frontend-spec/theme-toggle-behavior.md
 *   M-1/M-2: mode enum + default = 'system'
 *   P-1..P-8: persistence via expo-secure-store, plain (no device-only opts)
 *   R-1..R-6: reactivity — resolveScheme, useColorScheme, context distribution
 *   C-1..C-5: cold-start gate (tested separately in App.tsx tests)
 *   E-1..E-10: edge cases
 *
 * These tests MUST go RED before ThemeContext.tsx exists, GREEN after.
 */

import React from 'react';
import { Text } from 'react-native';
import * as RN from 'react-native';
import { render, screen, waitFor, act } from '@testing-library/react-native';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const mockGetItemAsync = jest.fn();
const mockSetItemAsync = jest.fn();

jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockGetItemAsync(...args),
  setItemAsync: (...args: unknown[]) => mockSetItemAsync(...args),
}));

let mockColorScheme: 'light' | 'dark' | null = 'light';
// Spy on the real react-native module's useColorScheme (not a full factory
// mock — jest.requireActual('react-native') under jest-expo re-triggers
// native TurboModule invariants that only resolve inside the RN test host).
jest.spyOn(RN, 'useColorScheme').mockImplementation(() => mockColorScheme);

import {
  ThemeProvider,
  useTheme,
  resolveScheme,
  loadPersistedThemeMode,
  persistThemeMode,
  THEME_MODE_KEY,
} from './ThemeContext';
import { tokens } from './tokens';

beforeEach(() => {
  jest.clearAllMocks();
  mockColorScheme = 'light';
  mockGetItemAsync.mockResolvedValue(null);
  mockSetItemAsync.mockResolvedValue(undefined);
});

// ─── resolveScheme — pure function (§3) ────────────────────────────────────────

describe('resolveScheme — pure function', () => {
  it('mode=light always resolves light regardless of osScheme', () => {
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('light', 'light')).toBe('light');
    expect(resolveScheme('light', null)).toBe('light');
  });

  it('mode=dark always resolves dark regardless of osScheme', () => {
    expect(resolveScheme('dark', 'light')).toBe('dark');
    expect(resolveScheme('dark', 'dark')).toBe('dark');
    expect(resolveScheme('dark', null)).toBe('dark');
  });

  it('mode=system mirrors osScheme', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('light');
  });

  it('mode=system with osScheme=null resolves light (R-4)', () => {
    expect(resolveScheme('system', null)).toBe('light');
  });
});

// ─── Persistence helpers (§2) ───────────────────────────────────────────────────

describe('loadPersistedThemeMode', () => {
  it('returns the stored mode when valid', async () => {
    mockGetItemAsync.mockResolvedValue('dark');
    await expect(loadPersistedThemeMode()).resolves.toBe('dark');
  });

  it('returns null for a corrupt/unknown stored value (E-2 / AC-8)', async () => {
    mockGetItemAsync.mockResolvedValue('purple');
    await expect(loadPersistedThemeMode()).resolves.toBeNull();
  });

  it('returns null when nothing stored (E-1 / AC-1)', async () => {
    mockGetItemAsync.mockResolvedValue(null);
    await expect(loadPersistedThemeMode()).resolves.toBeNull();
  });

  it('returns null (never throws) when SecureStore throws (E-3 / AC-9)', async () => {
    mockGetItemAsync.mockRejectedValue(new Error('native module unavailable'));
    await expect(loadPersistedThemeMode()).resolves.toBeNull();
  });
});

describe('persistThemeMode', () => {
  it('writes the plain string mode with NO device-only options (P-4)', async () => {
    await persistThemeMode('dark');
    expect(mockSetItemAsync).toHaveBeenCalledWith(THEME_MODE_KEY, 'dark');
    // P-4: must NOT pass a 3rd options argument (device-only/hardened path).
    expect(mockSetItemAsync.mock.calls[0]).toHaveLength(2);
  });

  it('persists the literal "system" string, not a resolved value (P-6)', async () => {
    await persistThemeMode('system');
    expect(mockSetItemAsync).toHaveBeenCalledWith(THEME_MODE_KEY, 'system');
  });

  it('never throws even if SecureStore write fails (P-5 / AC-9)', async () => {
    mockSetItemAsync.mockRejectedValue(new Error('disk full'));
    await expect(persistThemeMode('dark')).resolves.toBeUndefined();
  });
});

// ─── ThemeProvider + useTheme() — integration (§3, §5, §6) ─────────────────────

function Probe(): React.JSX.Element {
  const { mode, resolvedScheme, t } = useTheme();
  return (
    <>
      <Text testID="mode">{mode}</Text>
      <Text testID="resolvedScheme">{resolvedScheme}</Text>
      <Text testID="surfaceBase">{t.color.surface.base}</Text>
    </>
  );
}

describe('useTheme() outside provider', () => {
  it('throws a clear developer error (mirrors useT())', () => {
    const BadProbe = (): React.JSX.Element => {
      useTheme();
      return <Text>x</Text>;
    };
    // Suppress the expected console.error from React for this render failure.
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<BadProbe />)).toThrow(/useTheme\(\) must be used inside/);
    spy.mockRestore();
  });
});

describe('ThemeProvider — default mode + AC-1/AC-2', () => {
  it('AC-1: default mode=system, OS light -> renders light, surface.base = tokens.light', async () => {
    mockColorScheme = 'light';
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('system'));
    expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('light');
    expect(screen.getByTestId('surfaceBase')).toHaveTextContent(tokens.light.color.surface.base);
    // Nothing written until an explicit choice.
    expect(mockSetItemAsync).not.toHaveBeenCalled();
  });

  it('AC-2: default mode=system, OS dark -> renders dark, surface.base = tokens.dark', async () => {
    mockColorScheme = 'dark';
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('dark'));
    expect(screen.getByTestId('surfaceBase')).toHaveTextContent(tokens.dark.color.surface.base);
  });
});

describe('ThemeProvider — pinning overrides OS (AC-3/AC-4/AC-6)', () => {
  function ProbeWithSetter(): React.JSX.Element {
    const { mode, resolvedScheme, setMode } = useTheme();
    return (
      <>
        <Text testID="mode">{mode}</Text>
        <Text testID="resolvedScheme">{resolvedScheme}</Text>
        <Text testID="setLight" onPress={() => setMode('light')}>setLight</Text>
        <Text testID="setDark" onPress={() => setMode('dark')}>setDark</Text>
      </>
    );
  }

  it('AC-3: pin to light overrides a dark OS and persists "light"', async () => {
    mockColorScheme = 'dark';
    render(
      <ThemeProvider>
        <ProbeWithSetter />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('dark'));

    act(() => {
      screen.getByTestId('setLight').props.onPress();
    });

    expect(screen.getByTestId('mode')).toHaveTextContent('light');
    expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('light');
    expect(mockSetItemAsync).toHaveBeenCalledWith(THEME_MODE_KEY, 'light');
  });

  it('AC-4: pin to dark on a light OS', async () => {
    mockColorScheme = 'light';
    render(
      <ThemeProvider>
        <ProbeWithSetter />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('light'));

    act(() => {
      screen.getByTestId('setDark').props.onPress();
    });

    expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('dark');
    expect(mockSetItemAsync).toHaveBeenCalledWith(THEME_MODE_KEY, 'dark');
  });
});

describe('ThemeProvider — cold start loads a persisted pin (AC-7)', () => {
  it('loads a previously-pinned dark mode from SecureStore on mount', async () => {
    mockGetItemAsync.mockResolvedValue('dark');
    mockColorScheme = 'light'; // OS is light — pinned dark must win
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('dark'));
    expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('dark');
  });
});

describe('ThemeProvider — corrupt/unavailable storage falls back to system (AC-8/AC-9)', () => {
  it('corrupt stored value falls back to system, does not crash', async () => {
    mockGetItemAsync.mockResolvedValue('purple');
    mockColorScheme = 'light';
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('system'));
  });

  it('SecureStore throwing on read falls back to system, does not crash', async () => {
    mockGetItemAsync.mockRejectedValue(new Error('unavailable'));
    mockColorScheme = 'light';
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('system'));
  });
});

describe('ThemeProvider accepts an initialMode override (test/story convenience, mirrors LanguageProvider)', () => {
  it('renders the forced mode without reading SecureStore', async () => {
    render(
      <ThemeProvider initialMode="dark">
        <Probe />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('dark'));
  });
});

// ─── Spec #68 fold-in — a late-resolving pinned value overrides the App.tsx
// 400ms cold-start fallback and re-renders (C-4 + fold-in AC) ─────────────────
//
// App.tsx's cold-start gate (ThemeProviderWithGate) releases the splash after
// EITHER (a) ThemeProvider's onLoaded fires, or (b) a bounded 400ms timeout —
// whichever comes first. ThemeProvider's own `mode` state update is entirely
// independent of that gate (it is driven by its own useEffect + SecureStore
// promise, not by anything the gate controls). This test proves that
// independence directly: a persisted 'dark' pin that resolves AFTER
// onLoaded has ALREADY fired (simulating "the 400ms fallback beat the real
// read") still lands in `mode`/`resolvedScheme` and the consumer re-renders —
// nothing swallows the late update.
describe('ThemeProvider — a pin that resolves AFTER onLoaded still overrides the fallback (spec #68 fold-in)', () => {
  it('SecureStore resolving "dark" late (after onLoaded already fired) still updates resolvedScheme', async () => {
    let resolveGetItem!: (v: string | null) => void;
    mockGetItemAsync.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          resolveGetItem = resolve;
        }),
    );
    mockColorScheme = 'light'; // fallback ('system' + light OS) would render light

    const onLoaded = jest.fn();
    render(
      <ThemeProvider onLoaded={onLoaded}>
        <Probe />
      </ThemeProvider>,
    );

    // Simulate the App.tsx 400ms fallback: onLoaded has NOT fired yet because
    // the SecureStore promise is still pending — the gate would still be
    // showing the fallback ('system' -> light here) at this point.
    expect(onLoaded).not.toHaveBeenCalled();
    expect(screen.getByTestId('mode')).toHaveTextContent('system');
    expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('light');

    // Now the real persisted value arrives LATE (after the hypothetical
    // 400ms fallback would already have released the App.tsx splash gate).
    await act(async () => {
      resolveGetItem('dark');
      await Promise.resolve();
      await Promise.resolve();
    });

    // ThemeProvider's own state still updates — the late value is NOT lost,
    // and the consumer re-renders with the correct (pinned) scheme.
    await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('dark'));
    expect(screen.getByTestId('resolvedScheme')).toHaveTextContent('dark');
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });
});
