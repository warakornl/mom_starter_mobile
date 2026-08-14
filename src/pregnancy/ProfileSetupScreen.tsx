/**
 * ProfileSetupScreen — "มาเริ่มจากกำหนดคลอดของคุณ"
 *
 * Implements pregnancy-profile-ui.md §2 (Setup) + §6 (States) + §8 (A11y).
 * All strings sourced from useT() / catalog (src/i18n/messages.ts).
 * Dates formatted via formatCivilDate (locale-aware, no "วันที่" prefix).
 *
 * Two input methods (segmented control):
 *   1. วันกำหนดคลอด / Due date (eddBasis = due_date)   ← default
 *   2. อายุครรภ์ตอนนี้ / Current week (eddBasis = current_week, stepper 1–42)
 *
 * LMP helper link is present as a quiet affordance (§2.4) — a minimal modal
 * that derives an estimated EDD (LMP + 280d) and fills the date field.
 *
 * States: empty · editing · saving · error (§6)
 * Offline: not blocking (profile queues and syncs later).
 *
 * Navigation: `onSetupComplete` → Home.
 *
 * ห้องแม่ Phase 2 B1 reskin (mother-room-phase2-rollout.md §4.1 ProfileSetupScreen).
 * All tokens from theme.* — NO inline hex outside tokens.ts.
 *
 * Loss-state gate: when lifecycle === 'ended' the forward-looking
 * confirmation preview card (week count / stage name) is suppressed. The
 * form itself remains so the user can still update dates.
 *
 * Security: NEVER log the accessToken.  The EDD civil date is minimized
 * (logged nowhere; not a sensitive field by itself but we keep it out of logs
 * as a general hygiene rule).
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  ActivityIndicator,
  Modal,
  Platform,
} from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import type { TokenStorage } from '../auth/tokenStorage';
import { runSave } from './profileEditRuntimeWiring';
import { localCivilToday, computeGestationalAge } from './gestationalAge';
import type { Stage } from './gestationalAge';
import type { PregnancyProfile, Lifecycle } from './types';
import { useT } from '../i18n/LanguageContext';
import { formatCivilDate, type MessageKey } from '../i18n/messages';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { StageT1Icon, StageT2Icon, StageT3Icon } from '../icons';
import { toCivilDate, parseCivilDate } from '../calendar/dateTimePickerFormat';
import { convertBuddhistEraYearIfNeeded } from './buddhistDateGuard';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface ProfileSetupScreenProps {
  /** Shared secure token storage — used to read accessToken. */
  tokenStorage: TokenStorage;
  /** API base URL from src/config.ts. */
  apiBaseUrl: string;
  /** Navigate to Home after successful profile save. */
  onSetupComplete: (profile: PregnancyProfile) => void;
  /** Optional existing profile (for Edit mode — pre-fills fields). */
  existingProfile?: PregnancyProfile;
  /**
   * AC-13 (BLOCKING, SD-5): Called on BOTH no-token AND server-returned 401 from PUT.
   * The caller (ProfileEditScreen, wired by RootNavigator) must run the full
   * performLogout teardown (clearTokens + ALL health stores) THEN navigate to Welcome.
   * Never leaving the user on the edit screen with health stores populated prevents
   * cross-account PHI leak (SD-5).
   * Optional — when absent (create flow) the legacy errorLogin message is shown instead
   * so existing create-flow behaviour is unchanged.
   */
  onSessionExpired?: () => void;
  /**
   * AC-10 (R-3): Called when PUT returns 409 with the current authoritative profile.
   * The edit host reloads the form to the latest server state and shows the conflict
   * message. When absent (create flow), falls back to showing profile.errorConflict.
   */
  onConflict?: (currentProfile: PregnancyProfile) => void;
  /**
   * AC-15: Called whenever the user makes a field change (method toggle, week
   * stepper, date confirm, LMP confirm).  NOT fired on the initial pre-fill
   * from existingProfile — only on genuine user-driven interactions.
   * ProfileEditScreen passes handleDirty here to set isDirtyRef.current = true,
   * enabling the beforeRemove navigation guard.
   * Optional — when absent (create flow) the callback is a no-op.
   */
  onDirty?: () => void;
  /**
   * Loss-state gate (Phase 2 B1):
   * When `lifecycle === 'ended'`, the forward-looking confirmation preview
   * card (trimester stage + gestational week countdown) is suppressed.
   * The EDD form itself remains so the user can still update dates.
   *
   * Wiring sources:
   *   - Edit mode (ProfileEditScreen): pass `profile.lifecycle` from the
   *     freshly-GETted PregnancyProfile (show-form outcome).
   *   - Fresh setup (RootNavigator): omit the prop (undefined) — a brand-new
   *     setup is never a loss; omission correctly yields no suppression.
   *
   * Lifecycle type: 'pregnant' | 'postpartum' | 'ended' (src/pregnancy/types.ts).
   * Only 'ended' suppresses the preview.
   * Undefined / absent → treated as non-loss (no suppression).
   */
  lifecycle?: Lifecycle;
}

// ─── Input method ─────────────────────────────────────────────────────────────

type InputMethod = 'due_date' | 'current_week';

// ─── Stage helpers ────────────────────────────────────────────────────────────

// 🟡 UX fix: swapped emoji-as-icon (🌱🌿🌳) for the existing SVG stage icon set
// (src/icons/StageT1Icon.tsx etc.) — trivial swap, same component already used
// elsewhere (StageBanner). Emoji rendering is platform-inconsistent and not a
// design-system token; the SVG icons take a `color` prop from theme.*.
const STAGE_ICONS: Record<Stage, typeof StageT1Icon> = {
  T1: StageT1Icon,
  T2: StageT2Icon,
  T3: StageT3Icon,
};

/** Type-safe map from Stage → catalog key, avoiding template-string casts. */
const STAGE_KEY_MAP: Record<Stage, MessageKey> = {
  T1: 'stage.T1',
  T2: 'stage.T2',
  T3: 'stage.T3',
};

/** Derive the live stage for the current-week stepper echo. */
function stageFromWeek(week: number): Stage {
  if (week <= 13) return 'T1';
  if (week <= 27) return 'T2';
  return 'T3';
}

// ─── Date helpers ─────────────────────────────────────────────────────────────

/** Add `n` calendar days to a YYYY-MM-DD string. */
function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const base = Date.UTC(y, m - 1, d);
  const result = new Date(base + n * 86_400_000);
  const ry = result.getUTCFullYear();
  const rm = String(result.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(result.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

/** Derive EDD from LMP (LMP + 280 days). */
function eddFromLmp(lmp: string): string {
  return addDays(lmp, 280);
}

/**
 * Native date-picker range bounds (Task #116 — replaces typed date-entry
 * with @react-native-community/datetimepicker, matching the pattern used by
 * AppointmentFormScreen / ReminderFormScreen / MedicationPlanFormSheet).
 *
 * A full-term pregnancy is 280 days (40 weeks) from LMP; the stepper already
 * allows up to 42 completed weeks (294 days) as its upper bound (see
 * `currentWeek` clamp above), so the EDD/LMP pickers mirror that same
 * 42-week span rather than inventing a stricter range:
 *   - Due date (edd):        today .. today + 294 days (~42 weeks out)
 *   - LMP (lmpInputText):    today - 294 days .. today
 */
const EDD_PICKER_MAX_DAYS_OUT = 294; // 42 weeks
const LMP_PICKER_MAX_DAYS_AGO = 294; // 42 weeks

/**
 * BE/CE year-trap guard (Phase 2 B1 UX fix — 🔴).
 *
 * Task #40: the guard implementation now lives in ONE shared place —
 * buddhistDateGuard.ts (used by BuddhistDateField and every pregnancy date
 * screen). Re-exported here (not just imported-and-used) because this
 * screen's own test file (profileSetupScreen.motherRoom.test.tsx) imports
 * `convertBuddhistEraYearIfNeeded` directly from './ProfileSetupScreen'.
 */
export { convertBuddhistEraYearIfNeeded } from './buddhistDateGuard';

// ─── Component ────────────────────────────────────────────────────────────────

export function ProfileSetupScreen({
  tokenStorage,
  apiBaseUrl,
  onSetupComplete,
  existingProfile,
  onSessionExpired,
  onConflict,
  onDirty,
  lifecycle,
}: ProfileSetupScreenProps): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // ── Input method ────────────────────────────────────────────────────────────
  const [inputMethod, setInputMethod] = useState<InputMethod>(
    existingProfile?.eddBasis === 'current_week' ? 'current_week' : 'due_date',
  );

  // ── Due-date path ────────────────────────────────────────────────────────────
  // The raw edd string (YYYY-MM-DD); empty string = not set
  const [edd, setEdd] = useState<string>(existingProfile?.edd ?? '');

  // Task #116: due-date entry is a NATIVE date picker (no keyboard — fixes the
  // UAT bug where the on-screen keyboard covered the typed date field). Follows
  // the AppointmentFormScreen / ReminderFormScreen / MedicationPlanFormSheet
  // pattern: a pressable field opens @react-native-community/datetimepicker
  // (Android inline dialog; iOS spinner in a bottom-sheet Modal with
  // Cancel/Done). The picker still only sets `edd` via setEdd — no new
  // stored-format or downstream-logic change.
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [tempPickerDate, setTempPickerDate] = useState<Date>(() =>
    parseCivilDate(edd || localCivilToday()),
  );

  // ── Current-week path ────────────────────────────────────────────────────────
  // gestationalWeek is number | null (null when postpartum) — check explicitly.
  const initWeek = (existingProfile?.gestationalWeek != null)
    ? Math.max(1, Math.min(42, existingProfile.gestationalWeek))
    : 20;
  const [currentWeek, setCurrentWeek] = useState<number>(initWeek);

  // ── LMP helper modal (kept hand-rolled — it derives+previews an estimated
  // EDD live as the date is picked; `lmpInputText` remains the committed
  // YYYY-MM-DD value, now set ONLY by the native picker (Task #116) instead
  // of per-keystroke typing — same state, same downstream eddFromLmp()
  // derivation, same BE/CE guard call site) ─────────────────────────────────
  const [showLmpModal, setShowLmpModal] = useState(false);
  const [lmpInputText, setLmpInputText] = useState('');
  const [lmpModalError, setLmpModalError] = useState<string | null>(null);
  const [showLmpDatePicker, setShowLmpDatePicker] = useState(false);
  const [tempLmpPickerDate, setTempLmpPickerDate] = useState<Date>(() =>
    parseCivilDate(localCivilToday()),
  );

  // ── UI state ─────────────────────────────────────────────────────────────────
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // ── Derived live echo for current-week method ─────────────────────────────────
  const liveStage = stageFromWeek(currentWeek);

  // ── Validation ────────────────────────────────────────────────────────────────
  const isValid =
    inputMethod === 'due_date' ? edd.length === 10 : currentWeek >= 1 && currentWeek <= 42;

  // ─── Handlers ────────────────────────────────────────────────────────────────

  function handleMethodChange(method: InputMethod): void {
    setInputMethod(method);
    setErrorMsg(null);
    // AC-15: user toggled the input method — mark form dirty.
    // NOT fired on initial pre-fill (useState initialiser, not a handler call).
    onDirty?.();
  }

  function handleStepperDecrement(): void {
    setCurrentWeek((w) => Math.max(1, w - 1));
    // AC-15: user pressed stepper — mark form dirty.
    onDirty?.();
  }

  function handleStepperIncrement(): void {
    setCurrentWeek((w) => Math.min(42, w + 1));
    // AC-15: user pressed stepper — mark form dirty.
    onDirty?.();
  }

  // ── Due-date native picker handlers (Task #116) ────────────────────────────
  // Mirrors AppointmentFormScreen's openDatePicker/handleDateChangeAndroid/
  // handleDateChangeIOS/confirmDateIOS shape. A native picker can only ever
  // produce a real calendar Date, so the BE/CE year-trap (which guarded
  // free-typed text) no longer applies to this field — it stays intact for
  // the shared BuddhistDateField consumers that still take typed input
  // (BirthEventScreen) via the single buddhistDateGuard.ts implementation.
  function openDatePicker(): void {
    setTempPickerDate(parseCivilDate(edd || localCivilToday()));
    setShowDatePicker(true);
  }

  function handleDateChangeAndroid(_event: DateTimePickerEvent, selectedDate?: Date): void {
    setShowDatePicker(false);
    if (selectedDate) {
      setEdd(toCivilDate(selectedDate));
      setErrorMsg(null);
      // AC-15: user confirmed a date — mark form dirty.
      onDirty?.();
    }
  }

  function handleDateChangeIOS(_event: DateTimePickerEvent, selectedDate?: Date): void {
    if (selectedDate) setTempPickerDate(selectedDate);
  }

  function confirmDateIOS(): void {
    setEdd(toCivilDate(tempPickerDate));
    setErrorMsg(null);
    setShowDatePicker(false);
    // AC-15: user confirmed a date — mark form dirty.
    onDirty?.();
  }

  // ── LMP native picker handlers (Task #116) ─────────────────────────────────
  // Same shape as the due-date picker above. eddFromLmp() derivation + the
  // BE/CE guard call are preserved (a defensive no-op for a native-picker
  // value, kept for parity with the shared guard's single implementation)
  // and still run at the moment the LMP date is committed.
  function openLmpDatePicker(): void {
    setTempLmpPickerDate(parseCivilDate(lmpInputText || localCivilToday()));
    setLmpModalError(null);
    setShowLmpDatePicker(true);
  }

  function commitLmpDate(civilDate: string): void {
    const { corrected } = convertBuddhistEraYearIfNeeded(civilDate);
    setLmpInputText(corrected);
    const derivedEdd = eddFromLmp(corrected);
    setEdd(derivedEdd);
    setInputMethod('due_date');
    setShowLmpModal(false);
    setErrorMsg(null);
    setLmpModalError(null);
    // AC-15: user derived EDD from LMP — mark form dirty.
    onDirty?.();
  }

  function handleLmpDateChangeAndroid(_event: DateTimePickerEvent, selectedDate?: Date): void {
    setShowLmpDatePicker(false);
    if (selectedDate) commitLmpDate(toCivilDate(selectedDate));
  }

  function handleLmpDateChangeIOS(_event: DateTimePickerEvent, selectedDate?: Date): void {
    if (selectedDate) setTempLmpPickerDate(selectedDate);
  }

  function confirmLmpDateIOS(): void {
    setShowLmpDatePicker(false);
    commitLmpDate(toCivilDate(tempLmpPickerDate));
  }

  async function handleSave(): Promise<void> {
    if (!isValid || saving) return;
    setErrorMsg(null);

    const body =
      inputMethod === 'due_date'
        ? { edd }
        : { currentWeek };

    const ifMatch =
      existingProfile?.version !== undefined
        ? String(existingProfile.version)
        : undefined;

    await runSave({
      tokenStorage,
      apiBaseUrl,
      body,
      ifMatch,
      // AC-13 (BLOCKING, SD-5): session-expiry actions.
      // Edit flow (onSessionExpired provided):
      //   onNoTokenAction + onServerAuthAction both call onSessionExpired()
      //   → full performLogout teardown + navigate to Welcome.
      // Create flow (no onSessionExpired):
      //   legacy behaviour — show re-login / generic error string.
      onNoTokenAction: onSessionExpired
        ? onSessionExpired
        : () => setErrorMsg(t('profile.errorLogin')),
      onServerAuthAction: onSessionExpired
        ? onSessionExpired
        : () => setErrorMsg(t('profile.errorGeneric')),
      onSuccess: (profile) => onSetupComplete(profile),
      onConflict: (conflictProfile) => {
        if (onConflict && conflictProfile) {
          // AC-10 (R-3): edit flow — reload form to latest server state.
          onConflict(conflictProfile);
        } else {
          // Create flow or body-less 409: show the conflict message.
          setErrorMsg(t('profile.errorConflict'));
        }
      },
      onValidationError: () => setErrorMsg(t('profile.errorDateInvalid')),
      onConsentRequired: () => setErrorMsg(t('profile.errorConsentRequired')),
      onPreconditionFailed: () => setErrorMsg(t('profile.errorPreconditionFailed')),
      onGenericError: () => setErrorMsg(t('profile.errorGeneric')),
      onOfflineError: () => setErrorMsg(t('profile.errorOffline')),
      setSaving,
    });
  }

  // ─── Live confirmation preview (client-side derived, no network) ──────────
  function renderConfirmationPreview(): React.JSX.Element | null {
    if (!isValid) return null;
    // Loss-state gate: suppress forward-looking pregnancy preview when lifecycle
    // is 'ended' (pregnancy ended without a birth event — the loss state).
    // The form itself (EDD entry) remains available.
    if (lifecycle === 'ended') return null;

    const today = localCivilToday();
    let previewEdd: string;

    if (inputMethod === 'due_date') {
      previewEdd = edd;
    } else {
      previewEdd = addDays(today, 280 - currentWeek * 7);
    }

    if (!previewEdd) return null;

    let ga;
    try {
      ga = computeGestationalAge(previewEdd, today);
    } catch {
      return null;
    }

    const stageName = t(STAGE_KEY_MAP[ga.currentStage]);
    const StageGlyphIcon = STAGE_ICONS[ga.currentStage];
    const weekDisplay = t('profile.weekDisplay', { n: ga.displayedWeek });
    const weekStr = ga.suppressDayDisplay
      ? weekDisplay
      : ga.gestationalDay > 0
        ? t('home.weekDisplayDays', { n: ga.displayedWeek, d: ga.gestationalDay })
        : weekDisplay;
    const formattedEdd = formatCivilDate(previewEdd, locale);

    return (
      <View testID="profile-preview-card" style={styles.previewCard} accessibilityRole="text">
        <View
          style={styles.previewGlyph}
          accessibilityElementsHidden={true}
        >
          <StageGlyphIcon color={theme.color.accent.botanical} size={36} />
        </View>
        <Text
          style={styles.previewStage}
          accessibilityLabel={`${stageName} ${weekStr}`}
        >
          {stageName} · {weekStr}
        </Text>
        {ga.deliveryWindowActive && (
          <View
            style={styles.deliveryChip}
            accessibilityRole="text"
            accessibilityLabel={t('profile.deliveryWindow')}
          >
            <Text style={styles.deliveryChipText}>{t('profile.deliveryWindow')}</Text>
          </View>
        )}
        {previewEdd && (
          <Text style={styles.previewEdd}>
            {t('profile.eddPreviewPrefix', { date: formattedEdd })}
          </Text>
        )}
      </View>
    );
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Headline */}
        <Text style={styles.headline}>{t('profile.headline')}</Text>
        <Text style={styles.subline}>{t('profile.subline')}</Text>

        {/* Segmented control — method selection (§2.1) */}
        <Text style={styles.sectionLabel}>{t('profile.methodPrompt')}</Text>
        <View
          style={styles.segmentRow}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('profile.methodGroupA11y')}
        >
          <TouchableOpacity
            style={[
              styles.segmentBtn,
              inputMethod === 'due_date' && styles.segmentBtnSelected,
            ]}
            onPress={() => handleMethodChange('due_date')}
            accessibilityRole="radio"
            accessibilityState={{ selected: inputMethod === 'due_date' }}
            accessibilityLabel={t('profile.methodDueDate')}
          >
            {inputMethod === 'due_date' && (
              <Text style={styles.segmentCheckMark} accessibilityElementsHidden={true}>
                {'✓ '}
              </Text>
            )}
            <Text
              style={[
                styles.segmentLabel,
                inputMethod === 'due_date' && styles.segmentLabelSelected,
              ]}
            >
              {t('profile.methodDueDate')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="profile-mode-week"
            style={[
              styles.segmentBtn,
              inputMethod === 'current_week' && styles.segmentBtnSelected,
            ]}
            onPress={() => handleMethodChange('current_week')}
            accessibilityRole="radio"
            accessibilityState={{ selected: inputMethod === 'current_week' }}
            accessibilityLabel={t('profile.methodCurrentWeek')}
          >
            {inputMethod === 'current_week' && (
              <Text style={styles.segmentCheckMark} accessibilityElementsHidden={true}>
                {'✓ '}
              </Text>
            )}
            <Text
              style={[
                styles.segmentLabel,
                inputMethod === 'current_week' && styles.segmentLabelSelected,
              ]}
            >
              {t('profile.methodCurrentWeek')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* ── Due-date input (§2.2) ─────────────────────────────────────────── */}
        {inputMethod === 'due_date' && (
          <View>
            <Text style={styles.fieldLabel}>{t('profile.fieldDueDate')}</Text>
            {/* Task #116: native date picker (no keyboard) replaces the typed
                YYYY-MM-DD field — a pressable row that opens
                @react-native-community/datetimepicker, same pattern as
                AppointmentFormScreen's date field. */}
            <TouchableOpacity
              testID="profile-date-field"
              style={styles.dateField}
              onPress={openDatePicker}
              accessibilityRole="button"
              accessibilityLabel={
                edd
                  ? `${t('profile.fieldDueDate')}, ${formatCivilDate(edd, locale)}`
                  : `${t('profile.fieldDueDate')}, ${t('profile.datePlaceholder')}`
              }
            >
              <Text style={[styles.dateFieldText, !edd && styles.dateFieldPlaceholder]}>
                {edd ? formatCivilDate(edd, locale) : t('profile.datePlaceholder')}
              </Text>
              <Text style={styles.dateFieldChevron} accessibilityElementsHidden={true}>
                {' ›'}
              </Text>
            </TouchableOpacity>

            {/* LMP quiet helper (§2.4) */}
            <TouchableOpacity
              style={styles.quietLink}
              onPress={() => {
                setLmpModalError(null);
                setShowLmpModal(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('profile.lmpLink')}
            >
              <Text style={styles.quietLinkText}>{t('profile.lmpLink')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ── Current-week stepper (§2.3) ───────────────────────────────────── */}
        {inputMethod === 'current_week' && (
          <View>
            <Text style={styles.fieldLabel}>{t('profile.fieldCurrentWeek')}</Text>
            <View
              testID="profile-week-stepper"
              style={styles.stepperRow}
              accessibilityLabel={`${t('profile.fieldCurrentWeek')}, ${t('profile.weekDisplay', { n: currentWeek })}`}
              accessibilityRole="adjustable"
              accessibilityValue={{ min: 1, max: 42, now: currentWeek }}
            >
              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={handleStepperDecrement}
                disabled={currentWeek <= 1}
                accessibilityRole="button"
                accessibilityLabel={t('profile.stepperDecrease')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text
                  style={[
                    styles.stepperBtnText,
                    currentWeek <= 1 && styles.stepperBtnDisabled,
                  ]}
                >
                  {'‹'}
                </Text>
              </TouchableOpacity>

              <Text
                style={styles.stepperValue}
                accessibilityElementsHidden={true}
              >
                {t('profile.weekDisplay', { n: currentWeek })}
              </Text>

              <TouchableOpacity
                style={styles.stepperBtn}
                onPress={handleStepperIncrement}
                disabled={currentWeek >= 42}
                accessibilityRole="button"
                accessibilityLabel={t('profile.stepperIncrease')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text
                  style={[
                    styles.stepperBtnText,
                    currentWeek >= 42 && styles.stepperBtnDisabled,
                  ]}
                >
                  {'›'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Live stage echo (updates as she steps — §2.3) */}
            <View
              style={styles.stageEcho}
              accessibilityLiveRegion="polite"
              accessibilityLabel={t(STAGE_KEY_MAP[liveStage])}
            >
              <View style={styles.stageEchoGlyph} accessibilityElementsHidden={true}>
                {(() => {
                  const LiveStageIcon = STAGE_ICONS[liveStage];
                  return <LiveStageIcon color={theme.color.accent.botanical} size={20} />;
                })()}
              </View>
              <Text style={styles.stageEchoText}>
                {t('profile.stageEchoPrefix', { stage: t(STAGE_KEY_MAP[liveStage]) })}
              </Text>
            </View>
          </View>
        )}

        {/* Confirmation preview (client-derived, instant, no network) */}
        {renderConfirmationPreview()}

        {/* Error message */}
        {errorMsg !== null && (
          <Text style={styles.errorText} accessibilityRole="alert">
            {errorMsg}
          </Text>
        )}

        {/* Continue / Save button (§6.1 disabled state) */}
        <TouchableOpacity
          testID="profile-save"
          style={[styles.primaryBtn, !isValid && styles.primaryBtnDisabled]}
          onPress={handleSave}
          disabled={!isValid || saving}
          accessibilityRole="button"
          accessibilityLabel={existingProfile ? t('profile.save') : t('profile.next')}
          accessibilityState={{ disabled: !isValid || saving }}
          accessibilityHint={!isValid ? t('profile.emptyHint') : undefined}
        >
          {saving ? (
            <ActivityIndicator color={theme.button.primary.text} size="small" />
          ) : (
            <Text style={styles.primaryBtnText}>
              {existingProfile ? t('profile.save') : t('profile.next')}
            </Text>
          )}
        </TouchableOpacity>

        {/* Visible empty-state hint (§6.1 — not SR-only) */}
        {!isValid && (
          <Text style={styles.emptyHint} accessibilityRole="text">
            {t('profile.emptyHint')}
          </Text>
        )}

        <Text style={styles.footnote}>{t('profile.footnote')}</Text>
      </ScrollView>


      {/* ── LMP helper modal (§2.4) ──────────────────────────────────────────── */}
      <Modal
        visible={showLmpModal}
        animationType="slide"
        transparent
        onRequestClose={() => {
          setLmpModalError(null);
          setShowLmpModal(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{t('profile.lmpModalTitle')}</Text>
            <Text style={styles.modalHint}>{t('profile.lmpModalHint')}</Text>
            {/* Task #116: native date picker (no keyboard) replaces the typed
                YYYY-MM-DD field here too — same pressable-row pattern as the
                due-date field above. */}
            <TouchableOpacity
              testID="profile-lmp-date-field"
              style={styles.dateField}
              onPress={openLmpDatePicker}
              accessibilityRole="button"
              accessibilityLabel={
                lmpInputText
                  ? `${t('profile.lmpModalTitle')}, ${formatCivilDate(lmpInputText, locale)}`
                  : `${t('profile.lmpModalTitle')}, ${t('profile.datePlaceholder')}`
              }
            >
              <Text style={[styles.dateFieldText, !lmpInputText && styles.dateFieldPlaceholder]}>
                {lmpInputText ? formatCivilDate(lmpInputText, locale) : t('profile.datePlaceholder')}
              </Text>
              <Text style={styles.dateFieldChevron} accessibilityElementsHidden={true}>
                {' ›'}
              </Text>
            </TouchableOpacity>
            {lmpModalError !== null && (
              <Text style={styles.modalErrorText} accessibilityRole="alert">
                {lmpModalError}
              </Text>
            )}
            {lmpInputText.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(lmpInputText) && (
              <Text style={styles.lmpEstimate} accessibilityRole="text">
                {t('profile.lmpEstimatePrefix', {
                  date: formatCivilDate(eddFromLmp(lmpInputText), locale),
                })}
                {'\n'}
                {t('profile.lmpEstimateSuffix')}
              </Text>
            )}
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalBtnSecondary}
                onPress={() => {
                  setLmpModalError(null);
                  setShowLmpModal(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={t('profile.dateModalCancel')}
              >
                <Text style={styles.modalBtnSecondaryText}>{t('profile.dateModalCancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalBtnPrimary}
                onPress={() => commitLmpDate(lmpInputText)}
                disabled={lmpInputText.length !== 10}
                accessibilityRole="button"
                accessibilityLabel={t('profile.lmpModalConfirm')}
                accessibilityState={{ disabled: lmpInputText.length !== 10 }}
              >
                <Text style={styles.modalBtnPrimaryText}>{t('profile.lmpModalConfirm')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Due-date native picker — Android: dialog rendered directly;
          iOS: bottom-sheet Modal with Cancel/Done (Task #116) ──────────────── */}
      {Platform.OS === 'android' && showDatePicker && (
        <DateTimePicker
          testID="profile-date-picker"
          mode="date"
          display="default"
          value={parseCivilDate(edd || localCivilToday())}
          minimumDate={parseCivilDate(localCivilToday())}
          maximumDate={parseCivilDate(addDays(localCivilToday(), EDD_PICKER_MAX_DAYS_OUT))}
          onChange={handleDateChangeAndroid}
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal
          visible={showDatePicker}
          transparent
          animationType="slide"
          onRequestClose={() => setShowDatePicker(false)}
        >
          <View style={styles.pickerOverlay}>
            <View style={styles.pickerCard}>
              <View style={styles.pickerBtnRow}>
                <TouchableOpacity
                  style={styles.pickerCancelBtn}
                  onPress={() => setShowDatePicker(false)}
                  accessibilityRole="button"
                  accessibilityLabel={t('general.cancel')}
                >
                  <Text style={styles.pickerCancelText}>{t('general.cancel')}</Text>
                </TouchableOpacity>
                <Text style={styles.pickerTitle}>{t('picker.selectDate')}</Text>
                <TouchableOpacity
                  testID="profile-date-picker-done"
                  style={styles.pickerDoneBtn}
                  onPress={confirmDateIOS}
                  accessibilityRole="button"
                  accessibilityLabel={t('general.done')}
                >
                  <Text style={styles.pickerDoneText}>{t('general.done')}</Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                testID="profile-date-picker"
                mode="date"
                display="spinner"
                value={tempPickerDate}
                minimumDate={parseCivilDate(localCivilToday())}
                maximumDate={parseCivilDate(addDays(localCivilToday(), EDD_PICKER_MAX_DAYS_OUT))}
                onChange={handleDateChangeIOS}
                style={styles.iosPicker}
              />
            </View>
          </View>
        </Modal>
      )}

      {/* ── LMP native picker — same Android/iOS split (Task #116) ────────────── */}
      {Platform.OS === 'android' && showLmpDatePicker && (
        <DateTimePicker
          testID="profile-lmp-date-picker"
          mode="date"
          display="default"
          value={parseCivilDate(lmpInputText || localCivilToday())}
          minimumDate={parseCivilDate(addDays(localCivilToday(), -LMP_PICKER_MAX_DAYS_AGO))}
          maximumDate={parseCivilDate(localCivilToday())}
          onChange={handleLmpDateChangeAndroid}
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal
          visible={showLmpDatePicker}
          transparent
          animationType="slide"
          onRequestClose={() => setShowLmpDatePicker(false)}
        >
          <View style={styles.pickerOverlay}>
            <View style={styles.pickerCard}>
              <View style={styles.pickerBtnRow}>
                <TouchableOpacity
                  style={styles.pickerCancelBtn}
                  onPress={() => setShowLmpDatePicker(false)}
                  accessibilityRole="button"
                  accessibilityLabel={t('general.cancel')}
                >
                  <Text style={styles.pickerCancelText}>{t('general.cancel')}</Text>
                </TouchableOpacity>
                <Text style={styles.pickerTitle}>{t('picker.selectDate')}</Text>
                <TouchableOpacity
                  testID="profile-lmp-date-picker-done"
                  style={styles.pickerDoneBtn}
                  onPress={confirmLmpDateIOS}
                  accessibilityRole="button"
                  accessibilityLabel={t('general.done')}
                >
                  <Text style={styles.pickerDoneText}>{t('general.done')}</Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                testID="profile-lmp-date-picker"
                mode="date"
                display="spinner"
                value={tempLmpPickerDate}
                minimumDate={parseCivilDate(addDays(localCivilToday(), -LMP_PICKER_MAX_DAYS_AGO))}
                maximumDate={parseCivilDate(localCivilToday())}
                onChange={handleLmpDateChangeIOS}
                style={styles.iosPicker}
              />
            </View>
          </View>
        </Modal>
      )}
    </SafeAreaView>
  );
}

// ─── Styles — ALL values from theme.* tokens; NO inline hex ──────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,              // #FBF6F1
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: t.spacing[6],                              // 24dp
    gap: t.spacing[4],                                  // 16dp
  },

  // Headline
  headline: {
    fontFamily: t.type.heading1.fontFamily,             // Sarabun-SemiBold
    fontSize: t.type.heading1.size,                     // 24sp
    lineHeight: t.type.heading1.lineHeight,             // 39
    color: t.color.text.heading,                        // #4A2230
    marginBottom: t.spacing[1],                         // 4dp
    letterSpacing: 0,
  },
  subline: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    marginBottom: t.spacing[2],                         // 8dp
    letterSpacing: 0,
  },

  // Segmented control
  sectionLabel: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    marginBottom: t.spacing[2],                         // 8dp
    letterSpacing: 0,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: t.spacing[2],                                  // 8dp
    marginBottom: t.spacing[4],                         // 16dp
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    borderRadius: t.radius.pill,                        // 999
    borderWidth: 1.5,
    borderColor: t.color.surface.divider,               // #E8DDD5 (NOT #EBE1D9)
    backgroundColor: t.color.surface.base,              // #FBF6F1 ivory-100 (NOT white)
    paddingHorizontal: t.spacing[3],                    // 12dp
  },
  segmentBtnSelected: {
    backgroundColor: t.color.surface.wash.roselle,      // roselle-200 (NOT #A8505A)
    borderColor: t.color.surface.wash.roselle,          // roselle-200
  },
  segmentCheckMark: {
    fontFamily: t.type.label.fontFamily,                // Sarabun-SemiBold
    fontSize: t.type.label.size,                        // 15sp
    color: t.color.text.heading,                        // #4A2230 roselle-900 (NOT white — no contrast issue)
    letterSpacing: 0,
  },
  segmentLabel: {
    fontFamily: t.type.label.fontFamily,                // Sarabun-SemiBold
    fontSize: t.type.label.size,                        // 15sp
    lineHeight: t.type.label.lineHeight,                // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #3A2A30)
    textAlign: 'center',
    letterSpacing: 0,
  },
  segmentLabelSelected: {
    color: t.color.text.heading,                        // #4A2230 roselle-900 (9.50:1 on roselle-200 AAA ✓)
  },

  // Field label
  fieldLabel: {
    fontFamily: t.type.label.fontFamily,                // Sarabun-SemiBold
    fontSize: t.type.label.size,                        // 15sp
    lineHeight: t.type.label.lineHeight,                // 25
    color: t.color.text.heading,                        // #4A2230
    marginBottom: t.spacing[2],                         // 8dp
    letterSpacing: 0,
  },

  // Date field (§2.2)
  dateField: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: t.input.height,                          // 52dp
    backgroundColor: t.input.bg,                        // #F5EDE6 ivory-200 (NOT white)
    borderRadius: t.radius.md,                          // 12dp
    borderWidth: 1,
    borderColor: t.input.border.default,                // #E8DDD5 (NOT #EBE1D9)
    paddingHorizontal: t.spacing[4],                    // 16dp
  },
  dateFieldText: {
    flex: 1,
    fontFamily: t.type.bodyLarge.fontFamily,            // Sarabun-Regular (NOT IBMPlexMono)
    fontSize: t.type.bodyLarge.size,                    // 17sp
    lineHeight: t.type.bodyLarge.lineHeight,            // 28
    color: t.input.text,                                // #4A2230 roselle-900
    letterSpacing: 0,
  },
  dateFieldPlaceholder: {
    color: t.input.placeholder,                         // #7A3A52 (NOT banned #94818A)
  },
  dateFieldChevron: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: 20,
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
  },

  // LMP quiet link (§2.4)
  quietLink: {
    minHeight: 48,
    justifyContent: 'center',
    marginTop: t.spacing[2],                            // 8dp
  },
  quietLinkText: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT old rose/700 #8E3A44)
    letterSpacing: 0,
  },

  // Week stepper (§2.3)
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: t.color.surface.subtle,            // #F5EDE6 ivory-200 (NOT white)
    borderRadius: t.radius.md,                          // 12dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,               // #E8DDD5 (NOT #EBE1D9)
    minHeight: t.input.height,                          // 52dp
    paddingHorizontal: t.spacing[2],                    // 8dp
  },
  stepperBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnText: {
    fontFamily: t.type.label.fontFamily,                // Sarabun-SemiBold (NOT IBMPlexMono)
    fontSize: 24,
    color: t.color.accent.interactive,                  // #9A5F0A amber-700 (NOT #A8505A)
    letterSpacing: 0,
  },
  stepperBtnDisabled: {
    color: t.color.surface.divider,                     // #E8DDD5 (NOT banned #DDA0A6)
  },
  stepperValue: {
    fontFamily: t.type.bodyLarge.fontFamily,            // Sarabun-Regular (NOT IBMPlexMono)
    fontSize: t.type.bodyLarge.size,                    // 17sp
    lineHeight: t.type.bodyLarge.lineHeight,            // 28
    color: t.color.text.heading,                        // #4A2230 (NOT #3A2A30)
    textAlign: 'center',
    letterSpacing: 0,
  },

  // Stage echo (live, updates on step)
  stageEcho: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing[2],                                  // 8dp
    marginTop: t.spacing[3],                            // 12dp
    paddingHorizontal: t.spacing[1],                    // 4dp
  },
  stageEchoGlyph: {
    // 20×20 SVG stage icon (was emoji Text at fontSize 20)
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageEchoText: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    letterSpacing: 0,
  },

  // Confirmation preview (§2.5 mini — full confirmation is on navigate)
  previewCard: {
    backgroundColor: t.color.surface.subtle,            // #F5EDE6 ivory-200 (NOT white)
    borderRadius: t.radius.lg,                          // 20dp (token, was raw 20)
    borderWidth: 1,
    borderColor: t.color.surface.divider,               // #E8DDD5 (NOT #EBE1D9)
    padding: t.spacing[5],                              // 20dp (token, was raw 20)
    alignItems: 'center',
    gap: t.spacing[2],                                  // 8dp
    marginVertical: t.spacing[2],                       // 8dp
  },
  previewGlyph: {
    // 36×36 SVG stage icon (was emoji Text at fontSize 36 / lineHeight 48)
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewStage: {
    fontFamily: t.type.heading2.fontFamily,             // Sarabun-SemiBold (NOT IBMPlex)
    fontSize: t.type.heading2.size,                     // 20sp
    lineHeight: t.type.heading2.lineHeight,             // 33
    color: t.color.text.heading,                        // #4A2230 (NOT #3A2A30)
    textAlign: 'center',
    letterSpacing: 0,
  },
  previewEdd: {
    fontFamily: t.type.caption.fontFamily,              // Sarabun-Regular (NOT IBMPlexMono)
    fontSize: t.type.caption.size,                      // 13sp
    lineHeight: t.type.caption.lineHeight,              // 21
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    textAlign: 'center',
    letterSpacing: 0,
  },
  deliveryChip: {
    backgroundColor: t.color.surface.wash.roselle,      // roselle-200 wash (NOT #F4D9DC raw)
    borderRadius: t.radius.pill,                        // 999
    paddingHorizontal: t.spacing[3],                    // 12dp
    paddingVertical: t.spacing[1],                      // 4dp
  },
  deliveryChipText: {
    fontFamily: t.type.caption.fontFamily,              // Sarabun-Regular (NOT IBMPlex)
    fontSize: t.type.caption.size,                      // 13sp
    lineHeight: t.type.caption.lineHeight,              // 21
    color: t.color.text.heading,                        // #4A2230 (NOT old rose/700 #8E3A44)
    letterSpacing: 0,
  },

  // Error
  errorText: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT old rose/700 #8E3A44)
    textAlign: 'center',
    letterSpacing: 0,
  },

  // Primary button — amber-700
  primaryBtn: {
    height: t.button.primary.height,                    // 52dp
    backgroundColor: t.button.primary.bg,               // #9A5F0A amber-700 (NOT #A8505A)
    borderRadius: t.button.primary.radius,              // 14dp
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: t.spacing[2],                            // 8dp
  },
  primaryBtnDisabled: {
    backgroundColor: t.scrim.amber,                     // amber-700 45% disabled (token, NOT inline rgba)
  },
  primaryBtnText: {
    fontFamily: t.type.label.fontFamily,                // Sarabun-SemiBold
    fontSize: t.type.label.size,                        // 15sp
    lineHeight: t.type.label.lineHeight,                // 25
    color: t.button.primary.text,                       // #FBF6F1
    letterSpacing: 0,
  },

  // Empty-state visible hint (§6.1)
  emptyHint: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    textAlign: 'center',
    letterSpacing: 0,
  },

  // Footnote
  footnote: {
    fontFamily: t.type.caption.fontFamily,              // Sarabun-Regular
    fontSize: t.type.caption.size,                      // 13sp
    lineHeight: t.type.caption.lineHeight,              // 21
    color: t.color.text.primary,                        // #7A3A52 (NOT banned #94818A)
    textAlign: 'center',
    marginTop: t.spacing[1],                            // 4dp
    letterSpacing: 0,
  },

  // Modal (LMP helper + date picker) — surface.subtle bg, radius.lg top corners
  modalOverlay: {
    flex: 1,
    backgroundColor: t.scrim.color,                     // roselle-900 tinted scrim (token, was raw rgba(58,42,48,0.5))
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: t.color.surface.subtle,            // #F5EDE6 ivory-200 (NOT white)
    borderTopLeftRadius: t.radius.lg,                   // 20dp
    borderTopRightRadius: t.radius.lg,                  // 20dp
    padding: t.spacing[6],                              // 24dp
    gap: t.spacing[4],                                  // 16dp
  },
  modalTitle: {
    fontFamily: t.type.heading2.fontFamily,             // Sarabun-SemiBold
    fontSize: t.type.heading2.size,                     // 20sp
    lineHeight: t.type.heading2.lineHeight,             // 33
    color: t.color.text.heading,                        // #4A2230 (NOT #3A2A30)
    letterSpacing: 0,
  },
  modalHint: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    letterSpacing: 0,
  },
  // Inline (calm, non-Alert) date-format error text inside date/LMP modals — §B1 fix
  modalErrorText: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25 (≥1.6× — Thai rule)
    color: t.input.errorText,                           // #7A3A52 — form validation text token
    letterSpacing: 0,
  },
  lmpEstimate: {
    fontFamily: t.type.body.fontFamily,                 // Sarabun-Regular
    fontSize: t.type.body.size,                         // 15sp
    lineHeight: t.type.body.lineHeight,                 // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    backgroundColor: t.color.surface.base,              // #FBF6F1 ivory-100
    borderRadius: t.radius.sm,                          // 6dp
    padding: t.spacing[3],                              // 12dp
    letterSpacing: 0,
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: t.spacing[3],                                  // 12dp
    marginTop: t.spacing[1],                            // 4dp
  },
  modalBtnSecondary: {
    flex: 1,
    height: t.button.primary.height,                    // 52dp
    borderWidth: 1,
    borderColor: t.color.surface.divider,               // #E8DDD5 (NOT #EBE1D9)
    borderRadius: t.radius.pill,                        // 999
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnSecondaryText: {
    fontFamily: t.type.label.fontFamily,                // Sarabun-SemiBold
    fontSize: t.type.label.size,                        // 15sp
    lineHeight: t.type.label.lineHeight,                // 25
    color: t.color.text.primary,                        // #7A3A52 (NOT #5F4A52)
    letterSpacing: 0,
  },
  modalBtnPrimary: {
    flex: 1,
    height: t.button.primary.height,                    // 52dp
    backgroundColor: t.button.primary.bg,               // #9A5F0A amber-700 (NOT #A8505A)
    borderRadius: t.radius.pill,                        // 999
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnPrimaryText: {
    fontFamily: t.type.label.fontFamily,                // Sarabun-SemiBold
    fontSize: t.type.label.size,                        // 15sp
    lineHeight: t.type.label.lineHeight,                // 25
    color: t.button.primary.text,                       // #FBF6F1
    letterSpacing: 0,
  },

  // ── Native date-picker bottom sheet (iOS) — Task #116 ──────────────────────
  // Same shape/tokens as AppointmentFormScreen's picker sheet.
  pickerOverlay: {
    flex: 1,
    backgroundColor: t.scrim.color,
    justifyContent: 'flex-end',
  },
  pickerCard: {
    backgroundColor: t.color.surface.base,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    paddingBottom: t.spacing[8],                        // 32dp
  },
  pickerBtnRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: t.spacing[5],                    // 20dp
    paddingVertical: t.spacing[3] + 2,                  // 14dp
    borderBottomWidth: 1,
    borderBottomColor: t.color.surface.divider,
  },
  pickerCancelBtn: { minHeight: 44, justifyContent: 'center' },
  pickerCancelText: {
    fontFamily: t.type.bodyLarge.fontFamily,
    fontSize: t.type.bodyLarge.size,
    color: t.color.text.primary,
  },
  pickerTitle: {
    fontFamily: t.type.bodyLarge.fontFamily,
    fontSize: t.type.bodyLarge.size,
    color: t.color.text.heading,
    fontWeight: '600',
    textAlign: 'center',
  },
  pickerDoneBtn: { minHeight: 44, justifyContent: 'center' },
  pickerDoneText: {
    fontFamily: t.type.bodyLarge.fontFamily,
    fontSize: t.type.bodyLarge.size,
    color: t.color.accent.interactive,
    fontWeight: '600',
  },
  iosPicker: { alignSelf: 'center' },
});
}
