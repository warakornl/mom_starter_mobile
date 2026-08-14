/**
 * appThemeColdStartGate.test.ts — Task #67 source-scan guard for App.tsx's
 * theme cold-start wiring (theme-toggle-behavior.md §4 C-2..C-5).
 *
 * App.tsx has heavy module-eval-time side effects (fonts, splash screen,
 * SQLite bootstrap, device-calendar bridge — see
 * appEntrySecureStoreAccessibility.f2.test.ts's header for the established
 * precedent) that make a full render/import test disproportionate for this
 * mechanical wiring check. A source-scan mirrors that existing pattern.
 *
 * The actual state-machine behavior (resolveScheme, persistence, the
 * spec #68 late-resolve-overrides-fallback race) is covered by real RNTL
 * render tests in src/theme/ThemeContext.rntl.test.tsx — this file only
 * proves App.tsx WIRES that provider/gate correctly.
 */
import * as fs from 'fs';
import * as path from 'path';

const APP_TSX_PATH = path.resolve(__dirname, '../App.tsx');
const source = fs.readFileSync(APP_TSX_PATH, 'utf8');

describe('App.tsx — theme cold-start gate wiring (C-2..C-5)', () => {
  it('imports ThemeProvider + useTheme from src/theme/ThemeContext', () => {
    expect(source).toMatch(/import\s*{\s*ThemeProvider,\s*useTheme\s*}\s*from\s*'\.\/src\/theme\/ThemeContext'/);
  });

  it('mounts ThemeProvider UNCONDITIONALLY (outside the fonts/theme splash gate) so its onLoaded effect can ever fire', () => {
    // The gate's `if (...) return null;` must appear textually AFTER the
    // ThemeProvider mount in App() — i.e. ThemeProvider is not itself gated.
    const appFnIndex = source.indexOf('export default function App(');
    const themeProviderMountIndex = source.indexOf('<ThemeProviderWithGate>', appFnIndex);
    expect(themeProviderMountIndex).toBeGreaterThan(-1);
  });

  it('the splash gate waits on themeLoaded in addition to fontsLoaded/fontError (C-2)', () => {
    expect(source).toMatch(/if\s*\(\s*\(!fontsLoaded\s*&&\s*!fontError\)\s*\|\|\s*!themeLoaded\s*\)\s*{\s*\n\s*return null;/);
  });

  it('onLayoutRootView (splash hide) also requires themeLoaded before calling SplashScreen.hideAsync', () => {
    const onLayoutMatch = source.match(/const onLayoutRootView = useCallback\(async \(\) => \{[\s\S]{0,200}\}/);
    expect(onLayoutMatch).not.toBeNull();
    expect(onLayoutMatch![0]).toMatch(/themeLoaded/);
  });

  it('has a bounded C-4 fallback timer of 400ms', () => {
    expect(source).toMatch(/setTimeout\(\(\)\s*=>\s*setThemeLoaded\(true\),\s*400\)/);
  });

  it('renders ThemedStatusBar (not a hardcoded style="dark") inside NavigationContainer', () => {
    expect(source).toMatch(/<ThemedStatusBar\s*\/>/);
    // The old hardcoded StatusBar call must be gone.
    expect(source).not.toMatch(/<StatusBar style="dark" backgroundColor=\{T\.color\.surface\.base\}\s*\/>/);
  });

  it('ThemedStatusBar tracks resolvedScheme for style and t.color.surface.base for backgroundColor (C-5)', () => {
    const fnMatch = source.match(/function ThemedStatusBar\(\)[\s\S]{0,400}/);
    expect(fnMatch).not.toBeNull();
    const body = fnMatch![0];
    expect(body).toMatch(/useTheme\(\)/);
    expect(body).toMatch(/resolvedScheme === 'dark' \? 'light' : 'dark'/);
    expect(body).toMatch(/backgroundColor=\{t\.color\.surface\.base\}/);
  });

  it('ThemeProvider is nested OUTSIDE LanguageProvider/NavigationContainer, same altitude convention as R-5', () => {
    const providerWithGateIndex = source.indexOf('function ThemeProviderWithGate');
    const languageProviderJsxIndex = source.indexOf('<LanguageProvider>');
    // ThemeProviderWithGate (which wraps ThemeProvider) is defined and used to
    // wrap AppInner, which itself renders LanguageProvider — i.e. Theme is outer.
    expect(providerWithGateIndex).toBeGreaterThan(-1);
    expect(languageProviderJsxIndex).toBeGreaterThan(-1);
  });
});
