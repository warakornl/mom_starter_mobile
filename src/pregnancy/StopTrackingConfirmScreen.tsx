/**
 * StopTrackingConfirmScreen — neutral "หยุดติดตามการตั้งครรภ์" two-step
 * confirmation (renamed from LossConfirmScreen).
 *
 * stop-pregnancy-tracking-change-spec.md §3.4/§6/§7/§8 (AC-STOP-8/9/11/12/13):
 *   - NO date field, no reason field, no clinical/medical-document disclaimer
 *     (§4, §3.1, C-3) — the entire sensitive loss framing is removed.
 *   - Neutral copy from the stopTracking.* i18n namespace ONLY.
 *   - Two-step shape KEPT: "ยกเลิก" (primaryBack) is the prominent, rose
 *     filled, ≥48dp safe-exit action; "หยุดติดตาม" (quietConfirm) is a quiet
 *     text-only link, ≥48dp touch target, visibly less prominent
 *     (AC-STOP-13b). Single-flight guarded.
 *   - Calls the canonical POST /pregnancy-profile/stop-tracking verb (no
 *     body/date) via pregnancyApiClient.stopTracking().
 *   - Route/screen/analytics event NAME must not encode "loss"/lifecycle
 *     (TL-3/C-1.5) — this screen's name and every prop/callback here is
 *     neutral ("stopped"/"stop tracking"), not "loss"/"ended".
 *
 * Security: NEVER log accessToken. No health VALUE (date/reason) is
 * collected by this screen at all (data minimization, §4).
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
} from 'react-native';
import type { TokenStorage } from '../auth/tokenStorage';
import { createPregnancyClient } from './pregnancyApiClient';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import type { PregnancyProfile } from './types';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface StopTrackingConfirmScreenProps {
  tokenStorage: TokenStorage;
  apiBaseUrl: string;
  /** Current profile version (for If-Match: "<version>" header). */
  profileVersion: number;
  /**
   * Called on success (200 lifecycle:'ended') and on 409-already-ended
   * (intent satisfied, same idempotent-no-op convention as the old loss
   * path). NEVER called on network/5xx failure — no false-success.
   */
  onStopped: (profile: PregnancyProfile) => void;
  /** Called on "ยกเลิก" (dismiss, nothing recorded) AND on a benign terminal. */
  onGoBack: () => void;
  /** Called when accessToken is missing or the server returns 401. */
  onSessionExpired?: () => void;
  /** Consent backstop's "Go to consent" route-out affordance (informational — C-1.1(ค)). */
  onGoToConsent?: () => void;
  /**
   * Called on a network/offline throw (never on a 4xx/5xx server response) —
   * the caller runs the optimistic-apply producer + enqueues the offline
   * write, then navigates on same as onStopped.
   */
  onOfflineApply?: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function StopTrackingConfirmScreen({
  tokenStorage,
  apiBaseUrl,
  profileVersion,
  onStopped,
  onGoBack,
  onSessionExpired,
  onGoToConsent,
  onOfflineApply,
}: StopTrackingConfirmScreenProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showConsentBackstop, setShowConsentBackstop] = useState(false);

  async function handleConfirm(): Promise<void> {
    if (submitting) return; // single-flight guard

    setErrorMsg(null);
    setShowConsentBackstop(false);
    setSubmitting(true);

    try {
      const tokens = await tokenStorage.load();
      const accessToken = tokens?.accessToken;
      if (!accessToken) {
        setSubmitting(false);
        if (onSessionExpired) {
          onSessionExpired();
        } else {
          setErrorMsg(t('stopTracking.error.conflict'));
        }
        return;
      }

      const client = createPregnancyClient(apiBaseUrl);
      // AC-STOP-11: a STABLE key derived from (verb, profileVersion) — same
      // intent (this screen instance, this base version) always derives the
      // same key, so a retried tap after a network blip is deduped
      // server-side instead of minting a fresh key per attempt. A different
      // profileVersion (a genuinely different intent/base state) derives a
      // different key. Deliberately NOT a random uuid per call.
      const idempotencyKey = `stop-tracking:${profileVersion}`;
      const result = await client.stopTracking(accessToken, String(profileVersion), idempotencyKey);

      if (result.ok) {
        onStopped(result.profile);
        return;
      }

      if (result.status === 401) {
        onSessionExpired?.();
        return;
      }

      if (result.status === 403 && result.code === 'consent_required') {
        // C-1.1(ค): the consent fail-safe has already silenced pregnancy
        // content/push by the time this 403 can fire — this is informational
        // only, never a state where content/push stay active.
        setShowConsentBackstop(true);
        setErrorMsg(t('stopTracking.error.consentRequired'));
        return;
      }

      if (result.status === 409) {
        const current = 'currentProfile' in result ? result.currentProfile : null;
        if (current?.lifecycle === 'ended') {
          // Intent already satisfied (another device stopped it first).
          onStopped(current);
          return;
        }
        if (current?.lifecycle === 'postpartum') {
          // Benign terminal — profile moved to postpartum elsewhere.
          onGoBack();
          return;
        }
        setErrorMsg(t('stopTracking.error.conflict'));
        return;
      }

      setErrorMsg(t('stopTracking.error.generic'));
    } catch {
      // Network/offline failure — never treated as success.
      if (onOfflineApply) {
        onOfflineApply();
      } else {
        setErrorMsg(t('stopTracking.error.offlineQueued'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title} accessibilityRole="header">
          {t('stopTracking.confirm.title')}
        </Text>
        <Text style={styles.body}>{t('stopTracking.confirm.body')}</Text>

        {showConsentBackstop && (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>{errorMsg}</Text>
            {onGoToConsent != null && (
              <TouchableOpacity
                testID="stop-tracking-confirm-goto-consent"
                style={styles.retryLink}
                onPress={onGoToConsent}
                accessibilityRole="button"
                accessibilityLabel={t('stopTracking.error.goToConsent')}
              >
                <Text style={styles.retryLinkText}>{t('stopTracking.error.goToConsent')}</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        {!showConsentBackstop && errorMsg != null && (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* "ยกเลิก" — PROMINENT primary safe-exit action (AC-STOP-13b): rose
         * filled button, ≥48dp. */}
        <TouchableOpacity
          testID="stop-tracking-confirm-goback"
          style={[styles.goBackBtn, submitting && styles.goBackBtnDisabled]}
          onPress={onGoBack}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel={t('stopTracking.confirm.primaryBack')}
          accessibilityState={{ disabled: submitting }}
        >
          <Text style={styles.goBackBtnText}>{t('stopTracking.confirm.primaryBack')}</Text>
        </TouchableOpacity>

        {/* "หยุดติดตาม" — quiet, less-prominent, deliberate, single-flight guarded. */}
        <TouchableOpacity
          testID="stop-tracking-confirm-quiet"
          style={styles.quietLink}
          onPress={handleConfirm}
          disabled={submitting}
          accessibilityRole="link"
          accessibilityLabel={
            submitting
              ? `${t('stopTracking.confirm.quietConfirm')} ${t('stopTracking.confirm.submitting')}`
              : t('stopTracking.confirm.quietConfirm')
          }
          accessibilityState={{ disabled: submitting }}
        >
          {submitting ? (
            <ActivityIndicator size="small" color={theme.color.text.primary} />
          ) : (
            <Text style={styles.quietLinkText}>{t('stopTracking.confirm.quietConfirm')}</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Styles — ห้องแม่ tokens ONLY ──────────────────────────────────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: { flex: 1, backgroundColor: t.color.surface.base },
  scroll: { flex: 1 },
  scrollContent: { padding: 24, gap: 16 },
  title: {
    fontFamily: t.type.heading1.fontFamily,
    fontSize: t.type.heading1.size,
    lineHeight: t.type.heading1.lineHeight,
    color: t.color.text.heading,
  },
  body: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
  },
  errorBox: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.md,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    padding: 16,
    gap: 8,
  },
  retryLink: {
    minHeight: 44,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  retryLinkText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    textDecorationLine: 'underline',
  },
  errorText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },
  // "ยกเลิก" — the MORE prominent action (AC-STOP-13b: rose filled button,
  // ห้องแม่ palette, ≥48dp). t.color.accent.identity is the approved rose
  // token (roselle500, #B85C78 — brand/identity fill, 4.06:1 AA large-text)
  // — NOT an inline hex; do not replace with a literal color.
  goBackBtn: {
    height: t.button.primary.height,
    backgroundColor: t.color.accent.identity,
    borderRadius: t.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  goBackBtnDisabled: {
    backgroundColor: t.scrim.amber,
  },
  goBackBtnText: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.onDark,
  },
  // "หยุดติดตาม" — quiet text link, no fill, ≥48dp tap target.
  quietLink: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  quietLinkText: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
  },
});
}
