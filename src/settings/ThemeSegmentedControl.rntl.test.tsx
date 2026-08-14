/**
 * ThemeSegmentedControl.rntl.test.tsx — TDD tests for the 3-segment theme
 * selector (Task #67, per dark-mode-settings-toggle-and-token-audit.md §1.5).
 *
 * Covers:
 *   - radiogroup/radio a11y roles + labels + checked state (U-4, §1.5, §4)
 *   - U-3: selection reads from `value` (mode), not resolvedScheme
 *   - tap → onChange fires with the right value
 *   - real-render across BOTH light and dark ThemeProvider schemes (DoD)
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';

import { ThemeSegmentedControl } from './ThemeSegmentedControl';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';
import { tokens } from '../theme/tokens';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

function renderControl(value: 'light' | 'dark' | 'system', onChange = jest.fn(), initialMode: 'light' | 'dark' = 'light') {
  return render(
    <ThemeProvider initialMode={initialMode}>
      <LanguageProvider>
        <ThemeSegmentedControl value={value} onChange={onChange} />
      </LanguageProvider>
    </ThemeProvider>,
  );
}

describe('ThemeSegmentedControl — a11y structure (radiogroup + 3 radios)', () => {
  // Note: the radiogroup wrapper intentionally does NOT set accessible={true}
  // (containment rule — an accessible=true View collapses its whole subtree
  // into ONE element on iOS VoiceOver, making the 3 radio children
  // untappable). The container still carries accessibilityRole="radiogroup"
  // + accessibilityLabel for screen-reader grouping context; RNTL's
  // getByRole() query only surfaces "accessibility elements" (accessible
  // subtree leaves), which the group View is deliberately not — so this test
  // queries the 3 real radios directly (the assertions that matter per the
  // containment rule) rather than through `within(group)`.
  it('renders exactly 3 independently-tappable radio options', () => {
    renderControl('system');
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
  });

  it('the radiogroup container carries the correct role + label for screen-reader grouping', () => {
    renderControl('system');
    const group = screen.UNSAFE_getByProps({ accessibilityRole: 'radiogroup' });
    expect(group.props.accessibilityLabel).toBe('ธีม / Theme');
  });

  it('each option has a distinct accessibilityLabel (light/dark/system)', () => {
    renderControl('system');
    expect(screen.getByLabelText('สว่าง')).toBeTruthy();
    expect(screen.getByLabelText('มืด')).toBeTruthy();
    expect(screen.getByLabelText('ตามระบบ — ใช้การตั้งค่าของเครื่อง')).toBeTruthy();
  });

  it('has testIDs for the container and each option (qa-test drive contract)', () => {
    renderControl('system');
    expect(screen.getByTestId('settings-theme-selector')).toBeTruthy();
    expect(screen.getByTestId('settings-theme-opt-light')).toBeTruthy();
    expect(screen.getByTestId('settings-theme-opt-dark')).toBeTruthy();
    expect(screen.getByTestId('settings-theme-opt-system')).toBeTruthy();
  });
});

describe('ThemeSegmentedControl — U-3: selected state reads from `value` (mode), not resolvedScheme', () => {
  it('when value="system" and the app resolves light, the System option (not Light) is checked', () => {
    renderControl('system', jest.fn(), 'light');
    expect(screen.getByLabelText('ตามระบบ — ใช้การตั้งค่าของเครื่อง')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: true }),
    );
    expect(screen.getByLabelText('สว่าง')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: false }),
    );
  });

  it('when value="dark", the Dark option is checked regardless of resolvedScheme', () => {
    renderControl('dark', jest.fn(), 'light');
    expect(screen.getByLabelText('มืด')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: true }),
    );
  });

  it('when value="light", the Light option is checked', () => {
    renderControl('light');
    expect(screen.getByLabelText('สว่าง')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: true }),
    );
  });
});

describe('ThemeSegmentedControl — tap fires onChange with the right value', () => {
  it('tapping Dark calls onChange("dark")', () => {
    const onChange = jest.fn();
    renderControl('light', onChange);
    fireEvent.press(screen.getByTestId('settings-theme-opt-dark'));
    expect(onChange).toHaveBeenCalledWith('dark');
  });

  it('tapping System calls onChange("system")', () => {
    const onChange = jest.fn();
    renderControl('light', onChange);
    fireEvent.press(screen.getByTestId('settings-theme-opt-system'));
    expect(onChange).toHaveBeenCalledWith('system');
  });

  it('tapping Light calls onChange("light")', () => {
    const onChange = jest.fn();
    renderControl('dark', onChange);
    fireEvent.press(screen.getByTestId('settings-theme-opt-light'));
    expect(onChange).toHaveBeenCalledWith('light');
  });
});

describe('ThemeSegmentedControl — touch targets ≥44pt (accessibility essentials)', () => {
  it('each segment has minHeight >= 44', () => {
    renderControl('system');
    for (const testId of ['settings-theme-opt-light', 'settings-theme-opt-dark', 'settings-theme-opt-system']) {
      const el = screen.getByTestId(testId);
      const flatStyle = Array.isArray(el.props.style)
        ? Object.assign({}, ...el.props.style.filter(Boolean))
        : el.props.style;
      expect(flatStyle.minHeight).toBeGreaterThanOrEqual(44);
    }
  });
});

describe('ThemeSegmentedControl — real dark-mode render (DoD, tokens.dark not hardcoded light)', () => {
  it('renders the selected-segment fill using tokens.dark.color.surface.wash.roselle when ThemeProvider is pinned dark', () => {
    renderControl('dark', jest.fn(), 'dark');
    const selected = screen.getByTestId('settings-theme-opt-dark');
    const flatStyle = Array.isArray(selected.props.style)
      ? Object.assign({}, ...selected.props.style.filter(Boolean))
      : selected.props.style;
    expect(flatStyle.backgroundColor).toBe(tokens.dark.color.surface.wash.roselle);
  });

  it('renders the selected-segment fill using tokens.light.color.surface.wash.roselle when ThemeProvider is pinned light', () => {
    renderControl('light', jest.fn(), 'light');
    const selected = screen.getByTestId('settings-theme-opt-light');
    const flatStyle = Array.isArray(selected.props.style)
      ? Object.assign({}, ...selected.props.style.filter(Boolean))
      : selected.props.style;
    expect(flatStyle.backgroundColor).toBe(tokens.light.color.surface.wash.roselle);
  });
});
