/**
 * appKeyboardProviderWiring.test.ts — keyboard-handling-ui.md rollout.
 *
 * App.tsx has substantial module-eval-time side effects (SQLite bootstrap,
 * multiple SecureStore-backed store configs, the device-calendar observer)
 * that depend on real native modules (expo-sqlite, expo-calendar,
 * expo-notifications, expo-secure-store) with no existing mock scaffolding
 * anywhere in this repo's test suite — there is no precedent test that
 * mounts <App/> itself. Building that scaffolding is out of scope for this
 * rollout (it would be a large, separate undertaking). Same constraint
 * documented by src/appThemeColdStartGate.test.ts, which uses the identical
 * source-structure fail-on-revert approach for the ThemeProvider wiring.
 *
 * This is a source-structure fail-on-revert guard (same convention as
 * src/icons/renderedIconReplacements.test.ts / src/appThemeColdStartGate.test.ts):
 * it proves
 *   1. App.tsx imports KeyboardProvider from react-native-keyboard-controller,
 *   2. KeyboardProvider wraps the render tree at the correct altitude —
 *      OUTSIDE ThemeProviderWithGate/NavigationContainer/RootNavigator (so
 *      every screen's KeyboardAwareFormScreen/Sheet has a live
 *      KeyboardAnimationContext to read from), and INSIDE SafeAreaProvider
 *      (KeyboardStickyView-hosting screens also need live safe-area insets).
 *
 * Full-app render-level confidence instead comes from:
 *   - src/keyboard/KeyboardAwareFormScreen.rntl.test.tsx /
 *     KeyboardAwareFormSheet.rntl.test.tsx (real render of the shared
 *     wrapper components with a real KeyboardProvider-equivalent mock).
 *   - Every rolled-out screen's own real-render / shallow-tree tests passing
 *     with the real KeyboardAwareFormScreen/Sheet import wired in (not a
 *     dead/unwired import) — e.g. appointmentFormScreen.keyboard.rntl.test.tsx,
 *     medicationPlanFormSheet.keyboard.rntl.test.tsx.
 */
import * as fs from 'fs';
import * as path from 'path';

const APP_TSX_PATH = path.resolve(__dirname, '../App.tsx');

describe('App.tsx — KeyboardProvider wiring (keyboard-handling-ui.md)', () => {
  const source = fs.readFileSync(APP_TSX_PATH, 'utf8');

  it('imports KeyboardProvider from react-native-keyboard-controller', () => {
    expect(source).toMatch(
      /import\s*\{\s*KeyboardProvider\s*\}\s*from\s*['"]react-native-keyboard-controller['"]/,
    );
  });

  it('FAIL-ON-REVERT: KeyboardProvider wraps the app INSIDE SafeAreaProvider and OUTSIDE ThemeProviderWithGate', () => {
    // Extract the exported App() component's JSX return block only — avoids
    // false-positives from doc comments elsewhere in the file that also
    // mention "SafeAreaProvider"/"KeyboardProvider" in prose.
    const appFnMatch = source.match(
      /export default function App\(\)[\s\S]*?\n\}/,
    );
    expect(appFnMatch).not.toBeNull();
    const appFnSource = appFnMatch![0];

    const safeAreaOpenIdx = appFnSource.indexOf('<SafeAreaProvider>');
    const keyboardOpenIdx = appFnSource.indexOf('<KeyboardProvider>');
    const themeGateIdx = appFnSource.indexOf('<ThemeProviderWithGate>');
    const keyboardCloseIdx = appFnSource.indexOf('</KeyboardProvider>');
    const safeAreaCloseIdx = appFnSource.indexOf('</SafeAreaProvider>');

    expect(safeAreaOpenIdx).toBeGreaterThanOrEqual(0);
    expect(keyboardOpenIdx).toBeGreaterThanOrEqual(0);
    expect(themeGateIdx).toBeGreaterThanOrEqual(0);
    expect(keyboardCloseIdx).toBeGreaterThanOrEqual(0);
    expect(safeAreaCloseIdx).toBeGreaterThanOrEqual(0);

    // Nesting order (outer → inner): SafeAreaProvider > KeyboardProvider > ThemeProviderWithGate
    expect(safeAreaOpenIdx).toBeLessThan(keyboardOpenIdx);
    expect(keyboardOpenIdx).toBeLessThan(themeGateIdx);
    // Closing order mirrors it (inner closes first): </KeyboardProvider> before </SafeAreaProvider>
    expect(keyboardCloseIdx).toBeLessThan(safeAreaCloseIdx);
  });
});
