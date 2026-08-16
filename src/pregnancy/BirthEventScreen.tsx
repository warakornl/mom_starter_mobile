/**
 * BirthEventScreen — "ลูกคลอดแล้ว / Baby is here"
 *
 * Implements pregnancy-profile-ui.md §4 (Birth event) + §4.2 (Review screen)
 * + §4.4 (Screen states).
 *
 * All strings sourced from useT() / catalog (src/i18n/messages.ts).
 * Dates formatted via formatCivilDate (locale-aware, no "วันที่" prefix).
 * Delivery-type chip labels are derived from catalog keys.
 *
 * Records the birth by calling POST /v1/pregnancy-profile/birth-event with:
 *   - birthDate  (required, YYYY-MM-DD civil date, ≤ today)
 *   - deliveryType (optional, 4 choices)
 *   - birthNote (optional free text)
 *   - X-Client-Date header (MUST — prevents false 422 in TH UTC+7)
 *   - If-Match: "<version>" header (required; absent → 428)
 *
 * NOTE ON DATE/TIME DISCREPANCY:
 *   pregnancy-profile-ui §4.2.1 specifies a "birth date & time" picker, but
 *   api-contract.md §"Birth-event & postpartum counting" (OQ-11 RESOLVED) pins
 *   `birthDate` as a floating-civil DATE (YYYY-MM-DD, no time component).
 *   This screen implements per the contract: date only, no time-of-day.
 *   Flag to the System Analyst / UX designer to reconcile the spec (data-model
 *   notes time-of-birth belongs to a future BabyProfile, out of scope for MVP).
 *
 * NOTE ON ENCRYPTION:
 *   deliveryType and birthNote are "client-encrypted" fields per data-model §3.1
 *   (ruling 4 — AES-GCM before transmission).  This MVP implementation sends
 *   them as plaintext strings pending the encryption utility from appsec-engineer.
 *   NEVER log these values.
 *
 * Screen states (§4.4):
 *   editing  — form ready for input
 *   saving   — POST in-flight (button spinner)
 *   error    — inline, non-blocking error note with Retry
 *
 * Accessibility: all touch targets ≥ 48dp (height set in StyleSheet),
 * accessible labels on every interactive element, non-color chip selection
 * cue (checkmark + border change).
 *
 * Security: NEVER log accessToken, deliveryType, or birthNote.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  SafeAreaView,
  Alert,
  ActivityIndicator,
  Modal,
  Platform,
} from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import type { TokenStorage } from '../auth/tokenStorage';
import { createPregnancyClient } from './pregnancyApiClient';
import { localCivilToday } from './gestationalAge';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { formatCivilDate, type MessageKey } from '../i18n/messages';
import {
  validateHospitalDates,
  shouldWarnAdmissionFarFromBirth,
  buildHospitalStayFields,
} from './hospitalStayLogic';
import { BuddhistDateField } from './BuddhistDateField';
import { KeyboardAwareFormScreen } from '../keyboard/KeyboardAwareFormScreen';
import { toCivilDate, parseCivilDate } from '../calendar/dateTimePickerFormat';

/**
 * Task #118: add `n` calendar days to a YYYY-MM-DD string (mirrors
 * ProfileSetupScreen's local addDays — UTC arithmetic avoids DST edge cases,
 * output is still a floating-civil date string).
 */
function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const base = Date.UTC(y, m - 1, d);
  const result = new Date(base + n * 86_400_000);
  const ry = result.getUTCFullYear();
  const rm = String(result.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(result.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

/**
 * Task #118: native date-picker range bounds.
 * A birth date is a near-past event: today − 294 days (42 weeks, mirrors
 * ProfileSetupScreen's LMP_PICKER_MAX_DAYS_AGO/EDD_PICKER_MAX_DAYS_OUT span)
 * through today (a birth date cannot be in the future — the field's own
 * future-date soft-warning Alert, handleBirthDatePreCommit, becomes
 * defensively unreachable once the picker hard-bounds maximumDate=today, same
 * as ProfileSetupScreen's #116 precedent). Hospital admission/discharge dates
 * share the same "not in the future" rule (hospitalStayLogic's
 * validateHospitalDates: 'date-in-future') and mirror the exact same span so
 * a very early hospital stay recorded well before the birth date remains
 * selectable.
 */
const BIRTH_DATE_PICKER_MAX_DAYS_AGO = 294; // 42 weeks

// ─── Props ────────────────────────────────────────────────────────────────────

export interface BirthEventScreenProps {
  /** Shared secure token storage — used to read accessToken. */
  tokenStorage: TokenStorage;
  /** API base URL from src/config.ts. */
  apiBaseUrl: string;
  /** The current profile version (for If-Match: "<version>" header). */
  profileVersion: number;
  /** Navigate back / reset to Home after a successful birth-event recording. */
  onBirthRecorded: () => void;
  /** Navigate back without saving. */
  onCancel: () => void;
}

// ─── Delivery type options ────────────────────────────────────────────────────

type DeliveryType = 'vaginal' | 'cesarean' | 'other' | 'prefer_not';

const DELIVERY_TYPES: readonly DeliveryType[] = ['vaginal', 'cesarean', 'other', 'prefer_not'];

/** Type-safe map from DeliveryType → catalog key for chip labels. */
const DELIVERY_LABEL_KEYS: Record<DeliveryType, MessageKey> = {
  vaginal: 'birth.delivery.vaginal',
  cesarean: 'birth.delivery.cesarean',
  other: 'birth.delivery.other',
  prefer_not: 'birth.delivery.prefer_not',
};

// ─── Component ────────────────────────────────────────────────────────────────

export function BirthEventScreen({
  tokenStorage,
  apiBaseUrl,
  profileVersion,
  onBirthRecorded,
  onCancel,
}: BirthEventScreenProps): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // ── Form state ────────────────────────────────────────────────────────────
  const [birthDate, setBirthDate] = useState<string>('');
  const [deliveryType, setDeliveryType] = useState<DeliveryType | null>(null);
  const [birthNote, setBirthNote] = useState<string>('');

  // Hospital-stay fields (both optional — pregnancy-summary-design.md §1.3)
  // NEVER log these values (health-adjacent PII, PDPA ม.26).
  const [admissionDate, setAdmissionDate] = useState<string>('');
  const [dischargeDate, setDischargeDate] = useState<string>('');
  const [hospitalErrorMsg, setHospitalErrorMsg] = useState<string | null>(null);

  // ── Date pickers (Task #118 — native, no keyboard) ────────────────────────
  // Hospital admission picker
  const [showAdmissionPicker, setShowAdmissionPicker] = useState(false);
  const [tempAdmissionPickerDate, setTempAdmissionPickerDate] = useState<Date>(() =>
    parseCivilDate(localCivilToday()),
  );
  // Hospital discharge picker
  const [showDischargePicker, setShowDischargePicker] = useState(false);
  const [tempDischargePickerDate, setTempDischargePickerDate] = useState<Date>(() =>
    parseCivilDate(localCivilToday()),
  );

  // ── UI state ──────────────────────────────────────────────────────────────
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // ── Validation ────────────────────────────────────────────────────────────
  const canSave = birthDate.length === 10 && !saving && hospitalErrorMsg == null;

  // ─── Handlers ────────────────────────────────────────────────────────────

  // Task #40: the BE/CE year-trap guard (mobile-reviewer fix, cluster 6
  // review, พ.ศ. round-trip trap) now lives in ONE shared place —
  // buddhistDateGuard.ts / BuddhistDateField (guardMode="reject" — a typed
  // year > 2100 is REJECTED inline, no silent correction, no Continue-anyway
  // path — see buddhistDateGuard.ts's isBuddhistEraYear, threshold
  // year > 2100). The field DISPLAYS via formatCivilDate (which shows พ.ศ. =
  // Gregorian+543) but is TYPED/STORED as raw Gregorian YYYY-MM-DD; a mother
  // who sees "พ.ศ. 2569" on screen and types "2569" back into this field
  // would otherwise silently record a birth date 543 years in the future.
  //
  // The birth-date field's soft future-date warning (§5 — non-blocking typo
  // hint, Continue-anyway Alert) runs strictly AFTER that guard has already
  // passed (BuddhistDateField's guardMode="reject" returns early on a
  // detected BE year — the Continue-anyway branch below is provably
  // unreachable for any BE-era year value), via BuddhistDateField's
  // onPreCommit hook.
  function handleBirthDatePreCommit(candidate: string): 'commit' | 'defer' {
    const today = localCivilToday();
    if (candidate > today) {
      Alert.alert(
        t('birth.futureDateTitle'),
        t('birth.futureDateMessage'),
        [
          { text: t('birth.futureDateCancel'), style: 'cancel' },
          {
            text: t('birth.futureDateContinue'),
            onPress: () => {
              setBirthDate(candidate);
              setErrorMsg(null);
            },
          },
        ],
      );
      return 'defer'; // Alert owns the eventual commit — BuddhistDateField closes its modal now but does not call onChange itself.
    }
    return 'commit'; // No future-date concern — commit immediately.
  }

  function handleBirthDateChange(committed: string): void {
    setBirthDate(committed);
    setErrorMsg(null);
  }

  function handleDeliveryTypeSelect(value: DeliveryType): void {
    // Toggle: tapping the same chip again deselects it (field is optional — §4.2.2).
    setDeliveryType((prev) => (prev === value ? null : value));
  }

  // ─── Hospital-stay handlers ────────────────────────────────────────────────

  function validateAndSetAdmission(trimmed: string): void {
    const today = localCivilToday();
    const validation = validateHospitalDates(
      trimmed || null,
      dischargeDate || null,
      today,
    );
    if (!validation.valid) {
      if (validation.error === 'date-in-future') {
        setHospitalErrorMsg(t('birth.errorHospitalDateFuture'));
        return;
      }
    }
    setAdmissionDate(trimmed);
    setHospitalErrorMsg(null);
    // OQ-PS4: warn (not block) if admission is far from birthDate
    if (birthDate && shouldWarnAdmissionFarFromBirth(trimmed, birthDate)) {
      Alert.alert(
        t('birth.warnAdmissionFarFromBirthTitle'),
        t('birth.warnAdmissionFarFromBirthMsg'),
        [
          { text: t('birth.warnFarCancel'), style: 'cancel', onPress: () => setAdmissionDate('') },
          { text: t('birth.warnFarContinue') },
        ],
      );
    }
  }

  // Task #118: a native picker can only ever commit a well-formed
  // YYYY-MM-DD calendar date, so the free-typed format check
  // (/^\d{4}-\d{2}-\d{2}$/) and its blocking format-error Alert are no longer
  // reachable here — same reasoning as BuddhistDateField's own conversion.
  function commitAdmissionDate(candidate: string): void {
    validateAndSetAdmission(candidate);
  }

  function commitDischargeDate(candidate: string): void {
    const today = localCivilToday();
    const validation = validateHospitalDates(
      admissionDate || null,
      candidate,
      today,
    );
    if (!validation.valid) {
      if (validation.error === 'date-in-future') {
        setHospitalErrorMsg(t('birth.errorHospitalDateFuture'));
      } else if (validation.error === 'discharge-before-admission') {
        setHospitalErrorMsg(t('birth.errorDischargeBeforeAdmission'));
      }
      return;
    }
    setDischargeDate(candidate);
    setHospitalErrorMsg(null);
  }

  function openAdmissionPicker(): void {
    setTempAdmissionPickerDate(parseCivilDate(admissionDate || localCivilToday()));
    setShowAdmissionPicker(true);
  }

  function handleAdmissionChangeAndroid(_event: DateTimePickerEvent, selectedDate?: Date): void {
    setShowAdmissionPicker(false);
    if (selectedDate) commitAdmissionDate(toCivilDate(selectedDate));
  }

  function handleAdmissionChangeIOS(_event: DateTimePickerEvent, selectedDate?: Date): void {
    if (selectedDate) setTempAdmissionPickerDate(selectedDate);
  }

  function confirmAdmissionIOS(): void {
    setShowAdmissionPicker(false);
    commitAdmissionDate(toCivilDate(tempAdmissionPickerDate));
  }

  function openDischargePicker(): void {
    setTempDischargePickerDate(parseCivilDate(dischargeDate || localCivilToday()));
    setShowDischargePicker(true);
  }

  function handleDischargeChangeAndroid(_event: DateTimePickerEvent, selectedDate?: Date): void {
    setShowDischargePicker(false);
    if (selectedDate) commitDischargeDate(toCivilDate(selectedDate));
  }

  function handleDischargeChangeIOS(_event: DateTimePickerEvent, selectedDate?: Date): void {
    if (selectedDate) setTempDischargePickerDate(selectedDate);
  }

  function confirmDischargeIOS(): void {
    setShowDischargePicker(false);
    commitDischargeDate(toCivilDate(tempDischargePickerDate));
  }

  async function handleSave(): Promise<void> {
    if (!canSave) return;
    setSaving(true);
    setErrorMsg(null);

    try {
      const tokens = await tokenStorage.load();
      const accessToken = tokens?.accessToken;
      if (!accessToken) {
        setErrorMsg(t('birth.errorLogin'));
        setSaving(false);
        return;
      }

      const clientDate = localCivilToday();
      const client = createPregnancyClient(apiBaseUrl);

      // Hospital-stay cipher fields (§1.4 PIN: presence of key = real mutation).
      // buildHospitalStayFields applies Base64 no-op cipher and null-vs-absent semantics.
      // NEVER log these values (health-adjacent PII).
      const hospitalFields = buildHospitalStayFields(
        admissionDate || undefined,
        dischargeDate || undefined,
      );

      // Build the birth-event input.
      // TODO (security): deliveryType and birthNote MUST be AES-GCM encrypted
      // before transmission per data-model §3.1 (ruling 4).  Coordinate with
      // appsec-engineer before production.  NEVER log these values.
      const input = {
        birthDate,
        ...(deliveryType != null ? { deliveryType } : {}),
        ...(birthNote.trim() ? { birthNote: birthNote.trim() } : {}),
        ...hospitalFields,
      };

      const result = await client.recordBirthEvent(
        input,
        accessToken,
        String(profileVersion),
        clientDate,
      );

      if (result.ok) {
        // Birth event recorded — navigate back to Home.
        // HomeScreen reloads on foreground and switches to postpartum mode.
        onBirthRecorded();
      } else {
        // Map server error codes to calm copy via catalog (pregnancy-profile-ui §4.4).
        if (result.status === 403 && result.code === 'consent_required') {
          setErrorMsg(t('birth.errorConsentRequired'));
        } else if (result.status === 409) {
          // Another device already recorded the birth — intent may be satisfied.
          setErrorMsg(t('birth.errorConflict'));
        } else if (result.status === 422) {
          setErrorMsg(t('birth.errorDateInvalid'));
        } else if (result.status === 428) {
          setErrorMsg(t('birth.errorPreconditionFailed'));
        } else if (result.status === 404) {
          setErrorMsg(t('birth.errorNotFound'));
        } else {
          setErrorMsg(t('birth.errorGeneric'));
        }
      }
    } catch {
      // Network error — offline or unreachable server (§4.4.3 / §4.4.4)
      setErrorMsg(t('birth.errorOffline'));
    } finally {
      setSaving(false);
    }
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={styles.container}>
      {/* mobile-reviewer 🟡 fix (cluster 6 review): onCancel was received as a
       * prop but never rendered anywhere — a dead affordance with no way back
       * without saving. Explicit in-screen cancel/back, top-left, ≥48dp. */}
      <View style={styles.cancelRow}>
        <TouchableOpacity
          testID="birth-cancel-btn"
          style={styles.cancelBtn}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel={t('general.back')}
        >
          <Text style={styles.cancelBtnText}>{'‹ '}{t('general.back')}</Text>
        </TouchableOpacity>
      </View>
      <KeyboardAwareFormScreen
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Header — celebratory, warm, brief (§4.2 / task: "ยินดีด้วย") */}
        <View style={styles.headerRow}>
          <Text style={styles.glyphBig} accessibilityElementsHidden={true}>
            {'🍃'}
          </Text>
          <Text style={styles.headline} accessibilityRole="header">
            {t('birth.headline')}
          </Text>
          <Text style={styles.subline}>
            {t('birth.subline')}
          </Text>
        </View>

        {/* ── Birth date (required) ──────────────────────────────────────── */}
        <Text style={styles.fieldLabel}>
          {t('birth.fieldBirthDate')}
          <Text style={styles.required}>{' *'}</Text>
        </Text>
        <BuddhistDateField
          testID="birth-date"
          modalInputTestID="birth-date-modal-input"
          variant="modal"
          guardMode="reject"
          value={birthDate}
          onChange={handleBirthDateChange}
          a11yLabel={t('birth.fieldBirthDate')}
          placeholder={t('birth.datePlaceholder')}
          displayValue={birthDate ? formatCivilDate(birthDate, locale) : undefined}
          modalTitle={t('birth.dateModalTitle')}
          modalHint={t('birth.dateModalHint')}
          modalPlaceholder={t('birth.dateModalPlaceholder')}
          modalCancelLabel={t('birth.dateModalCancel')}
          modalConfirmLabel={t('birth.dateModalConfirm')}
          formatErrorMessage={t('birth.dateFormatAlertMsg')}
          onFormatErrorAlert={(title, message) => Alert.alert(title, message)}
          formatErrorAlertTitle={t('birth.dateFormatAlertTitle')}
          beRejectedMessage={t('birth.dateFormatAlertMsg')}
          onPreCommit={handleBirthDatePreCommit}
          minimumDate={addDays(localCivilToday(), -BIRTH_DATE_PICKER_MAX_DAYS_AGO)}
          maximumDate={localCivilToday()}
        />

        {/* ── Delivery type — optional, 4 chips (§4.2.2) ─────────────────── */}
        <Text style={styles.fieldLabel}>
          {t('birth.fieldDeliveryType')}
        </Text>
        <View
          style={styles.chipsRow}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('birth.fieldDeliveryType')}
        >
          {DELIVERY_TYPES.map((value) => {
            const isSelected = deliveryType === value;
            const label = t(DELIVERY_LABEL_KEYS[value]);
            return (
              <TouchableOpacity
                key={value}
                style={[styles.chip, isSelected && styles.chipSelected]}
                onPress={() => handleDeliveryTypeSelect(value)}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={label}
              >
                {/* Checkmark — non-color shape-based selected-state cue (§4.2.2) */}
                {isSelected && (
                  <Text style={styles.chipCheck} accessibilityElementsHidden={true}>
                    {'✓ '}
                  </Text>
                )}
                <Text style={[styles.chipLabel, isSelected && styles.chipLabelSelected]}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* ── Note — optional free text (§4.2) ──────────────────────────── */}
        <Text style={styles.fieldLabel}>
          {t('birth.fieldNote')}
        </Text>
        <TextInput
          style={styles.noteInput}
          value={birthNote}
          onChangeText={setBirthNote}
          placeholder={t('birth.notePlaceholder')}
          placeholderTextColor={theme.input.placeholder}
          multiline
          numberOfLines={3}
          accessibilityLabel={t('birth.fieldNote')}
          textAlignVertical="top"
        />
        {/* mobile-reviewer 🟡 fix (cluster 6 review): this line is the PDPA
         * trust marker ("stored encrypted on device and cloud") — hiding it
         * from screen readers denied that reassurance to blind/low-vision
         * mothers specifically. Unhidden; the 🔒 glyph prefix stays decorative
         * (no separate accessibilityElementsHidden needed since it's inline
         * text, not a standalone icon). */}
        <Text style={styles.encryptionNote}>
          {t('birth.encryptionNote')}
        </Text>

        {/* ── Hospital stay — both optional (pregnancy-summary-design.md §1.3) ── */}
        <Text style={styles.sectionDividerLabel}>
          {t('birth.fieldHospitalStaySection')}
        </Text>

        {/* Admission date */}
        <Text style={styles.fieldLabel}>
          {t('birth.fieldHospitalAdmission')}
        </Text>
        <TouchableOpacity
          testID="birth-hospital-admission"
          style={styles.dateField}
          onPress={openAdmissionPicker}
          accessibilityRole="button"
          accessibilityLabel={
            admissionDate
              ? `${t('birth.fieldHospitalAdmission')}, ${formatCivilDate(admissionDate, locale)}`
              : `${t('birth.fieldHospitalAdmission')}, ${t('birth.hospitalAdmissionPlaceholder')}`
          }
        >
          <Text style={[styles.dateFieldText, !admissionDate && styles.dateFieldPlaceholder]}>
            {admissionDate ? formatCivilDate(admissionDate, locale) : t('birth.hospitalAdmissionPlaceholder')}
          </Text>
          <Text style={styles.chevron} accessibilityElementsHidden={true}>{' ›'}</Text>
        </TouchableOpacity>

        {/* Discharge date */}
        <Text style={styles.fieldLabel}>
          {t('birth.fieldHospitalDischarge')}
        </Text>
        <TouchableOpacity
          testID="birth-hospital-discharge"
          style={styles.dateField}
          onPress={openDischargePicker}
          accessibilityRole="button"
          accessibilityLabel={
            dischargeDate
              ? `${t('birth.fieldHospitalDischarge')}, ${formatCivilDate(dischargeDate, locale)}`
              : `${t('birth.fieldHospitalDischarge')}, ${t('birth.hospitalDischargePlaceholder')}`
          }
        >
          <Text style={[styles.dateFieldText, !dischargeDate && styles.dateFieldPlaceholder]}>
            {dischargeDate ? formatCivilDate(dischargeDate, locale) : t('birth.hospitalDischargePlaceholder')}
          </Text>
          <Text style={styles.chevron} accessibilityElementsHidden={true}>{' ›'}</Text>
        </TouchableOpacity>

        {/* Hospital validation error (inline) */}
        {hospitalErrorMsg != null && (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>{hospitalErrorMsg}</Text>
          </View>
        )}

        {/* ── Consequence line (§4.2 — calm, not scary) ─────────────────── */}
        <View style={styles.consequenceBox}>
          <Text style={styles.consequenceText}>
            {t('birth.consequence')}
          </Text>
        </View>

        {/* ── Error panel (§4.4.2 / §4.4.3 — inline, non-blocking) ──────── */}
        {errorMsg != null && (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>{errorMsg}</Text>
            <TouchableOpacity
              style={styles.retryLink}
              onPress={() => {
                setErrorMsg(null);
                void handleSave();
              }}
              accessibilityRole="button"
              accessibilityLabel={t('general.retry')}
            >
              <Text style={styles.retryLinkText}>{t('general.retry')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Empty-state hint when date not yet selected */}
        {!birthDate && (
          <Text style={styles.emptyHint}>
            {t('birth.emptyHint')}
          </Text>
        )}

        {/* ── Save button (§4.2 — explicit confirm, If-Match guarded) ────── */}
        <TouchableOpacity
          testID="birth-save"
          style={[styles.saveBtn, !canSave && styles.saveBtnDisabled]}
          onPress={() => void handleSave()}
          disabled={!canSave}
          accessibilityRole="button"
          accessibilityLabel={t('birth.save')}
          accessibilityHint={!birthDate ? t('birth.emptyHint') : undefined}
          accessibilityState={{ disabled: !canSave }}
        >
          {saving ? (
            <ActivityIndicator color={theme.color.text.onDark} size="small" />
          ) : (
            <Text style={[styles.saveBtnText, !canSave && styles.saveBtnTextDisabled]}>
              {t('birth.save')}
            </Text>
          )}
        </TouchableOpacity>
      </KeyboardAwareFormScreen>

      {/* ── Hospital admission date picker (Task #118 — native, no keyboard).
          Android: dialog rendered directly; iOS: bottom-sheet Modal with
          Cancel/Done, matching BuddhistDateField / AppointmentFormScreen. ── */}
      {Platform.OS === 'android' && showAdmissionPicker && (
        <DateTimePicker
          testID="birth-hospital-admission-picker"
          mode="date"
          display="default"
          value={parseCivilDate(admissionDate || localCivilToday())}
          minimumDate={parseCivilDate(addDays(localCivilToday(), -BIRTH_DATE_PICKER_MAX_DAYS_AGO))}
          maximumDate={parseCivilDate(localCivilToday())}
          onChange={handleAdmissionChangeAndroid}
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal
          visible={showAdmissionPicker}
          transparent
          animationType="slide"
          onRequestClose={() => setShowAdmissionPicker(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalBtns}>
                <TouchableOpacity
                  style={styles.modalCancelBtn}
                  onPress={() => setShowAdmissionPicker(false)}
                  accessibilityRole="button"
                  accessibilityLabel={t('birth.dateModalCancel')}
                >
                  <Text style={styles.modalCancelText}>{t('birth.dateModalCancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID="birth-hospital-admission-picker-done"
                  style={styles.modalConfirmBtn}
                  onPress={confirmAdmissionIOS}
                  accessibilityRole="button"
                  accessibilityLabel={t('birth.dateModalConfirm')}
                >
                  <Text style={styles.modalConfirmText}>{t('birth.dateModalConfirm')}</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.modalTitle}>
                {t('birth.hospitalAdmissionModalTitle')}
              </Text>
              <DateTimePicker
                testID="birth-hospital-admission-picker"
                mode="date"
                display="spinner"
                value={tempAdmissionPickerDate}
                minimumDate={parseCivilDate(addDays(localCivilToday(), -BIRTH_DATE_PICKER_MAX_DAYS_AGO))}
                maximumDate={parseCivilDate(localCivilToday())}
                onChange={handleAdmissionChangeIOS}
                style={styles.iosPicker}
              />
            </View>
          </View>
        </Modal>
      )}

      {/* ── Hospital discharge date picker (Task #118 — same pattern) ──────── */}
      {Platform.OS === 'android' && showDischargePicker && (
        <DateTimePicker
          testID="birth-hospital-discharge-picker"
          mode="date"
          display="default"
          value={parseCivilDate(dischargeDate || localCivilToday())}
          minimumDate={parseCivilDate(addDays(localCivilToday(), -BIRTH_DATE_PICKER_MAX_DAYS_AGO))}
          maximumDate={parseCivilDate(localCivilToday())}
          onChange={handleDischargeChangeAndroid}
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal
          visible={showDischargePicker}
          transparent
          animationType="slide"
          onRequestClose={() => setShowDischargePicker(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalBtns}>
                <TouchableOpacity
                  style={styles.modalCancelBtn}
                  onPress={() => setShowDischargePicker(false)}
                  accessibilityRole="button"
                  accessibilityLabel={t('birth.dateModalCancel')}
                >
                  <Text style={styles.modalCancelText}>{t('birth.dateModalCancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID="birth-hospital-discharge-picker-done"
                  style={styles.modalConfirmBtn}
                  onPress={confirmDischargeIOS}
                  accessibilityRole="button"
                  accessibilityLabel={t('birth.dateModalConfirm')}
                >
                  <Text style={styles.modalConfirmText}>{t('birth.dateModalConfirm')}</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.modalTitle}>
                {t('birth.hospitalDischargeModalTitle')}
              </Text>
              <DateTimePicker
                testID="birth-hospital-discharge-picker"
                mode="date"
                display="spinner"
                value={tempDischargePickerDate}
                minimumDate={parseCivilDate(addDays(localCivilToday(), -BIRTH_DATE_PICKER_MAX_DAYS_AGO))}
                maximumDate={parseCivilDate(localCivilToday())}
                onChange={handleDischargeChangeIOS}
                style={styles.iosPicker}
              />
            </View>
          </View>
        </Modal>
      )}
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
// ห้องแม่ Phase 2 B4: all token references migrated to semantic theme.* namespace.

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 24,
    gap: 16,
  },

  // Cancel / back row (mobile-reviewer 🟡 fix — onCancel now rendered)
  cancelRow: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  cancelBtn: {
    minHeight: 48,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 4,
  },
  cancelBtnText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },

  // Header
  headerRow: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  glyphBig: {
    fontSize: 48,
    lineHeight: 56,
  },
  headline: {
    fontFamily: t.type.heading1.fontFamily,
    fontSize: t.type.heading1.size,
    lineHeight: t.type.heading1.lineHeight,
    color: t.color.text.heading,
    textAlign: 'center',
  },
  subline: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    textAlign: 'center',
  },

  // Field labels
  fieldLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color: t.color.text.primary,
    marginTop: 4,
  },
  sectionDividerLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    marginTop: 8,
    marginBottom: 2,
  },
  // mobile-reviewer fix (cluster 6 review): was t.color.accent.identity
  // (roselle-500, 4.06:1 — borderline at this 15sp label size). Retoned to
  // t.color.text.primary (roselle-700, 7.70:1 AAA) per fix note.
  required: {
    color: t.color.text.primary,
  },

  // Date field — ≥56dp height per a11y
  dateField: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.input.bg,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    paddingHorizontal: 16,
    minHeight: 56,
  },
  dateFieldText: {
    flex: 1,
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.input.text,
    paddingVertical: 14,
  },
  dateFieldPlaceholder: {
    color: t.input.placeholder,
    fontFamily: t.type.body.fontFamily,
  },
  chevron: {
    fontFamily: t.type.body.fontFamily,
    fontSize: 18,
    color: t.color.text.primary,
  },

  // Chips — ≥48dp height; amber-100 selected wash + roselle-500 border (shape cue)
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.pill,
    borderWidth: 1.5,
    borderColor: t.color.surface.divider,
    paddingHorizontal: 16,
    minHeight: 48,
  },
  chipSelected: {
    backgroundColor: t.color.surface.wash.roselle,
    borderColor: t.color.accent.identity,
    borderWidth: 2,
  },
  chipCheck: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.heading,
  },
  chipLabel: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.heading,
  },
  chipLabelSelected: {
    fontFamily: t.type.label.fontFamily,
    color: t.color.text.heading,
  },

  // Note input
  noteInput: {
    backgroundColor: t.input.bg,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.input.text,
    minHeight: 80,
  },
  encryptionNote: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    lineHeight: t.type.micro.lineHeight,
    color: t.color.text.primary,
    marginTop: -8,
  },

  // Consequence box
  consequenceBox: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    padding: 16,
  },
  consequenceText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    textAlign: 'center',
  },

  // Error panel (inline, non-blocking)
  errorBox: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  errorText: {
    flex: 1,
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },
  retryLink: {
    minHeight: 48,
    justifyContent: 'center',
  },
  retryLinkText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    textDecorationLine: 'underline',
  },

  // Empty hint
  emptyHint: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    textAlign: 'center',
  },

  // Save button — ≥52dp height, amber-700 CTA
  saveBtn: {
    height: t.button.primary.height,
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  saveBtnDisabled: {
    backgroundColor: t.scrim.amber,
  },
  saveBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.onDark,
  },
  saveBtnTextDisabled: {
    color: t.color.text.onDark,
    opacity: 0.7,
  },

  // Date modal
  modalOverlay: {
    flex: 1,
    backgroundColor: t.scrim.color,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: t.color.surface.subtle,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    padding: 24,
    gap: 16,
  },
  modalTitle: {
    fontFamily: t.type.heading2.fontFamily,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    color: t.color.text.heading,
    textAlign: 'center',
  },
  modalHint: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    textAlign: 'center',
  },
  modalInput: {
    backgroundColor: t.color.surface.base,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontFamily: t.type.body.fontFamily,
    fontSize: 18,
    color: t.input.text,
    textAlign: 'center',
    letterSpacing: 2,
  },
  // พ.ศ. round-trip guard message (mobile-reviewer fix, cluster 6 review)
  modalGuardText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.input.errorText,
    textAlign: 'center',
  },
  modalBtns: {
    flexDirection: 'row',
    gap: 12,
  },
  modalCancelBtn: {
    flex: 1,
    height: 48,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    borderRadius: t.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.primary,
  },
  modalConfirmBtn: {
    flex: 1,
    height: 48,
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.onDark,
  },
  // iOS spinner picker — Task #118 (matches BuddhistDateField / ProfileSetupScreen).
  iosPicker: {
    alignSelf: 'center',
  },
});
}
