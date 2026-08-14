/**
 * BuddhistDateField — task #40: ONE shared component for the พ.ศ.-aware
 * date-entry field used across the pregnancy date screens
 * (ProfileSetupScreen, BirthEventScreen).
 *
 * Task #118 (UAT date-picker sweep, follow-up to #116): `variant="modal"` no
 * longer opens a typed `YYYY-MM-DD` TextInput modal — it now opens a NATIVE
 * date picker (`@react-native-community/datetimepicker`), matching the
 * pattern already used by ProfileSetupScreen (#116) / AppointmentFormScreen /
 * ReminderFormScreen (`src/calendar/dateTimePickerFormat.ts`). No on-screen
 * keyboard is ever raised for date entry. `variant="inline"` (a plain
 * controlled TextInput, no modal) is UNCHANGED — it currently has no live
 * consumer (the original inline consumer, LossConfirmScreen, was removed
 * when the stop-tracking flow dropped the date field entirely, §8) so there
 * is no UAT keyboard complaint to fix there; kept as-is for prop-contract
 * stability.
 *
 * The Buddhist-Era (พ.ศ.) year-trap guard itself lives in ONE place —
 * `buddhistDateGuard.ts` (`convertBuddhistEraYearIfNeeded` / `isBuddhistEraYear`
 * / `BE_YEAR_THRESHOLD`). A native picker can only ever produce a real
 * calendar Date, so the guard can no longer be triggered via `variant="modal"`
 * — same reasoning ProfileSetupScreen's #116 fix already documented for its
 * own due-date/LMP pickers. `guardMode` stays as a required prop (so a future
 * typed-fallback path doesn't need an API change) but its branches are now
 * defensively unreachable for the modal variant. `variant="inline"` still
 * calls the guard functions directly at the host's own discretion (unused by
 * any current screen).
 *
 * Security: pure UI + the shared pure guard function — no logging, no
 * network. NEVER logs the date value (K-8).
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  Modal,
  Platform,
} from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { toCivilDate, parseCivilDate } from '../calendar/dateTimePickerFormat';
import { localCivilToday } from './gestationalAge';
// convertBuddhistEraYearIfNeeded / isBuddhistEraYear are NOT imported here —
// Task #118 removed the free-typed BE-year-trap path from this component's
// modal variant (a native picker can never produce a BE-typed year). The
// SAME shared guard functions remain the single implementation in
// buddhistDateGuard.ts for any other caller (e.g. LMP derivation).

// ─── Props ────────────────────────────────────────────────────────────────────

export type BuddhistDateFieldGuardMode = 'auto-convert' | 'reject' | 'none';

export interface BuddhistDateFieldModalProps {
  variant: 'modal';
  /** Guard behaviour run inside this field's own Confirm handler:
   *   - 'auto-convert' — detected BE year (year > 2100) is silently corrected
   *     (−543) + a calm inline notice is shown (ProfileSetupScreen).
   *   - 'reject'       — detected BE year is rejected inline, no correction,
   *     no Continue-anyway path (BirthEventScreen's birth-date field).
   *   - 'none'         — no BE guard (BirthEventScreen's hospital
   *     admission/discharge fields never had one — preserved as-is). */
  guardMode: BuddhistDateFieldGuardMode;

  /** Current committed value (YYYY-MM-DD or ''). */
  value: string;
  /** Called with the new committed value when the user confirms a valid date. */
  onChange: (value: string) => void;

  /** Accessibility label for the field itself (and the modal's TextInput). */
  a11yLabel: string;
  /** Placeholder shown on the closed field when value is empty. */
  placeholder: string;
  /** Already-formatted display text for a non-empty value (e.g.
   *  formatCivilDate output) — the field row shows this instead of the raw
   *  YYYY-MM-DD value when non-empty. */
  displayValue?: string;

  modalTitle: string;
  modalHint: string;
  modalPlaceholder?: string;
  modalCancelLabel: string;
  modalConfirmLabel: string;

  /**
   * Task #118: earliest/latest selectable date (YYYY-MM-DD, inclusive),
   * wired to the native picker's `minimumDate`/`maximumDate`. Optional —
   * when omitted the picker has no bound on that side (matches
   * `@react-native-community/datetimepicker` defaults).
   */
  minimumDate?: string;
  maximumDate?: string;

  /** Format-error copy shown when the typed text isn't `\d{4}-\d{2}-\d{2}`.
   *  Retained for API stability / guardMode="none" typed-fallback callers;
   *  unreachable via the native-picker path (a picker can only ever produce
   *  a well-formed calendar date — Task #118). */
  formatErrorMessage: string;
  /** guardMode="auto-convert" only: calm notice shown after a silent BE→CE
   *  correction. */
  beAutoConvertedNotice?: string;
  /** guardMode="reject" only: message shown when a BE year is rejected inline. */
  beRejectedMessage?: string;

  /** When provided, format errors are surfaced via this (a blocking native
   *  Alert, matching BirthEventScreen's historical behaviour) INSTEAD OF the
   *  inline modal error text (ProfileSetupScreen's historical behaviour). */
  onFormatErrorAlert?: (title: string, message: string) => void;
  formatErrorAlertTitle?: string;

  /** Optional extra confirm-time validation (e.g. future-date soft warning)
   *  that runs AFTER the BE guard passes and BEFORE commit:
   *    - 'commit' — no further concern, BuddhistDateField commits `candidate`
   *      via onChange and closes its modal immediately.
   *    - 'defer'  — the host is showing its OWN UI (e.g. a Continue-anyway
   *      Alert) that will call onChange itself later. BuddhistDateField
   *      closes its modal now (so the Alert sits on top of the screen, not
   *      the date modal) but does NOT call onChange itself.
   *    - 'block'  — host already surfaced its own inline validation UI (e.g.
   *      a hospital-stay range error); the modal stays open, nothing commits. */
  onPreCommit?: (candidate: string) => 'commit' | 'defer' | 'block';

  testID?: string;
  modalInputTestID?: string;
}

export interface BuddhistDateFieldInlineProps {
  variant: 'inline';
  /** Raw (uncommitted-per-keystroke) text value — the host screen commits
   *  on its own Confirm action, not per keystroke, so this field has no
   *  separate "committed" vs "draft" state; value IS the draft text. */
  value: string;
  onChangeText: (text: string) => void;
  a11yLabel: string;
  placeholder: string;
  editable?: boolean;
  /** Externally-owned error/hint text (the host screen validates on its own
   *  Confirm action using the SAME shared guard functions — see file header). */
  errorText?: string | null;
  testID?: string;
}

export type BuddhistDateFieldProps = BuddhistDateFieldModalProps | BuddhistDateFieldInlineProps;

// ─── Component ────────────────────────────────────────────────────────────────

export function BuddhistDateField(props: BuddhistDateFieldProps): React.JSX.Element {
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  // ── Inline variant — pure controlled field, no modal, no internal
  // validation. The host screen owns validation timing/copy. ──
  if (props.variant === 'inline') {
    const { value, onChangeText, a11yLabel, placeholder, editable, errorText, testID } = props;
    return (
      <View>
        <TextInput
          testID={testID}
          style={styles.inlineField}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.input.placeholder}
          accessibilityLabel={a11yLabel}
          editable={editable}
        />
        {errorText != null && (
          <Text style={styles.inlineErrorText} accessibilityLiveRegion="polite">
            {errorText}
          </Text>
        )}
      </View>
    );
  }

  // ── Modal variant (ProfileSetupScreen re-exports the guard only; the live
  // renderer is BirthEventScreen) — Task #118: native picker, no keyboard. ──
  const {
    value,
    onChange,
    a11yLabel,
    placeholder,
    displayValue,
    modalTitle,
    modalCancelLabel,
    modalConfirmLabel,
    minimumDate,
    maximumDate,
    onPreCommit,
    testID,
    modalInputTestID,
  } = props;

  // guardMode/formatErrorMessage/beAutoConvertedNotice/beRejectedMessage/
  // onFormatErrorAlert/formatErrorAlertTitle/modalHint/modalPlaceholder are
  // retained on the props type for API stability (see file header) but are
  // intentionally NOT destructured/used here — unreachable via the
  // native-picker path below (a picker can only ever produce a well-formed
  // real calendar Date, so the BE-year-trap guard, which only ever guarded
  // free-typed text, has nothing to catch here).

  const [showPicker, setShowPicker] = useState(false);
  const [tempPickerDate, setTempPickerDate] = useState<Date>(() =>
    parseCivilDate(value || localCivilToday()),
  );

  const minDateObj = minimumDate ? parseCivilDate(minimumDate) : undefined;
  const maxDateObj = maximumDate ? parseCivilDate(maximumDate) : undefined;

  function commit(candidate: string): void {
    if (onPreCommit) {
      // 'commit' — no further concern, commit immediately (value + picker close).
      // 'defer'  — the host is showing its OWN UI (e.g. a Continue-anyway
      //            Alert) that will call onChange itself later; this field
      //            closes its picker now (the Alert sits on top) but does
      //            NOT call onChange (host owns that).
      // 'block'  — host already surfaced its own inline validation UI; keep
      //            the picker closed without committing (a native picker has
      //            no "stay open" affordance, so this simply skips onChange).
      const outcome = onPreCommit(candidate);
      if (outcome === 'block') return;
      if (outcome === 'defer') return;
    }
    onChange(candidate);
  }

  function openPicker(): void {
    setTempPickerDate(parseCivilDate(value || localCivilToday()));
    setShowPicker(true);
  }

  function handleChangeAndroid(_event: DateTimePickerEvent, selectedDate?: Date): void {
    setShowPicker(false);
    if (selectedDate) commit(toCivilDate(selectedDate));
  }

  function handleChangeIOS(_event: DateTimePickerEvent, selectedDate?: Date): void {
    if (selectedDate) setTempPickerDate(selectedDate);
  }

  function confirmIOS(): void {
    setShowPicker(false);
    commit(toCivilDate(tempPickerDate));
  }

  return (
    <>
      <TouchableOpacity
        testID={testID}
        style={styles.dateField}
        onPress={openPicker}
        accessibilityRole="button"
        accessibilityLabel={
          value ? `${a11yLabel}, ${displayValue ?? value}` : `${a11yLabel}, ${placeholder}`
        }
      >
        <Text style={[styles.dateFieldText, !value && styles.dateFieldPlaceholder]}>
          {value ? (displayValue ?? value) : placeholder}
        </Text>
        <Text style={styles.chevron} accessibilityElementsHidden={true}>
          {' ›'}
        </Text>
      </TouchableOpacity>

      {Platform.OS === 'android' && showPicker && (
        <DateTimePicker
          testID={modalInputTestID}
          mode="date"
          display="default"
          value={parseCivilDate(value || localCivilToday())}
          minimumDate={minDateObj}
          maximumDate={maxDateObj}
          onChange={handleChangeAndroid}
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal
          visible={showPicker}
          transparent
          animationType="slide"
          onRequestClose={() => setShowPicker(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalBtnRow}>
                <TouchableOpacity
                  style={styles.modalBtnSecondary}
                  onPress={() => setShowPicker(false)}
                  accessibilityRole="button"
                  accessibilityLabel={modalCancelLabel}
                >
                  <Text style={styles.modalBtnSecondaryText}>{modalCancelLabel}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID={`${modalInputTestID ?? ''}-done`}
                  style={styles.modalBtnPrimary}
                  onPress={confirmIOS}
                  accessibilityRole="button"
                  accessibilityLabel={modalConfirmLabel}
                >
                  <Text style={styles.modalBtnPrimaryText}>{modalConfirmLabel}</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.modalTitle}>{modalTitle}</Text>
              <DateTimePicker
                testID={modalInputTestID}
                mode="date"
                display="spinner"
                value={tempPickerDate}
                minimumDate={minDateObj}
                maximumDate={maxDateObj}
                onChange={handleChangeIOS}
                style={styles.iosPicker}
              />
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

// ─── Styles — ห้องแม่ tokens ONLY, no inline hex/px outside tokens.ts ─────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  dateField: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: t.input.height,
    backgroundColor: t.input.bg,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.input.border.default,
    paddingHorizontal: t.spacing[4],
  },
  dateFieldText: {
    flex: 1,
    fontFamily: t.type.bodyLarge.fontFamily,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    color: t.input.text,
    letterSpacing: 0,
  },
  dateFieldPlaceholder: {
    color: t.input.placeholder,
  },
  chevron: {
    fontFamily: t.type.body.fontFamily,
    fontSize: 20,
    color: t.color.text.primary,
  },

  inlineField: {
    backgroundColor: t.input.bg,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    paddingHorizontal: t.spacing[4],
    minHeight: 56,
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    color: t.input.text,
  },
  inlineErrorText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: t.scrim.color,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: t.color.surface.subtle,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    padding: t.spacing[6],
    gap: t.spacing[4],
  },
  modalTitle: {
    fontFamily: t.type.heading2.fontFamily,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    color: t.color.text.heading,
    letterSpacing: 0,
  },
  modalHint: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    letterSpacing: 0,
  },
  modalInput: {
    height: t.input.height,
    borderWidth: 1,
    borderColor: t.input.border.default,
    borderRadius: t.radius.md,
    paddingHorizontal: t.spacing[4],
    fontFamily: t.type.bodyLarge.fontFamily,
    fontSize: t.type.bodyLarge.size,
    color: t.input.text,
    backgroundColor: t.input.bg,
    letterSpacing: 0,
  },
  modalErrorText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.input.errorText,
    letterSpacing: 0,
  },
  modalNoticeText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.botanical,
    letterSpacing: 0,
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: t.spacing[3],
    marginTop: t.spacing[1],
  },
  modalBtnSecondary: {
    flex: 1,
    height: t.button.primary.height,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnSecondaryText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color: t.color.text.primary,
    letterSpacing: 0,
  },
  modalBtnPrimary: {
    flex: 1,
    height: t.button.primary.height,
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnPrimaryText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    color: t.button.primary.text,
    letterSpacing: 0,
  },
  // iOS spinner picker — Task #118 (matches ProfileSetupScreen/AppointmentFormScreen).
  iosPicker: {
    alignSelf: 'center',
  },
});
}
