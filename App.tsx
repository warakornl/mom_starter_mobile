/**
 * App.tsx — Expo entry point (managed workflow)
 *
 * Responsibilities:
 * 1. Load Thai + EN fonts (Sarabun 400/600 + Fraunces 600) via useFonts.
 *    Gate splash screen until fonts are ready (§2.2 mother-room-build-spec.md).
 *    Fraunces failure degrades gracefully to Sarabun-SemiBold (§2.2 / fontPlan.ts).
 * 2. Wrap the app in <LanguageProvider> (i18n context — Thai default, persisted)
 * 3. Provide the react-navigation NavigationContainer (must be at the root)
 * 4. Create the SecureTokenStorage instance ONCE (useMemo) and pass it down
 *    to RootNavigator so all auth screens share the same storage binding
 * 5. Render StatusBar (expo-status-bar) with the warm-milk theme
 * 6. Configure consent store + queue persistence at startup (B1 + B2):
 *    - consentStore.configurePersistence() — loads/saves consent state via
 *      expo-secure-store so cold-start GET failures keep the cached state (§4.5.4)
 *    - configureConsentQueueStorage() — durable queue storage so queued consent
 *      POSTs survive app-kill restarts and are drained on foreground (§4.2.4)
 *
 * Font loading (mother-room-build-spec.md §2):
 *   Fonts: @expo-google-fonts/sarabun (400, 600) + @expo-google-fonts/fraunces (600).
 *   Fraunces italic SKIPPED per design-reviewer nit.
 *   useFonts via expo-font; SplashScreen gate via expo-splash-screen.
 *   Fallback chain on failure: Sarabun-SemiBold → Thonburi (iOS) / Noto Sans Thai (Android).
 *
 * Provider nesting order (outer → inner):
 *   SafeAreaProvider   — insets (needed by KeyboardStickyView-hosting screens too)
 *   KeyboardProvider   — react-native-keyboard-controller (keyboard-handling-ui.md);
 *                        must wrap the whole tree so every screen's
 *                        KeyboardAwareFormScreen/Sheet (src/keyboard/) can use
 *                        KeyboardAwareScrollView/KeyboardStickyView anywhere below it.
 *   ThemeProvider      — theme mode + resolved tokens
 *   LanguageProvider   — i18n (must be outermost of the render-gated tree so
 *                        navigators and screens can call useT())
 *   NavigationContainer — react-navigation
 *   RootNavigator      — screen tree
 *
 * Security: no secrets logged; no health data in route params (SD-9).
 */

// MUST be first — polyfills global.crypto.getRandomValues (uuid.v4 throws without
// it on Hermes, which silently broke every create handler). See src/polyfills/crypto.ts.
import './src/polyfills/crypto';

import React, { useMemo, useEffect, useCallback, useRef, useState } from 'react';
import { Linking, AppState, type AppStateStatus } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { NavigationContainer } from '@react-navigation/native';
import { createNavigationContainerRef } from '@react-navigation/core';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as SecureStore from 'expo-secure-store';
import { useFonts } from 'expo-font';
import {
  Sarabun_400Regular,
  Sarabun_600SemiBold,
} from '@expo-google-fonts/sarabun';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces';

import { RootNavigator } from './src/navigation/RootNavigator';
import { SecureTokenStorage } from './src/auth/secureTokenStorage';
import { API_BASE_URL } from './src/config';
import { bootstrapDatabase } from './src/db/dbBootstrap';
import { supplySyncStore } from './src/sync/supplySyncStore';
import { expensesSyncStore } from './src/expenses/expensesSyncStore';
import {
  attachSupplyItemsSqlitePersistence,
  hydrateSupplyItemsFromSqlite,
} from './src/sync/supplyItemsSqlitePersistence';
import {
  attachExpensesSqlitePersistence,
  hydrateExpensesFromSqlite,
} from './src/sync/expensesSqlitePersistence';
import { LanguageProvider } from './src/i18n/LanguageContext';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { consentStore } from './src/consent/consentStore';
import { lifecycleSnapshotStore } from './src/pregnancy/lifecycleSnapshotStore';
import { configureLogoutBlockPersistence, loadLogoutBlockFromStorage } from './src/auth/performLogout';
import { configureConsentQueueStorage, restoreConsentQueue } from './src/consent/consentSync';
import {
  configureProfileVerbQueueStorage,
  restoreProfileVerbQueue,
} from './src/pregnancy/profileVerbSyncSingleton';
import { suggestionStore } from './src/suggestion/suggestionStore';
import type { RootStackParamList } from './src/navigation/types';
import { parseResetTokenFromUrl, setResetToken } from './src/deepLink/resetDeepLink';
import {
  attachCalendarObserver,
  syncCalendarBridgeConsentFromStore,
  configureCalendarPostConsent,
  checkAndUpdateOsPermission,
  initCalendarPersistenceFromStorage,
} from './src/deviceCalendar/deviceCalendarSingleton';
import { createConsentApiClient } from './src/consent/consentApiClient';
import { pdfGenerationAuditStore } from './src/pdfReport/pdfGenerationAudit';
import { createProductionPdfFileService } from './src/pdfReport/pdfFileService';

// ─── Splash screen — prevent auto-hide until fonts are ready (§2.2) ───────────
// Must be called before any component renders.
SplashScreen.preventAutoHideAsync().catch(() => {
  // preventAutoHideAsync may fail if the splash is already hidden (hot-reload).
  // Non-fatal — continue normally.
});

// ─── Navigation ref (for imperative navigation from deep-link handler) ─────────
//
// PDPA SD-9 / MI-1: The navigation ref allows the deep-link handler (below) to
// navigate to ResetPassword without putting the token in route params.
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

// ─── SQLite bootstrap — MUST run before any screen reads/writes the local DB ──
//
// Offline-first Phase A step 2: opens (or creates) momstarter.db and runs
// every pending migration synchronously (migrationRunner.ts — 1 migration =
// 1 transaction). Runs at module-eval time, before any component mounts, so
// the schema is guaranteed current by the time the first screen queries it.
// A migration failure throws here (fatal startup error) rather than letting
// the app run against a half-migrated schema — see dbBootstrap.ts header.
const _dbExecutor = bootstrapDatabase();

// Non-health offline persistence (Phase A step 2 scope — supplies + expenses
// ONLY; every other collection stays in-memory-only until Phase B/KMS lands
// per the task's hard scope limits). Attach write-through persistence BEFORE
// any screen mounts, then hydrate the in-memory maps from the last-known
// SQLite rows so an offline cold start shows real data, not empty lists.
attachSupplyItemsSqlitePersistence(supplySyncStore, _dbExecutor);
attachExpensesSqlitePersistence(expensesSyncStore, _dbExecutor);
hydrateSupplyItemsFromSqlite(supplySyncStore, _dbExecutor);
hydrateExpensesFromSqlite(expensesSyncStore, _dbExecutor);

// ─── Consent persistence setup (B1 + B2) ─────────────────────────────────────

const CONSENT_STATE_KEY = 'consent_state_v1';
const CONSENT_QUEUE_KEY = 'consent_queue_v1';
const SUGGESTION_STATE_KEY = 'suggestion_state_v1';
const PROFILE_VERB_QUEUE_KEY = 'profile_verb_queue_v1';
const LIFECYCLE_SNAPSHOT_KEY = 'lifecycle_snapshot_v1';
const LOGOUT_BLOCK_KEY = 'logout_block_v1';
const PDF_GENERATION_AUDIT_KEY = 'pdf_generation_audit_v1';

// F-2 (DR-4 item 3): all SecureStore.setItemAsync calls in this file pass
// keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY as their 3rd argument —
// default iOS accessibility (AFTER_FIRST_UNLOCK) follows iCloud Keychain
// backup/restore, and these stores hold consent/lifecycle/PII-adjacent data
// that must never leave the device via iCloud. Mirrors the posture already
// used by secureTokenStorage.ts / kickCountDraftStore.ts. Guarded by
// src/appEntrySecureStoreAccessibility.f2.test.ts.
const SECURE_STORE_DEVICE_ONLY_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

consentStore.configurePersistence({
  save: (json: string) => SecureStore.setItemAsync(CONSENT_STATE_KEY, json, SECURE_STORE_DEVICE_ONLY_OPTIONS),
  load: () => SecureStore.getItemAsync(CONSENT_STATE_KEY),
});

// lifecycle snapshot (offline-first addition, local-sqlite-schema.md §6.1
// item 28): the C-1.1 gate's raw input persisted for offline cold-start.
// loadFromStorage() below seeds PregnancyProfileContext's initial state
// BEFORE the first screen renders (via lifecycleSnapshotStore.getCached()
// in PregnancyProfileContext.tsx's useState initializer) — this runs at
// module-eval time, ahead of RootNavigator mounting.
lifecycleSnapshotStore.configurePersistence({
  save: (json: string) => SecureStore.setItemAsync(LIFECYCLE_SNAPSHOT_KEY, json, SECURE_STORE_DEVICE_ONLY_OPTIONS),
  load: () => SecureStore.getItemAsync(LIFECYCLE_SNAPSHOT_KEY),
  remove: () => SecureStore.deleteItemAsync(LIFECYCLE_SNAPSHOT_KEY),
});

void lifecycleSnapshotStore.loadFromStorage();

// 2.3 (security gate #71 item 2.3, PDPA ม.26/ม.37): the fail-closed
// logout-teardown latch (performLogout.ts) MUST survive an app restart — an
// in-memory-only latch resets on relaunch, which would let User B log in
// over User A's un-wiped SQLite rows/consent/lifecycle state if teardown
// failed and the app was killed before a successful retry. Configure the
// durable binding and restore the latch BEFORE the login screen can be
// reached (mirrors lifecycleSnapshotStore's loadFromStorage() call above).
configureLogoutBlockPersistence({
  save: (json: string) => SecureStore.setItemAsync(LOGOUT_BLOCK_KEY, json, SECURE_STORE_DEVICE_ONLY_OPTIONS),
  load: () => SecureStore.getItemAsync(LOGOUT_BLOCK_KEY),
  remove: () => SecureStore.deleteItemAsync(LOGOUT_BLOCK_KEY),
});

void loadLogoutBlockFromStorage();

// task #81 Part C — mobile-local-only, metadata-only Doctor-PDF generation
// audit (compliance on-device-pdf-doctor-pdpa.md §3.2): device-only
// SecureStore, mirrors lifecycleSnapshotStore/consentStore wiring exactly.
// No health payload is ever stored here — see pdfGenerationAudit.ts header.
pdfGenerationAuditStore.configurePersistence({
  save: (json: string) => SecureStore.setItemAsync(PDF_GENERATION_AUDIT_KEY, json, SECURE_STORE_DEVICE_ONLY_OPTIONS),
  load: () => SecureStore.getItemAsync(PDF_GENERATION_AUDIT_KEY),
  remove: () => SecureStore.deleteItemAsync(PDF_GENERATION_AUDIT_KEY),
});

// task #81 Part B — C-PDF-4 cache sweep, trigger (a): app STARTUP. Runs once
// at module-eval time, before any screen mounts. Best-effort — a sweep
// failure must never block app startup (sweepStrayPdfFiles() never throws).
void createProductionPdfFileService().sweepStrayPdfFiles();

suggestionStore.configurePersistence({
  save: (json: string) => SecureStore.setItemAsync(SUGGESTION_STATE_KEY, json, SECURE_STORE_DEVICE_ONLY_OPTIONS),
  load: () => SecureStore.getItemAsync(SUGGESTION_STATE_KEY),
});

configureConsentQueueStorage({
  save: (json: string) => SecureStore.setItemAsync(CONSENT_QUEUE_KEY, json, SECURE_STORE_DEVICE_ONLY_OPTIONS),
  load: () => SecureStore.getItemAsync(CONSENT_QUEUE_KEY),
});

void restoreConsentQueue();

// profileVerbQueue (OR-STRUCT-1 / functional-spec §17.2): same at-rest
// posture as the consent queue (expo-secure-store now; encrypted SQLite
// when it lands). Restored at startup so a verb queued in a prior session
// that never reached HomeTabScreen still drains (NO headless-while-killed
// send — this only RESTORES into memory; the actual drain happens on the
// next AppState 'active' foreground, which HomeTabScreen also triggers
// once it mounts and receives its first 'active' event).
configureProfileVerbQueueStorage({
  save: (json: string) => SecureStore.setItemAsync(PROFILE_VERB_QUEUE_KEY, json, SECURE_STORE_DEVICE_ONLY_OPTIONS),
  load: () => SecureStore.getItemAsync(PROFILE_VERB_QUEUE_KEY),
});

void restoreProfileVerbQueue();

// ─── Device-calendar bridge: wire the appointment observer (architecture §2) ───
//
// This ONE call is what makes the calendar-sync feature live. Without it the
// bridge exists but is never triggered — appointments created/edited/deleted in
// the app would not propagate to the device calendar.
//
// Runs at module-eval time (before any component mounts) so the observer is in
// place before the first appointment write can happen on this JS session.
//
// After consentStore loads its persisted state (loadFromStorage, below),
// syncCalendarBridgeConsentFromStore() opens the gate for previously-consented
// users without waiting for a network refresh (CAL-GATE-FRESH Option B).
attachCalendarObserver();

// Load calendarMapStore + settings from durable storage (BLOCKER 3 fix).
// Without this, the map is empty on each relaunch → backfill creates duplicates.
// Also syncs the bridge's feature-toggle gate with the persisted featureEnabled value.
void initCalendarPersistenceFromStorage();

// Sync bridge consent snapshot from the persisted cache.
// consentStore.loadFromStorage() is async; we schedule it and sync after.
// On first cold-start (empty cache) the bridge stays fail-closed ('unknown').
// On subsequent launches the bridge opens with the cached granted state before
// any network request completes — fully offline-safe.
void consentStore.loadFromStorage().then(() => {
  syncCalendarBridgeConsentFromStore();
});

/**
 * App — thin root wrapper.
 *
 * ThemeProvider is mounted HERE, unconditionally, OUTSIDE the font/theme
 * splash gate (which lives in AppInner). This is required for cold-start
 * correctness (C-2..C-4): ThemeProvider's own useEffect performs the
 * SecureStore read and fires onLoaded when it settles — if ThemeProvider
 * were mounted only AFTER the gate released, that effect could never run
 * and the gate would hang forever (chicken-and-egg). Same altitude as
 * LanguageProvider (R-5), outside NavigationContainer.
 */
export default function App(): React.JSX.Element {
  return (
    // UAT bug #120: SafeAreaProvider was missing everywhere in the app —
    // useSafeAreaInsets()/context-based consumers from
    // react-native-safe-area-context got 0 insets (or would throw, per that
    // library's NO_INSETS_ERROR) with no provider in the tree. Mounted
    // OUTSIDE ThemeProvider/NavigationContainer — it needs no async
    // bootstrap of its own, so nothing here depends on the splash gate order.
    <SafeAreaProvider>
      <KeyboardProvider>
        <ThemeProviderWithGate>
          {(themeLoaded) => <AppInner themeLoaded={themeLoaded} />}
        </ThemeProviderWithGate>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

/**
 * ThemeProviderWithGate — mounts ThemeProvider unconditionally and exposes
 * (themeLoaded, onLoaded) to its render-prop child via a stable closure, so
 * AppInner's splash gate can read themeLoaded while ThemeProvider itself
 * still renders (and its children — including AppInner via useTheme() —
 * receive the live resolvedScheme/t on every change, gate or no gate).
 */
function ThemeProviderWithGate({
  children,
}: {
  children: (themeLoaded: boolean, onLoaded: () => void) => React.ReactNode;
}): React.JSX.Element {
  const [themeLoaded, setThemeLoaded] = useState(false);
  const handleThemeLoaded = useCallback(() => setThemeLoaded(true), []);

  // C-4: bounded 400ms fallback — if the SecureStore read stalls, release the
  // gate anyway (ThemeProvider's own mode state still starts at 'system' and
  // will update independently the instant the real value arrives — spec #68
  // fold-in: nothing here suppresses that later update).
  useEffect(() => {
    const timer = setTimeout(() => setThemeLoaded(true), 400);
    return () => clearTimeout(timer);
  }, []);

  return (
    <ThemeProvider onLoaded={handleThemeLoaded}>
      {children(themeLoaded, handleThemeLoaded)}
    </ThemeProvider>
  );
}

function AppInner({
  themeLoaded,
}: {
  themeLoaded: boolean;
}): React.JSX.Element | null {
  const tokenStorage = useMemo(() => new SecureTokenStorage(), []);

  // ─── Calendar bridge: configure postConsent fn (BLOCKER 1 fix) ───────────────
  //
  // configureCalendarPostConsent wires the real POST /account/consents function
  // into the bridge's postConsent slot. This must be called once the tokenStorage
  // instance is available (useMemo above). Uses the same pattern as all other
  // API clients: acquire token at call time, not at construction time.
  //
  // INV-CAL-2: the postConsent fn sends only consent metadata (type, granted, version)
  // — no health data, no appointment data.
  useEffect(() => {
    const consentClient = createConsentApiClient(API_BASE_URL);
    configureCalendarPostConsent(async (body) => {
      try {
        const tokens = await tokenStorage.load();
        if (!tokens?.accessToken) return { ok: false };
        // consentApiClient.postConsent signature: (type, granted, version, token)
        const result = await consentClient.postConsent(
          body.consentType,
          body.granted,
          body.consentTextVersion,
          tokens.accessToken,
        );
        return { ok: result.ok };
      } catch {
        return { ok: false };
      }
    });
  }, [tokenStorage]);

  // ─── AppState foreground handler: check OS calendar permission ───────────────
  //
  // When the app returns to foreground, the user may have changed calendar
  // permission in iOS Settings or Android app settings. We check and update
  // the bridge's OS permission gate so no stale-permission writes are attempted.
  // Also refreshes the consent gate from the local store cache (self-heal path B).
  //
  // This does NOT do a network request — it checks the current OS permission
  // via expo-calendar (synchronous-equivalent). The consent refresh (CAL-SA-30)
  // is handled when ManageConsentsScreen opens (it calls GET /account/consents).
  const appState = useRef<AppStateStatus>(AppState.currentState);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (appState.current.match(/inactive|background/) && nextState === 'active') {
        // App came to foreground — refresh OS permission state in the bridge.
        void checkAndUpdateOsPermission();
        // Also re-sync consent snapshot in case a background push updated the
        // local consentStore (e.g. after a silent consent refresh).
        syncCalendarBridgeConsentFromStore();
        // task #81 Part B — C-PDF-4 cache sweep, trigger (a) continued: also
        // sweep on every FOREGROUND (not just cold-start module-eval), so a
        // stray Doctor-PDF temp file left by a mid-share crash/kill is
        // cleaned up promptly. Best-effort — never throws.
        void createProductionPdfFileService().sweepStrayPdfFiles();
      }
      appState.current = nextState;
    });
    return () => { sub.remove(); };
  }, []);

  // ─── Font loading — Sarabun 400/600 + Fraunces 600 (§2.1) ─────────────────
  //
  // Wave-4 rule: installed via `npx expo install`, not bare npm install.
  // Fraunces italic SKIPPED per design-reviewer nit (reviewer confirmed optional).
  // If Fraunces fails to load, the app continues — Sarabun-SemiBold is the fallback
  // (FRAUNCES_IS_OPTIONAL = true in fontPlan.ts / §2.2).
  // If Sarabun fails: log (never expose) and continue with system fallback.
  const [fontsLoaded, fontError] = useFonts({
    'Sarabun-Regular':   Sarabun_400Regular,
    'Sarabun-SemiBold':  Sarabun_600SemiBold,
    'Fraunces-SemiBold': Fraunces_600SemiBold,
  });

  // §2.2 font error handling:
  //   Sarabun error → log and continue with system fallback (do not block).
  //   Fraunces error → degrade silently to Sarabun-SemiBold (non-blocking).
  // Security: never log the fontError object if it contains PII paths.
  useEffect(() => {
    if (fontError) {
      // Non-blocking: log at warn level, never block navigation.
      // If only Fraunces failed, Sarabun still loaded correctly.
      // Do not log the full error object (may contain file paths).
      // eslint-disable-next-line no-console
      console.warn('[fonts] Font load warning — continuing with fallback');
    }
  }, [fontError]);

  // ─── Theme cold-start gate (Task #67, theme-toggle-behavior.md §4 C-2..C-4) ──
  //
  // themeLoaded is owned by ThemeProviderWithGate (above) and threaded in as a
  // prop — ThemeProvider itself performs the actual SecureStore read and
  // updates its OWN internal mode state independently of this gate. Because
  // that state update is independent of the gate, spec #68 fold-in is
  // satisfied for free: if the real persisted value resolves AFTER the 400ms
  // fallback has already released the gate, ThemeProvider still applies it
  // and the app re-renders with the correct scheme — nothing here suppresses
  // that later update.

  // ─── Splash gate — hide when fonts AND theme are ready (C-2) ─────────────────
  // §2.2 / C-2: "Gate the root navigator render on fontsLoaded" — extended to
  // also wait on themeLoaded so the native splash covers the theme-mode read.
  const onLayoutRootView = useCallback(async () => {
    if ((fontsLoaded || fontError) && themeLoaded) {
      await SplashScreen.hideAsync().catch(() => {
        // hideAsync may fail on hot-reload — non-fatal.
      });
    }
  }, [fontsLoaded, fontError, themeLoaded]);

  useEffect(() => {
    void onLayoutRootView();
  }, [onLayoutRootView]);

  // ─── Deep-link handler — reset-password (MI-1…MI-5) ─────────────────────────
  useEffect(() => {
    function handleUrl(url: string | null): void {
      if (!url) return;
      const token = parseResetTokenFromUrl(url);
      if (token) {
        setResetToken(token);
        if (navigationRef.isReady()) {
          navigationRef.navigate('ResetPassword');
        }
      }
    }

    Linking.getInitialURL()
      .then(handleUrl)
      .catch(() => {
        // getInitialURL failure is non-fatal.
      });

    const subscription = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => { subscription.remove(); };
  }, []);

  // §2.2 / C-2..C-4: Gate render on BOTH font ready AND theme-mode loaded.
  // null = splash visible (native gate). No visible frame paints until the
  // resolved scheme is known — this is what prevents the light-flash.
  // fontError: if Sarabun failed we still render (system fallback covers).
  // fontsLoaded: both Sarabun + Fraunces loaded (or fontError = Fraunces-only failure).
  if ((!fontsLoaded && !fontError) || !themeLoaded) {
    return null;
  }

  return (
    <LanguageProvider>
      <NavigationContainer ref={navigationRef}>
        <ThemedStatusBar />
        <RootNavigator
          tokenStorage={tokenStorage}
          apiBaseUrl={API_BASE_URL}
        />
      </NavigationContainer>
    </LanguageProvider>
  );
}

/**
 * ThemedStatusBar — C-5: the status bar content colour MUST track
 * resolvedScheme (dark content on light backgrounds, light content on dark
 * backgrounds), and its backgroundColor MUST use the active surface.base.
 * Previously hardcoded `style="dark"` — the status bar text was invisible
 * in dark mode before this fix.
 */
function ThemedStatusBar(): React.JSX.Element {
  const { resolvedScheme, t } = useTheme();
  return (
    <StatusBar
      style={resolvedScheme === 'dark' ? 'light' : 'dark'}
      backgroundColor={t.color.surface.base}
    />
  );
}
