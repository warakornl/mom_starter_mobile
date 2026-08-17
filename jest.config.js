/** @type {import('ts-jest').JestConfigWithTsJest} */
//
// Three projects:
//   1. "logic"   — existing pure-TS/ts-jest suite (fast, node env, no RN rendering).
//   2. "rntl"    — REAL component-render tests (jest-expo preset + RNTL) for
//      *.rntl.test.tsx files. These actually mount screens and dispatch real
//      onPress/fireEvent — required to catch UI-only bugs (duplicate back
//      buttons, dead toggle handlers) that pure-logic tests cannot see.
//      See: owner-reported bugs #1/#2/#3 (2026-07) — root cause was that NO
//      test in this repo rendered a real screen or invoked a real handler.
//   3. "plugins" — plain-JS Expo config-plugin tests (plugins/*.test.js).
//      Separate project because these live outside src/ and are plain JS
//      (no TS compilation needed, no RN rendering) — e.g.
//      withSqliteBackupExclusion.test.js, added after that plugin broke
//      silently on the SDK 51->54 AppDelegate.swift rewrite with no test
//      coverage to catch it.
module.exports = {
  projects: [
    {
      displayName: 'logic',
      preset: 'ts-jest',
      testEnvironment: 'node',
      roots: ['<rootDir>/src'],
      setupFiles: ['<rootDir>/jest.setup.tz.js'],
      testPathIgnorePatterns: [
        '/node_modules/',
        '\\.mock\\.ts$',
        '\\.rntl\\.test\\.tsx$',
      ],
      // react-native-svg destructures react-native's Touchable.Mixin at import
      // time, which the logic-env tests' PARTIAL react-native mocks omit — so
      // importing any SVG line-icon (CloseIcon, etc.) crashes the suite at load.
      // Stub it here (logic project only; rntl renders the real library).
      moduleNameMapper: {
        '^react-native-svg$': '<rootDir>/src/testUtils/mockReactNativeSvg.js',
      },
    },
    {
      displayName: 'plugins',
      testEnvironment: 'node',
      roots: ['<rootDir>/plugins'],
      testMatch: ['**/*.test.js'],
    },
    {
      displayName: 'rntl',
      preset: 'jest-expo',
      roots: ['<rootDir>/src'],
      setupFiles: ['<rootDir>/jest.setup.tz.js'],
      // @testing-library/react-native v13 auto-registers its jest matchers
      // (toBeVisible, toHaveTextContent, ...) on import — the separate
      // "extend-expect" subpath entrypoint was removed. No setupFilesAfterEnv
      // entry is needed anymore.
      testMatch: ['**/*.rntl.test.tsx'],
      // Extend (not replace) jest-expo's default transformIgnorePatterns[0]
      // allowlist to also transform `uuid`'s ESM build (RootNavigator pulls
      // in profileVerbQueue.ts, which imports uuid).
      transformIgnorePatterns: [
        '/node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|uuid)',
        '/node_modules/react-native-reanimated/plugin/',
      ],
      // Keyboard-handling rollout (keyboard-handling-ui.md): mock the native
      // react-native-keyboard-controller module at the boundary for every
      // rntl test — its real implementation is Reanimated/worklets-backed
      // native code that cannot run under Jest, and the library's own jest
      // mock maps KeyboardProvider to a bare host-component STRING (renders
      // no children under jest-expo's renderer). This mock preserves real
      // child rendering so RNTL queries still reach wrapped screen content.
      // See src/testUtils/mockKeyboardController.tsx for the mock body.
      moduleNameMapper: {
        '^react-native-keyboard-controller$':
          '<rootDir>/src/testUtils/mockKeyboardController.tsx',
      },
    },
  ],
};
