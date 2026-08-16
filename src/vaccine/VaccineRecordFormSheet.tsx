/**
 * VaccineRecordFormSheet — bottom-sheet form for Add/Edit vaccine records.
 *
 * Displayed as a Modal anchored to the bottom of the screen — mirrors
 * MedicationPlanFormSheet's structure but simplified (no schedule picker, no
 * active toggle, no deactivate/reactivate — a vaccine record has no
 * schedule/active-state concept, only a fixed administeredOn date):
 *  - Name field (required; no autocomplete; verbatim → base64)
 *  - Date field (required; BuddhistDateField, native picker, no keyboard)
 *  - Brand field (optional; verbatim → base64)
 *  - Dose/amount field (optional; verbatim → base64)
 *  - Save (primary amber button; disabled until name + date filled)
 *  - Delete (2-step confirm panel, edit mode only)
 *  - general_health consent nudge (inline warm nudge; values held via pendingRef,
 *    mirrors MedicationPlanFormSheet's showConsentNudge prop)
 *
 * Security:
 *  - vaccineName/brand/dose are verbatim plaintext IN THIS COMPONENT (encoded
 *    at save by vaccineRecordFormLogic).
 *  - NEVER log vaccineName, brand, dose (SD-2/SD-5).
 *  - No sensitive fields in route params (passed via callbacks only — PDPA SD-9).
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Keyboard,
} from 'react-native';

import { useT } from '../i18n/LanguageContext';
import { formatCivilDate } from '../i18n/messages';
import type { Locale } from '../auth/types';
import { localCivilToday } from '../pregnancy/gestationalAge';
import { BuddhistDateField } from '../pregnancy/BuddhistDateField';
import {
  validateVaccineRecord,
  isVaccineSaveEnabled,
  type VaccineValidationErrors,
} from './vaccineRecordFormLogic';
import type { VaccineRecord } from '../sync/syncTypes';
import { decodeFieldFromBase64 } from '../capture/captureScreenLogic';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { LockIcon } from '../icons/LockIcon';
import { CloseIcon } from '../icons/CloseIcon';
import { KeyboardAwareFormSheet } from '../keyboard/KeyboardAwareFormSheet';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface VaccineRecordFormSheetProps {
  visible: boolean;
  /** Edit mode when present; add mode when absent. */
  existingRecord?: VaccineRecord;
  /** Whether a save is in progress (shows spinner state on button). */
  isSaving: boolean;
  /** Whether to show the general_health consent nudge. */
  showConsentNudge: boolean;
  /** Called when form values are submitted for save. */
  onSave: (vaccineName: string, administeredOn: string, brand: string, dose: string) => void;
  /** Called when delete is confirmed (2-step). */
  onDelete: (id: string) => void;
  /** Called when user taps "Enable logging ›" consent CTA. */
  onManageConsents: () => void;
  onClose: () => void;
}

// ─── Decode name/brand/dose for display ──────────────────────────────────────
// Security: result is display-only — DO NOT log decoded values (SD-2/SD-5).
function safeDecodeForDisplay(b64: string | null | undefined): string {
  if (!b64) return '';
  return decodeFieldFromBase64(b64) ?? '';
}

// ─── Component ────────────────────────────────────────────────────────────────

export function VaccineRecordFormSheet({
  visible,
  existingRecord,
  isSaving,
  showConsentNudge,
  onSave,
  onDelete,
  onManageConsents,
  onClose,
}: VaccineRecordFormSheetProps): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const isEdit = existingRecord != null;

  // ── Form state ─────────────────────────────────────────────────────────────
  // Security: vaccineName/brand/dose hold PLAINTEXT from the TextInput — NEVER log them.
  const [vaccineName, setVaccineName] = useState('');
  const [administeredOn, setAdministeredOn] = useState('');
  const [brand, setBrand] = useState('');
  const [dose, setDose] = useState('');

  // Return-key chaining: name "next" → brand "next" → dose "done"
  const brandInputRef = useRef<TextInput>(null);
  const doseInputRef = useRef<TextInput>(null);

  // Validation: only shown after first Save attempt
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [errors, setErrors] = useState<VaccineValidationErrors>({
    nameError: '',
    dateError: '',
  });

  // Delete confirm panel (2-step, inside sheet)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // ── Populate from existingRecord (edit mode) ──────────────────────────────
  useEffect(() => {
    if (!visible) {
      // Reset form on close
      setVaccineName('');
      setAdministeredOn('');
      setBrand('');
      setDose('');
      setHasSubmitted(false);
      setErrors({ nameError: '', dateError: '' });
      setShowDeleteConfirm(false);
      return;
    }

    if (existingRecord) {
      // Edit mode: decode name/brand/dose for display.
      // Security: decoded values are display-only; DO NOT log (SD-2/SD-5).
      setVaccineName(safeDecodeForDisplay(existingRecord.vaccineName));
      setAdministeredOn(existingRecord.administeredOn);
      setBrand(safeDecodeForDisplay(existingRecord.brand));
      setDose(safeDecodeForDisplay(existingRecord.dose));
    } else {
      // Add mode: reset to defaults
      setVaccineName('');
      setAdministeredOn('');
      setBrand('');
      setDose('');
    }
    setHasSubmitted(false);
    setErrors({ nameError: '', dateError: '' });
    setShowDeleteConfirm(false);
  }, [visible, existingRecord]);

  // ── Save ──────────────────────────────────────────────────────────────────

  const saveEnabled = isVaccineSaveEnabled(vaccineName, administeredOn);

  const handleSave = useCallback(() => {
    // Dismiss the keyboard before any close-triggering action so it doesn't
    // animate separately from the sheet's own close animation (owner-requested
    // polish — avoids a double-animation flash on save).
    Keyboard.dismiss();
    setHasSubmitted(true);
    const errs = validateVaccineRecord(vaccineName, administeredOn);
    setErrors(errs);
    if (errs.nameError || errs.dateError) return;
    if (!saveEnabled) return;
    onSave(vaccineName, administeredOn, brand, dose);
  }, [vaccineName, administeredOn, brand, dose, saveEnabled, onSave]);

  // Cancel/back close path (backdrop tap, close button, hardware back) —
  // dismiss the keyboard first so it doesn't animate separately from the
  // sheet's own close animation (owner-requested polish).
  const handleClose = useCallback(() => {
    Keyboard.dismiss();
    onClose();
  }, [onClose]);

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onRequestClose={handleClose}
    >
      <TouchableOpacity
        style={styles.backdrop}
        activeOpacity={1}
        onPress={handleClose}
        accessible={false}
      />
      <View style={styles.sheet}>
        <KeyboardAwareFormSheet contentContainerStyle={styles.sheetContent}>

          {/* Sheet title + close */}
          <View style={styles.sheetTitleRow}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              {isEdit ? t('vaccine.editTitle') : t('vaccine.addTitle')}
            </Text>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel={t('general.cancel')}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <CloseIcon color={theme.color.text.primary} size={17} />
            </TouchableOpacity>
          </View>

          {/* ── Vaccine name (required) ───────────────────────────────────── */}
          <Text style={styles.fieldLabel}>{t('vaccine.fieldName')}</Text>
          <TextInput
            testID="vaccine-name-input"
            style={[styles.input, hasSubmitted && errors.nameError ? styles.inputError : null]}
            value={vaccineName}
            onChangeText={setVaccineName}
            placeholder={t('vaccine.fieldName')}
            placeholderTextColor={theme.input.placeholder}
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            accessibilityLabel={t('vaccine.fieldName')}
            returnKeyType="next"
            onSubmitEditing={() => brandInputRef.current?.focus()}
            blurOnSubmit={false}
          />
          {hasSubmitted && errors.nameError ? (
            <Text style={styles.errorText} accessibilityLiveRegion="polite">
              {t(errors.nameError as Parameters<typeof t>[0])}
            </Text>
          ) : null}
          <View style={styles.privacyRow} accessibilityElementsHidden>
            <LockIcon color={theme.color.text.primary} size={11} />
            <Text style={styles.privacyLine}>{t('vaccine.privacyLine')}</Text>
          </View>

          {/* ── Date administered (required) ──────────────────────────────── */}
          <Text style={styles.fieldLabel}>{t('vaccine.fieldDate')}</Text>
          <BuddhistDateField
            testID="vaccine-date-field"
            modalInputTestID="vaccine-date-modal-input"
            variant="modal"
            guardMode="reject"
            value={administeredOn}
            onChange={setAdministeredOn}
            a11yLabel={t('vaccine.fieldDate')}
            placeholder={t('vaccine.datePlaceholder')}
            displayValue={administeredOn ? formatCivilDate(administeredOn, locale as Locale) : undefined}
            modalTitle={t('vaccine.dateModalTitle')}
            modalHint=""
            modalCancelLabel={t('vaccine.dateModalCancel')}
            modalConfirmLabel={t('vaccine.dateModalConfirm')}
            formatErrorMessage=""
            maximumDate={localCivilToday()}
          />
          {hasSubmitted && errors.dateError ? (
            <Text style={styles.errorText} accessibilityLiveRegion="polite">
              {t(errors.dateError as Parameters<typeof t>[0])}
            </Text>
          ) : null}

          {/* ── Brand (optional) ──────────────────────────────────────────── */}
          <Text style={styles.fieldLabel}>{t('vaccine.fieldBrand')}</Text>
          <TextInput
            ref={brandInputRef}
            testID="vaccine-brand-input"
            style={styles.input}
            value={brand}
            onChangeText={setBrand}
            placeholder={t('vaccine.fieldBrand')}
            placeholderTextColor={theme.input.placeholder}
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            accessibilityLabel={t('vaccine.fieldBrand')}
            returnKeyType="next"
            onSubmitEditing={() => doseInputRef.current?.focus()}
            blurOnSubmit={false}
          />
          <View style={styles.privacyRow} accessibilityElementsHidden>
            <LockIcon color={theme.color.text.primary} size={11} />
            <Text style={styles.privacyLine}>{t('vaccine.privacyLine')}</Text>
          </View>

          {/* ── Dose/amount (optional) ───────────────────────────────────── */}
          <Text style={styles.fieldLabel}>{t('vaccine.fieldDose')}</Text>
          <TextInput
            ref={doseInputRef}
            testID="vaccine-dose-input"
            style={styles.input}
            value={dose}
            onChangeText={setDose}
            placeholder={t('vaccine.fieldDose')}
            placeholderTextColor={theme.input.placeholder}
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            accessibilityLabel={t('vaccine.fieldDose')}
            returnKeyType="done"
            onSubmitEditing={() => { /* done = dismiss only, no auto-submit */ }}
          />
          <View style={styles.privacyRow} accessibilityElementsHidden>
            <LockIcon color={theme.color.text.primary} size={11} />
            <Text style={styles.privacyLine}>{t('vaccine.privacyLine')}</Text>
          </View>

          {/* ── Consent nudge (near Save) ─────────────────────────────────── */}
          {showConsentNudge && (
            <View style={styles.consentNudge} accessibilityLiveRegion="polite">
              <Text style={styles.consentNudgeTitle}>{t('vaccine.consentNudgeTitle')}</Text>
              <TouchableOpacity
                style={styles.consentNudgeBtn}
                onPress={onManageConsents}
                accessibilityRole="button"
                accessibilityLabel={t('vaccine.consentNudgeAction')}
              >
                <Text style={styles.consentNudgeBtnText}>{t('vaccine.consentNudgeAction')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ── Save button ───────────────────────────────────────────────── */}
          <TouchableOpacity
            testID="vaccine-save-btn"
            style={[
              styles.saveBtn,
              (!saveEnabled || isSaving || showConsentNudge) ? styles.saveBtnDisabled : null,
            ]}
            onPress={handleSave}
            disabled={!saveEnabled || isSaving || showConsentNudge}
            accessibilityRole="button"
            accessibilityLabel={
              showConsentNudge
                ? t('vaccine.saveDisabledConsentLabel')
                : t('vaccine.save')
            }
            accessibilityState={{ disabled: !saveEnabled || isSaving || showConsentNudge }}
          >
            {isSaving
              ? <ActivityIndicator size={16} color={theme.color.text.onDark} />
              : <Text style={styles.saveBtnText}>{t('vaccine.save')}</Text>
            }
          </TouchableOpacity>

          {/* ── Edit-mode delete action ───────────────────────────────────── */}
          {isEdit && existingRecord && !showDeleteConfirm && (
            <View style={styles.editActions}>
              <View style={styles.hairlineDivider} />
              <TouchableOpacity
                testID="vaccine-delete-trigger"
                style={styles.actionBtn}
                onPress={() => setShowDeleteConfirm(true)}
                accessibilityRole="button"
                accessibilityLabel={t('vaccine.delete')}
              >
                <Text style={styles.actionBtnText}>{t('vaccine.delete')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ── Delete confirm panel (2-step; Cancel = Primary) ─────────────── */}
          {isEdit && existingRecord && showDeleteConfirm && (
            <View style={styles.deletePanel} accessibilityLiveRegion="polite">
              <Text style={styles.deletePanelTitle}>
                {t('vaccine.deleteConfirmTitle').replace('{name}', safeDecodeForDisplay(existingRecord.vaccineName))}
              </Text>
              <Text style={styles.deletePanelBody}>{t('vaccine.deleteConfirmBody')}</Text>
              <TouchableOpacity
                testID="vaccine-delete-cancel"
                style={styles.deleteCancelBtn}
                onPress={() => setShowDeleteConfirm(false)}
                accessibilityRole="button"
                accessibilityLabel={t('vaccine.deleteConfirmCancel')}
              >
                <Text style={styles.deleteCancelBtnText}>{t('vaccine.deleteConfirmCancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="vaccine-delete-confirm"
                style={styles.deleteConfirmBtn}
                onPress={() => onDelete(existingRecord.id)}
                accessibilityRole="button"
                accessibilityLabel={t('vaccine.deleteConfirmOk')}
              >
                <Text style={styles.deleteConfirmBtnText}>{t('vaccine.deleteConfirmOk')}</Text>
              </TouchableOpacity>
            </View>
          )}

        </KeyboardAwareFormSheet>
      </View>
    </Modal>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: t.scrim.color,
  },
  sheet: {
    backgroundColor: t.color.surface.base,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    // Definite height (NOT maxHeight) — KeyboardAwareFormSheet's root is
    // flex:1; a flex:1 child inside an auto-height (maxHeight-only) parent
    // collapses to ~0 height on-device, making the form a untappable sliver
    // (same bug class fixed in MedicationPlanFormSheet — see sibling diagnosis).
    height: '90%',
  },
  sheetContent: {
    padding: 20,
    paddingBottom: 40,
  },
  sheetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: t.spacing[4],
  },
  sheetTitle: {
    fontFamily: t.type.heading2.fontFamily,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
    color: t.color.text.heading,
  },
  closeBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // ── Consent nudge ─────────────────────────────────────────────────────────
  consentNudge: {
    backgroundColor: t.color.surface.wash.roselle,
    borderRadius: t.radius.sm,
    padding: 14,
    marginBottom: t.spacing[4],
    borderLeftWidth: t.list.row.accentBar.width,
    borderLeftColor: t.color.accent.identity,
  },
  consentNudgeTitle: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.heading,
    marginBottom: 8,
  },
  consentNudgeBtn: {
    alignSelf: 'flex-start',
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  consentNudgeBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    textDecorationLine: 'underline',
  },

  // ── Fields ────────────────────────────────────────────────────────────────
  fieldLabel: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    marginBottom: 6,
    marginTop: 14,
  },
  input: {
    backgroundColor: t.input.bg,
    borderWidth: 1,
    borderColor: t.input.border.default,
    borderRadius: t.radius.sm,
    padding: 12,
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    color: t.input.text,
    minHeight: t.input.height,
  },
  inputError: {
    borderColor: t.input.border.error,
  },
  errorText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.input.errorText,
    marginTop: 4,
  },
  privacyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 4,
    gap: 4,
  },
  privacyLine: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    lineHeight: t.type.micro.lineHeight,
    color: t.color.text.primary,
    flex: 1,
  },

  // ── Save button (Primary amber-700 CTA) ───────────────────────────────────
  saveBtn: {
    backgroundColor: t.button.primary.bg,
    borderRadius: t.button.primary.radius,
    minHeight: t.button.primary.height,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  saveBtnDisabled: {
    opacity: 0.4,
  },
  saveBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.onDark,
    fontWeight: t.type.label.fontWeight,
  },

  // ── Edit-mode delete action ────────────────────────────────────────────────
  editActions: {
    marginTop: 20,
    gap: 4,
  },
  hairlineDivider: {
    height: 1,
    backgroundColor: t.color.surface.divider,
    marginBottom: t.spacing[4],
  },
  actionBtn: {
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: 4,
  },
  actionBtnText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
  },

  // ── Delete confirm panel ──────────────────────────────────────────────────
  deletePanel: {
    marginTop: t.spacing[4],
    backgroundColor: t.color.surface.wash.roselle,
    borderRadius: t.radius.md,
    padding: t.spacing[4],
    borderWidth: 1,
    borderColor: t.color.surface.divider,
  },
  deletePanelTitle: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.bodyLarge.size,
    lineHeight: t.type.bodyLarge.lineHeight,
    color: t.color.text.heading,
    marginBottom: 8,
  },
  deletePanelBody: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    marginBottom: 4,
  },
  deleteCancelBtn: {
    backgroundColor: t.button.primary.bg,
    borderRadius: t.button.primary.radius,
    minHeight: t.button.primary.height,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  deleteCancelBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.onDark,
    fontWeight: t.type.label.fontWeight,
  },
  deleteConfirmBtn: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  deleteConfirmBtnText: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    textDecorationLine: 'underline',
  },
});
}
