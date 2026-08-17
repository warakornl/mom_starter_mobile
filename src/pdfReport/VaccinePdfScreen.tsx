/**
 * VaccinePdfScreen — Builder -> (step-up) -> Generating -> Result screen for
 * the vaccine-history PDF summary report.
 *
 * Deliberately simpler than DoctorPdfScreen: no date-range builder, no
 * consent-manifest toggle, no LOCKLESS_FLOOR/PROMPTING screen-phase state
 * machine of its own — `runReport` (wired to runVaccinePdfReport in
 * production) owns the whole step-up + assemble + share + audit attempt via
 * the SAME pdfStepUpGate/pdfStepUpOrdering choke-point DoctorPdfScreen uses.
 * This screen only needs to render three states: idle/builder, generating
 * (a spinner — the OS Face-ID sheet, if any, is native and un-rendered here,
 * same posture as DoctorPdfScreen's stepup_prompting), and result
 * (success/error). 'cancelled' returns quietly to the builder (no error
 * shown, matches DoctorPdfScreen's step-up-cancelled -> Builder behavior).
 *
 * PDPA / Security:
 *   - No health data in route params (SD-9) — this screen takes no vaccine
 *     data as props; `runReport` reads/decodes internally, gated on
 *     general_health and only after step-up (see vaccinePdfReportLogic.ts).
 *   - Consent-required / no-records outcomes are NOT expected to reach this
 *     screen in normal use (VaccineRecordListScreen's report button is
 *     itself hidden in both cases) — handled defensively anyway (E-defense).
 *
 * testIDs:
 *   vaccine-pdf-screen-builder   — builder phase container
 *   vaccine-pdf-back-btn         — back button (builder/result headers)
 *   vaccine-pdf-generate-btn     — Generate & share button
 *   vaccine-pdf-screen-generating — generating spinner container
 *   vaccine-pdf-screen-success   — success result container
 *   vaccine-pdf-done-btn         — Done button (success) -> onBack
 *   vaccine-pdf-screen-error     — error result container
 *   vaccine-pdf-retry-btn        — retry button (error) -> back to builder
 */

import React, { useState, useCallback } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet, SafeAreaView } from 'react-native';

import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { BackButton } from '../components/BackButton';
import type { VaccinePdfReportOutcome } from './vaccinePdfReportLogic';

type ScreenPhase = 'builder' | 'generating' | 'success' | 'error';

export interface VaccinePdfScreenProps {
  /** Runs one full report attempt (step-up -> assemble -> share -> audit). Injectable for tests. */
  runReport: () => Promise<VaccinePdfReportOutcome>;
  onBack: () => void;
}

export function VaccinePdfScreen({ runReport, onBack }: VaccinePdfScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  const [phase, setPhase] = useState<ScreenPhase>('builder');

  const handleGenerate = useCallback(async () => {
    setPhase('generating');
    try {
      const result = await runReport();
      if (result.outcome === 'shared') {
        setPhase('success');
      } else if (result.outcome === 'cancelled' || result.outcome === 'floor_required') {
        // Step-up cancelled / floor still pending — return quietly to the
        // builder (mirrors DoctorPdfScreen's applyStepUpCancelled -> Builder).
        setPhase('builder');
      } else {
        // consent_required / no_records (defensive — the entry button is already
        // hidden for these via VaccineRecordListScreen gating) or a generation/
        // share error. All surface the same generic error phase; the specific
        // reason is an internal code, never shown to the mother.
        setPhase('error');
      }
    } catch {
      setPhase('error');
    }
  }, [runReport]);

  const handleRetry = useCallback(() => {
    setPhase('builder');
  }, []);

  // ── Generating ────────────────────────────────────────────────────────────
  if (phase === 'generating') {
    return (
      <SafeAreaView style={styles.container}>
        <View testID="vaccine-pdf-screen-generating" style={styles.centerContainer}>
          <ActivityIndicator color={theme.color.accent.interactive} size="large" />
          <Text style={styles.generatingText}>{t('vaccinePdf.generating')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ── Success ───────────────────────────────────────────────────────────────
  if (phase === 'success') {
    return (
      <SafeAreaView style={styles.container}>
        <View testID="vaccine-pdf-screen-success" style={styles.centerContainer}>
          <Text style={styles.resultTitle} accessibilityRole="header">
            {t('vaccinePdf.successTitle')}
          </Text>
          <Text style={styles.resultBody}>{t('vaccinePdf.successBody')}</Text>
          <TouchableOpacity
            testID="vaccine-pdf-done-btn"
            style={styles.primaryBtn}
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel={t('vaccinePdf.doneBtn')}
          >
            <Text style={styles.primaryBtnText}>{t('vaccinePdf.doneBtn')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Error ─────────────────────────────────────────────────────────────────
  if (phase === 'error') {
    return (
      <SafeAreaView style={styles.container}>
        <View
          testID="vaccine-pdf-screen-error"
          style={styles.centerContainer}
          accessibilityLiveRegion="assertive"
          importantForAccessibility="yes"
        >
          <Text style={styles.resultTitle} accessibilityRole="header">
            {t('vaccinePdf.errorTitle')}
          </Text>
          <TouchableOpacity
            testID="vaccine-pdf-retry-btn"
            style={styles.primaryBtn}
            onPress={handleRetry}
            accessibilityRole="button"
            accessibilityLabel={t('vaccinePdf.retryBtn')}
          >
            <Text style={styles.primaryBtnText}>{t('vaccinePdf.retryBtn')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Builder (default) ────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.headerRow}>
        <BackButton testID="vaccine-pdf-back-btn" onPress={onBack} />
        <Text style={styles.navTitle} accessibilityRole="header">
          {t('vaccinePdf.navTitle')}
        </Text>
        <View style={styles.backBtnSpacer} />
      </View>

      <View testID="vaccine-pdf-screen-builder" style={styles.builderContent}>
        <Text style={styles.builderBody}>{t('vaccinePdf.builderBody')}</Text>
        <TouchableOpacity
          testID="vaccine-pdf-generate-btn"
          style={styles.primaryBtn}
          onPress={() => void handleGenerate()}
          accessibilityRole="button"
          accessibilityLabel={t('vaccinePdf.generateBtn')}
        >
          <Text style={styles.primaryBtnText}>{t('vaccinePdf.generateBtn')}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: t.color.surface.base },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: t.spacing[4],
      paddingVertical: 10,
    },
    backBtnSpacer: { minWidth: 44 },
    navTitle: {
      flex: 1,
      textAlign: 'center',
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      color: t.color.text.heading,
      fontWeight: t.type.heading2.fontWeight,
    },
    builderContent: {
      flex: 1,
      paddingHorizontal: t.spacing[5],
      paddingTop: t.spacing[6],
      gap: t.spacing[6],
    },
    builderBody: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
    },
    centerContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: t.spacing[6],
      gap: t.spacing[4],
    },
    generatingText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
    },
    resultTitle: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      color: t.color.text.heading,
      fontWeight: t.type.heading2.fontWeight,
      textAlign: 'center',
    },
    resultBody: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
    },
    primaryBtn: {
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      minHeight: t.button.primary.height,
      paddingHorizontal: 28,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },
  });
}
