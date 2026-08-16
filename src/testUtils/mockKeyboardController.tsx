/**
 * mockKeyboardController.tsx — shared RNTL mock for `react-native-keyboard-controller`.
 *
 * Mock BOUNDARIES only (testing-technique heuristic): this is a native
 * module boundary (Reanimated/worklets-backed), not our own pure logic —
 * mocking it here keeps every rntl test off the real native/Reanimated path
 * while still rendering REAL children so RNTL queries (getByRole /
 * getByLabelText) can reach into KeyboardAwareFormScreen/Sheet content.
 *
 * The library's own shipped jest mock (`react-native-keyboard-controller/jest`)
 * maps `KeyboardProvider` to a bare string ("KeyboardProvider"), which does
 * NOT render children as an unknown host component under jest-expo's RN
 * renderer — every screen wrapped in it would render empty. This mock uses
 * plain `View`/`ScrollView` passthroughs instead, so children always render.
 *
 * Usage (top of a *.rntl.test.tsx file, BEFORE importing the component under test):
 *   jest.mock('react-native-keyboard-controller', () =>
 *     require('../testUtils/mockKeyboardController'),
 *   );
 */
import React from 'react';
import { ScrollView, View } from 'react-native';

export function KeyboardProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  return <>{children}</>;
}

export const KeyboardAwareScrollView = React.forwardRef<
  ScrollView,
  React.ComponentProps<typeof ScrollView>
>(function MockKeyboardAwareScrollView(props, ref) {
  return <ScrollView ref={ref} {...props} />;
});

export const KeyboardStickyView = React.forwardRef<
  View,
  React.ComponentProps<typeof View>
>(function MockKeyboardStickyView(props, ref) {
  return <View ref={ref} {...props} />;
});

export const KeyboardController = {
  dismiss: jest.fn(() => Promise.resolve()),
  setInputMode: jest.fn(),
  setDefaultMode: jest.fn(),
  preload: jest.fn(),
  setFocusTo: jest.fn(),
  isVisible: jest.fn(() => false),
  state: jest.fn(() => ({
    height: 0,
    duration: 0,
    timestamp: 0,
    target: 0,
    type: 'default',
    appearance: 'default',
  })),
};

export const useKeyboardState = jest.fn(() => ({ isVisible: false, height: 0 }));
export const useKeyboardAnimation = jest.fn(() => ({ height: { value: 0 }, progress: { value: 0 } }));
export const useKeyboardHandler = jest.fn();
export const useReanimatedKeyboardAnimation = jest.fn(() => ({
  height: { value: 0 },
  progress: { value: 0 },
}));
