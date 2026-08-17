/**
 * VaccineRecordListScreen — mother's vaccine history (ประวัติการฉีดวัคซีน).
 *
 * Entry: ProfileHubScreen menu row → RootNavigator 'VaccineHistory' stack route.
 *
 * Mirrors MedicationPlanListScreen's structure but simplified:
 *  - No active/inactive bands (a vaccine record has no active-state concept).
 *  - No calendar/reminder linkage.
 *  - No deactivate/reactivate — only add / edit / delete.
 *  - List sorted by administeredOn (most recent first).
 *
 * Screen states: loading / empty / list / error (mirrors §8 of medication-plan-ui.md).
 *
 * Consent-gate pattern (mirrors MedicationPlanListScreen / CaptureScreen):
 *   1. Save attempt → orchestrateVaccineSave → action=gate → pendingPayloadRef = payload,
 *      showConsentNudge=true (form stays open, values held).
 *   2. User taps "Enable logging ›" → navigate ManageConsents (via onManageConsents).
 *   3. useFocusEffect on return: if pendingPayloadRef.current && consent is now granted
 *      → execute the pending save → clear ref → show saved toast.
 *   Stale-callback-safe: pendingPayloadRef holds the fully-built payload;
 *   no closure over stale form state.
 *
 * Security:
 *   - NEVER log record.vaccineName, record.brand, or record.dose (opaque base64
 *     ciphertext — SD-2/SD-5).
 *   - Display uses decodeFieldFromBase64 (display-only; result must not be logged).
 *   - No health data in route params (PDPA SD-9).
 *   - reset() on logout is wired in RootNavigator/buildLogoutDeps (PDPA 1.1).
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

import { useT } from '../i18n/LanguageContext';
import type { VaccineRecord, VaccineRecordInput } from '../sync/syncTypes';

import { vaccineRecordSyncStore } from './vaccineRecordSyncStore';
import { consentStore } from '../consent/consentStore';
import { decodeFieldFromBase64 } from '../capture/captureScreenLogic';
import {
  orchestrateVaccineSave,
  resolvePendingVaccineSave,
  type VaccineToastVariant,
} from './vaccineRecordFormLogic';
import { VaccineRecordFormSheet } from './VaccineRecordFormSheet';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { LockIcon } from '../icons/LockIcon';
import { formatCivilDate } from '../i18n/messages';
import type { Locale } from '../auth/types';
import { BackButton } from '../components/BackButton';

// ─── Props ────────────────────────────────────────────────────────────────────

interface VaccineRecordListScreenProps {
  onManageConsents: () => void;
  /**
   * Bug fix (owner report 2026-08): this screen is a full-bleed pushed
   * screen (headerShown: false in RootNavigator, same convention as
   * ManageConsentsScreen / AutoDecrementSettingsScreen / SubUnitSetupScreen)
   * so it MUST render its own back button — previously it relied on the
   * native stack header's back button, which never appeared, leaving the
   * user stuck on this screen.
   */
  onBack: () => void;
  /**
   * Navigate to the vaccine PDF summary report screen (VaccinePdfScreen).
   * Optional so existing callers/tests that don't exercise this feature don't
   * need to pass a no-op — when absent the button still renders (visibility
   * is gated on records+consent, not on this prop) but pressing it is a no-op.
   */
  onOpenPdfReport?: () => void;
}

// ─── Inline Toast component (mirrors MedicationPlanListScreen's InlineToast) ──

interface ToastProps {
  message: string;
  onDismiss: () => void;
}

function InlineToast({ message, onDismiss }: ToastProps): React.JSX.Element {
  const { t: theme } = useTheme();
  const toastStyles = makeToastStyles(theme);
  useEffect(() => {
    const timer = setTimeout(onDismiss, 3000);
    return () => clearTimeout(timer);
  }, [message, onDismiss]);

  return (
    <View
      style={toastStyles.container}
      accessibilityLiveRegion="polite"
      importantForAccessibility="yes"
      testID="vaccine-toast"
    >
      <Text style={toastStyles.text}>{message}</Text>
    </View>
  );
}

function makeToastStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      position: 'absolute',
      bottom: 80,
      left: 16,
      right: 16,
      backgroundColor: t.color.text.heading,
      borderRadius: t.radius.md,
      paddingHorizontal: 16,
      paddingVertical: 12,
      zIndex: 100,
      elevation: 8,
    },
    text: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.onDark,
      textAlign: 'center',
    },
  });
}

// ─── Loading skeleton row ─────────────────────────────────────────────────────

function SkeletonRow(): React.JSX.Element {
  const { t: theme } = useTheme();
  const skeletonStyles = makeSkeletonStyles(theme);
  return (
    <View style={skeletonStyles.row} accessibilityElementsHidden>
      <View style={skeletonStyles.textBlock} />
    </View>
  );
}

function makeSkeletonStyles(t: ThemeTokens) {
  return StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: t.skeleton.color,
      borderRadius: t.radius.md,
      marginBottom: 10,
      height: 72,
      paddingHorizontal: 16,
    },
    textBlock: {
      width: 160,
      height: 16,
      backgroundColor: t.color.surface.divider,
      borderRadius: t.radius.sm,
    },
  });
}

// ─── Display-safe field decoders ──────────────────────────────────────────────
// Security: results are display-only. DO NOT log the decoded values (SD-2/SD-5).
function displayVaccineName(record: VaccineRecord): string {
  return decodeFieldFromBase64(record.vaccineName) ?? '—';
}

function displayBrand(record: VaccineRecord): string | null {
  if (!record.brand) return null;
  return decodeFieldFromBase64(record.brand) ?? null;
}

function displayDose(record: VaccineRecord): string | null {
  if (!record.dose) return null;
  return decodeFieldFromBase64(record.dose) ?? null;
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export function VaccineRecordListScreen({
  onManageConsents,
  onBack,
  onOpenPdfReport,
}: VaccineRecordListScreenProps): React.JSX.Element {
  const { t, locale } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // ── Records state ─────────────────────────────────────────────────────────
  const [records, setRecords] = useState<VaccineRecord[]>([]);
  const [screenState, setScreenState] = useState<'loading' | 'list' | 'error'>('loading');

  // ── general_health consent state ──────────────────────────────────────────
  const [healthConsentGranted, setHealthConsentGranted] = useState(
    () => consentStore.isGranted('general_health'),
  );

  // ── Form sheet state ──────────────────────────────────────────────────────
  const [showForm, setShowForm] = useState(false);
  const [editRecord, setEditRecord] = useState<VaccineRecord | undefined>(undefined);
  const [isSaving, setIsSaving] = useState(false);

  // ── Consent nudge (inside form sheet) ────────────────────────────────────
  const [showConsentNudge, setShowConsentNudge] = useState(false);

  // ── Toast state ───────────────────────────────────────────────────────────
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // ── pendingPayloadRef — consent-gated save (mirrors MedicationPlanListScreen) ──
  const pendingPayloadRef = useRef<VaccineRecordInput | null>(null);
  const pendingEditIdRef = useRef<string | null>(null);

  // ── Load records ──────────────────────────────────────────────────────────

  function refreshRecords() {
    try {
      const all = vaccineRecordSyncStore.getRecords();
      // Most recent administeredOn first.
      const sorted = [...all].sort((a, b) => b.administeredOn.localeCompare(a.administeredOn));
      setRecords(sorted);
      setScreenState('list');
    } catch {
      setScreenState('error');
    }
  }

  useEffect(() => {
    refreshRecords();
  }, []);

  // ── useFocusEffect: execute pending consent-gated save on return ──────────
  useFocusEffect(
    useCallback(() => {
      const consentNow = consentStore.isGranted('general_health');
      setHealthConsentGranted(consentNow);

      const resolution = resolvePendingVaccineSave(
        pendingPayloadRef.current,
        pendingEditIdRef.current,
        consentNow,
        consentStore.isGranted('cloud_storage'),
      );

      if (resolution.action === 'hold') return;

      const payload = pendingPayloadRef.current!;
      const editId = pendingEditIdRef.current;
      pendingPayloadRef.current = null;
      pendingEditIdRef.current = null;
      setShowConsentNudge(false);
      setIsSaving(true);
      try {
        if (resolution.action === 'persist-edit' && editId) {
          vaccineRecordSyncStore.updateRecord(editId, payload);
        } else {
          vaccineRecordSyncStore.addRecord(payload);
        }
        refreshRecords();
        setShowForm(false);
        showToast(resolution.toast ?? 'saved');
      } catch {
        showToast('error');
      } finally {
        setIsSaving(false);
      }
    }, []),
  );

  // ── Toast helpers ──────────────────────────────────────────────────────────
  function showToast(variant: VaccineToastVariant) {
    const messages: Record<VaccineToastVariant, string> = {
      saved: t('vaccine.saveToast'),
      savedLocalOnly: t('vaccine.savedLocalOnly'),
      deleted: t('vaccine.deleteToast'),
      error: t('vaccine.saveError'),
    };
    setToastMessage(messages[variant]);
  }

  function dismissToast() {
    setToastMessage(null);
  }

  // ── Form open / close ─────────────────────────────────────────────────────

  function openAddForm() {
    setEditRecord(undefined);
    setShowConsentNudge(false);
    setShowForm(true);
  }

  function openEditForm(record: VaccineRecord) {
    setEditRecord(record);
    setShowConsentNudge(false);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditRecord(undefined);
    setShowConsentNudge(false);
    pendingPayloadRef.current = null;
    pendingEditIdRef.current = null;
  }

  // ── Save handler (consent-gated orchestration) ────────────────────────────

  function handleFormSave(vaccineName: string, administeredOn: string, brand: string, dose: string) {
    const result = orchestrateVaccineSave({
      saveEnabled: true,
      consentGranted: consentStore.isGranted('general_health'),
      vaccineName,
      administeredOn,
      brand,
      dose,
    });

    if (result.action === 'skip') return;

    if (result.action === 'gate') {
      pendingPayloadRef.current = result.payload;
      pendingEditIdRef.current = editRecord?.id ?? null;
      setShowConsentNudge(true);
      return;
    }

    // action === 'persist' — consent granted; local write is fast (<100ms)
    setIsSaving(true);
    try {
      const cloudGranted = consentStore.isGranted('cloud_storage');

      if (editRecord) {
        vaccineRecordSyncStore.updateRecord(editRecord.id, result.payload);
      } else {
        vaccineRecordSyncStore.addRecord(result.payload);
      }

      refreshRecords();
      setShowForm(false);
      showToast(cloudGranted ? 'saved' : 'savedLocalOnly');
    } catch {
      showToast('error');
    } finally {
      setIsSaving(false);
    }
  }

  // ── Delete ─────────────────────────────────────────────────────────────────

  function handleDelete(id: string) {
    try {
      vaccineRecordSyncStore.tombstoneRecord(id);
      refreshRecords();
      setShowForm(false);
      showToast('deleted');
    } catch {
      showToast('error');
    }
  }

  // ── Consent nudge → ManageConsents ───────────────────────────────────────

  function handleManageConsents() {
    onManageConsents();
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={styles.container}>

      {/* ── Top bar: back + title + Add ──────────────────────────────────── */}
      <View style={styles.topBar}>
        <BackButton testID="vaccine-back-btn" onPress={onBack} />
        <Text style={styles.topBarTitle} accessibilityRole="header">
          {t('vaccine.navTitle')}
        </Text>
        {/*
         * PDF summary report — fail-closed visibility (hidden, not merely
         * disabled, mirrors how the consent-nudge banner already gates
         * vaccine-add-top's surrounding UI): only shown when there is at
         * least one record AND general_health consent is currently granted.
         * Health data leaving the device via Share must never be reachable
         * from a state where either precondition is false.
         */}
        {records.length > 0 && healthConsentGranted && (
          <TouchableOpacity
            testID="vaccine-pdf-report-btn"
            style={styles.topPdfBtn}
            onPress={() => onOpenPdfReport?.()}
            accessibilityRole="button"
            accessibilityLabel={t('vaccine.pdfReportBtnLabel')}
          >
            <Text style={styles.topPdfBtnText} numberOfLines={1}>
              {t('vaccine.pdfReportBtn')}
            </Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          testID="vaccine-add-top"
          style={styles.topAddBtn}
          onPress={openAddForm}
          accessibilityRole="button"
          accessibilityLabel={t('vaccine.add')}
        >
          <Text style={styles.topAddBtnText}>+</Text>
        </TouchableOpacity>
      </View>

      {/* general_health consent nudge banner */}
      {!healthConsentGranted && (
        <TouchableOpacity
          testID="vaccine-consent-nudge-banner"
          style={styles.consentBanner}
          onPress={handleManageConsents}
          accessibilityRole="button"
          accessibilityLabel={t('vaccine.consentBannerAction')}
        >
          <Text style={styles.consentBannerText}>{t('vaccine.consentBannerAction')}</Text>
        </TouchableOpacity>
      )}

      {/* Loading skeleton */}
      {screenState === 'loading' && (
        <View
          style={styles.listContent}
          accessibilityLabel={t('vaccine.loadingSkeleton')}
          accessibilityLiveRegion="polite"
        >
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </View>
      )}

      {/* Error state — calm panel + data-still-here + Retry */}
      {screenState === 'error' && (
        <View
          style={styles.errorPanel}
          accessibilityLiveRegion="assertive"
          importantForAccessibility="yes"
        >
          <Text style={styles.errorHeadline}>{t('vaccine.loadError')}</Text>
          <Text style={styles.errorSubtitle}>{t('vaccine.dataStillHere')}</Text>
          <TouchableOpacity
            testID="vaccine-error-retry"
            style={styles.retryBtn}
            onPress={refreshRecords}
            accessibilityRole="button"
            accessibilityLabel={t('general.retry')}
          >
            <Text style={styles.retryBtnText}>{t('general.retry')}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Empty state */}
      {screenState === 'list' && records.length === 0 && (
        <View style={styles.emptyState} testID="vaccine-empty-state">
          <View style={styles.emptyIllustration} />
          <Text style={styles.emptyHeadline}>{t('vaccine.emptyHeadline')}</Text>
          <Text style={styles.emptyBody}>{t('vaccine.emptyBody')}</Text>
          <TouchableOpacity
            testID="vaccine-add-first"
            style={styles.addFirstBtn}
            onPress={openAddForm}
            accessibilityRole="button"
            accessibilityLabel={t('vaccine.addFirst')}
          >
            <Text style={styles.addFirstBtnText}>{t('vaccine.addFirst')}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* List state */}
      {screenState === 'list' && records.length > 0 && (
        <FlatList
          testID="vaccine-record-list"
          data={records}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const name = displayVaccineName(item);
            const brand = displayBrand(item);
            const dose = displayDose(item);
            const dateDisplay = formatCivilDate(item.administeredOn, locale as Locale);

            const detailSegment = [brand, dose].filter(Boolean).join(' · ');
            const rowSrLabel = `${name}. ${dateDisplay}.${detailSegment ? ` ${detailSegment}.` : ''} ${t('vaccine.encryptionNotice')}.`;

            return (
              <TouchableOpacity
                testID={`vaccine-record-card-${item.id}`}
                style={styles.recordCard}
                onPress={() => openEditForm(item)}
                accessibilityRole="button"
                accessibilityLabel={rowSrLabel}
              >
                <View style={styles.recordCardMain}>
                  <Text style={styles.recordName} numberOfLines={1}>{name}</Text>
                  <Text style={styles.recordDate}>{dateDisplay}</Text>
                  {detailSegment ? (
                    <Text style={styles.recordDetail} numberOfLines={1}>{detailSegment}</Text>
                  ) : null}
                  <View style={styles.encryptionNoticeRow} accessibilityElementsHidden>
                    <LockIcon color={theme.color.text.primary} size={11} />
                    <Text style={styles.encryptionNotice}>
                      {t('vaccine.encryptionNotice')}
                    </Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
          contentContainerStyle={styles.listContent}
        />
      )}

      {/* Form sheet (add/edit) */}
      <VaccineRecordFormSheet
        visible={showForm}
        existingRecord={editRecord}
        isSaving={isSaving}
        showConsentNudge={showConsentNudge}
        onSave={handleFormSave}
        onDelete={handleDelete}
        onManageConsents={handleManageConsents}
        onClose={closeForm}
      />

      {/* Inline toast (polite live region) */}
      {toastMessage !== null && (
        <InlineToast message={toastMessage} onDismiss={dismissToast} />
      )}

    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.color.surface.base,
    },

    // ── Top bar ────────────────────────────────────────────────────────────
    // Layout: back (leading) + title (flex:1) + Add (trailing) — mirrors
    // SubUnitSetupScreen's navBar / backBtn / backText convention.
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: t.spacing[4],
      paddingVertical: 10,
    },
    topBarTitle: {
      flex: 1,
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      color: t.color.text.heading,
      fontWeight: t.type.heading2.fontWeight,
    },
    topAddBtn: {
      minWidth: 48,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
    },
    topAddBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: 22,
      color: t.color.accent.interactive,
    },
    topPdfBtn: {
      minHeight: 48,
      paddingHorizontal: t.spacing[3],
      alignItems: 'center',
      justifyContent: 'center',
    },
    topPdfBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.caption.size,
      lineHeight: t.type.caption.lineHeight,
      color: t.color.accent.interactive,
      fontWeight: t.type.label.fontWeight,
    },

    // ── Consent nudge banner ──────────────────────────────────────────────
    consentBanner: {
      backgroundColor: t.color.surface.wash.roselle,
      marginHorizontal: t.spacing[4],
      marginBottom: 8,
      borderRadius: t.radius.sm,
      paddingHorizontal: t.spacing[4],
      paddingVertical: 12,
      minHeight: 48,
      justifyContent: 'center',
      borderLeftWidth: t.list.row.accentBar.width,
      borderLeftColor: t.color.accent.identity,
    },
    consentBannerText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
    },

    // ── Error panel ─────────────────────────────────────────────────────────
    errorPanel: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 32,
      gap: 12,
    },
    errorHeadline: {
      fontFamily: t.type.bodyLarge.fontFamily,
      fontSize: t.type.bodyLarge.size,
      lineHeight: t.type.bodyLarge.lineHeight,
      color: t.color.text.heading,
      textAlign: 'center',
      fontWeight: '600',
    },
    errorSubtitle: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
    },
    retryBtn: {
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      minHeight: t.button.primary.height,
      paddingHorizontal: 28,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 8,
    },
    retryBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },

    // ── Empty state ────────────────────────────────────────────────────────
    emptyState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
      paddingVertical: 48,
      gap: 12,
    },
    emptyIllustration: {
      width: 120,
      height: 120,
      borderRadius: 60,
      backgroundColor: t.color.surface.subtle,
      marginBottom: 8,
    },
    emptyHeadline: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      color: t.color.text.heading,
      textAlign: 'center',
      fontWeight: t.type.heading2.fontWeight,
    },
    emptyBody: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
    },
    addFirstBtn: {
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      minHeight: t.button.primary.height,
      paddingHorizontal: 28,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 8,
    },
    addFirstBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },

    // ── List ───────────────────────────────────────────────────────────────
    listContent: {
      paddingHorizontal: t.spacing[4],
      paddingBottom: 24,
    },

    // ── Record card ────────────────────────────────────────────────────────
    recordCard: {
      backgroundColor: t.input.bg,
      borderRadius: t.radius.md,
      marginBottom: 10,
      borderWidth: 1,
      borderColor: t.color.surface.divider,
      paddingHorizontal: t.spacing[4],
      paddingVertical: 14,
      minHeight: 72,
      justifyContent: 'center',
    },
    recordCardMain: {
      flex: 1,
    },
    recordName: {
      fontFamily: t.type.bodyLarge.fontFamily,
      fontSize: t.type.bodyLarge.size,
      lineHeight: t.type.bodyLarge.lineHeight,
      color: t.color.text.primary,
      fontWeight: '600',
    },
    recordDate: {
      fontFamily: t.type.caption.fontFamily,
      fontSize: t.type.caption.size,
      lineHeight: t.type.caption.lineHeight,
      color: t.color.text.primary,
      marginTop: 1,
    },
    recordDetail: {
      fontFamily: t.type.caption.fontFamily,
      fontSize: t.type.caption.size,
      lineHeight: t.type.caption.lineHeight,
      color: t.color.text.primary,
      marginTop: 2,
    },
    encryptionNoticeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 3,
    },
    encryptionNotice: {
      fontFamily: t.type.micro.fontFamily,
      fontSize: t.type.micro.size,
      lineHeight: t.type.micro.lineHeight,
      color: t.color.text.primary,
    },
  });
}
