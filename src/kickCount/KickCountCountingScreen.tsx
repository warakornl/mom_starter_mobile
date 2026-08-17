/**
 * SC-K1: KickCountCountingScreen — the active counting screen.
 *
 * Key invariants (all testable):
 *   K-5b / INV-K2: the ONLY thing that changes between count=3 and count=10
 *     is the number displayed in the progress counter. No color, icon, animation,
 *     sound, or other UI element changes when reaching/passing 10.
 *   INV-K3: "เสร็จสิ้น" is ALWAYS enabled (B1) — never disabled, never hidden,
 *     never highlighted when count reaches 10.
 *   K-5d: safety strip text is static, generic, no "10" or time window.
 *   INV-K6: safety strip + disclaimer appear every render.
 *   −1 button: disabled at count=0 BUT visual appearance is IDENTICAL to count≥1
 *     (no dimming, no opacity change — only lack of press feedback — K-5b).
 *
 * SC-K1-LG leave-guard:
 *   Shown when X (close) or "ยกเลิก" is pressed with count ≥ 1.
 *   3 actions: finalize + save / continue / cancel + discard.
 *   No auto-dismiss (WCAG 2.2.1).
 *
 * Draft persistence (Y4):
 *   Every tap and undo persists the draft to expo-secure-store via saveDraft().
 *   If persist fails → save-error state shown (count NOT lost from memory).
 *
 * SC-K2 (draft resume sheet) is rendered here when hasDraft=true on mount.
 *
 * Security: never log movementCount or any draft field (K-8 MOTHER-health).
 */

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  Alert,
  AccessibilityInfo,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { useT } from '../i18n/LanguageContext';
import { interpolate } from '../i18n/messages';
import { saveDraft, loadDraft, clearDraft } from './kickCountDraftStore';
import { createSerialSaveQueue } from './serialSaveQueue';
import {
  finalizeSession,
  cancelSession,
  computeGestationalWeekAtStart,
  getProgressDisplay,
  createTapHandler,
  createUndoHandler,
  isConsentGateOpen,
  newDraftId,
} from './kickCountLogic';
import { kickCountSyncStore } from './kickCountSyncStore';
import { createKickCountSyncClient } from '../sync/syncClient';
import { executePush } from '../sync/pushOrchestrator';
import type { KickCountDraft } from './kickCountTypes';
import type { TokenStorage } from '../auth/tokenStorage';
import { SafetyStrip } from './KickCountHomeScreen';
import { timerStyleTokens } from './kickCountTimerStyleTokens';
import { isLossState } from './kickCountLogic';
import { useProfileSnapshot } from '../pregnancy/PregnancyProfileContext';
import { showPregnancyContent } from '../pregnancy/pregnancyContentGate';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { BackButton } from '../components/BackButton';
import { CloseIcon } from '../icons/CloseIcon';
// ─── Props ────────────────────────────────────────────────────────────────────

interface KickCountCountingScreenProps {
  /** EDD from PregnancyProfile (YYYY-MM-DD) — used to derive gestational week. */
  edd: string;
  /** Device's local civil date "YYYY-MM-DD" for gestational week derivation. */
  todayCivil: string;
  /**
   * Returns "YYYY-MM-DDTHH:mm" floating-civil now for startedAt / endedAt.
   * Injected for testability (real impl: new Date()).
   */
  getCivilNow?: () => string;
  /**
   * Returns monotonic ms for duration computation (default: Date.now()).
   * Use performance.now() in production for DST safety (B.3).
   */
  getMonotonicMs?: () => number;
  /**
   * Y-6 / appsec-1.3: consent defense-in-depth.
   * The primary gate is in KickCountHomeScreen (B.2/K-8). This is a secondary
   * assertion — if the user somehow reaches this screen without consent granted
   * (e.g. deep link, race condition), the screen must NOT create/persist a draft.
   *
   * Required — always pass from the navigator (which reads the consent store).
   * The gate is fail-safe (isConsentGateOpen): only an explicit `true` opens it.
   */
  generalHealthConsented: boolean;
  /**
   * Y-2: sync push after finalize.
   * Shared secure token storage — used to get the access token for push.
   * Optional: if not provided, push is skipped (no-op, data stays local).
   */
  tokenStorage?: TokenStorage;
  /**
   * Y-2: API base URL for sync push endpoint.
   * Optional: if not provided, push is skipped.
   */
  apiBaseUrl?: string;
}

type Nav = NativeStackNavigationProp<RootStackParamList, 'KickCountCounting'>;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getCivilNowDefault(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function KickCountCountingScreen({
  edd,
  todayCivil,
  getCivilNow = getCivilNowDefault,
  getMonotonicMs = () => Date.now(),
  generalHealthConsented,
  tokenStorage,
  apiBaseUrl,
}: KickCountCountingScreenProps) {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);
  const navigation = useNavigation<Nav>();
  // Draft-resume sheet's nav bar is position:absolute/top:0 (design: it floats
  // above vertically-centered sheet content) — a SafeAreaView's inset is applied
  // as padding on itself and is NOT respected by absolutely-positioned children
  // anchored to top:0 of the border box, so that one bar needs its own explicit
  // inset via useSafeAreaInsets rather than relying on the wrapping SafeAreaView.
  const insets = useSafeAreaInsets();

  // ── G2-DELIV: in-screen loss predicate (D-G2, loss-gates-functional.md §2 Gate 2) ─
  // Sources lifecycle from PregnancyProfileContext DIRECTLY — not from a navigator prop.
  // This makes the guard invariant to entry path and immune to the GAP-2 default bug.
  // Live counting renders ONLY when snapshot !== null AND lifecycle === 'pregnant'.
  const snapshot = useProfileSnapshot();
  const lifecycle = snapshot?.lifecycle ?? null;

  // Top-of-render loss guard — runs BEFORE any draft/session hook so no in_progress
  // draft can be created in loss state (K-8). The guard returns JSX here so hooks
  // below are still called unconditionally (Rules of Hooks), but the effect skips via
  // its own lifecycle guard.
  //
  // C-1.1 (stop-pregnancy-tracking-change-spec.md §0.1 / AC-STOP-9c): the guard
  // ALSO fires when lifecycle='pregnant' but general_health consent is
  // missing/withdrawn — a second, independent suppression trigger that must
  // fire without waiting for lifecycle to become 'ended'. isLossState(lifecycle)
  // still covers the classic loss/ended case; the consent trigger is added via
  // showPregnancyContent's inverse (raw snapshot — never `?? true`).
  const isLoss =
    isLossState(lifecycle) ||
    (snapshot !== null && !showPregnancyContent(snapshot));
  const isSnapshotUnknown = snapshot === null;

  // ── State ────────────────────────────────────────────────────────────────────
  type InitPhase = 'loading' | 'draft-resume' | 'counting' | 'saving' | 'save-error';
  const [phase, setPhase] = useState<InitPhase>('loading');
  const [draft, setDraft] = useState<KickCountDraft | null>(null);
  const [showLeaveGuard, setShowLeaveGuard] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sessionStartMsRef = useRef<number>(0);

  // Y-5: single serial queue — all saveDraft() calls go through this to prevent
  // concurrent keychain writes from resolving out-of-order and overwriting a
  // newer count with an older one.
  const enqueueWrite = useRef(createSerialSaveQueue()).current;

  // ── Init (load or create draft) ──────────────────────────────────────────────
  useEffect(() => {
    // G2-DELIV top-of-effect guard: loss/unknown → skip ALL async init (K-8).
    // Draft/session creation is prohibited in loss state or unknown snapshot.
    // Live counting is only allowed when snapshot is affirmatively known pregnant.
    if (isLoss || isSnapshotUnknown) {
      return;
    }
    let cancelled = false;
    async function init() {
      // Y-6 / appsec-1.3: consent defense-in-depth.
      // Primary gate is in KickCountHomeScreen (B.2/K-8). This guard catches
      // any race condition or deep-link bypass — no draft must be created or
      // persisted without generalHealthConsented=true (PDPA health data).
      if (!isConsentGateOpen(generalHealthConsented)) {
        if (!cancelled) {
          navigation.navigate('KickCountHome');
        }
        return;
      }
      try {
        const existing = await loadDraft();
        if (cancelled) return;
        if (existing) {
          // Y4: existing draft → show resume sheet (draft-resume phase)
          setDraft(existing);
          setPhase('draft-resume');
          // Compute elapsed from start monotonic (resumed session)
          const elapsed = Math.floor((getMonotonicMs() - existing.sessionStartMonotonicMs) / 1000);
          setElapsedSeconds(Math.max(0, elapsed));
        } else {
          // Create new draft
          const newDraft: KickCountDraft = {
            localDraftId: newDraftId(),
            startedAt: getCivilNow(),
            movementCount: 0,
            targetCount: 10,
            gestationalWeekAtStart: computeGestationalWeekAtStart(edd, todayCivil),
            sessionStartMonotonicMs: getMonotonicMs(),
            note: null,
          };
          await saveDraft(newDraft);
          if (cancelled) return;
          setDraft(newDraft);
          sessionStartMsRef.current = newDraft.sessionStartMonotonicMs;
          setPhase('counting');
          startTimer();
        }
      } catch {
        // loadDraft / saveDraft failed — start in-memory without persistence
        // (the draft is lost on kill, but we still allow counting — SC-K1 save-error)
        const newDraft: KickCountDraft = {
          localDraftId: newDraftId(),
          startedAt: getCivilNow(),
          movementCount: 0,
          targetCount: 10,
          gestationalWeekAtStart: computeGestationalWeekAtStart(edd, todayCivil),
          sessionStartMonotonicMs: getMonotonicMs(),
          note: null,
        };
        if (!cancelled) {
          setDraft(newDraft);
          sessionStartMsRef.current = newDraft.sessionStartMonotonicMs;
          setPhase('save-error'); // initial load failed
          startTimer();
        }
      }
    }
    init();
    return () => {
      cancelled = true;
      stopTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startTimer() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
  }

  function stopTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  // ── SC-K2 resume actions ──────────────────────────────────────────────────────

  const handleResume = useCallback(() => {
    if (!draft) return;
    sessionStartMsRef.current = draft.sessionStartMonotonicMs;
    setPhase('counting');
    startTimer();
  }, [draft]);

  const handleDraftFinalize = useCallback(async () => {
    if (!draft) return;
    await handleFinalize(draft);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDraftDiscard = useCallback(async () => {
    cancelSession(draft!);
    try { await clearDraft(); } catch { /* best effort */ }
    navigation.navigate('KickCountHome');
  }, [draft, navigation]);

  // ── Tap (+1) ──────────────────────────────────────────────────────────────────

  // Y-7 rapid-tap fix: the handler uses the FUNCTIONAL-updater form via
  // createTapHandler, so taps within one render frame each compose on the LATEST
  // draft (not a stale closure snapshot that dropped counts). setDraft/setPhase are
  // stable setters and enqueueWrite is a stable ref → handleTap is stable.
  const handleTap = useMemo(
    () => createTapHandler({
      setDraft,
      persist: (d) => enqueueWrite(() => saveDraft(d)),
      onSaved: () => setPhase('counting'),
      onError: () => setPhase('save-error'),
    }),
    [enqueueWrite],
  );

  // ── Undo (−1, floor 0) ────────────────────────────────────────────────────────

  // Same functional-updater fix as handleTap: rapid undos — and undos interleaved
  // with queued taps — compose on the LATEST draft (no stale-closure drop, no
  // clobber of composed tap counts). Floors at 0 (no-op/no persist at count 0).
  const handleUndo = useMemo(
    () => createUndoHandler({
      setDraft,
      persist: (d) => enqueueWrite(() => saveDraft(d)),
      onSaved: () => setPhase('counting'),
      onError: () => setPhase('save-error'),
    }),
    [enqueueWrite],
  );

  // ── Finalize ──────────────────────────────────────────────────────────────────

  const handleFinalize = useCallback(async (currentDraft: KickCountDraft) => {
    stopTimer();
    setPhase('saving');
    const endMs = getMonotonicMs();
    const endedAt = getCivilNow();
    const session = finalizeSession(currentDraft, endMs, endedAt);
    try {
      // INSERT immutable completed row in local store
      // K-7 prod-gate: note is always null in MVP (no note UI).
      // DO NOT wire note input + push together until note_cipher AES-GCM encryption
      // is implemented (appsec-engineer, Backlog encryption). Pushing plaintext note
      // would violate K-7. The guard is also tested in syncClient.test.ts.
      kickCountSyncStore.enqueueCreate(session);
      // Clear draft from encrypted store (crypto-shred)
      await clearDraft();
      // Y-2: push to server immediately after finalize (fire-and-forget).
      // History is still visible from local store even if push fails
      // (kickCountSyncStore re-enqueues on failure — no silent data loss).
      if (tokenStorage && apiBaseUrl) {
        const tokens = await tokenStorage.load().catch(() => null);
        if (tokens?.accessToken) {
          const client = createKickCountSyncClient(apiBaseUrl, kickCountSyncStore);
          // executePush drains queue, pushes, re-enqueues on fail (no silent loss)
          await executePush(
            kickCountSyncStore,
            client,
            tokens.accessToken,
            // UUID-like idempotency key from session id (stable for retry)
            session.id,
          );
        }
      }
      navigation.navigate('KickCountSummary', { sessionId: session.id });
    } catch {
      setPhase('save-error');
    }
  }, [getCivilNow, getMonotonicMs, navigation, tokenStorage, apiBaseUrl]);

  const handleEndSessionPress = useCallback(() => {
    if (!draft) return;
    handleFinalize(draft);
  }, [draft, handleFinalize]);

  // ── Cancel / Leave Guard ──────────────────────────────────────────────────────

  const handleCancelPress = useCallback(() => {
    if (!draft) return;
    if (draft.movementCount === 0) {
      // count=0: cancel immediately, no guard (no data at risk)
      cancelSession(draft);
      clearDraft().catch(() => {});
      navigation.navigate('KickCountHome');
    } else {
      setShowLeaveGuard(true);
    }
  }, [draft, navigation]);

  const handleLeaveGuardSave = useCallback(() => {
    setShowLeaveGuard(false);
    if (!draft) return;
    handleFinalize(draft);
  }, [draft, handleFinalize]);

  const handleLeaveGuardContinue = useCallback(() => {
    setShowLeaveGuard(false);
  }, []);

  const handleLeaveGuardDiscard = useCallback(async () => {
    setShowLeaveGuard(false);
    stopTimer();
    cancelSession(draft!);
    try { await clearDraft(); } catch { /* best effort */ }
    navigation.navigate('KickCountHome');
  }, [draft, navigation]);

  // ── G2-DELIV: full-page loss replacement (lifecycle='ended' or snapshot unknown) ─
  // Renders BEFORE any draft/phase check so no counting UI ever shows in loss.
  // "ฟีเจอร์นี้ไม่พร้อมใช้งานในขณะนี้" — calm, non-alarming (OQ-PP7 deferred).
  // One "กลับ" button navigates back. No count, no timer, no tap area, no draft.

  if (isLoss || isSnapshotUnknown) {
    return (
      <SafeAreaView style={styles.lossContainer} edges={['top', 'bottom']} testID="kick-counting-loss">
        <Text style={styles.lossText}>{t('kick.lossReplacement')}</Text>
        <TouchableOpacity
          style={styles.lossBackBtn}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel={t('kick.lossGoBack')}
          testID="kick-counting-loss-back-btn"
        >
          <Text style={styles.lossBackBtnText}>{t('kick.lossGoBack')}</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // ── Draft resume sheet (SC-K2) ────────────────────────────────────────────────

  if (phase === 'loading') {
    return (
      <SafeAreaView style={styles.container} edges={['top']} testID="kick-counting-loading">
        <View style={styles.navBar}>
          <BackButton testID="kick-counting-back-btn" onPress={() => navigation.goBack()} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('kick.navTitle')}
          </Text>
        </View>
        <Text style={styles.loadingText}>{t('home.loading')}</Text>
      </SafeAreaView>
    );
  }

  if (phase === 'draft-resume' && draft) {
    const mins = Math.floor(elapsedSeconds / 60);
    return (
      <SafeAreaView style={styles.draftResumeContainer} edges={['top', 'bottom']} testID="kick-draft-resume-sheet">
        <View style={[styles.draftNavBar, { paddingTop: insets.top + theme.spacing[4] }]}>
          <BackButton testID="kick-counting-back-btn" onPress={() => navigation.goBack()} />
          <Text style={styles.navTitle} role="heading" aria-level={1}>
            {t('kick.navTitle')}
          </Text>
        </View>
        <Text style={styles.draftSheetTitle}>{t('kick.draftSheetTitle')}</Text>
        <Text style={styles.draftSummaryText}>
          {interpolate(t('kick.draftSummary'), { n: draft.movementCount, min: mins })}
        </Text>
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={handleResume}
          accessibilityRole="button"
          accessibilityLabel={t('kick.draftResume')}
          testID="kick-draft-resume-btn"
        >
          <Text style={styles.primaryBtnText}>{t('kick.draftResume')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={handleDraftFinalize}
          accessibilityRole="button"
          accessibilityLabel={t('kick.draftFinalize')}
          testID="kick-draft-finalize-btn"
        >
          <Text style={styles.secondaryBtnText}>{t('kick.draftFinalize')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.quietBtn}
          onPress={handleDraftDiscard}
          accessibilityRole="button"
          accessibilityLabel={t('kick.draftDiscard')}
          testID="kick-draft-discard-btn"
        >
          <Text style={styles.quietBtnText}>{t('kick.draftDiscard')}</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // ── Counting screen (SC-K1) ───────────────────────────────────────────────────

  const count = draft?.movementCount ?? 0;
  const progressData = getProgressDisplay(count, 10);
  const elapsedStr = formatElapsed(elapsedSeconds);
  const isUndoDisabled = count === 0;
  const isSaving = phase === 'saving';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']} testID="kick-counting-screen">
      {/*
        ── Top nav bar (back-button-standard.md) ──────────────────────────────
        AMBIGUITY NOTE (flagged for design/product review): this screen has no
        neutral "go to previous screen" affordance separate from "cancel the
        in-progress count" — the ONLY way to leave mid-session is to
        cancel/finalize. To avoid a second, differently-behaved exit control
        that could let the mother lose her count silently, the standardized
        ‹ BackButton is wired to the EXACT SAME handleCancelPress used by the
        existing bottom-bar "ยกเลิก" button: count=0 discards immediately
        (nothing at risk), count≥1 opens the SC-K1-LG leave-guard modal
        (finalize+save / continue / discard). This preserves the safety gate
        exactly — it does not bypass it via a second, unguarded exit path.

        DESIGN (design-reviewer): on the ACTIVE-COUNT render only, the affordance
        is a ✕ CloseIcon — NOT the ‹ BackButton. A ‹ glyph reads as a safe pop,
        which miscommunicates an action that can discard the in-progress count
        (owner's rule: close=✕ when progress may be lost). It is wired to the
        SAME handleCancelPress, so the leave-guard behaviour is byte-identical.
        Other kick states (loading / draft-resume) keep ‹.
      */}
      <View style={styles.navBar}>
        <TouchableOpacity
          testID="kick-counting-back-btn"
          style={styles.closeBtn}
          onPress={handleCancelPress}
          accessibilityRole="button"
          accessibilityLabel={t('kick.cancelA11y')}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          activeOpacity={0.6}
        >
          {/*
            color: text.primary (roselle-700) — matches every other CloseIcon in
            the app (WeeklyMilestoneSheet is the closest analog: a full-screen
            top-bar close) and gives more dark-mode contrast headroom than the
            BackButton's amber-700 would (design-reviewer 🟡).
          */}
          <CloseIcon color={theme.color.text.primary} size={24} />
        </TouchableOpacity>
        <Text style={styles.navTitle} role="heading" aria-level={1}>
          {t('kick.navTitle')}
        </Text>
      </View>
      {/* ── Timer ─────────────────────────────────────────────────────────────── */}
      <Text
        style={styles.timerText}
        accessibilityLabel={interpolate(t('kick.timerA11y'), { time: elapsedStr })}
        accessibilityLiveRegion="none" // timer not announced every second
      >
        {elapsedStr}
      </Text>
      <Text style={styles.timerLabel}>{t('kick.timeElapsed')}</Text>

      {/* ── Progress counter (K-5b: ONLY the number changes between count=3/10) ── */}
      <View style={styles.progressContainer}>
        {/*
          K-5b invariant: count=3 and count=10 produce identical view hierarchy
          and styling — only the text value of the count number differs.
          No ring, no dots, no bar, no status color.

          Y-1 / K-5b SR fix: the countNumber already carries the full SR label
          "นับได้ N ครั้ง" via progressA11y. The divider+targetNumber+countUnit
          are hidden from screen readers so SR hears ONLY "นับได้ N ครั้ง" and
          never the bare "/10 ครั้ง" fraction.
        */}
        <Text
          style={styles.countNumber}
          accessibilityLabel={interpolate(t('kick.progressA11y'), { n: count })}
          accessibilityRole="text"
          accessibilityLiveRegion="polite" // announce on count change (polite — not assertive)
        >
          {count}
        </Text>
        {/* Y-1: hidden from SR — divider is purely visual */}
        <View
          style={styles.divider}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        />
        {/* Y-1: hidden from SR — "/10" is visual context, not an SR announcement */}
        <Text
          style={styles.targetNumber}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          {progressData.targetCount}
        </Text>
        {/* Y-1: hidden from SR — "ครั้ง" after targetNumber would be confusing duplicate */}
        <Text
          style={styles.countUnit}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          ครั้ง
        </Text>
      </View>

      {/* ── Tap button ─────────────────────────────────────────────────────────── */}
      <TouchableOpacity
        style={[styles.tapArea, isSaving && styles.tapAreaDisabled]}
        onPress={isSaving ? undefined : handleTap}
        disabled={isSaving}
        accessibilityRole="button"
        accessibilityLabel={interpolate(t('kick.tapA11y'), { n: count })}
        testID="kick-tap-btn"
        activeOpacity={0.97}
      >
        <Text style={styles.tapLabel}>{t('kick.tapLabel')}</Text>
        <Text style={styles.tapSublabel}>{t('kick.tapSublabel')}</Text>
      </TouchableOpacity>

      {/* Save error inline */}
      {phase === 'save-error' && (
        <View style={styles.saveErrorPanel} testID="kick-save-error">
          <Text style={styles.saveErrorText}>{t('kick.saveError')}</Text>
        </View>
      )}

      {/* ── −1 undo button (disabled at count=0 — visual appearance IDENTICAL) ── */}
      {/*
        K-5b: count=0 → button is not interactive BUT its visual appearance
        (size, color rose/700, opacity) MUST be identical to count≥1.
        Users learn it's disabled from absence of press feedback only.
      */}
      <TouchableOpacity
        style={styles.undoBtn}
        onPress={isUndoDisabled ? undefined : handleUndo}
        disabled={isUndoDisabled}
        accessibilityRole="button"
        accessibilityLabel={t('kick.undoA11y')}
        accessibilityState={{ disabled: isUndoDisabled }}
        testID="kick-undo-btn"
        activeOpacity={isUndoDisabled ? 1 : 0.7}
      >
        {/* K-5b: text color is IDENTICAL at count=0 and count≥1 (no dim) */}
        <Text style={styles.undoBtnText}>{t('kick.undoBtn')}</Text>
      </TouchableOpacity>

      {/* ── Safety strip (K-5d always-on) ──────────────────────────────────────── */}
      <SafetyStrip t={t} />

      {/* ── Bottom action bar (B1: "เสร็จสิ้น" always-on, always enabled) ───────── */}
      <View style={styles.bottomBar}>
        <TouchableOpacity
          style={styles.cancelBottomBtn}
          onPress={handleCancelPress}
          accessibilityRole="button"
          accessibilityLabel={t('kick.cancelA11y')}
          testID="kick-cancel-btn"
        >
          <Text style={styles.cancelBottomBtnText}>{t('kick.cancelBtn')}</Text>
        </TouchableOpacity>

        {/*
          B1: "เสร็จสิ้น" ALWAYS enabled — never disabled, never hidden.
          Not highlighted/animated when count reaches 10 (INV-K3).
        */}
        <TouchableOpacity
          style={[styles.endSessionBtn, isSaving && styles.endSessionBtnSaving]}
          onPress={isSaving ? undefined : handleEndSessionPress}
          accessibilityRole="button"
          accessibilityLabel={t('kick.endSessionA11y')}
          testID="kick-end-session-btn"
          // B1: never disabled — accessible at all times
          accessibilityState={{ disabled: false }}
        >
          {isSaving ? (
            <Text style={styles.endSessionBtnText}>…</Text>
          ) : (
            <Text style={styles.endSessionBtnText}>{t('kick.endSessionBtn')}</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* ── SC-K1-LG Leave Guard modal ──────────────────────────────────────────── */}
      <Modal
        visible={showLeaveGuard}
        transparent
        animationType="fade"
        onRequestClose={handleLeaveGuardContinue} // Android back = continue
        testID="kick-leave-guard-modal"
      >
        <View style={styles.leaveGuardOverlay}>
          <View style={styles.leaveGuardCard}>
            <Text style={styles.leaveGuardTitle}>{t('kick.leaveGuardTitle')}</Text>
            <Text style={styles.leaveGuardBody}>
              {interpolate(t('kick.leaveGuardBody'), {
                n: count,
                time: elapsedStr,
              })}
            </Text>
            {/* No auto-dismiss (WCAG 2.2.1) */}
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleLeaveGuardSave}
              accessibilityRole="button"
              accessibilityLabel={t('kick.leaveGuardSave')}
              testID="kick-leave-guard-save-btn"
            >
              <Text style={styles.primaryBtnText}>{t('kick.leaveGuardSave')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handleLeaveGuardContinue}
              accessibilityRole="button"
              accessibilityLabel={t('kick.leaveGuardContinue')}
              testID="kick-leave-guard-continue-btn"
            >
              <Text style={styles.secondaryBtnText}>{t('kick.leaveGuardContinue')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.quietBtn}
              onPress={handleLeaveGuardDiscard}
              accessibilityRole="button"
              accessibilityLabel={t('kick.leaveGuardDiscard')}
              testID="kick-leave-guard-discard-btn"
            >
              <Text style={styles.quietBtnText}>{t('kick.leaveGuardDiscard')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  // ── G2-DELIV: loss replacement screen ──────────────────────────────────────
  lossContainer: {
    flex: 1,
    backgroundColor: t.color.surface.base,   // #FBF6F1 ivory-100
    alignItems: 'center',
    justifyContent: 'center',
    padding: t.spacing[4],                   // 16dp
  },
  lossText: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.body.size,              // 15sp
    lineHeight: t.type.body.lineHeight,      // 25
    color: t.color.text.primary,             // #7A3A52 roselle-700
    textAlign: 'center',
    marginBottom: 24,
  },
  lossBackBtn: {
    backgroundColor: t.button.primary.bg,   // #9A5F0A amber-700
    borderRadius: t.button.primary.radius,  // 12dp
    height: t.button.primary.height,        // 52dp
    minWidth: 160,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  lossBackBtnText: {
    fontFamily: t.type.label.fontFamily,    // Sarabun-SemiBold
    fontSize: t.type.body.size,             // 15sp
    color: t.color.text.onDark,             // #FFFFFF
    fontWeight: t.type.label.fontWeight,    // '600'
  },
  // ── Main counting screen ────────────────────────────────────────────────────
  container: {
    flex: 1,
    backgroundColor: t.color.surface.base,   // #FBF6F1 ivory-100
    padding: t.spacing[4],                   // 16dp
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: -t.spacing[4],         // cancel container padding — full-bleed bar
    paddingHorizontal: t.spacing[4],         // 16dp
    marginBottom: t.spacing[2],              // 8dp
  },
  // Active-count ✕ close affordance — matches BackButton's 48dp touch target
  // (design: ✕ not ‹ because pressing it may discard the in-progress count).
  closeBtn: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  navTitle: {
    flex: 1,
    color: t.color.text.heading,
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    fontWeight: t.type.heading2.fontWeight,
  },
  loadingText: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.body.size,              // 15sp
    color: t.color.text.primary,             // #7A3A52 roselle-700
    textAlign: 'center',
    marginTop: 40,
  },
  // Timer — prominent secondary stat.
  // fontFamily: 'monospace' only resolves to a real monospace typeface on
  // Android — iOS silently falls back to the system default (no tabular
  // alignment, and it isn't ห้องแม่'s Sarabun family either). Use the
  // cross-platform Sarabun-SemiBold display token instead; tabular figures
  // aren't required here (mm:ss is fixed-width enough at this size) and this
  // keeps typography consistent with the rest of the screen.
  timerText: {
    fontSize: timerStyleTokens.timerFontSize,
    fontFamily: t.type.display.fontFamily,   // Sarabun-SemiBold (was Android-only 'monospace')
    color: t.color.text.heading,             // #4A2230 roselle-900 (from ink)
    textAlign: 'center',
    marginTop: 16,
  },
  timerLabel: {
    fontFamily: t.type.caption.fontFamily,   // Sarabun-Regular
    fontSize: t.type.caption.size,           // 13sp
    color: t.color.text.primary,             // #7A3A52 roselle-700
    textAlign: 'center',
    marginBottom: 16,
  },
  // Progress counter (K-5b: IDENTICAL styling regardless of count value — INV-K2)
  progressContainer: {
    alignItems: 'center',
    marginVertical: 8,
  },
  countNumber: {
    // type.display: Sarabun-SemiBold 32sp — STATIC colour (roselle-900) regardless of count
    fontFamily: t.type.display.fontFamily,   // Sarabun-SemiBold
    fontSize: 56,                             // larger than type.display for hero counter
    fontWeight: t.type.display.fontWeight,   // '600'
    color: t.color.text.heading,             // #4A2230 roselle-900 — STATIC (INV-K2)
    lineHeight: 66,
  },
  divider: {
    width: 48,
    height: 1.5,
    backgroundColor: t.color.surface.divider, // #E8DDD5 (from #9B9B9B)
    marginVertical: 4,
  },
  targetNumber: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.bodyLarge.size,         // 17sp
    color: t.color.text.primary,             // #7A3A52 roselle-700 (from #6B6B6B)
    lineHeight: t.type.bodyLarge.lineHeight, // 28
  },
  countUnit: {
    fontFamily: t.type.caption.fontFamily,   // Sarabun-Regular
    fontSize: t.type.caption.size,           // 13sp
    color: t.color.text.primary,             // #7A3A52 roselle-700 (from #9B9B9B)
  },
  // Tap area — STATIC bg colour (INV-K2: ivory-200 regardless of count).
  // K-5b forbids the border/emphasis varying BY COUNT — a fixed, always-on
  // stronger border/elevation is allowed and required so the tap area reads
  // as interactive rather than blending into the static safety-strip/panel
  // surfaces around it (previous divider-colour border was ~1.1:1, visually
  // identical to non-interactive panels). This static treatment never
  // changes with movementCount.
  tapArea: {
    backgroundColor: t.color.surface.subtle, // #F5EDE6 ivory-200 — STATIC (INV-K2)
    borderWidth: 2,
    borderColor: t.color.accent.milestone,   // #B8720E amber-600 — static, ≥3:1 UI, never count-based
    borderRadius: 20,
    minHeight: 200,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
    ...t.elev[1],                            // static elevation (always-on, not count-driven)
  },
  tapAreaDisabled: {
    backgroundColor: t.color.surface.subtle, // ivory-200 — same (STATIC per INV-K2)
    opacity: 0.6,
  },
  tapLabel: {
    fontFamily: t.type.bodyLarge.fontFamily, // Sarabun-Regular
    fontSize: t.type.bodyLarge.size,         // 17sp
    fontWeight: '600',
    color: t.color.text.heading,             // #4A2230 roselle-900
    textAlign: 'center',
    marginBottom: 4,
  },
  tapSublabel: {
    fontFamily: t.type.caption.fontFamily,   // Sarabun-Regular
    fontSize: t.type.caption.size,           // 13sp
    color: t.color.text.primary,             // #7A3A52 roselle-700
    textAlign: 'center',
  },
  // Save error
  saveErrorPanel: {
    backgroundColor: t.color.surface.subtle, // #F5EDE6 ivory-200 (calm, not FEF2F2 red)
    borderRadius: t.radius.sm,               // 6dp
    padding: 12,
    marginBottom: 8,
  },
  saveErrorText: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.body.size,              // 15sp
    color: t.color.text.primary,             // #7A3A52 roselle-700 (not red — calm UX)
    textAlign: 'center',
  },
  // Undo button (K-5b: visual appearance IDENTICAL at count=0 and count≥1)
  undoBtn: {
    alignItems: 'center',
    paddingVertical: 12,
    minHeight: 48,
    justifyContent: 'center',
  },
  undoBtnText: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.body.size,              // 15sp
    // K-5b: SAME colour at count=0 and count≥1 — no dimming/opacity change
    color: t.color.text.primary,             // #7A3A52 roselle-700 (no red)
  },
  // Bottom bar (B1: endSession always-on)
  bottomBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: t.color.surface.divider, // #E8DDD5 (from #E5E5E5)
    marginTop: 'auto',
  },
  cancelBottomBtn: {
    minHeight: 48,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBottomBtnText: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.body.size,              // 15sp
    color: t.color.text.primary,             // #7A3A52 roselle-700 (no red)
  },
  endSessionBtn: {
    backgroundColor: t.button.primary.bg,   // #9A5F0A amber-700 (from rose/600)
    borderRadius: t.button.primary.radius,  // 12dp
    minHeight: t.button.primary.height,     // 52dp
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    // B1: never disabled, never highlighted differently at count=10 (INV-K3)
  },
  endSessionBtnSaving: {
    opacity: 0.7,
  },
  endSessionBtnText: {
    fontFamily: t.type.label.fontFamily,    // Sarabun-SemiBold
    fontSize: t.type.body.size,             // 15sp
    color: t.color.text.onDark,             // #FFFFFF
    fontWeight: t.type.label.fontWeight,    // '600'
  },
  // Leave guard modal
  leaveGuardOverlay: {
    flex: 1,
    backgroundColor: t.scrim.color,         // rgba(74,34,48,0.40) roselle-900 tinted
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  leaveGuardCard: {
    backgroundColor: t.color.surface.subtle, // #F5EDE6 ivory-200 (from white)
    borderRadius: t.radius.lg,               // 20dp (radius.lg for bottom-sheet-style card)
    padding: 24,
    width: '100%',
  },
  leaveGuardTitle: {
    fontFamily: t.type.heading2.fontFamily,  // Sarabun-SemiBold
    fontSize: t.type.heading2.size,          // 20sp
    lineHeight: t.type.heading2.lineHeight,  // 33
    color: t.color.text.heading,             // #4A2230 roselle-900
    marginBottom: 8,
    textAlign: 'center',
  },
  leaveGuardBody: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.body.size,              // 15sp
    lineHeight: t.type.body.lineHeight,      // 25
    color: t.color.text.primary,             // #7A3A52 roselle-700
    textAlign: 'center',
    marginBottom: 20,
  },
  // Draft resume sheet
  draftResumeContainer: {
    flex: 1,
    backgroundColor: t.color.surface.subtle, // #F5EDE6 ivory-200 (from white)
    padding: 24,
    justifyContent: 'center',
  },
  draftNavBar: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: t.spacing[4],         // 16dp
    paddingTop: t.spacing[4],                // 16dp — sits above the vertically-centered sheet content
  },
  draftSheetTitle: {
    fontFamily: t.type.heading2.fontFamily,  // Sarabun-SemiBold
    fontSize: t.type.heading2.size,          // 20sp
    lineHeight: t.type.heading2.lineHeight,  // 33
    color: t.color.text.heading,             // #4A2230 roselle-900
    marginBottom: 12,
    textAlign: 'center',
  },
  draftSummaryText: {
    fontFamily: t.type.body.fontFamily,      // Sarabun-Regular
    fontSize: t.type.body.size,              // 15sp
    lineHeight: t.type.body.lineHeight,      // 25
    color: t.color.text.primary,             // #7A3A52 roselle-700
    textAlign: 'center',
    marginBottom: 24,
  },
  // Shared button styles
  primaryBtn: {
    backgroundColor: t.button.primary.bg,   // #9A5F0A amber-700 (from rose/600)
    borderRadius: t.button.primary.radius,  // 12dp
    height: t.button.primary.height,        // 52dp
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  primaryBtnText: {
    fontFamily: t.type.label.fontFamily,    // Sarabun-SemiBold
    fontSize: t.type.body.size,             // 15sp
    color: t.color.text.onDark,             // #FFFFFF
    fontWeight: t.type.label.fontWeight,    // '600'
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: t.button.secondary.border, // #E8DDD5 divider (from rose border)
    borderRadius: t.button.secondary.radius,// 12dp
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  secondaryBtnText: {
    fontFamily: t.type.body.fontFamily,     // Sarabun-Regular
    fontSize: t.type.body.size,             // 15sp
    color: t.button.secondary.text,         // #7A3A52 roselle-700 (from rose)
  },
  quietBtn: {
    alignItems: 'center',
    paddingVertical: 12,
    minHeight: 48,
    justifyContent: 'center',
  },
  quietBtnText: {
    fontFamily: t.type.body.fontFamily,     // Sarabun-Regular
    fontSize: t.type.body.size,             // 15sp
    color: t.color.text.primary,            // #7A3A52 roselle-700 (no red)
  },
});
}
