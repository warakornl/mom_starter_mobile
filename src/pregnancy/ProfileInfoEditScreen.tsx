/**
 * ProfileInfoEditScreen — edit mother first/last name + optional baby name.
 *
 * Lifecycle-agnostic: works for BOTH pregnant AND postpartum profiles.
 * Unlike ProfileEditScreen, which is pregnant-only (AC-2 gate on EDD editing).
 *
 * Entry: ProfileHubScreen > "แก้ไขชื่อ / ข้อมูลส่วนตัว" row.
 *   On mount: GETs a fresh full profile (name cipher fields absent from snapshot).
 *
 * Name fields spec:
 *   - motherFirstName, motherLastName, babyName — all optional (api-contract.md L681)
 *   - Wire format: Base64 ciphertext (MVP no-op: base64(utf8(name)))
 *   - Client trims + enforces ≤100 chars before encoding (api-contract mandate)
 *   - Empty field → sends null in PUT body (clears the server column to NULL)
 *   - PUT always carries edd from the loaded profile (no-op-PUT pin — api-contract L576)
 *
 * Security / PDPA:
 *   - SD-5 (BLOCKING): GET 401 and PUT 401 → call onSessionExpired (performLogout).
 *   - SD-9: NO name data in route params. Profile fetched fresh on mount.
 *   - PDPA identity PII: NEVER log decoded name values.
 *   - PDPA minimization (OQ-N-SEC2): full name visible ONLY inside this screen.
 *     ProfileHub summary shows first name only (ProfileSnapshot.motherFirstNameDecoded).
 *
 * Async orchestration lives in profileInfoEditRuntimeWiring.ts (runInfoEntryGet /
 * runInfoSave) so it can be tested without mounting this component. This component
 * is a thin shell: it owns React state, validation UI, and render only.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { TokenStorage } from '../auth/tokenStorage';
import { useT } from '../i18n/LanguageContext';
import { KeyboardAwareFormScreen } from '../keyboard/KeyboardAwareFormScreen';
import { BackButton } from '../components/BackButton';
import {
  runInfoEntryGet,
  runInfoSave,
} from './profileInfoEditRuntimeWiring';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import type { InfoScreenState } from './profileInfoEditRuntimeWiring';
import {
  validateNameInput,
} from './profileInfoEditLogic';
import type { NameFormState } from './profileInfoEditLogic';
import { buildBeforeRemoveHandler } from './profileEditBeforeRemoveHandler';
import type { BeforeRemoveEvent } from './profileEditBeforeRemoveHandler';

// ─── Navigation interface (mirrors ProfileEditScreen's AC-15 guard) ───────────

/**
 * Minimal navigation prop for the unsaved-changes guard (mobile-reviewer fix,
 * cluster 6 review — mirrors ProfileEditScreen's AC-15 beforeRemove pattern).
 * OPTIONAL: when omitted the guard is simply not registered (backward-compat
 * with any existing call sites) — see report: RootNavigator's ProfileInfoEdit
 * Stack.Screen render-prop currently does not pass `navigation` through; it
 * needs one line added (`navigation={navigation}`) to activate this guard in
 * production.
 */
export interface InfoEditNavigationProp {
  addListener(
    event: 'beforeRemove',
    callback: (e: BeforeRemoveEvent) => void,
  ): () => void;
  dispatch(action: Readonly<{ type: string }>): void;
}

// ─── Props ─────────────────────────────────────────────────────────────────────

export interface ProfileInfoEditScreenProps {
  /** Shared secure token storage (provides accessToken + refreshToken). */
  tokenStorage: TokenStorage;
  /** API base URL (e.g. from src/config.ts). */
  apiBaseUrl: string;
  /**
   * Called after a successful PUT 200/201. Caller should navigate.goBack().
   * Passes the updated profile for optional snapshot refresh.
   */
  onSaveComplete: (profile: import('./types').PregnancyProfile) => void;
  /**
   * SD-5 (BLOCKING): Called on GET 401 or PUT 401 (no token or server-expired).
   * Caller MUST run the full performLogout teardown (clearTokens + ALL health stores)
   * then navigate.reset to Welcome. Reuse the exact runner from RootNavigator.
   */
  onSessionExpired: () => void;
  /**
   * OPTIONAL (mobile-reviewer fix, cluster 6 review): when provided, registers
   * the same unsaved-changes beforeRemove guard as ProfileEditScreen (AC-15) —
   * navigating away with an unsaved name edit shows a discard-confirm Alert.
   * Omit to preserve today's behavior (silent discard on back).
   */
  navigation?: InfoEditNavigationProp;
  /**
   * Back-button standard (docs/frontend-spec/back-button-standard.md): wired
   * from RootNavigator as `onBack={() => navigation.goBack()}`. This screen
   * renders its OWN top bar + BackButton in every render state, and the
   * matching Stack.Screen sets headerShown:false — bug fix for the
   * previously-broken back affordance (bucket D in the spec's audit).
   */
  onBack: () => void;
}

// ─── Component ─────────────────────────────────────────────────────────────────

export function ProfileInfoEditScreen({
  tokenStorage,
  apiBaseUrl,
  onSaveComplete,
  onSessionExpired,
  navigation,
  onBack,
}: ProfileInfoEditScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // ── Unsaved-changes guard (mobile-reviewer fix, cluster 6 review) ───────────
  // Mirrors ProfileEditScreen's AC-15 dirty-tracking: set true on any
  // user-driven field edit, cleared on successful save / session-expiry /
  // fresh entry GET. Only actually intercepts navigation when `navigation`
  // is provided by the caller (optional prop — see report).
  const isDirtyRef = useRef(false);

  // Return-key chaining (keyboard-handling-ui.md §3): first name "next" →
  // last name "next" → baby name "done" (dismiss only, no auto-submit).
  const lastNameInputRef = useRef<TextInput>(null);
  const babyNameInputRef = useRef<TextInput>(null);

  // ── State ──────────────────────────────────────────────────────────────────
  const [screenState, setScreenState] = useState<InfoScreenState>({ mode: 'loading' });
  const [formState, setFormState] = useState<NameFormState>({
    motherFirstName: '',
    motherLastName: '',
    babyName: '',
  });

  // Validation errors per field (null = no error)
  const [errors, setErrors] = useState<{
    motherFirstName: string | null;
    motherLastName: string | null;
    babyName: string | null;
  }>({
    motherFirstName: null,
    motherLastName: null,
    babyName: null,
  });

  // Inline error shown below save button (conflict, generic)
  const [saveError, setSaveError] = useState<string | null>(null);

  // DEF-001 fix: carry a pending conflict message across the doEntryGet re-fetch.
  // Owned here; shared (by reference) with runInfoEntryGet and runInfoSave.
  // See profileInfoEditRuntimeWiring.ts for the full DEF-001 explanation.
  const pendingErrorRef = useRef<string | null>(null);

  // ── Entry GET ──────────────────────────────────────────────────────────────
  const doEntryGet = useCallback(async () => {
    isDirtyRef.current = false; // fresh load — form matches server, not dirty
    await runInfoEntryGet({
      tokenStorage,
      apiBaseUrl,
      pendingErrorRef,
      loadErrorMessage: t('profile.editLoadError'),
      onSessionExpired: () => {
        // Clear dirty BEFORE onSessionExpired so the logout navigation reset
        // is not trapped by the beforeRemove guard (mirrors ProfileEditScreen).
        isDirtyRef.current = false;
        onSessionExpired();
      },
      setScreenState,
      setFormState,
      setSaveError,
    });
  }, [tokenStorage, apiBaseUrl, onSessionExpired, t]);

  useEffect(() => {
    void doEntryGet();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Unsaved-changes guard registration (mobile-reviewer fix) ────────────────
  // Only registers when the caller provides `navigation` (optional prop).
  useEffect(() => {
    if (!navigation) return;
    const unsubscribe = navigation.addListener(
      'beforeRemove',
      buildBeforeRemoveHandler(
        isDirtyRef,
        Alert.alert,
        (action) => navigation.dispatch(action),
        t as (key: string) => string,
      ),
    );
    return unsubscribe;
  }, [navigation, t]);

  // ── Validate fields ────────────────────────────────────────────────────────
  // UI-level validation: updates per-field error state and returns overall validity.
  // Stays in the component (uses setErrors + t, not in wiring scope).
  function validateAllFields(): boolean {
    const firstErr = validateNameInput(formState.motherFirstName);
    const lastErr = validateNameInput(formState.motherLastName);
    const babyErr = validateNameInput(formState.babyName);

    setErrors({
      motherFirstName: firstErr ? t(firstErr as Parameters<typeof t>[0]) : null,
      motherLastName: lastErr ? t(lastErr as Parameters<typeof t>[0]) : null,
      babyName: babyErr ? t(babyErr as Parameters<typeof t>[0]) : null,
    });

    return firstErr === null && lastErr === null && babyErr === null;
  }

  // ── Save ───────────────────────────────────────────────────────────────────
  const handleSave = useCallback(async () => {
    if (screenState.mode !== 'show-form') return;
    if (!validateAllFields()) return;

    await runInfoSave({
      tokenStorage,
      apiBaseUrl,
      screenState,
      formState,
      pendingErrorRef,
      conflictMessage: t('profileInfo.error.conflict'),
      genericErrorMessage: t('profileInfo.error.generic'),
      onSessionExpired: () => {
        isDirtyRef.current = false;
        onSessionExpired();
      },
      onSaveComplete: (profile) => {
        // Save succeeded — clear dirty BEFORE onSaveComplete so the caller's
        // subsequent goBack() is not intercepted by the beforeRemove guard.
        isDirtyRef.current = false;
        onSaveComplete(profile);
      },
      setScreenState,
      setSaveError,
      runEntryGet: doEntryGet,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenState, formState, tokenStorage, apiBaseUrl, onSessionExpired, onSaveComplete, t, doEntryGet]);

  // ── Render helpers ─────────────────────────────────────────────────────────

  function renderField(
    label: string,
    value: string,
    placeholder: string,
    onChangeText: (text: string) => void,
    error: string | null,
    testID?: string,
    inputRef?: React.RefObject<TextInput | null>,
    returnKeyType: 'next' | 'done' = 'next',
    onSubmitEditing?: () => void,
  ): React.JSX.Element {
    return (
      <View style={styles.fieldContainer}>
        <Text style={styles.fieldLabel}>
          {label}
          {'  '}
          <Text style={styles.optionalTag}>{t('profileInfo.field.optional')}</Text>
        </Text>
        <TextInput
          ref={inputRef}
          style={[styles.input, error ? styles.inputError : null]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.input.placeholder}
          maxLength={105} // slight buffer; strict 100-char validated before PUT
          autoCorrect={false}
          testID={testID}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          blurOnSubmit={returnKeyType === 'done'}
        />
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </View>
    );
  }

  // ── Render: loading ────────────────────────────────────────────────────────
  if (screenState.mode === 'loading') {
    return (
      <SafeAreaView style={styles.container} testID="profile-info-edit-loading">
        <View style={styles.navBar}>
          <BackButton onPress={onBack} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('profileInfo.navTitle')}
          </Text>
        </View>
        <ActivityIndicator size="large" color={theme.color.accent.interactive} style={styles.loadingSpinner} />
        <Text style={styles.loadingText}>{t('profile.editLoading')}</Text>
      </SafeAreaView>
    );
  }

  // ── Render: not-found ──────────────────────────────────────────────────────
  if (screenState.mode === 'not-found') {
    return (
      <SafeAreaView style={styles.container} testID="profile-info-edit-not-found">
        <View style={styles.navBar}>
          <BackButton onPress={onBack} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('profileInfo.navTitle')}
          </Text>
        </View>
        <Text style={styles.errorMessage}>{t('profile.editNotFound')}</Text>
      </SafeAreaView>
    );
  }

  // ── Render: error ──────────────────────────────────────────────────────────
  if (screenState.mode === 'error') {
    return (
      <SafeAreaView style={styles.container} testID="profile-info-edit-error">
        <View style={styles.navBar}>
          <BackButton onPress={onBack} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('profileInfo.navTitle')}
          </Text>
        </View>
        <Text style={styles.errorMessage}>{screenState.message}</Text>
        {/* mobile-reviewer 🟡 fix (cluster 6 review): was ~41dp with no
         * accessibilityRole/Label — below the 48dp floor and invisible to
         * screen readers as an actionable control. */}
        <TouchableOpacity
          style={styles.retryBtn}
          onPress={() => void doEntryGet()}
          testID="profile-info-edit-retry-btn"
          accessibilityRole="button"
          accessibilityLabel={t('profile.editLoadRetry')}
        >
          <Text style={styles.retryBtnText}>{t('profile.editLoadRetry')}</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // ── Render: form (show-form + saving) ──────────────────────────────────────
  const isSaving = screenState.mode === 'saving';

  return (
    <SafeAreaView
      style={styles.container}
      testID="profile-info-edit-screen"
    >
      <View style={styles.navBar}>
        <BackButton onPress={onBack} />
        <Text style={styles.navTitle} role="heading" aria-level={1}>
          {t('profileInfo.navTitle')}
        </Text>
      </View>
      <KeyboardAwareFormScreen
        contentContainerStyle={styles.scrollContent}
        stickyFooter={
          <TouchableOpacity
            style={[styles.saveBtn, isSaving && styles.saveBtnDisabled]}
            onPress={() => void handleSave()}
            disabled={isSaving}
            testID="profile-info-edit-save-btn"
          >
            {isSaving ? (
              <ActivityIndicator size="small" color={theme.color.text.onDark} />
            ) : (
              <Text style={styles.saveBtnText}>{t('profileInfo.save')}</Text>
            )}
          </TouchableOpacity>
        }
      >
          {/* Subtitle */}
          <Text style={styles.subtitle}>{t('profileInfo.subtitle')}</Text>

          {/* Mother first name */}
          {renderField(
            t('profileInfo.field.motherFirstName'),
            formState.motherFirstName,
            t('profileInfo.placeholder.motherFirstName'),
            (text) => {
              isDirtyRef.current = true; // mobile-reviewer fix: unsaved-changes guard
              setFormState((prev) => ({ ...prev, motherFirstName: text }));
              setErrors((prev) => ({ ...prev, motherFirstName: null }));
            },
            errors.motherFirstName,
            'profile-info-edit-first-name-input',
            undefined,
            'next',
            () => lastNameInputRef.current?.focus(),
          )}

          {/* Mother last name */}
          {renderField(
            t('profileInfo.field.motherLastName'),
            formState.motherLastName,
            t('profileInfo.placeholder.motherLastName'),
            (text) => {
              isDirtyRef.current = true; // mobile-reviewer fix: unsaved-changes guard
              setFormState((prev) => ({ ...prev, motherLastName: text }));
              setErrors((prev) => ({ ...prev, motherLastName: null }));
            },
            errors.motherLastName,
            'profile-info-edit-last-name-input',
            lastNameInputRef,
            'next',
            () => babyNameInputRef.current?.focus(),
          )}

          {/* Baby name */}
          {renderField(
            t('profileInfo.field.babyName'),
            formState.babyName,
            t('profileInfo.placeholder.babyName'),
            (text) => {
              isDirtyRef.current = true; // mobile-reviewer fix: unsaved-changes guard
              setFormState((prev) => ({ ...prev, babyName: text }));
              setErrors((prev) => ({ ...prev, babyName: null }));
            },
            errors.babyName,
            'profile-info-edit-baby-name-input',
            babyNameInputRef,
            'done',
            () => { /* done = dismiss only, no auto-submit (spec §3) */ },
          )}

          {/* Privacy note (PDPA user assurance) */}
          <Text style={styles.privacyNote}>{t('profileInfo.note.optional')}</Text>

          {/* Inline save error */}
          {saveError ? (
            <Text style={styles.saveErrorText} testID="profile-info-edit-save-error">
              {saveError}
            </Text>
          ) : null}
      </KeyboardAwareFormScreen>
    </SafeAreaView>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────
// ห้องแม่ Phase 2 B4: all token references migrated to semantic theme.* namespace.

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: t.spacing[4],
    paddingVertical: t.spacing[3],
    backgroundColor: t.color.surface.base,
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
  },
  navTitle: {
    flex: 1,
    color: t.color.text.heading,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
  },
  scrollContent: {
    padding: 20,
    flexGrow: 1,
  },
  loadingSpinner: {
    marginTop: 60,
    marginBottom: 16,
  },
  loadingText: {
    textAlign: 'center',
    color: t.color.text.primary,
    fontSize: t.type.caption.size,
  },
  errorMessage: {
    margin: 20,
    textAlign: 'center',
    color: t.color.text.primary,
    fontSize: t.type.caption.size,
  },
  // mobile-reviewer fix (cluster 6 review): was paddingVertical:10 (~41dp
  // total) → explicit minHeight ≥48dp tap target.
  retryBtn: {
    marginHorizontal: 20,
    minHeight: 48,
    paddingHorizontal: 20,
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.sm,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    color: t.color.text.onDark,
    fontSize: t.type.caption.size,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    marginBottom: 24,
    lineHeight: t.type.caption.lineHeight,
  },
  fieldContainer: {
    marginBottom: 20,
  },
  fieldLabel: {
    fontSize: t.type.caption.size,
    fontWeight: '600',
    color: t.color.text.heading,
    marginBottom: 6,
  },
  optionalTag: {
    fontWeight: '400',
    color: t.color.text.primary,
    fontSize: t.type.micro.size,
  },
  // mobile-reviewer fix (cluster 6 review): was paddingVertical:10 (<52dp
  // total, below t.input.height) and missing fontFamily. Now uses
  // t.input.height as an explicit minHeight and Sarabun-Regular fontFamily.
  input: {
    borderWidth: 1,
    borderColor: t.input.border.default,
    borderRadius: t.radius.sm,
    minHeight: t.input.height,
    paddingVertical: 12,
    paddingHorizontal: 12,
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.input.text,
    backgroundColor: t.input.bg,
  },
  inputError: {
    borderColor: t.input.border.error,
  },
  errorText: {
    color: t.input.errorText,
    fontSize: t.type.micro.size,
    marginTop: 4,
  },
  privacyNote: {
    fontSize: t.type.micro.size,
    color: t.color.text.primary,
    marginTop: 8,
    marginBottom: 24,
    lineHeight: t.type.micro.lineHeight,
  },
  saveErrorText: {
    color: t.input.errorText,
    fontSize: t.type.caption.size,
    marginBottom: 12,
    textAlign: 'center',
  },
  saveBtn: {
    backgroundColor: t.button.primary.bg,
    paddingVertical: 14,
    borderRadius: t.button.primary.radius,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: t.button.primary.height,
  },
  saveBtnDisabled: {
    backgroundColor: t.scrim.amber,
  },
  saveBtnText: {
    color: t.color.text.onDark,
    fontSize: t.type.body.size,
    fontWeight: '700',
  },
});
}
