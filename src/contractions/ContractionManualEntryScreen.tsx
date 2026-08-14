/**
 * S2 / SC-C-Manual: ContractionManualEntryScreen — manual back-entry.
 *
 * contraction-logging-ui.md §4: reuses the app's standardized combined
 * date+time bottom-sheet picker (@react-native-community/datetimepicker,
 * same component kick-count's history date-range picker already uses) for
 * `started_at` — NO typed date/time fields anywhere.
 *
 * Duration (mm:ss): no shared "drum scroller" component exists yet in this
 * codebase (grepped — only DateTimePicker is used app-wide for date/time
 * pickers). Built here as a stepper control (+/- taps, ≥48dp targets, no
 * typed numeric field) — same "no typed field" spirit as the date/time
 * picker, using the closest existing non-typed interaction pattern in the
 * repo (button taps) rather than inventing a new drum primitive. Flagged to
 * ux-ui-designer/design-reviewer: a true drum-scroller composition of the
 * HH:mm picker (§4.1) is the longer-term target: this MVP satisfies "no
 * typed field" without introducing an unreviewed new picker primitive.
 *
 * Validation (§4.2/§3.3, V-1..V-6): surfaced inline, calm, non-blaming.
 *   - duration range 0..86400 inclusive (0 IS valid — no floor).
 *   - not-future start (client-only soft-prompt, non-blocking "Use it anyway").
 *   - before week-36 gate / silenced lifecycle -> rejected on Save.
 *
 * S1 (§4.3): the event this screen produces is PIXEL-IDENTICAL to a timed
 * event everywhere in the app — entry_mode is purely internal.
 *
 * Security: never log duration/note or any draft/event field.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate } from '../i18n/messages';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { useProfileSnapshot } from '../pregnancy/PregnancyProfileContext';
import {
  validateManualEntry,
  computeGestationalWeekAtStart,
  finalizeEvent,
  newDraftId,
  computeInterval,
  isConsentGateOpen,
} from './contractionLogic';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionDraft } from './contractionTypes';
import { ContractionDisclaimer } from './ContractionDisclaimer';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ContractionManualEntry'>;

interface ContractionManualEntryScreenProps {
  generalHealthConsented: boolean;
}

function toCivil(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function nowCivil(): string {
  return toCivil(new Date());
}

export function ContractionManualEntryScreen({
  generalHealthConsented,
}: ContractionManualEntryScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const navigation = useNavigation<Nav>();
  const snapshot = useProfileSnapshot();

  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [minutes, setMinutes] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [showFutureWarning, setShowFutureWarning] = useState(false);
  const [confirmedFuture, setConfirmedFuture] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState(false);

  const durationSeconds = minutes * 60 + seconds;
  const hasDuration = minutes > 0 || seconds > 0;
  const canSave = startedAt !== null && hasDuration;

  const handlePickerChange = useCallback(
    (_event: DateTimePickerEvent, selected?: Date) => {
      if (Platform.OS === 'android') setShowPicker(false);
      if (!selected) return;
      const civil = toCivil(selected);
      setConfirmedFuture(false);
      if (civil > nowCivil()) {
        setStartedAt(civil);
        setShowFutureWarning(true);
      } else {
        setStartedAt(civil);
        setShowFutureWarning(false);
      }
    },
    [],
  );

  const bumpMinutes = useCallback((delta: number) => {
    setMinutes((m) => Math.min(59, Math.max(0, m + delta)));
  }, []);
  const bumpSeconds = useCallback((delta: number) => {
    setSeconds((s) => Math.min(59, Math.max(0, s + delta)));
  }, []);

  const handleUseAnyway = useCallback(() => {
    setConfirmedFuture(true);
    setShowFutureWarning(false);
  }, []);

  const handleSave = useCallback(async () => {
    if (!startedAt || !hasDuration) return;
    setErrorMsg(null);

    // V-2: client-only not-future soft-prompt — Save stays blocked until she
    // confirms "Use it anyway" (non-blocking pattern per §4.2).
    if (startedAt > nowCivil() && !confirmedFuture) {
      setShowFutureWarning(true);
      return;
    }

    const edd = snapshot?.edd ?? '';
    const gestationalWeekAtStart = edd
      ? computeGestationalWeekAtStart(edd, startedAt.split('T')[0]!)
      : 0;
    const lifecycle = snapshot?.lifecycle ?? null;

    const validation = validateManualEntry({
      startedAtCivil: startedAt,
      durationSeconds,
      nowCivil: nowCivil(),
      gestationalWeekAtStart,
      lifecycle,
    });

    if (!validation.valid) {
      if (validation.reason === 'before_min_week' || validation.reason === 'silenced_lifecycle') {
        setErrorMsg(t('contraction.manualOutOfGate'));
      } else if (validation.reason === 'started_at_future') {
        setShowFutureWarning(true);
      } else {
        setErrorMsg(t('contraction.manualOutOfGate'));
      }
      return;
    }

    // Y-6 defense-in-depth: no event may be committed without consent.
    if (!isConsentGateOpen(generalHealthConsented)) {
      navigation.navigate('ContractionHistory');
      return;
    }

    const draft: ContractionDraft = {
      localDraftId: newDraftId(),
      startedAt,
      gestationalWeekAtStart,
      note: null,
    };
    const event = finalizeEvent(draft, startedAt, 'manual', durationSeconds);

    try {
      contractionSyncStore.enqueueCreate(event);
      navigation.navigate('ContractionConfirmation', { eventId: event.id });
    } catch {
      setSaveError(true);
    }
  }, [
    confirmedFuture,
    durationSeconds,
    generalHealthConsented,
    hasDuration,
    navigation,
    snapshot,
    startedAt,
    t,
  ]);

  const handleCancel = useCallback(() => navigation.goBack(), [navigation]);

  // Interval echo, derived live from the picked startedAt (same rule as S1).
  const priorEvents = useMemo(() => contractionSyncStore.getActiveEvents(), []);
  const mostRecentPrior = priorEvents.length > 0 ? priorEvents[0] : null;
  const intervalSeconds =
    startedAt && mostRecentPrior ? computeInterval(startedAt, mostRecentPrior.startedAt) : null;
  const intervalMinutes = intervalSeconds !== null ? Math.round(intervalSeconds / 60) : null;

  return (
    <View style={styles.container} testID="contraction-manual-entry-screen">
      <Text style={styles.title}>{t('contraction.manualNavTitle')}</Text>

      <Text style={styles.fieldLabel}>{t('contraction.manualStartedAtLabel')}</Text>
      <TouchableOpacity
        style={styles.dateTimeBtn}
        onPress={() => setShowPicker((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={
          startedAt ? startedAt.replace('T', ' ') : t('contraction.manualDateTimeA11yEmpty')
        }
        testID="contraction-manual-datetime-btn"
      >
        <Text style={styles.dateTimeBtnText}>
          {startedAt ? startedAt.replace('T', '  ') : t('contraction.manualStartedAtPlaceholder')}
        </Text>
      </TouchableOpacity>
      {showPicker && (
        <DateTimePicker
          value={startedAt ? new Date(startedAt) : new Date()}
          mode="datetime"
          display={Platform.OS === 'ios' ? 'inline' : 'default'}
          onChange={handlePickerChange}
          testID="contraction-manual-datetime-picker"
        />
      )}

      {showFutureWarning && (
        <View style={styles.futureWarning} testID="contraction-manual-future-warning">
          <Text style={styles.futureWarningText}>{t('contraction.manualFutureTime')}</Text>
          <TouchableOpacity
            onPress={handleUseAnyway}
            accessibilityRole="button"
            accessibilityLabel={t('contraction.manualUseAnyway')}
            testID="contraction-manual-use-anyway-btn"
          >
            <Text style={styles.useAnywayText}>{t('contraction.manualUseAnyway')}</Text>
          </TouchableOpacity>
        </View>
      )}

      <Text style={styles.fieldLabel}>{t('contraction.manualDurationLabel')}</Text>
      <View style={styles.durationRow}>
        <View
          style={styles.drumCell}
          testID="contraction-manual-minutes-cell"
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t('contraction.manualDurationMinutesA11yLabel')}
          accessibilityValue={{
            text: interpolate(t('contraction.manualDurationMinutesA11yValue'), { min: minutes }),
            now: minutes,
            min: 0,
            max: 59,
          }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') bumpMinutes(1);
            else if (event.nativeEvent.actionName === 'decrement') bumpMinutes(-1);
          }}
        >
          <TouchableOpacity
            onPress={() => bumpMinutes(1)}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            testID="contraction-manual-minutes-up"
            style={styles.drumBtn}
          >
            <Text style={styles.drumBtnText}>▲</Text>
          </TouchableOpacity>
          <Text style={styles.drumValue}>{String(minutes).padStart(2, '0')}</Text>
          <TouchableOpacity
            onPress={() => bumpMinutes(-1)}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            testID="contraction-manual-minutes-down"
            style={styles.drumBtn}
          >
            <Text style={styles.drumBtnText}>▼</Text>
          </TouchableOpacity>
        </View>
        <View
          style={styles.drumCell}
          testID="contraction-manual-seconds-cell"
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t('contraction.manualDurationSecondsA11yLabel')}
          accessibilityValue={{
            text: interpolate(t('contraction.manualDurationSecondsA11yValue'), { sec: seconds }),
            now: seconds,
            min: 0,
            max: 59,
          }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') bumpSeconds(1);
            else if (event.nativeEvent.actionName === 'decrement') bumpSeconds(-1);
          }}
        >
          <TouchableOpacity
            onPress={() => bumpSeconds(1)}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            testID="contraction-manual-seconds-up"
            style={styles.drumBtn}
          >
            <Text style={styles.drumBtnText}>▲</Text>
          </TouchableOpacity>
          <Text style={styles.drumValue}>{String(seconds).padStart(2, '0')}</Text>
          <TouchableOpacity
            onPress={() => bumpSeconds(-1)}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            testID="contraction-manual-seconds-down"
            style={styles.drumBtn}
          >
            <Text style={styles.drumBtnText}>▼</Text>
          </TouchableOpacity>
        </View>
      </View>

      {intervalMinutes !== null && (
        <Text style={styles.intervalText} testID="contraction-manual-interval">
          {interpolate(t('contraction.intervalLine'), { n: intervalMinutes })}
        </Text>
      )}

      {errorMsg && (
        <Text style={styles.errorText} testID="contraction-manual-error">
          {errorMsg}
        </Text>
      )}

      {saveError && (
        <Text style={styles.errorText} testID="contraction-manual-save-error">
          {t('kick.saveError')}
        </Text>
      )}

      <ContractionDisclaimer />

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.cancelBtn}
          onPress={handleCancel}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.manualCancelBtn')}
          testID="contraction-manual-cancel-btn"
        >
          <Text style={styles.cancelBtnText}>{t('contraction.manualCancelBtn')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.saveBtn, !canSave && styles.saveBtnDisabled]}
          onPress={canSave ? handleSave : undefined}
          disabled={!canSave}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.manualSaveBtn')}
          accessibilityState={{ disabled: !canSave }}
          testID="contraction-manual-save-btn"
        >
          <Text style={styles.saveBtnText}>{t('contraction.manualSaveBtn')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: t.color.surface.base,
      padding: t.spacing[4],
    },
    title: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      fontWeight: t.type.heading2.fontWeight,
      color: t.color.text.heading,
      marginBottom: 16,
    },
    fieldLabel: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.label.size,
      lineHeight: t.type.label.lineHeight,
      fontWeight: t.type.label.fontWeight,
      color: t.color.text.botanical,
      marginBottom: 8,
      marginTop: 12,
    },
    dateTimeBtn: {
      backgroundColor: t.input.bg,
      borderWidth: 1,
      borderColor: t.input.border.default,
      borderRadius: t.radius.sm,
      paddingHorizontal: 12,
      minHeight: 48,
      justifyContent: 'center',
    },
    dateTimeBtnText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.heading,
      fontVariant: ['tabular-nums'],
    },
    futureWarning: {
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.sm,
      padding: 12,
      marginTop: 8,
    },
    futureWarningText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      marginBottom: 8,
    },
    useAnywayText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.heading,
      fontWeight: t.type.label.fontWeight,
    },
    durationRow: {
      flexDirection: 'row',
      gap: 12,
    },
    drumCell: {
      minWidth: 64,
      minHeight: 48,
      alignItems: 'center',
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.sm,
      paddingVertical: 4,
    },
    drumBtn: {
      minWidth: 48,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
    },
    drumBtnText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: 16,
      color: t.color.text.primary,
    },
    drumValue: {
      fontFamily: t.type.display.fontFamily,
      fontSize: t.type.heading2.size,
      fontWeight: '600',
      color: t.color.text.heading,
      fontVariant: ['tabular-nums'],
    },
    intervalText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      marginTop: 16,
    },
    errorText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      marginTop: 8,
    },
    actions: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 'auto',
    },
    cancelBtn: {
      flex: 1,
      borderWidth: 1,
      borderColor: t.button.secondary.border,
      borderRadius: t.button.secondary.radius,
      height: t.button.primary.height,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cancelBtnText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.button.secondary.text,
    },
    saveBtn: {
      flex: 1,
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      height: t.button.primary.height,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // §4.1 disabled Save: reuses the established scrim.amber disabled-CTA
    // overlay token (same one KickCountCountingScreen's saveBtnDisabled
    // pattern is documented against) — not a new bespoke color.
    saveBtnDisabled: {
      backgroundColor: t.scrim.amber,
    },
    saveBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },
  });
}
