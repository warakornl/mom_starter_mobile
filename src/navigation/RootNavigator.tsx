/**
 * RootNavigator — root native-stack navigator.
 *
 * Route map (v2, bottom-tab-navigation-design.md v2.1):
 *   Welcome → Login | Register
 *   Login → MainTabs (on success)
 *   Register → VerifyEmail (on 202)
 *   VerifyEmail → Consent (on verify success)
 *   Consent → MainTabs (on continue — limited mode or full mode)
 *   MainTabs — BottomTabNavigator (5 tabs: Supplies, Expenses, Home (center), Calendar, Medication)
 *     Home tab — dashboard + snapshot-population path (v2):
 *       → ProfileSetup (if GET 404; tab bar suppressed — ProfileSetup is a root screen)
 *       → stays in tabs (if profile exists — pregnant or postpartum)
 *       → DoctorReport (entry row "รายงานสำหรับแพทย์ ›")
 *     Home tab (T3, lifecycle=pregnant) — "ลูกคลอดแล้ว" banner CTA:
 *       → BirthEvent (profile version passed as route param)
 *     Calendar tab — CalendarScreen DIRECT (no wrapper; fixes nested ScrollView bug §3A)
 *   DoctorReport — root-stack screen hosting DoctorPdfScreen (§8A):
 *       → entered from Home tab "รายงานสำหรับแพทย์ ›" row
 *       → navigation.goBack() on onBack
 *   ProfileSetup — initial due-date / current-week entry:
 *       → MainTabs (on PUT success; resets stack to tabs)
 *   BirthEvent — records POST /v1/pregnancy-profile/birth-event:
 *       → MainTabs (on success; resets stack; Home tab reloads on focus → postpartum)
 *
 * Design decisions:
 *   - Auth screens keep callback-based prop API (decouples from navigation, stays testable).
 *   - Profile snapshot is now hosted in PregnancyProfileContext ABOVE the tab navigator.
 *     HomeTabScreen updates it via useProfileSnapshotSetter() (v2; was CalendarTabScreen).
 *     Non-tab screens (KickCount*, Settings, DoctorReport, Suggestions) read via useProfileSnapshot().
 *   - Supplies, Expenses, MedicationPlans are TABS inside BottomTabNavigator.
 *   - DoctorReport is now a ROOT-STACK SCREEN (not a tab) — spec §8A, OQ-NAV-4.
 *   - profileSnapshot state removed from RootNavigator (was B-1 pattern from old Home).
 *     PregnancyProfileContext replaces it — same security properties (no tokens, no raw health).
 *
 * i18n: Navigator header titles sourced from useT() so they update on locale change.
 *
 * PDPA / SD-5: performLogout runner called from BottomTabNavigator and ProfileEditScreen
 *   for all exit paths to ensure all health stores are cleared.
 */

import React, { useRef, useState, useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { RootStackParamList } from './types';
import type { TokenStorage } from '../auth/tokenStorage';
import type { Lifecycle } from '../pregnancy/types';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { localCivilToday } from '../pregnancy/gestationalAge';
import { PregnancyProfileProvider, useProfileSnapshot, useProfileSnapshotSetter } from '../pregnancy/PregnancyProfileContext';
import { runLossOfflineApply } from '../pregnancy/lossOfflineApplyWiring';
import { runStopTrackingCancellationPass } from '../pregnancy/stopTrackingPushCancellation';
import type { AncFormPrefill } from '../suggestion/types';
import { hasUpcomingAncApptInWindow } from '../suggestion/ancUpcomingApptSelector';

import { WelcomeScreen } from '../screens/WelcomeScreen';
import { AppLockContainer } from '../auth/AppLockContainer';
import { LoginScreen } from '../auth/LoginScreen';
import { RegisterScreen } from '../auth/RegisterScreen';
import { VerifyEmailScreen } from '../auth/VerifyEmailScreen';
import { ForgotPasswordScreen } from '../auth/ForgotPasswordScreen';
import { ResetPasswordScreen } from '../auth/ResetPasswordScreen';
import { setPendingLoginSuccessToast } from '../auth/loginSuccessToast';
import { ProfileSetupScreen } from '../pregnancy/ProfileSetupScreen';
import { ProfileEditScreen } from '../pregnancy/ProfileEditScreen';
import { ProfileInfoEditScreen } from '../pregnancy/ProfileInfoEditScreen';
import { VaccineRecordListScreen } from '../vaccine/VaccineRecordListScreen';
import { BirthEventScreen } from '../pregnancy/BirthEventScreen';
import { StopTrackingConfirmScreen } from '../pregnancy/StopTrackingConfirmScreen';
import { ReopenConfirmScreen } from '../pregnancy/ReopenConfirmScreen';
import { AppointmentFormScreen } from '../calendar/AppointmentFormScreen';
import { ReminderFormScreen } from '../calendar/ReminderFormScreen';
import { SettingsScreen } from '../settings/SettingsScreen';
import { KickCountHomeScreen } from '../kickCount/KickCountHomeScreen';
import { KickCountCountingScreen } from '../kickCount/KickCountCountingScreen';
import { KickCountSummaryScreen } from '../kickCount/KickCountSummaryScreen';
import { KickCountHistoryScreen } from '../kickCount/KickCountHistoryScreen';
import { KickCountDetailScreen } from '../kickCount/KickCountDetailScreen';
import { ContractionTimerScreen } from '../contractions/ContractionTimerScreen';
import { ContractionManualEntryScreen } from '../contractions/ContractionManualEntryScreen';
import { ContractionHistoryScreen } from '../contractions/ContractionHistoryScreen';
import { ContractionDetailScreen } from '../contractions/ContractionDetailScreen';
import { ContractionConfirmationScreen } from '../contractions/ContractionConfirmationScreen';
import { calendarSyncStore } from '../sync/calendarSyncStore';
import { reanchor as notificationsReanchor } from '../notifications';
import { resetTokenStore, clearResetToken } from '../deepLink/resetDeepLink';
import { ConsentScreen } from '../screens/ConsentScreen';
import { ManageConsentsScreen } from '../screens/ManageConsentsScreen';
import { PrivacyPolicyScreen } from '../screens/PrivacyPolicyScreen';
import { ConsentHistoryScreen } from '../screens/ConsentHistoryScreen';
import { SuggestionFlowScreen } from '../suggestion/SuggestionFlowScreen';
import { CaptureScreen } from '../capture/CaptureScreen';
import { DoctorPdfScreen } from '../pdfReport/DoctorPdfScreen';
import { PregnancySummaryScreen } from '../pregnancy/PregnancySummaryScreen';
import { AutoDecrementSettingsScreen } from '../autoStockDecrement/AutoDecrementSettingsScreen';
import { SubUnitSetupScreen } from '../autoStockDecrement/SubUnitSetupScreen';
import { FeedingLogScreen } from '../autoStockDecrement/FeedingLogScreen';
import { SupplyItemPickerScreen } from '../autoStockDecrement/SupplyItemPickerScreen';
import { BottomTabNavigator } from './BottomTabNavigator';
import { useT } from '../i18n/LanguageContext';
import { DOCTOR_REPORT_ROUTE_OPTIONS } from './doctorReportRouteOptions';
import { CalendarSyncSettingsScreen } from '../deviceCalendar/screens/CalendarSyncSettingsScreen';
import { CalendarSyncConsentSheet } from '../deviceCalendar/screens/CalendarSyncConsentSheet';
import { CalendarSyncPrivacyLevelScreen } from '../deviceCalendar/screens/CalendarSyncPrivacyLevelScreen';
import {
  deviceCalendarBridge,
  syncCalendarBridgeConsentFromStore,
  backfillCalendarFromStore,
  changePrivacyLevel,
  getCalendarSyncSnapshot,
} from '../deviceCalendar/deviceCalendarSingleton';

// ── Logout deps for SD-5 teardown (used by ProfileEditScreen) ─────────────────
import { performLogout } from '../auth/performLogout';
import { buildCommonLogoutDeps, buildRevokeServerSide } from '../auth/buildLogoutDeps';
import { createAuthClient } from '../auth/authApiClient';
import { createPregnancyClient } from '../pregnancy/pregnancyApiClient';
import { decodeDateFromWire } from '../pregnancy/hospitalStayCipher';
import { supplySyncStore } from '../sync/supplySyncStore';
import { kickCountSyncStore } from '../kickCount/kickCountSyncStore';
import { clearDraft } from '../kickCount/kickCountDraftStore';
import { consentStore } from '../consent/consentStore';
import { resetConsentQueue } from '../consent/consentSync';
import { resetProfileVerbQueue } from '../pregnancy/profileVerbSyncSingleton';
import { suggestionStore } from '../suggestion/suggestionStore';
import { expensesSyncStore } from '../expenses/expensesSyncStore';
import { selfLogSyncStore } from '../selfLog/selfLogSyncStore';
import { medicationPlanSyncStore } from '../medication/medicationPlanSyncStore';
import { medicationLogSyncStore } from '../medication/medicationLogSyncStore';
import { consumptionMappingStore } from '../autoStockDecrement/consumptionMappingStore';
import { stockDecrementMarkerStore } from '../autoStockDecrement/stockDecrementMarkerStore';
import { createProductionPdfFileService } from '../pdfReport/pdfFileService';
import { VaccinePdfScreen } from '../pdfReport/VaccinePdfScreen';
import { runVaccinePdfReportProduction } from '../pdfReport/vaccinePdfReportLogic';

const Stack = createNativeStackNavigator<RootStackParamList>();

// task #81 Part B — lazy production PDF file service singleton for the
// C-PDF-4 stop-tracking sweep trigger (mirrors DoctorPdfScreen.tsx's own
// lazy singleton — dynamic-require-backed, must not construct at module-eval
// time).
let _pdfFileSvcForStopTracking: ReturnType<typeof createProductionPdfFileService> | null = null;
function getPdfFileServiceForStopTracking() {
  if (!_pdfFileSvcForStopTracking) _pdfFileSvcForStopTracking = createProductionPdfFileService();
  return _pdfFileSvcForStopTracking;
}

// ─── PregnancySummaryWrapper — SD-9-safe GET-on-mount container ───────────────
//
// SD-9: health data (edd, birthDate, deliveryType, hospitalAdmission/DischargeDate)
//   MUST NOT go in route params. This wrapper performs GET /v1/pregnancy-profile
//   on mount, decodes cipher fields client-side, and passes decoded data to the
//   approved PregnancySummaryScreen component (whose computation is approved and
//   unchanged). Route params for this screen are `undefined`.
//
// SD-5: GET 401 (no token or server-expired) → onSessionExpired → performLogout.
//
// Mirrors ProfileInfoEditScreen's GET-on-mount pattern:
//   tokenStorage.load() → accessToken → getProfile() → decode → render screen.
//
// K-8 / PDPA: decoded health values are passed to PregnancySummaryScreen ONLY.
//   NEVER logged. NEVER stored in route params or navigation state.

type PregnancySummaryLoadState =
  | { mode: 'loading' }
  | {
      mode: 'ready';
      edd: string | null;
      birthDate: string | null;
      /** MVP: plaintext (TODO: AES-GCM decode when cipher ships). NEVER log. */
      deliveryType: string | null;
      /** Decoded from Base64 cipher. NEVER log. */
      hospitalAdmissionDate: string | null;
      /** Decoded from Base64 cipher. NEVER log. */
      hospitalDischargeDate: string | null;
    }
  | { mode: 'error'; message: string };

interface PregnancySummaryWrapperProps {
  tokenStorage: TokenStorage;
  apiBaseUrl: string;
  onBack: () => void;
  onSetEdd: () => void;
  onSessionExpired: () => void;
  /** B4 loss gate: passed from snapshot?.lifecycle — undefined when profile not yet loaded. */
  lifecycle?: Lifecycle | null;
}

/**
 * PregnancySummaryWrapper — thin container that GETs pregnancy profile on mount
 * and renders PregnancySummaryScreen with decoded health data.
 *
 * This component is the ONLY place where health data is decoded for display on
 * PregnancySummaryScreen. It must NOT log or persist any decoded value.
 */
function PregnancySummaryWrapper({
  tokenStorage,
  apiBaseUrl,
  onBack,
  onSetEdd,
  onSessionExpired,
  lifecycle,
}: PregnancySummaryWrapperProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const pregnancySummaryWrapperStyles = makePregnancySummaryWrapperStyles(theme);
  const [loadState, setLoadState] = useState<PregnancySummaryLoadState>({ mode: 'loading' });

  useEffect(() => {
    let cancelled = false;

    async function loadProfile(): Promise<void> {
      // SD-5: no token → treat as 401, trigger session-expired teardown
      const tokens = await tokenStorage.load();
      const accessToken = tokens?.accessToken;
      if (!accessToken) {
        if (!cancelled) onSessionExpired();
        return;
      }

      const client = createPregnancyClient(apiBaseUrl);
      const result = await client.getProfile(accessToken, localCivilToday());

      if (cancelled) return;

      if (result.ok) {
        const { profile } = result;
        // SD-9: decode cipher fields here — NEVER in route params.
        // K-8 / PDPA: NEVER log decoded values (health PII / health-adjacent PII).
        setLoadState({
          mode: 'ready',
          edd: profile.edd,
          birthDate: profile.birthDate ?? null,
          // deliveryType: MVP plaintext (TODO: AES-GCM decode when appsec ships cipher).
          deliveryType: profile.deliveryType ?? null,
          // hospitalAdmissionDate / hospitalDischargeDate: Base64 → decode client-side.
          hospitalAdmissionDate: decodeDateFromWire(profile.hospitalAdmissionDate),
          hospitalDischargeDate: decodeDateFromWire(profile.hospitalDischargeDate),
        });
      } else if (!result.ok && result.status === 401) {
        // SD-5: 401 (no token or server-expired) → full performLogout teardown
        onSessionExpired();
      } else {
        setLoadState({ mode: 'error', message: !result.ok ? result.message : 'Unknown error' });
      }
    }

    void loadProfile();
    return (): void => {
      cancelled = true;
    };
  }, [tokenStorage, apiBaseUrl, onSessionExpired]);

  if (loadState.mode === 'loading') {
    return (
      <View style={pregnancySummaryWrapperStyles.center}>
        <ActivityIndicator size="small" color={theme.color.accent.interactive} />
        <Text style={pregnancySummaryWrapperStyles.loadingText}>{t('home.loading')}</Text>
      </View>
    );
  }

  if (loadState.mode === 'error') {
    return (
      <View style={pregnancySummaryWrapperStyles.center}>
        <Text style={pregnancySummaryWrapperStyles.errorText}>{loadState.message}</Text>
      </View>
    );
  }

  // loadState.mode === 'ready' — pass decoded data to the approved screen.
  // SD-9: all health data comes from this GET result, NOT from route params.
  // B4 loss gate: lifecycle comes from snapshot?.lifecycle (NOT the GET result) so
  // partialNote is suppressed immediately when lifecycle='ended', even before profile loads.
  return (
    <PregnancySummaryScreen
      edd={loadState.edd}
      birthDate={loadState.birthDate}
      deliveryType={loadState.deliveryType}
      hospitalAdmissionDate={loadState.hospitalAdmissionDate}
      hospitalDischargeDate={loadState.hospitalDischargeDate}
      lifecycle={lifecycle}
      onBack={onBack}
      onSetEdd={onSetEdd}
    />
  );
}

function makePregnancySummaryWrapperStyles(t: ThemeTokens) {
  return StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.color.surface.base,
    gap: 12,
  },
  loadingText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },
  errorText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
});
}

interface RootNavigatorProps {
  /** Secure token storage shared across all auth screens. */
  tokenStorage: TokenStorage;
  /** API base URL from src/config.ts. */
  apiBaseUrl: string;
}

// ─── Inner navigator (reads from context) ────────────────────────────────────

/**
 * StackNavigator uses useProfileSnapshot() to pass props to non-tab screens.
 * It must render inside <PregnancyProfileProvider> so the context is available.
 */
function StackNavigator({ tokenStorage, apiBaseUrl }: RootNavigatorProps): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const doctorReportGuardStyles = makeDoctorReportGuardStyles(theme);

  // 2.2 — server-side session revocation (POST /auth/logout). Shared across
  // every performLogout() call site below via revokeServerSide.
  const authClient = React.useMemo(() => createAuthClient(apiBaseUrl), [apiBaseUrl]);
  const revokeServerSide = React.useMemo(
    () => buildRevokeServerSide(authClient, tokenStorage),
    [authClient, tokenStorage],
  );

  // Read profile snapshot from context (updated by HomeTabScreen after GET profile, v2).
  // Safe defaults before the profile loads (same as old kickProps pattern).
  const snapshot = useProfileSnapshot();
  const setSnapshot = useProfileSnapshotSetter();
  const kickProps = snapshot ?? {
    gestationalWeek: 0,
    edd: '',
    todayCivil: localCivilToday(),
    lifecycle: 'pregnant' as const,
    generalHealthConsented: false,
  };

  /**
   * FIX2 — PDPA SD-9: ANC prefill is health-adjacent (EDD-derived date, appointment
   * category). It must NOT go into route params (which may be logged/serialised by
   * navigation tooling). Instead we hold it in a useRef here and inject it at the
   * AncAppointmentForm screen render level — the same pattern used for edd/week in
   * kick-count screens. The ref is mutated synchronously before navigation.navigate()
   * so it is always populated by the time the screen mounts.
   */
  const ancPrefillRef = useRef<AncFormPrefill | null>(null);

  // ─── Calendar sync state (BLOCKER 1 fix) ──────────────────────────────────
  //
  // Reactive state for the CalendarSyncSettingsScreen props. Initialized from
  // the singleton's current settings + consentStore state. Each handler updates
  // this after the bridge method returns so the screen re-renders with fresh state.
  //
  // SD-9: no health data stored here — only feature flags and privacy level.
  // SECURITY: osPermissionGranted reflects the OS state, not health consent.
  const [calSyncState, setCalSyncState] = useState(() => getCalendarSyncSnapshot());

  /** Refresh calSyncState from the singleton's current state (call after any handler). */
  const refreshCalSyncState = React.useCallback(() => {
    setCalSyncState(getCalendarSyncSnapshot());
  }, []);

  /**
   * onGrantConsent — called when the consent sheet's "Grant" button is tapped.
   *
   * Explainer-before-prompt (CAL-SCR-10): the consent sheet IS the explainer.
   * After the user taps Grant:
   *   1. POST consent granted (NO OS prompt yet — only metadata sent, INV-CAL-2)
   *   2. Update local consentStore + bridge snapshot (opens consent gate)
   *   3. Request OS calendar permission (OS prompt fires HERE, after explainer)
   *   4. Backfill future appointments if feature enabled successfully
   */
  const handleCalGrantConsent = React.useCallback(async (): Promise<void> => {
    try {
      // 1. POST consent granted (no health data in body — INV-CAL-2)
      await deviceCalendarBridge.grantConsent('v1.0');
      // 2. Update local consent state and sync to bridge
      consentStore.setGranted('calendar_sync', true, 'v1.0');
      syncCalendarBridgeConsentFromStore();
      // 3. Request OS permission + enable feature (OS prompt fires inside enableFeature)
      const result = await deviceCalendarBridge.enableFeature();
      // 4. Backfill future appointments if the OS permission was granted
      if (result === 'ok') {
        await backfillCalendarFromStore(localCivilToday());
      }
    } catch (err) {
      // Bug fix: previously unhandled — a thrown error (e.g. the native
      // ExpoCalendar module unavailable, see expoCalendarGateway.ts) left the
      // mother with no feedback at all (toggle silently stayed off).
      // CAL-SA-50b: log op + result code only — NEVER the raw error/stack.
      console.warn('[calendarSync] enable failed: op=grantConsent result=error');
      Alert.alert(t('calendarSync.enableErrorTitle'), t('calendarSync.enableErrorBody'), [
        { text: t('calendarSync.enableErrorOk') },
      ]);
      void err; // intentionally not logged/rethrown (K-8)
    } finally {
      refreshCalSyncState();
    }
  }, [refreshCalSyncState, t]);

  /**
   * onToggleOn — called when the user toggles ON and consent is already granted.
   * Requests OS permission and enables the feature (no consent POST needed).
   */
  const handleCalToggleOn = React.useCallback(async (): Promise<void> => {
    try {
      const result = await deviceCalendarBridge.enableFeature();
      if (result === 'ok') {
        await backfillCalendarFromStore(localCivilToday());
      }
    } catch (err) {
      // Bug fix — see handleCalGrantConsent above for full root-cause context.
      console.warn('[calendarSync] enable failed: op=toggleOn result=error');
      Alert.alert(t('calendarSync.enableErrorTitle'), t('calendarSync.enableErrorBody'), [
        { text: t('calendarSync.enableErrorOk') },
      ]);
      void err;
    } finally {
      refreshCalSyncState();
    }
  }, [refreshCalSyncState, t]);

  /**
   * onDisableFeature — US-9 disable flow.
   * Stops syncing, deletes or keeps existing native events, withdraws consent.
   */
  const handleCalDisableFeature = React.useCallback(
    async (action: 'delete' | 'keep'): Promise<void> => {
      await deviceCalendarBridge.disableAndWithdraw(action, 'v1.0');
      // Withdraw from local consent store too
      consentStore.setGranted('calendar_sync', false, 'v1.0');
      syncCalendarBridgeConsentFromStore();
      refreshCalSyncState();
    },
    [refreshCalSyncState],
  );

  /**
   * onLevelSelected — AC-5.2 re-mask sweep using calendarSyncStore appointments.
   */
  const handleCalPrivacyLevelSelected = React.useCallback(
    async (level: 'generic' | 'descriptive'): Promise<void> => {
      await changePrivacyLevel(level);
      refreshCalSyncState();
    },
    [refreshCalSyncState],
  );

  return (
    <Stack.Navigator
      initialRouteName="AppLock"
      screenOptions={{
        headerStyle: { backgroundColor: theme.color.surface.base },
        headerTintColor: theme.color.text.heading,
        headerTitleStyle: { fontFamily: 'Sarabun-SemiBold' },
        contentStyle: { backgroundColor: theme.color.surface.base },
      }}
    >
      {/* AppLock — cold-start bootstrap gate (Task #117 Phase 1).
       *
       * `initialRouteName` (above) — AC-AL-30: the router NEVER mounts
       * Welcome/Login/MainTabs as first paint; the gate/LOCK surface (or a
       * fast pass-through to MainTabs/Welcome on a resolved outcome)
       * resolves first. onAuthed/onUnauth call navigation.reset() so this
       * screen is never left on the back-stack (mirrors ResetPassword's
       * headerBackVisible:false pattern — no back-navigation into the gate).
       *
       * SEC-AL-2/INV-AL-1: AppLockContainer renders ONLY the neutral
       * AppLockScreen shell (no health data) until it calls onAuthed, at
       * which point navigation.reset() unmounts AppLock entirely and
       * mounts MainTabs — no earlier path exists to any health screen.
       */}
      <Stack.Screen
        name="AppLock"
        options={{ headerShown: false, gestureEnabled: false }}
      >
        {({ navigation }) => (
          <AppLockContainer
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onAuthed={() =>
              navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] })
            }
            onUnauth={() =>
              navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] })
            }
          />
        )}
      </Stack.Screen>

      {/* Welcome / Landing */}
      <Stack.Screen
        name="Welcome"
        component={WelcomeScreen}
        options={{ headerShown: false }}
      />

      {/* Login (S4) */}
      <Stack.Screen
        name="Login"
        options={{ title: t('login.title'), headerBackTitle: '' }}
      >
        {({ navigation }) => (
          <LoginScreen
            apiBaseUrl={apiBaseUrl}
            tokenStorage={tokenStorage}
            onSuccess={() =>
              navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] })
            }
            onForgotPassword={() => navigation.navigate('ForgotPassword')}
            onCreateAccount={() => navigation.navigate('Register')}
          />
        )}
      </Stack.Screen>

      {/* ForgotPassword (S5) — email entry for password reset.
       *
       * Route: ForgotPassword (root stack, unauthenticated).
       * Params: { prefillEmail?: string } — optional email from LoginScreen.
       * No token material in params (MI-1). Deep-link for this screen is not
       * needed; deep-link target is ResetPassword (see below + App.tsx).
       *
       * onDone: "Back to sign in" from confirmation → Login.
       * onBackToLogin: native back / header back → Login (goBack()).
       */}
      <Stack.Screen
        name="ForgotPassword"
        options={{ title: t('forgot.navTitle'), headerBackTitle: '' }}
      >
        {({ route, navigation }) => (
          <ForgotPasswordScreen
            apiBaseUrl={apiBaseUrl}
            prefillEmail={route.params?.prefillEmail}
            onDone={() => navigation.navigate('Login')}
            onBackToLogin={() => navigation.goBack()}
          />
        )}
      </Stack.Screen>

      {/* ResetPassword — set new password via deep-link token.
       *
       * Route: ResetPassword (root stack, unauthenticated, no params — MI-1).
       * Token is held in `resetTokenStore` (module-level ref, SD-9 pattern),
       * NOT in route params. App.tsx sets resetTokenStore.current before
       * navigating here; we read it at render time (same as ancPrefillRef).
       *
       * MI-5 token lifecycle:
       *   - success: clearResetToken() before performLogout + Login
       *   - 410: clearResetToken() + navigate to ForgotPassword
       *   - unmount: the ref is module-level; caller clears as above
       *
       * MI-7 post-success teardown: on 204, handleResetPassword already calls
       * tokenStorage.clear(). The full SD-5 teardown (all health stores) is
       * performed here via performLogout, matching the existing onSessionExpired
       * pattern in ProfileEditScreen / ProfileInfoEditScreen.
       */}
      <Stack.Screen
        name="ResetPassword"
        options={{ title: t('reset.navTitle'), headerBackTitle: '', headerBackVisible: false }}
      >
        {({ navigation }) => (
          <ResetPasswordScreen
            apiBaseUrl={apiBaseUrl}
            tokenStorage={tokenStorage}
            // MI-1: token injected from module-level ref, NOT route param
            token={resetTokenStore.current}
            onSuccess={() => {
              // MI-5: clear the token ref before teardown
              clearResetToken();
              // MI-7 / SEC-INV-4: reset revoked ALL devices server-side.
              // Run the full SD-5 performLogout teardown so the local DEK/
              // SecureStore and ALL health stores are wiped (not just the
              // refresh token). Then navigate to Login + show successToast.
              void performLogout({
                revokeServerSide,
                clearTokens: () => tokenStorage.clear(),
                ...buildCommonLogoutDeps(),
                onComplete: () => {
                  // §3.3 success toast: seed LoginScreen's on-mount banner
                  // before resetting the stack so the message is ready when
                  // the screen mounts.  Uses the active locale via t().
                  setPendingLoginSuccessToast(t('reset.successToast'));
                  navigation.reset({
                    index: 0,
                    routes: [{ name: 'Login' }],
                  });
                },
              });
            }}
            onRequestNewLink={() => {
              // MI-5: 410 → clear token, navigate to ForgotPassword
              clearResetToken();
              navigation.reset({
                index: 0,
                routes: [{ name: 'ForgotPassword' }],
              });
            }}
          />
        )}
      </Stack.Screen>

      {/* Register (S2) */}
      <Stack.Screen
        name="Register"
        options={{ title: t('welcome.createAccount'), headerBackTitle: '' }}
      >
        {({ navigation }) => (
          <RegisterScreen
            apiBaseUrl={apiBaseUrl}
            onSuccess={(email) =>
              navigation.navigate('VerifyEmail', { email })
            }
            onSignIn={() => navigation.navigate('Login')}
          />
        )}
      </Stack.Screen>

      {/* VerifyEmail / Check inbox (S3) */}
      <Stack.Screen
        name="VerifyEmail"
        options={{ title: t('verify.navTitle'), headerBackVisible: false }}
      >
        {({ route, navigation }) => (
          <VerifyEmailScreen
            apiBaseUrl={apiBaseUrl}
            email={route.params.email}
            pendingToken={route.params.pendingToken}
            tokenStorage={tokenStorage}
            onVerified={() =>
              // S3: first-run consent before MainTabs (PDPA prod-gate)
              navigation.reset({ index: 0, routes: [{ name: 'Consent' }] })
            }
            onChangeEmail={() =>
              navigation.reset({ index: 0, routes: [{ name: 'Register' }] })
            }
          />
        )}
      </Stack.Screen>

      {/* Consent — S3 first-run PDPA consent.
       * onContinue resets to MainTabs (Calendar tab is the initial route).
       */}
      <Stack.Screen
        name="Consent"
        options={{ headerShown: false }}
      >
        {({ navigation }) => (
          <ConsentScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onContinue={() =>
              navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] })
            }
          />
        )}
      </Stack.Screen>

      {/* MainTabs — BottomTabNavigator (5 tabs, v2).
       *
       * Wraps: Supplies, Expenses, Home (center, initial), Calendar, Medication.
       * HomeTabScreen handles profile GET, updates PregnancyProfileContext,
       * and dispatches to non-tab screens (BirthEvent, Settings, KickCount,
       * DoctorReport entry row, etc.).
       * ProfileSetup is a root-stack screen; when HomeTabScreen navigates to it
       * the tab bar is naturally suppressed (BottomTabNavigator is unmounted).
       *
       * headerShown: false — BottomTabNavigator manages its own tab bar;
       * HomeTabScreen renders its own top bar with ⚙ and [TH|EN] (v2 §3.2).
       */}
      <Stack.Screen
        name="MainTabs"
        options={{ headerShown: false }}
      >
        {({ navigation }) => (
          <BottomTabNavigator
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            navigation={navigation}
          />
        )}
      </Stack.Screen>

      {/* ProfileSetup — initial due-date / current-week entry (US-1).
       * Entry: CalendarTabScreen onNeedsProfile (GET 404).
       * Tab bar is suppressed while this screen is active (root-stack screen).
       * onSetupComplete resets to MainTabs (Calendar tab opens by default).
       */}
      <Stack.Screen
        name="ProfileSetup"
        options={{ title: t('profile.navTitle'), headerBackTitle: '' }}
      >
        {({ navigation }) => (
          <ProfileSetupScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onSetupComplete={() =>
              navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] })
            }
          />
        )}
      </Stack.Screen>

      {/* BirthEvent — records birth and transitions lifecycle to postpartum.
       *
       * Entry: T3 stage banner "ลูกคลอดแล้ว ›" in CalendarTabScreen.
       * Exit: resets stack to MainTabs; CalendarTabScreen reloads on focus → postpartum.
       *
       * headerShown: false — BirthEventScreen renders its OWN back button
       * (shared BackButton, docs/frontend-spec/back-button-standard.md).
       * Bug fix (back-button standardization pass): this route previously
       * carried headerBackTitle with no headerShown:false, which painted the
       * native-stack header's own back button ON TOP OF the screen's own
       * cancel/back control — the exact duplicate-back-button bug class
       * duplicateBackButton.rntl.test.tsx exists to catch.
       */}
      <Stack.Screen
        name="BirthEvent"
        options={{ title: t('birth.navTitle'), headerShown: false }}
      >
        {({ route, navigation }) => (
          <BirthEventScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            profileVersion={route.params.profileVersion}
            onBirthRecorded={() =>
              navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] })
            }
            onCancel={() => navigation.goBack()}
          />
        )}
      </Stack.Screen>

      {/* AppointmentForm — add/edit ChecklistItem (category=appointment).
       * Stack-pushed over tabs from CalendarTabScreen.
       */}
      <Stack.Screen
        name="AppointmentForm"
        options={({ route }) => ({
          title: route.params?.itemId
            ? t('appointment.navTitleEdit')
            : t('appointment.navTitleNew'),
          headerBackTitle: t('general.back'),
        })}
      >
        {({ route, navigation }) => {
          const existingItem = route.params?.itemId
            ? calendarSyncStore.getChecklistItem(route.params.itemId) ?? undefined
            : undefined;
          const defaultCategory =
            (route.params?.defaultCategory as import('../sync/syncTypes').ChecklistItemCategory | undefined) ??
            'appointment';
          return (
            <AppointmentFormScreen
              existingItem={existingItem}
              defaultCategory={defaultCategory}
              tokenStorage={tokenStorage}
              apiBaseUrl={apiBaseUrl}
              lifecycle={snapshot?.lifecycle}
              onSave={() => navigation.goBack()}
              onCancel={() => navigation.goBack()}
            />
          );
        }}
      </Stack.Screen>

      {/* ReminderForm — add/edit Reminder (FLAG-4).
       * Stack-pushed over tabs from CalendarTabScreen.
       */}
      <Stack.Screen
        name="ReminderForm"
        options={({ route }) => ({
          title: route.params?.reminderId
            ? t('reminder.navTitleEdit')
            : t('reminder.navTitleNew'),
          headerBackTitle: t('general.back'),
        })}
      >
        {({ route, navigation }) => {
          const existingReminder = route.params?.reminderId
            ? calendarSyncStore.getReminder(route.params.reminderId) ?? undefined
            : undefined;
          return (
            <ReminderFormScreen
              existingReminder={existingReminder}
              tokenStorage={tokenStorage}
              apiBaseUrl={apiBaseUrl}
              lifecycle={snapshot?.lifecycle}
              onSave={() => navigation.goBack()}
              onCancel={() => navigation.goBack()}
            />
          );
        }}
      </Stack.Screen>

      {/* Settings — account/settings menu.
       * Entry: gear ⚙ in Home tab top bar (v2 §3.2 — moved from Calendar).
       * Reads profileSnapshot from PregnancyProfileContext for lifecycle-gated rows.
       */}
      <Stack.Screen
        name="Settings"
        options={{ title: t('settings.title'), headerBackTitle: t('general.back') }}
      >
        {({ navigation }) => (
          <SettingsScreen
            tokenStorage={tokenStorage}
            onLogout={() =>
              navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] })
            }
            onManageConsent={() => navigation.navigate('ManageConsents')}
            onCalendarSync={() => navigation.navigate('CalendarSyncSettings')}
            apiBaseUrl={apiBaseUrl}
            onSessionExpired={() =>
              navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] })
            }
            profileLifecycle={snapshot?.lifecycle ?? null}
            onEditPregnancy={
              snapshot?.lifecycle === 'pregnant'
                ? () => navigation.navigate('ProfileEdit')
                : undefined
            }
          />
        )}
      </Stack.Screen>

      {/* ProfileEdit — edit-pregnancy-profile (AC-13 SD-5 teardown on 401). */}
      <Stack.Screen
        name="ProfileEdit"
        options={{ title: t('profile.editNavTitle'), headerBackTitle: t('general.back') }}
      >
        {({ navigation }) => (
          <ProfileEditScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            navigation={navigation}
            onEditComplete={() => navigation.goBack()}
            onSessionExpired={() => {
              void performLogout({
                revokeServerSide,
                clearTokens: () => tokenStorage.clear(),
                ...buildCommonLogoutDeps(),
                onComplete: () =>
                  navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] }),
              });
            }}
          />
        )}
      </Stack.Screen>

      {/* StopTrackingConfirm — Screen B: neutral stop-tracking two-step
       * confirmation (renamed from LossConfirm — TL-3/C-1.5, stop-pregnancy-
       * tracking-change-spec.md §3.4/§7).
       *
       * Entry: ProfileEdit (Account ▸ Pregnancy) quiet entry link, shown ONLY
       * when lifecycle === 'pregnant' (INV-ENTRY-2). No push/deep-link ever
       * reaches this screen.
       *
       * On success (200 ended, or 409-already-ended): run the C-1.1 push
       * cancellation pass FIRST (AC-STOP-10/AC-STOP-INV-PUSH — confirmed-bug
       * fix: this used to be a bare navigation.reset() with NO cancellation
       * call at all, leaving pregnancy-progress OS notifications pending
       * until the next foreground reanchor), THEN reset to MainTabs —
       * HomeTabScreen's own focus-triggered GET refreshes the snapshot to
       * lifecycle:'ended', which re-evaluates every loss-gated surface in
       * the same render cycle. calendarTabSnapshotBuilder.ts threads
       * profile.lifecycle through RAW (never defaults/remaps to 'pregnant').
       * "ยกเลิก" / benign-postpartum-terminal → goBack() (nothing recorded).
       * BLOCKER-2 (carried): network/5xx failure NEVER resets/records — the
       * screen itself shows a calm inline error and stays open.
       */}
      <Stack.Screen
        name="StopTrackingConfirm"
        options={{ title: t('stopTracking.entry.link'), headerBackTitle: t('general.back') }}
      >
        {({ route, navigation }) => (
          <StopTrackingConfirmScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            profileVersion={route.params.profileVersion}
            onStopped={(profile) => {
              // AC-STOP-10 / AC-STOP-INV-PUSH: cancel any pending pregnancy-
              // progress OS notification immediately — do not wait for the
              // next foreground reanchor.
              void runStopTrackingCancellationPass({
                getActiveReminders: () => calendarSyncStore.getActiveReminders(),
                getOccurrencesForReminder: (id) => calendarSyncStore.getOccurrencesForReminder(id),
                lifecycle: profile.lifecycle,
                generalHealthConsented: consentStore.isGranted('general_health'),
                reanchor: (reminders, occurrences) => notificationsReanchor(reminders, occurrences),
              });
              // task #81 Part B — C-PDF-4 cache sweep, trigger (c):
              // stop-tracking. Best-effort — never blocks navigation.
              void getPdfFileServiceForStopTracking().sweepStrayPdfFiles();
              navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
            }}
            onGoBack={() => navigation.goBack()}
            onSessionExpired={() => {
              void performLogout({
                revokeServerSide,
                clearTokens: () => tokenStorage.clear(),
                ...buildCommonLogoutDeps(),
                onComplete: () =>
                  navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] }),
              });
            }}
            onGoToConsent={() => navigation.navigate('ManageConsents')}
            onOfflineApply={() => {
              // direct-rest-offline-resilience §7: the optimistic-apply
              // producer. Reads the RAW snapshot (never `?? 'pregnant'`) —
              // see lossOptimisticApply.ts RED-LINE guarantees. On
              // consent_required/suppress, nothing happens and the mother
              // stays on the confirm screen (its own error surface covers
              // the online-parity case). AC-STOP-10: the cancellation pass
              // runs INSIDE runLossOfflineApply's onNavigateSettled below,
              // using the OPTIMISTIC 'ended' lifecycle (not yet server-
              // confirmed) — push=0 even while the write is still queued
              // offline (S-KEEP-6 / offline parity with the online path).
              runLossOfflineApply({
                prevSnapshot: snapshot,
                baseVersion: route.params.profileVersion,
                lossDate: '',
                clientDate: localCivilToday(),
                setSnapshot,
                onNavigateSettled: () => {
                  void runStopTrackingCancellationPass({
                    getActiveReminders: () => calendarSyncStore.getActiveReminders(),
                    getOccurrencesForReminder: (id) => calendarSyncStore.getOccurrencesForReminder(id),
                    lifecycle: 'ended',
                    generalHealthConsented: consentStore.isGranted('general_health'),
                    reanchor: (reminders, occurrences) => notificationsReanchor(reminders, occurrences),
                  });
                  // task #81 Part B — C-PDF-4 sweep, trigger (c): stop-tracking
                  // (offline-apply path). Best-effort — never blocks navigation.
                  void getPdfFileServiceForStopTracking().sweepStrayPdfFiles();
                  navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
                },
              });
            }}
          />
        )}
      </Stack.Screen>

      {/* ReopenConfirm — Screen C confirmation: reopen (correction).
       *
       * Entry: ProfileHubScreen quiet reopen entry, shown ONLY when
       * lifecycle === 'ended' (mobile-reviewer BLOCKER-1 fix — ProfileHub
       * reads the raw snapshot directly and renders regardless of
       * lifecycle, unlike ProfileEditScreen which is gated pregnant-only and
       * can never surface an 'ended' profile). No route params (SD-9) — the
       * screen GETs its own fresh profile + version on mount.
       *
       * On success: reset to MainTabs — HomeTabScreen's focus-triggered GET
       * refreshes the snapshot to lifecycle:'pregnant' (loss_date cleared,
       * S4), reverting every loss-gated surface immediately. This is TRUE
       * because calendarTabSnapshotBuilder.ts threads profile.lifecycle
       * through RAW from the server response (never hard-codes/defaults it) —
       * see calendarTabSnapshotBuilder.test.ts + homeTabSnapshotLoader.test.ts
       * for the fail-on-revert coverage that keeps this comment honest.
       */}
      <Stack.Screen
        name="ReopenConfirm"
        options={{ title: t('stopTracking.navTitle'), headerBackTitle: t('general.back') }}
      >
        {({ navigation }) => (
          <ReopenConfirmScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onReopened={() =>
              navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] })
            }
            onGoBack={() => navigation.goBack()}
            onSessionExpired={() => {
              void performLogout({
                revokeServerSide,
                clearTokens: () => tokenStorage.clear(),
                ...buildCommonLogoutDeps(),
                onComplete: () =>
                  navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] }),
              });
            }}
          />
        )}
      </Stack.Screen>

      {/* ProfileInfoEdit — edit mother first/last name + baby name (lifecycle-agnostic).
       * Entry: ProfileHubScreen > "แก้ไขชื่อ / ข้อมูลส่วนตัว" row.
       * AC-13 / SD-5: GET 401 and PUT 401 run full performLogout teardown.
       * SD-9: no name/health data in route params (screen GETs fresh on mount).
       *
       * headerShown: false — ProfileInfoEditScreen renders its OWN back
       * button (BackButton, docs/frontend-spec/back-button-standard.md),
       * same convention as ManageConsentsScreen / SubUnitSetupScreen.
       * Bug fix (owner report 2026-08-17): the user was stuck here with no
       * working back button. IMPORTANT for future edits — the native stack
       * header is NOT hidden app-wide; it is shown by DEFAULT and themed
       * globally (see the navigator's screenOptions). A screen that renders
       * its OWN top bar (like this one) MUST set headerShown:false or it
       * double-headers, AND must wire its own BackButton to goBack(). The old
       * config (headerBackTitle only + own top bar + no wired back) is what
       * left the user stuck. Same bug class as VaccineHistory (commit 054e713).
       */}
      <Stack.Screen
        name="ProfileInfoEdit"
        options={{ title: t('profileInfo.navTitle'), headerShown: false }}
      >
        {({ navigation }) => (
          <ProfileInfoEditScreen
            navigation={navigation}
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onBack={() => navigation.goBack()}
            onSaveComplete={() => navigation.goBack()}
            onSessionExpired={() => {
              void performLogout({
                revokeServerSide,
                clearTokens: () => tokenStorage.clear(),
                ...buildCommonLogoutDeps(),
                onComplete: () =>
                  navigation.reset({ index: 0, routes: [{ name: 'Welcome' }] }),
              });
            }}
          />
        )}
      </Stack.Screen>

      {/* VaccineHistory — mother's vaccine history list + add/edit (ประวัติการฉีดวัคซีน).
       *
       * Entry: ProfileHubScreen > "ประวัติการฉีดวัคซีน" row (lifecycle-agnostic).
       * NO params — SD-9: reads directly from vaccineRecordSyncStore (in-memory,
       *   offline-only MVP slice — mirrors MedicationPlans; see VaccineRecord
       *   "PROPOSED" note in syncTypes.ts — no backend endpoint yet).
       *
       * headerShown: false — VaccineRecordListScreen renders its OWN back
       * button (a full-bleed custom screen, same convention as
       * ManageConsentsScreen / AutoDecrementSettingsScreen / SubUnitSetupScreen).
       * Bug fix (owner report 2026-08): the user was stuck here with no working
       * back button. NOTE — the native header is NOT hidden app-wide; it is
       * shown by DEFAULT and themed globally (navigator screenOptions). Because
       * this screen renders its own top bar it MUST set headerShown:false (else
       * double header) and wire its own BackButton to goBack(). The old config
       * (title + headerBackTitle only, own top bar, no wired back) left the
       * user stuck.
       */}
      <Stack.Screen
        name="VaccineHistory"
        options={{ title: t('vaccine.navTitle'), headerShown: false }}
      >
        {({ navigation: vaccineNav }) => (
          <VaccineRecordListScreen
            onBack={() => vaccineNav.goBack()}
            onManageConsents={() => vaccineNav.navigate('ManageConsents')}
            onOpenPdfReport={() => vaccineNav.navigate('VaccineReport')}
          />
        )}
      </Stack.Screen>

      {/* VaccineReport — vaccine-history PDF summary report (Builder -> Generating
       * -> Result), hosting VaccinePdfScreen. See navigation/types.ts for the
       * SD-9 no-params rationale.
       *
       * headerShown: false — VaccinePdfScreen renders its own back button
       * (same full-bleed-screen convention as VaccineHistory/DoctorReport).
       */}
      <Stack.Screen
        name="VaccineReport"
        options={{ title: t('vaccinePdf.navTitle'), headerShown: false }}
      >
        {({ navigation: vaccinePdfNav }) => (
          <VaccinePdfScreen
            runReport={() => runVaccinePdfReportProduction(locale)}
            onBack={() => vaccinePdfNav.goBack()}
          />
        )}
      </Stack.Screen>

      {/* PregnancySummary — read-only pregnancy recap (trimester + delivery).
       *
       * Entry: ProfileHubScreen > "สรุปการตั้งครรภ์" row (lifecycle-agnostic).
       * SD-9: params = undefined — PregnancySummaryWrapper performs GET on mount
       *   and passes decoded health data to PregnancySummaryScreen (NOT route params).
       * SD-5: GET 401 → performLogout teardown → Welcome.
       * Wiring/test-only: disclaimer/4-conditions/K-8/computation are approved,
       *   unchanged. Only the route registration and GET-on-mount wiring is new.
       */}
      <Stack.Screen
        name="PregnancySummary"
        options={{ title: t('pregnancySummary.navTitle'), headerShown: false }}
      >
        {({ navigation: stackNav }) => (
          <PregnancySummaryWrapper
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            lifecycle={snapshot?.lifecycle}
            onBack={() => stackNav.goBack()}
            onSetEdd={() =>
              stackNav.reset({ index: 0, routes: [{ name: 'ProfileSetup' }] })
            }
            onSessionExpired={() => {
              void performLogout({
                revokeServerSide,
                clearTokens: () => tokenStorage.clear(),
                ...buildCommonLogoutDeps(),
                onComplete: () =>
                  stackNav.reset({ index: 0, routes: [{ name: 'Welcome' }] }),
              });
            }}
          />
        )}
      </Stack.Screen>

      {/* ManageConsents — S8 PDPA ม.19 withdrawal.
       * Entry: Settings > Manage Permissions.
       *
       * headerShown: false — ManageConsentsScreen renders its OWN back button
       * (a full-bleed custom screen, same convention as AutoDecrementSettingsScreen /
       * SubUnitSetupScreen / CaptureScreen). Bug fix (owner report 2026-07): this
       * route previously omitted headerShown: false, so the native-stack header
       * ALSO rendered a back button — two back affordances on one screen.
       */}
      <Stack.Screen
        name="ManageConsents"
        options={{ title: t('consent.manage.title'), headerShown: false }}
      >
        {({ navigation }) => (
          <ManageConsentsScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onBack={() => navigation.goBack()}
            onNavigatePrivacyPolicy={() => navigation.navigate('PrivacyPolicy')}
            onNavigateConsentHistory={() => navigation.navigate('ConsentHistory')}
          />
        )}
      </Stack.Screen>

      {/* PrivacyPolicy — task #40. Entry: ManageConsents footer link.
       * headerShown: false — renders its own back button (same convention as
       * ManageConsentsScreen / AutoDecrementSettingsScreen / CaptureScreen).
       * Honest "in progress" placeholder — see PrivacyPolicyScreen.tsx doc
       * comment: no lawyer-approved policy copy exists yet (§Z-5 open gate). */}
      <Stack.Screen
        name="PrivacyPolicy"
        options={{ title: t('privacyPolicy.title'), headerShown: false }}
      >
        {({ navigation }) => (
          <PrivacyPolicyScreen onBack={() => navigation.goBack()} />
        )}
      </Stack.Screen>

      {/* ConsentHistory — task #40. Entry: ManageConsents footer link.
       * headerShown: false — renders its own back button (same convention).
       * Real, read-only history view backed by GET /v1/account/consents. */}
      <Stack.Screen
        name="ConsentHistory"
        options={{ title: t('consent.history.title'), headerShown: false }}
      >
        {({ navigation }) => (
          <ConsentHistoryScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onBack={() => navigation.goBack()}
          />
        )}
      </Stack.Screen>

      {/* ── Calendar Sync ─────────────────────────────────────────────────────────
       *
       * Three routes for Approach A device-calendar sync feature:
       *
       *   CalendarSyncSettings  (CS-4): Hub screen — toggle, status, privacy row, disable.
       *     Entry: Settings > "ซิงก์ปฏิทินในเครื่อง" row.
       *     SD-9: params = undefined (no health data in route params).
       *
       *   CalendarSyncConsent   (CS-1): Explainer + consent sheet (modal).
       *     Can also be shown as an internal Modal from CalendarSyncSettingsScreen.
       *     SD-9: params = undefined.
       *
       *   CalendarSyncPrivacyLevel (CS-5): Privacy-level picker (generic vs descriptive).
       *     Entry: CalendarSyncSettings > "ระดับความเป็นส่วนตัว" row.
       *     SD-9: params = undefined.
       *
       * Security: ZERO health data in any of these route params (SD-9).
       * Native-only: expo-calendar writes require a dev/EAS build (not Expo Go).
       * All logic tests run against a mock gateway (src/deviceCalendar/__tests__/).
       */}

      {/* CS-4 — Calendar Sync Settings hub
       *
       * BLOCKER 1 fix: pass real state + handlers from deviceCalendarSingleton.
       *   featureEnabled / privacyLevel / consentGranted / osPermissionGranted
       *     come from calSyncState (refreshed via refreshCalSyncState after each op).
       *   onGrantConsent → grantConsent() + update consent + enableFeature() + backfill
       *   onToggleOn     → enableFeature() + backfill (consent already granted)
       *   onDisableFeature → disableAndWithdraw(action, version)
       *
       * The inline consent sheet (CalendarSyncConsentSheet rendered inside the screen)
       * uses these same handlers, so the explainer-before-prompt order is respected:
       *   [1] Mother taps toggle → sheet appears (the explainer)
       *   [2] Mother taps Grant → handleCalGrantConsent() → grantConsent() (no OS prompt)
       *   [3] → enableFeature() → requestPermission() (OS prompt fires HERE)
       *
       * SD-9: params = undefined (no health data in route params).
       *
       * headerShown: false — CalendarSyncSettingsScreen renders its OWN back
       * button (full-bleed custom screen, same convention as
       * AutoDecrementSettingsScreen / FeedingLogScreen). Bug fix (owner report
       * 2026-07): this route previously omitted headerShown: false, so the
       * native-stack header ALSO rendered a back button — two back
       * affordances on one screen.
       */}
      <Stack.Screen
        name="CalendarSyncSettings"
        options={{ title: 'ซิงก์ปฏิทินในเครื่อง', headerShown: false }}
      >
        {({ navigation }) => (
          <CalendarSyncSettingsScreen
            onNavigateToPrivacyLevel={() => navigation.navigate('CalendarSyncPrivacyLevel')}
            onBack={() => navigation.goBack()}
            featureEnabled={calSyncState.featureEnabled}
            privacyLevel={calSyncState.privacyLevel}
            consentGranted={calSyncState.consentGranted}
            osPermissionGranted={calSyncState.osPermissionGranted}
            onGrantConsent={handleCalGrantConsent}
            onToggleOn={handleCalToggleOn}
            onDisableFeature={handleCalDisableFeature}
          />
        )}
      </Stack.Screen>

      {/* CS-1 — Calendar Sync Consent sheet (standalone route; also shown inline as Modal)
       *
       * BLOCKER 1 fix: onGrant was a pure no-op; now wired to the real consent flow.
       * Standalone route used when the consent sheet is pushed directly (not inline).
       * SD-9: params = undefined.
       */}
      <Stack.Screen
        name="CalendarSyncConsent"
        options={{ headerShown: false, presentation: 'transparentModal' }}
      >
        {({ navigation }) => (
          <CalendarSyncConsentSheet
            visible
            onGrant={async () => {
              await handleCalGrantConsent();
              navigation.goBack();
            }}
            onDecline={() => { navigation.goBack(); }}
          />
        )}
      </Stack.Screen>

      {/* CS-5 — Calendar Sync Privacy Level picker
       *
       * BLOCKER 1 fix: was hardcoded currentLevel="generic" with no-op onLevelSelected.
       * Now passes the real current privacy level from calSyncState and wires
       * onLevelSelected → changePrivacyLevel() → full re-mask sweep (AC-5.2).
       * SD-9: params = undefined.
       */}
      {/* headerShown: false — CalendarSyncPrivacyLevelScreen renders its OWN back
       * button AND its own H1. This route previously omitted the flag, so the
       * native-stack header stacked a 2nd back control + duplicated the title
       * (same duplicate-back-button class fixed on CalendarSyncSettings/
       * ManageConsents; recurred here — full-app UX review 2026-07). */}
      <Stack.Screen
        name="CalendarSyncPrivacyLevel"
        options={{ title: 'ระดับความเป็นส่วนตัว', headerShown: false }}
      >
        {({ navigation }) => (
          <CalendarSyncPrivacyLevelScreen
            currentLevel={calSyncState.privacyLevel}
            onLevelSelected={async (level) => {
              await handleCalPrivacyLevelSelected(level);
              navigation.goBack();
            }}
            onBack={() => navigation.goBack()}
          />
        )}
      </Stack.Screen>

      {/* Suggestions — full stage-scoped suggestion list.
       * Entry: SuggestionBanner "View all" in HomeTabScreen (v2).
       * Props derived from profileSnapshot (PregnancyProfileContext).
       *
       * FIX2 — three previously missing props:
       *   edd: from the profile snapshot (needed for ANC cadence offerable §1.3 item 1)
       *   upcomingApptInWindow: computed from calendarSyncStore at render time
       *     (§1.3 item 4 — "already has an appointment" suppression guard)
       *   onAncStart: opens AncAppointmentForm with the prefill payload; the prefill
       *     is held in ancPrefillRef (NOT in route params — PDPA SD-9).
       */}
      <Stack.Screen
        name="Suggestions"
        options={{ headerShown: false }}
      >
        {({ navigation }) => {
          // upcomingApptInWindow: computed from calendarSyncStore at render time
          // so it reflects any appointments created since the last render.
          const upcomingApptInWindow = hasUpcomingAncApptInWindow(
            kickProps.edd || null,
            kickProps.gestationalWeek,
            calendarSyncStore.getActiveChecklistItems(),
          );

          return (
            <SuggestionFlowScreen
              lifecycle={kickProps.lifecycle}
              stage={
                kickProps.lifecycle === 'pregnant'
                  ? (kickProps.gestationalWeek >= 28
                      ? 'T3'
                      : kickProps.gestationalWeek >= 14
                        ? 'T2'
                        : 'T1')
                  : null
              }
              gestationalWeek={kickProps.gestationalWeek}
              edd={kickProps.edd || null}
              upcomingApptInWindow={upcomingApptInWindow}
              generalHealthConsented={kickProps.generalHealthConsented}
              onBack={() => navigation.goBack()}
              onKickCount={() => navigation.navigate('KickCountHome')}
              onSupplies={() => navigation.navigate('MainTabs', { screen: 'Supplies' })}
              onCalendar={() => navigation.navigate('MainTabs', { screen: 'Calendar' })}
              onAncStart={(prefill) => {
                // PDPA SD-9: store prefill in ref (not route params) then navigate.
                // The ref is set synchronously before navigate() so AncAppointmentForm
                // always reads a fresh, non-null prefill on mount.
                ancPrefillRef.current = prefill;
                navigation.navigate('AncAppointmentForm');
              }}
            />
          );
        }}
      </Stack.Screen>

      {/* AncAppointmentForm — AppointmentFormScreen pre-filled from ANC suggestion.
       *
       * Entry: onAncStart callback in SuggestionFlowScreen.
       * Prefill is provided via ancPrefillRef (PDPA SD-9 — no health data in params).
       * The form opens in CREATE mode (isEdit=false, no existingItem).
       * INV-A4: nothing is written until the mother taps Save.
       * Cancel/back: 0 ChecklistItem / 0 Reminder enqueued.
       */}
      <Stack.Screen
        name="AncAppointmentForm"
        options={{ title: t('appointment.navTitleNew'), headerBackTitle: t('general.back') }}
      >
        {({ navigation }) => (
          <AppointmentFormScreen
            prefill={ancPrefillRef.current ?? undefined}
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            lifecycle={snapshot?.lifecycle}
            onSave={() => navigation.goBack()}
            onCancel={() => navigation.goBack()}
          />
        )}
      </Stack.Screen>

      {/* AutoDecrementSettings — Screen 1: configure activity→supply-item mappings.
       * Entry: SuppliesTab "ตั้งค่าตัดสต็อกอัตโนมัติ ›" button.
       * SD-9: no health data in route params (params = undefined).
       *
       * Bug #2 fix: onNavigateConsent + onNavigateItemPicker were previously
       * omitted here, which silently made the missing-consent advisory CTA and
       * the "Link an item" affordance permanent no-ops — no mapping could ever
       * be created, leaving the auto-decrement engine inert.
       */}
      <Stack.Screen
        name="AutoDecrementSettings"
        options={{ headerShown: false }}
      >
        {({ navigation: nav }) => (
          <AutoDecrementSettingsScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onBack={() => nav.goBack()}
            onNavigateSubUnitSetup={(supplyItemId) =>
              // SD-9: only the supply item ID goes in route params — no health data
              nav.navigate('SubUnitSetup', { supplyItemId })
            }
            onNavigateItemPicker={(activityType) =>
              // SD-9: activityType is a closed 3-value enum, not health data
              nav.navigate('SupplyItemPicker', { activityType })
            }
            onNavigateConsent={() => nav.navigate('ManageConsents')}
            // Bug fix: refresh the mapping list on focus (return from
            // SupplyItemPickerScreen after linking) — see screen for root cause.
            navigation={nav}
          />
        )}
      </Stack.Screen>

      {/* SubUnitSetup — Screen 2: configure usesPerContainer for a supply item.
       * Entry: AutoDecrementSettings D-4 advisory deep-link.
       * SD-9: supplyItemId param is a UUID only — screen fetches item locally.
       */}
      <Stack.Screen
        name="SubUnitSetup"
        options={{ headerShown: false }}
      >
        {({ route, navigation: nav }) => (
          <SubUnitSetupScreen
            supplyItemId={route.params.supplyItemId}
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onBack={() => nav.goBack()}
          />
        )}
      </Stack.Screen>

      {/* SupplyItemPicker — "Link an item" destination (Bug #2 fix).
       * Entry: AutoDecrementSettings "+ เชื่อมต่อของใช้" affordance per activity section.
       * SD-9: activityType is a closed enum, not health data. No supply data in params.
       */}
      <Stack.Screen
        name="SupplyItemPicker"
        options={{ headerShown: false }}
      >
        {({ route, navigation: nav }) => (
          <SupplyItemPickerScreen
            activityType={route.params.activityType}
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onBack={() => nav.goBack()}
            onPicked={() => nav.goBack()}
          />
        )}
      </Stack.Screen>

      {/* FeedingLog — Screen 3: feeding-log surface.
       * Entry: Supplies tab "บันทึกการให้นม ›" button (onFeedingLog prop).
       * formula kind triggers T-F auto-stock-decrement. No route params (SD-9).
       * INV-ASD-8: usesRemainingInOpenContainer never in params or session record.
       * FW-1: formula copy = verbatim item name + integers + neutral verbs only.
       */}
      <Stack.Screen
        name="FeedingLog"
        options={{ headerShown: false }}
      >
        {({ navigation: nav }) => (
          <FeedingLogScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
            onBack={() => nav.goBack()}
            onNavigateConsent={() => nav.navigate('ManageConsents')}
          />
        )}
      </Stack.Screen>

      {/* Capture — Quick Capture / Self-log form.
       * Stack-pushed over tabs from CalendarTabScreen day-detail or Medication tab.
       */}
      <Stack.Screen
        name="Capture"
        options={{ headerShown: false }}
      >
        {() => (
          <CaptureScreen
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
          />
        )}
      </Stack.Screen>

      {/* DoctorReport — root-stack screen hosting DoctorPdfScreen (v2 §8A).
       *
       * Entry: HomeTab "รายงานสำหรับแพทย์ ›" entry row (onDoctorReport callback).
       * Replaces the former Report tab (OQ-NAV-4).
       * onBack = navigation.goBack() (native back to Home tab).
       *
       * §report-edd-guard: we only render DoctorPdfScreen when the snapshot exists
       * AND the EDD is a real date (not the '2999-12-31' sentinel that would be
       * injected via kickProps fallback when snapshot === null). If the snapshot is
       * null or the EDD is the sentinel, show a loading placeholder rather than
       * passing a bogus date to the PDF assembler.
       *
       * In practice, this guard is rarely triggered: HomeTabScreen's onDoctorReport
       * callback is only callable from the rendered DoctorReportRow, which is only
       * shown after loadProfile completes with a real profile. But defensive guard
       * here covers deep-link and dev edge cases.
       */}
      <Stack.Screen
        name="DoctorReport"
        options={DOCTOR_REPORT_ROUTE_OPTIONS}
      >
        {({ navigation: stackNav }) => {
          // §report-edd-guard
          const edd = snapshot?.edd ?? null;
          const isSentinel = edd === '2999-12-31';
          const isReady = snapshot !== null && edd !== null && !isSentinel;

          if (!isReady) {
            // Snapshot not yet populated or sentinel EDD — show placeholder.
            return (
              <View style={doctorReportGuardStyles.container}>
                <Text style={doctorReportGuardStyles.text}>
                  {t('home.loading')}
                </Text>
              </View>
            );
          }

          return (
            <DoctorPdfScreen
              tokenStorage={tokenStorage}
              apiBaseUrl={apiBaseUrl}
              profile={{
                edd: snapshot.edd,
                gestationalWeek: snapshot.gestationalWeek,
                lifecycle: snapshot.lifecycle,
              }}
              onBack={() => stackNav.goBack()}
            />
          );
        }}
      </Stack.Screen>

      {/* ── Kick Count — stack-pushed over tabs ────────────────────────────────
       *
       * Props derived from PregnancyProfileContext (kickProps).
       * Security: no health data in route params (K-8 PDPA SD-9).
       */}

      {/* SC-K0: KickCount entry.
       * GAP-2 (B3): lifecycle is passed as snapshot?.lifecycle (raw from context,
       * undefined when null) NOT kickProps.lifecycle (which defaults 'pregnant' when null).
       * KickCountHomeScreen accepts Lifecycle | undefined — undefined → loading/neutral
       * state, never the 'pregnant' default that would mask a real loss on cold-start.
       *
       * headerShown: false — KickCountHomeScreen renders its OWN top bar +
       * BackButton (back-button-standard.md; bug fix — this screen was
       * DEFERRED in the earlier sweep and still relied on the native header's
       * headerBackTitle, same bug class as VaccineHistory/ProfileInfoEdit).
       */}
      <Stack.Screen
        name="KickCountHome"
        options={{ title: t('kick.navTitle'), headerShown: false }}
      >
        {({ navigation }) => (
          <KickCountHomeScreen
            gestationalWeek={kickProps.gestationalWeek}
            lifecycle={snapshot?.lifecycle}
            generalHealthConsented={kickProps.generalHealthConsented}
            onRequestConsent={() => navigation.navigate('Consent')}
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
          />
        )}
      </Stack.Screen>

      {/* SC-K1: Active counting screen.
       * headerShown: false — KickCountCountingScreen renders its OWN top bar +
       * BackButton, wired to the SAME handleCancelPress as the existing
       * bottom-bar "ยกเลิก" control (preserves the SC-K1-LG leave-guard safety
       * gate — see the screen's own in-component note for the ambiguity
       * flagged to design/product: back-vs-cancel are the same action here).
       */}
      <Stack.Screen
        name="KickCountCounting"
        options={{ title: t('kick.navTitle'), headerShown: false }}
      >
        {() => (
          <KickCountCountingScreen
            edd={kickProps.edd}
            todayCivil={kickProps.todayCivil}
            generalHealthConsented={kickProps.generalHealthConsented}
            tokenStorage={tokenStorage}
            apiBaseUrl={apiBaseUrl}
          />
        )}
      </Stack.Screen>

      {/* SC-K3: Post-finalize summary.
       * headerShown: false — KickCountSummaryScreen renders its OWN top bar +
       * BackButton (back-button-standard.md).
       */}
      <Stack.Screen
        name="KickCountSummary"
        component={KickCountSummaryScreen}
        options={{ title: t('kick.navTitle'), headerShown: false }}
      />

      {/* SC-K4: History list.
       * Entry: from KickCountHome (pregnant) or KickCountSummary (all lifecycles).
       * Note: postpartum direct-entry link in HomeTabScreen was removed per UX change.
       *
       * headerShown: false — KickCountHistoryScreen renders its OWN top bar +
       * BackButton (back-button-standard.md).
       */}
      <Stack.Screen
        name="KickCountHistory"
        options={{ title: t('kick.historyNavTitle'), headerShown: false }}
      >
        {({ navigation }) => (
          <KickCountHistoryScreen
            gestationalWeek={kickProps.gestationalWeek}
            lifecycle={kickProps.lifecycle}
            generalHealthConsented={kickProps.generalHealthConsented}
            onRequestConsent={() => navigation.navigate('Consent')}
          />
        )}
      </Stack.Screen>

      {/* SC-K5: Session detail.
       * headerShown: false — KickCountDetailScreen renders its OWN top bar +
       * BackButton (back-button-standard.md).
       */}
      <Stack.Screen
        name="KickCountDetail"
        component={KickCountDetailScreen}
        options={{ title: t('kick.detailNavTitle'), headerShown: false }}
      />

      {/* ── Contraction (ท้องแข็ง) logging — TASK #135 (#123 Phase 3b) ──────────
       *
       * Props derived from PregnancyProfileContext (kickProps — reused; same
       * snapshot shape needed: edd, todayCivil, gestationalWeek, lifecycle,
       * generalHealthConsented). Security: no health data in route params
       * (SD-9) — only UUIDs (eventId) travel via params.
       */}

      {/* S1 / SC-C1: Timer screen. */}
      <Stack.Screen
        name="ContractionTimer"
        options={{ title: t('contraction.navTitle'), headerShown: false }}
      >
        {() => (
          <ContractionTimerScreen
            edd={kickProps.edd}
            todayCivil={kickProps.todayCivil}
            generalHealthConsented={kickProps.generalHealthConsented}
          />
        )}
      </Stack.Screen>

      {/* S2 / SC-C-Manual: Manual back-entry. */}
      <Stack.Screen
        name="ContractionManualEntry"
        options={{ title: t('contraction.manualNavTitle'), headerShown: false }}
      >
        {() => (
          <ContractionManualEntryScreen generalHealthConsented={kickProps.generalHealthConsented} />
        )}
      </Stack.Screen>

      {/* S3 / SC-C4: History list. */}
      <Stack.Screen
        name="ContractionHistory"
        options={{ title: t('contraction.historyNavTitle'), headerBackTitle: t('general.back') }}
      >
        {() => (
          <ContractionHistoryScreen
            gestationalWeek={kickProps.gestationalWeek}
            lifecycle={kickProps.lifecycle}
          />
        )}
      </Stack.Screen>

      {/* S3a / SC-C5: Event detail (read-only, immutable). */}
      <Stack.Screen
        name="ContractionDetail"
        component={ContractionDetailScreen}
        options={{ title: t('contraction.detailNavTitle'), headerBackTitle: t('general.back') }}
      />

      {/* S4 / SC-C3: Post-save confirmation. */}
      <Stack.Screen
        name="ContractionConfirmation"
        component={ContractionConfirmationScreen}
        options={{ title: t('contraction.navTitle'), headerBackTitle: t('general.back') }}
      />
    </Stack.Navigator>
  );
}

// ─── §report-edd-guard loading placeholder styles ─────────────────────────────

function makeDoctorReportGuardStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.color.surface.base,
  },
  text: {
    fontFamily: 'Sarabun-Regular',
    fontSize: 16,
    color: t.color.text.primary,
  },
});
}

// ─── Public export ────────────────────────────────────────────────────────────

export function RootNavigator({ tokenStorage, apiBaseUrl }: RootNavigatorProps): React.JSX.Element {
  return (
    <PregnancyProfileProvider>
      <StackNavigator tokenStorage={tokenStorage} apiBaseUrl={apiBaseUrl} />
    </PregnancyProfileProvider>
  );
}
