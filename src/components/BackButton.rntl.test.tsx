/**
 * BackButton.rntl.test.tsx — TDD tests for the shared app-wide back-button
 * component (docs/frontend-spec/back-button-standard.md).
 *
 * Covers:
 *   - renders a single accessible button (role + default label "กลับ")
 *   - onPress fires on tap
 *   - accessibilityLabel override
 *   - disabled state (no press-through, accessibilityState reflects it)
 *   - color override applies to the glyph
 *   - real-render across BOTH light and dark ThemeProvider schemes (DoD)
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';

import { BackButton } from './BackButton';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';
import { tokens } from '../theme/tokens';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

function renderBackButton(
  props: Partial<React.ComponentProps<typeof BackButton>> = {},
  initialMode: 'light' | 'dark' = 'light',
) {
  const onPress = props.onPress ?? jest.fn();
  return {
    onPress,
    ...render(
      <ThemeProvider initialMode={initialMode}>
        <LanguageProvider>
          <BackButton onPress={onPress} {...props} />
        </LanguageProvider>
      </ThemeProvider>,
    ),
  };
}

describe('BackButton — role, label, press', () => {
  it('renders a single button with the default accessibilityLabel "กลับ"', () => {
    renderBackButton();
    expect(screen.getByRole('button', { name: 'กลับ' })).toBeTruthy();
  });

  it('calls onPress when tapped', () => {
    const onPress = jest.fn();
    renderBackButton({ onPress });
    fireEvent.press(screen.getByRole('button', { name: 'กลับ' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('renders the bare "‹" glyph as its visible text', () => {
    renderBackButton();
    expect(screen.getByText('‹')).toBeTruthy();
  });

  it('accepts an accessibilityLabel override', () => {
    renderBackButton({ accessibilityLabel: 'ปิดหน้าจอ' });
    expect(screen.getByRole('button', { name: 'ปิดหน้าจอ' })).toBeTruthy();
  });

  it('supports a testID override, defaulting to "back-btn"', () => {
    renderBackButton();
    expect(screen.getByTestId('back-btn')).toBeTruthy();
  });

  it('applies a caller-supplied testID', () => {
    renderBackButton({ testID: 'custom-back' });
    expect(screen.getByTestId('custom-back')).toBeTruthy();
  });
});

describe('BackButton — disabled state', () => {
  it('marks accessibilityState.disabled and does not fire onPress when disabled', () => {
    const onPress = jest.fn();
    renderBackButton({ onPress, disabled: true });
    const btn = screen.getByRole('button', { name: 'กลับ' });
    expect(btn.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(btn);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('BackButton — theming (light + dark, tokens-only)', () => {
  it('resolves the glyph color to T.color.accent.interactive in light mode', () => {
    renderBackButton({}, 'light');
    const glyph = screen.getByText('‹');
    const flatStyle = [].concat(glyph.props.style).reduce(
      (acc: object, s: object) => ({ ...acc, ...s }),
      {},
    ) as { color?: string };
    expect(flatStyle.color).toBe(tokens.light.color.accent.interactive);
  });

  it('resolves the glyph color to T.color.accent.interactive in dark mode', () => {
    renderBackButton({}, 'dark');
    const glyph = screen.getByText('‹');
    const flatStyle = [].concat(glyph.props.style).reduce(
      (acc: object, s: object) => ({ ...acc, ...s }),
      {},
    ) as { color?: string };
    expect(flatStyle.color).toBe(tokens.dark.color.accent.interactive);
  });

  it('applies a token color override when the color prop is passed', () => {
    renderBackButton({ color: tokens.light.color.text.onDark });
    const glyph = screen.getByText('‹');
    const flatStyle = [].concat(glyph.props.style).reduce(
      (acc: object, s: object) => ({ ...acc, ...s }),
      {},
    ) as { color?: string };
    expect(flatStyle.color).toBe(tokens.light.color.text.onDark);
  });
});
