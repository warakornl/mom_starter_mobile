/**
 * ThemeContext — app-wide theme-mode state + resolved token object.
 *
 * Behavior spec: docs/frontend-spec/theme-toggle-behavior.md (Task #65/#67)
 *
 * Usage:
 *   // Wrap the root of the app (App.tsx), OUTSIDE NavigationContainer,
 *   // same altitude as LanguageProvider (R-5):
 *   <ThemeProvider>
 *     <LanguageProvider>
 *       <NavigationContainer>...</NavigationContainer>
 *     </LanguageProvider>
 *   </ThemeProvider>
 *
 *   // Inside any component:
 *   const { mode, setMode, resolvedScheme, t } = useTheme();
 *   const styles = makeStyles(t); // see individual screens' makeStyles factories
 *
 * Mode enum (M-1): 'light' | 'dark' | 'system'. Default (M-2): 'system'.
 *
 * Persistence (§2): mirrors LanguageContext exactly — plain expo-secure-store,
 * key 'mom_starter_theme_mode', NO device-only/hardened keychain options (P-4).
 * A theme choice is device-local, non-sensitive UI cosmetic preference —
 * explicitly OUT OF SCOPE of the logout/delete data-wipe (E-9). No PDPA
 * consent or security-compliance gate required (P-8).
 *
 * Reactivity (§3): resolvedScheme = resolveScheme(mode, useColorScheme()).
 * When mode==='system', OS light/dark changes update the whole UI live via
 * React Native's useColorScheme() subscription (no manual listener needed).
 * When mode is pinned ('light'|'dark'), OS changes are ignored (R-3).
 *
 * Cold-start (§4): App.tsx folds loadPersistedThemeMode() into its existing
 * font/splash gate so the first painted frame is already in the resolved
 * scheme — see themeLoaded wiring in App.tsx.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { tokens } from './tokens';

// ─── Mode enum ────────────────────────────────────────────────────────────────

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedScheme = 'light' | 'dark';

/**
 * The full merged token object for one resolved scheme (tokens.light | tokens.dark
 * shape). Aliased to tokens.light's own literal type — NOT a widened `string`
 * shape — so RN style-prop literal unions (e.g. `fontWeight: '600'`, `cap:
 * 'round'`) stay assignable to their exact RN prop types at every call site
 * that spreads `t.type.*` / `t.botanical.*` into a style object.
 *
 * tokens.dark has the SAME shape (verified by
 * tokens.darkComponent.test.ts's "full shape parity" describe block) but
 * different hex/rgba literals per color key, so it is not structurally
 * assignable to `typeof tokens.light` under `as const` literal typing —
 * tokensForScheme() below does one intentional structural cast at the single
 * seam where the two are unified, not a blanket `string` widen that would
 * lose fontWeight/cap/join/etc. literal-union safety everywhere else.
 */
export type ThemeTokens = typeof tokens.light;

// ─── Pure resolver (§3) ─────────────────────────────────────────────────────────

/**
 * resolveScheme — pure function, the single source of truth for "what scheme
 * actually paints" given the user's chosen mode and the live OS scheme.
 *
 * R-4: OS reports no preference (osScheme === null) → only affects 'system'
 * mode, which resolves to 'light' (the flagship/primary, high-legibility
 * default). Pinned modes are unaffected by osScheme entirely (R-3).
 */
export function resolveScheme(
  mode: ThemeMode,
  osScheme: ResolvedScheme | null | undefined,
): ResolvedScheme {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  // mode === 'system'
  return osScheme === 'dark' ? 'dark' : 'light';
}

// ─── Storage key + read/write contract (§2.2 — mirrors LanguageContext exactly) ─

export const THEME_MODE_KEY = 'mom_starter_theme_mode';

export async function loadPersistedThemeMode(): Promise<ThemeMode | null> {
  try {
    const v = await SecureStore.getItemAsync(THEME_MODE_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
    return null; // unknown/corrupt (E-2) → null → caller uses 'system'
  } catch {
    return null; // native module unavailable (E-3, tests) → 'system'
  }
}

/**
 * P-4 (binding): plain SecureStore.setItemAsync, NO device-only/hardened
 * keychain options. Do NOT copy the hardened path used for consent/lifecycle/
 * token data — a theme choice is a cosmetic preference that MAY ride an
 * iCloud/keychain backup to a new device (harmless, even desirable).
 *
 * P-5: fire-and-forget, MUST NEVER throw into the render path.
 */
export async function persistThemeMode(mode: ThemeMode): Promise<void> {
  try {
    await SecureStore.setItemAsync(THEME_MODE_KEY, mode);
  } catch {
    // Non-fatal — in-memory mode still works this session (P-5).
  }
}

// ─── Full-object token merge (R6) ───────────────────────────────────────────────

/**
 * Builds the full token object for a resolved scheme. tokens.dark already
 * carries a full mirror of every group (Task #67 STEP 0 — see tokens.ts);
 * this is a thin selector, not a runtime merge, so identity is stable.
 */
function tokensForScheme(scheme: ResolvedScheme): ThemeTokens {
  // tokens.dark and tokens.light are structurally identical (proven by
  // tokens.darkComponent.test.ts) but carry different `as const` string
  // literal types per color key — this cast is the ONE intentional seam
  // that unifies them under a single consumer-facing type.
  return scheme === 'dark' ? (tokens.dark as unknown as ThemeTokens) : tokens.light;
}

// ─── Context shape ────────────────────────────────────────────────────────────

export interface ThemeContextValue {
  /** The user's chosen mode (enum) — NOT the resolved scheme. Drives Settings UI selection (U-3). */
  mode: ThemeMode;
  /** Switch mode and persist it (fire-and-forget). */
  setMode: (mode: ThemeMode) => void;
  /** The scheme actually painting right now — pure function of (mode, OS). */
  resolvedScheme: ResolvedScheme;
  /** The active full token object (tokens.light | tokens.dark shape). */
  t: ThemeTokens;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// ─── Provider ─────────────────────────────────────────────────────────────────

export interface ThemeProviderProps {
  children: React.ReactNode;
  /**
   * Override the initial mode (test/story convenience — mirrors
   * LanguageProvider's initialLocale). Skips the SecureStore load entirely.
   */
  initialMode?: ThemeMode;
  /**
   * Called once the persisted mode has been loaded (or the load attempt has
   * settled) — used by App.tsx's cold-start gate (C-2) to know when it's
   * safe to release the splash screen. Fires exactly once.
   */
  onLoaded?: () => void;
}

export function ThemeProvider({
  children,
  initialMode,
  onLoaded,
}: ThemeProviderProps): React.JSX.Element {
  const [mode, setModeState] = useState<ThemeMode>(initialMode ?? 'system');
  const osScheme = useColorScheme() as ResolvedScheme | null;

  // On mount, load the persisted mode from SecureStore (E-1..E-3).
  // If initialMode was provided (tests/stories), skip persistence entirely.
  useEffect(() => {
    if (initialMode) {
      onLoaded?.();
      return;
    }
    let cancelled = false;
    loadPersistedThemeMode()
      .then((persisted) => {
        if (cancelled) return;
        if (persisted) setModeState(persisted);
      })
      .finally(() => {
        if (!cancelled) onLoaded?.();
      });
    return (): void => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMode]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    void persistThemeMode(next); // P-5: fire-and-forget, never blocks the toggle
  }, []);

  const resolvedScheme = resolveScheme(mode, osScheme);
  const t = tokensForScheme(resolvedScheme);

  const value = useMemo<ThemeContextValue>(
    () => ({ mode, setMode, resolvedScheme, t }),
    [mode, setMode, resolvedScheme, t],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * Access the current theme mode, setMode switcher, resolvedScheme, and the
 * active token object. Must be used inside a <ThemeProvider> subtree.
 *
 * @throws Error if called outside of a ThemeProvider.
 */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme() must be used inside <ThemeProvider>');
  }
  return ctx;
}
