/**
 * tabBarDarkMode.rntl.test.tsx — Task #67 DoD-3 "the tab bar itself" real-render.
 *
 * Behavior spec: theme-toggle-behavior.md §8 DoD-3 ("including the tab bar
 * itself" — tab.bar.background must be dark). This was the single
 * highest-priority MISSING slot in the token audit (§2.4 item 1 —
 * tab.active.icon/label at 1.26:1 on darkBase if reused verbatim).
 *
 * Renders the REAL BottomTabNavigator (real CustomTabBar, real
 * makeTabBarTokens/makeTabBarStyles) with the 6 tab screen components
 * replaced by trivial stubs (same technique as duplicateBackButton.rntl.test.tsx)
 * so the test is fast/deterministic and isolates the assertion to the tab
 * bar chrome itself, not each screen's own data-loading behavior (which is
 * covered separately by darkModeRealRender.rntl.test.tsx).
 */
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { render, screen } from '@testing-library/react-native';

import { BottomTabNavigator } from './BottomTabNavigator';
import { ThemeProvider } from '../theme/ThemeContext';
import { LanguageProvider } from '../i18n/LanguageContext';
import { PregnancyProfileProvider } from '../pregnancy/PregnancyProfileContext';
import { tokens } from '../theme/tokens';
import type { TokenStorage } from '../auth/tokenStorage';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

// Stub out the 6 tab screens — the tab BAR chrome (not screen content) is
// under test here. Each screen's own real-render dark coverage lives in
// darkModeRealRender.rntl.test.tsx.
jest.mock('../screens/HomeTabScreen', () => ({ HomeTabScreen: () => null }));
jest.mock('../calendar/CalendarScreen', () => ({ CalendarScreen: () => null }));
jest.mock('../supplies/SuppliesScreen', () => ({ SuppliesScreen: () => null }));
jest.mock('../expenses/ExpensesScreen', () => ({ ExpensesScreen: () => null }));
jest.mock('../medication/MedicationPlanListScreen', () => ({ MedicationPlanListScreen: () => null }));
jest.mock('../profile/ProfileHubScreen', () => ({ ProfileHubScreen: () => null }));

const mockTokenStorage: TokenStorage = {
  save: jest.fn().mockResolvedValue(undefined),
  load: jest.fn().mockResolvedValue(null),
  clear: jest.fn().mockResolvedValue(undefined),
};

function flatStyle(el: { props: { style?: unknown } }): Record<string, unknown> {
  const s = el.props.style;
  if (Array.isArray(s)) return Object.assign({}, ...s.filter(Boolean));
  return (s as Record<string, unknown>) ?? {};
}

describe('Task #67 DoD-3 — the bottom tab bar itself paints dark', () => {
  it('the tab bar SafeAreaView background is tokens.dark.color.surface.base (not the light ivory-100 default)', () => {
    render(
      <ThemeProvider initialMode="dark">
        <LanguageProvider>
          <PregnancyProfileProvider>
            <NavigationContainer>
              <BottomTabNavigator
                tokenStorage={mockTokenStorage}
                apiBaseUrl="https://api.test.invalid"
                navigation={{ navigate: jest.fn() } as never}
              />
            </NavigationContainer>
          </PregnancyProfileProvider>
        </LanguageProvider>
      </ThemeProvider>,
    );

    // CustomTabBar's outer SafeAreaView is the tab-bar chrome root — it comes
    // from react-native-safe-area-context, NOT the deprecated react-native
    // SafeAreaView the screen components use.
    const safeAreaViews = screen.UNSAFE_getAllByType(require('react-native-safe-area-context').SafeAreaView);
    const tabBarRoot = safeAreaViews[safeAreaViews.length - 1];
    expect(flatStyle(tabBarRoot).backgroundColor).toBe(tokens.dark.color.surface.base);
  });

  it('the tab bar SafeAreaView background is tokens.light.color.surface.base in light mode (control)', () => {
    render(
      <ThemeProvider initialMode="light">
        <LanguageProvider>
          <PregnancyProfileProvider>
            <NavigationContainer>
              <BottomTabNavigator
                tokenStorage={mockTokenStorage}
                apiBaseUrl="https://api.test.invalid"
                navigation={{ navigate: jest.fn() } as never}
              />
            </NavigationContainer>
          </PregnancyProfileProvider>
        </LanguageProvider>
      </ThemeProvider>,
    );

    const safeAreaViews = screen.UNSAFE_getAllByType(require('react-native-safe-area-context').SafeAreaView);
    const tabBarRoot = safeAreaViews[safeAreaViews.length - 1];
    expect(flatStyle(tabBarRoot).backgroundColor).toBe(tokens.light.color.surface.base);
  });
});
