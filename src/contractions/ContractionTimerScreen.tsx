/**
 * S1 / SC-C1: ContractionTimerScreen — the real-time timer screen.
 *
 * 1:1 UI TEMPLATE: KickCountCountingScreen.tsx, adapted per
 * contraction-logging-ui.md §3 + contraction-logging-behavior.md §2.
 *
 * Key invariants (all testable):
 *   INV-C3 — "หยุด" is ALWAYS enabled from second 1 (no minimum-duration gate).
 *   M2 — duration is WALL-CLOCK, re-derived from startedAt on every render
 *     (computeElapsedSecondsFromStart), NEVER a frozen in-memory tick.
 *   INV-C2 — the Start/Stop button does NOT change hue by elapsed duration;
 *     Running-state fill reuses the existing "selected" wash token, not a new
 *     "recording" alarm color. No pulsing/animation tied to elapsed time.
 *   M1 — interval echo line is fully ABSENT (not "—", not a placeholder) when
 *     no prior event exists.
 *   CT-9 / AC-SM-7 — a second "เริ่ม" while a draft exists is BLOCKED and
 *     routes back to the existing (running) draft; no second draft created.
 *   §7.1/§7.2 — disclaimer + fail-closed trigger-list slot always render.
 *
 * Security: never log duration/interval/note or any draft/event field.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate } from '../i18n/messages';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { useProfileSnapshot } from '../pregnancy/PregnancyProfileContext';
import { showPregnancyContent } from '../pregnancy/pregnancyContentGate';
import { saveDraft, loadDraft, clearDraft } from './contractionDraftStore';
import {
  startDraft,
  finalizeEvent,
  cancelDraft,
  canStartNewDraft,
  computeElapsedSecondsFromStart,
  computeInterval,
  isConsentGateOpen,
  isLossState,
  newDraftId,
} from './contractionLogic';
import { contractionSyncStore } from './contractionSyncStore';
import type { ContractionDraft } from './contractionTypes';
import { ContractionDisclaimer } from './ContractionDisclaimer';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ContractionTimer'>;

interface ContractionTimerScreenProps {
  /** EDD from PregnancyProfile (YYYY-MM-DD) — used to derive gestational week. */
  edd: string;
  /** Device's local civil date "YYYY-MM-DD" for gestational week derivation. */
  todayCivil: string;
  /** Returns "YYYY-MM-DDTHH:mm" floating-civil now. Injected for testability. */
  getCivilNow?: () => string;
  /** Whether the local general_health consent is granted (defense-in-depth gate). */
  generalHealthConsented: boolean;
}

function getCivilNowDefault(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

/** mm:ss while running; h:mm:ss at >=60min (§3.3 — no cap, no color change at any duration). */
function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${String(h)}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ContractionTimerScreen({
  edd,
  todayCivil,
  getCivilNow = getCivilNowDefault,
  generalHealthConsented,
}: ContractionTimerScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const navigation = useNavigation<Nav>();

  // Top-of-render loss guard (mirrors KickCountCountingScreen's G2-DELIV pattern).
  const snapshot = useProfileSnapshot();
  const lifecycle = snapshot?.lifecycle ?? null;
  const isLoss =
    isLossState(lifecycle) || (snapshot !== null && !showPregnancyContent(snapshot));
  const isSnapshotUnknown = snapshot === null;

  type Phase = 'loading' | 'running' | 'save-error';
  const [phase, setPhase] = useState<Phase>('loading');
  const [draft, setDraft] = useState<ContractionDraft | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const startTicker = useCallback(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = setInterval(() => {
      // M2: re-derive from startedAt every tick — never accumulate in-memory.
      setDraft((d) => {
        if (d) setElapsedSeconds(computeElapsedSecondsFromStart(d.startedAt, getCivilNowDefault()));
        return d;
      });
    }, 1000);
  }, []);

  const stopTicker = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (isLoss || isSnapshotUnknown) return;
    let cancelled = false;
    async function init(): Promise<void> {
      // Y-6 defense-in-depth: no draft may be created without consent granted.
      if (!isConsentGateOpen(generalHealthConsented)) {
        if (!cancelled) navigation.navigate('ContractionHistory');
        return;
      }
      try {
        const existing = await loadDraft();
        if (cancelled) return;
        // CT-9 / AC-SM-7: a draft already exists — route to it, never start a
        // second one.
        if (existing !== null && !canStartNewDraft(existing)) {
          setDraft(existing);
          setElapsedSeconds(computeElapsedSecondsFromStart(existing.startedAt, getCivilNow()));
          setPhase('running');
          startTicker();
          return;
        }
        const newDraft = startDraft({
          draftId: newDraftId(),
          startedAtCivil: getCivilNow(),
          edd,
          todayCivil,
        });
        await saveDraft(newDraft);
        if (cancelled) return;
        setDraft(newDraft);
        setElapsedSeconds(0);
        setPhase('running');
        startTicker();
      } catch {
        if (!cancelled) setPhase('save-error');
      }
    }
    init();
    return () => {
      cancelled = true;
      stopTicker();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStop = useCallback(async () => {
    if (!draft) return;
    stopTicker();
    const endedAt = getCivilNow();
    const event = finalizeEvent(draft, endedAt, 'timed');
    try {
      contractionSyncStore.enqueueCreate(event);
      await clearDraft();
      navigation.navigate('ContractionConfirmation', { eventId: event.id });
    } catch {
      setPhase('save-error');
    }
  }, [draft, getCivilNow, navigation, stopTicker]);

  const handleClose = useCallback(async () => {
    if (!draft) {
      navigation.goBack();
      return;
    }
    cancelDraft(draft);
    try {
      await clearDraft();
    } catch {
      /* best effort */
    }
    stopTicker();
    navigation.goBack();
  }, [draft, navigation, stopTicker]);

  const handleManualEntryLink = useCallback(() => {
    navigation.navigate('ContractionManualEntry');
  }, [navigation]);

  // ── Loss / unknown snapshot replacement (never shows timer content) ──────────
  if (isLoss || isSnapshotUnknown) {
    return (
      <View style={styles.lossContainer} testID="contraction-timer-loss">
        <Text style={styles.lossText}>{t('contraction.lossReplacement')}</Text>
        <TouchableOpacity
          style={styles.lossBackBtn}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.lossGoBack')}
          testID="contraction-timer-loss-back-btn"
        >
          <Text style={styles.lossBackBtnText}>{t('contraction.lossGoBack')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (phase === 'loading') {
    return (
      <View style={styles.container} testID="contraction-timer-loading">
        <Text style={styles.loadingText}>{t('home.loading')}</Text>
      </View>
    );
  }

  // Compute interval echo (§3.4/M1) — absent entirely if no prior event exists.
  const priorEvents = contractionSyncStore.getActiveEvents();
  const mostRecentPrior = priorEvents.length > 0 ? priorEvents[0] : null;
  const intervalSeconds =
    draft && mostRecentPrior ? computeInterval(draft.startedAt, mostRecentPrior.startedAt) : null;
  const intervalMinutes = intervalSeconds !== null ? Math.round(intervalSeconds / 60) : null;

  return (
    <View style={styles.container} testID="contraction-timer-screen">
      {/* Header: close · title · info */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel={t('contraction.deleteConfirmCancel')}
          testID="contraction-timer-close-btn"
          style={styles.headerBtn}
        >
          <Text style={styles.headerBtnText}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('contraction.navTitle')}</Text>
        <View style={styles.headerBtn} />
      </View>

      {/* Duration readout — re-derived from startedAt, never a frozen counter (M2) */}
      <Text
        style={styles.durationText}
        testID="contraction-timer-duration"
        accessibilityLabel={interpolate(t('contraction.startA11yRunning'), { sec: elapsedSeconds })}
      >
        {formatDuration(elapsedSeconds)}
      </Text>

      {/* Start/Stop control — running state always (this screen only mounts running) */}
      <TouchableOpacity
        style={styles.stopBtn}
        onPress={phase === 'save-error' ? undefined : handleStop}
        disabled={phase === 'save-error'}
        accessibilityRole="button"
        accessibilityLabel={interpolate(t('contraction.startA11yRunning'), { sec: elapsedSeconds })}
        testID="contraction-stop-btn"
      >
        <Text style={styles.stopBtnText}>{t('contraction.startBtnRunning')}</Text>
      </TouchableOpacity>

      {/* Interval echo — M1: fully absent if no prior event (not "—") */}
      {intervalMinutes !== null && (
        <Text style={styles.intervalText} testID="contraction-timer-interval">
          {interpolate(t('contraction.intervalLine'), { n: intervalMinutes })}
        </Text>
      )}

      {phase === 'save-error' && (
        <View style={styles.saveErrorPanel} testID="contraction-timer-save-error">
          <Text style={styles.saveErrorText}>{t('kick.saveError')}</Text>
        </View>
      )}

      {/* Manual entry link */}
      <TouchableOpacity
        style={styles.manualLink}
        onPress={handleManualEntryLink}
        accessibilityRole="button"
        accessibilityLabel={t('contraction.manualEntryLink')}
        testID="contraction-manual-entry-link"
      >
        <Text style={styles.manualLinkText}>{t('contraction.manualEntryLink')}</Text>
      </TouchableOpacity>

      {/* §7.1/§7.2: trigger-list slot (fail-closed) + disclaimer — always-on */}
      <ContractionDisclaimer />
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
    lossContainer: {
      flex: 1,
      backgroundColor: t.color.surface.base,
      alignItems: 'center',
      justifyContent: 'center',
      padding: t.spacing[4],
    },
    lossText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
      marginBottom: 24,
    },
    lossBackBtn: {
      backgroundColor: t.button.primary.bg,
      borderRadius: t.button.primary.radius,
      height: t.button.primary.height,
      minWidth: 160,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
    },
    lossBackBtnText: {
      fontFamily: t.type.label.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.onDark,
      fontWeight: t.type.label.fontWeight,
    },
    loadingText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      textAlign: 'center',
      marginTop: 40,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    headerBtn: {
      minWidth: 48,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerBtnText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: 24,
      color: t.color.text.heading,
    },
    headerTitle: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      lineHeight: t.type.heading2.lineHeight,
      fontWeight: t.type.heading2.fontWeight,
      color: t.color.text.heading,
    },
    // type.display, tabular-nums (§3.3) — static color regardless of duration value.
    durationText: {
      fontFamily: t.type.display.fontFamily,
      fontSize: t.type.display.size,
      fontWeight: t.type.display.fontWeight,
      color: t.color.text.heading,
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
      marginTop: 32,
      marginBottom: 24,
    },
    // Running-state fill reuses the existing "selected" wash token — NOT a new
    // "recording" alarm color (INV-C2, §3.2). Min 200dp tall (US-C9/M4).
    stopBtn: {
      backgroundColor: t.color.surface.wash.roselle,
      borderRadius: t.button.primary.radius,
      minHeight: 200,
      width: '100%',
      alignItems: 'center',
      justifyContent: 'center',
    },
    stopBtnText: {
      fontFamily: t.type.heading2.fontFamily,
      fontSize: t.type.heading2.size,
      fontWeight: '600',
      color: t.color.text.heading,
    },
    // Interval echo — plain type.body, text.primary (§3.4) — NEVER adjacent-
    // styled to a threshold; separated by spacing[4].
    intervalText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      lineHeight: t.type.body.lineHeight,
      color: t.color.text.primary,
      textAlign: 'center',
      marginTop: t.spacing[4],
    },
    saveErrorPanel: {
      backgroundColor: t.color.surface.subtle,
      borderRadius: t.radius.sm,
      padding: 12,
      marginTop: 16,
    },
    saveErrorText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
      textAlign: 'center',
    },
    manualLink: {
      alignItems: 'center',
      paddingVertical: 12,
      minHeight: 48,
      justifyContent: 'center',
      marginTop: 16,
    },
    manualLinkText: {
      fontFamily: t.type.body.fontFamily,
      fontSize: t.type.body.size,
      color: t.color.text.primary,
    },
  });
}
