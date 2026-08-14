/**
 * JitConsentSheet — reusable JIT (just-in-time) consent bottom sheet.
 *
 * Design ref: first-run-consent.md §3.2 (v2)
 * Copy ref:   consent-copy.md §6
 *
 * Supports 4 JIT consent types (§3.2):
 *   pdf_egress           — §3.2a: Grant / Not now
 *   sensitive_lab_results — §3.2b: Grant & include / Hide notes (no 'decline' verb)
 *   infant_feeding        — §3.2c: parental attestation checkbox + Grant / Not now
 *   child_health          — §3.2d: parental attestation checkbox + Grant / Not now
 *
 * PDPA rules enforced:
 *   ม.20 — infant_feeding + child_health require parental attestation checkbox
 *           ticked BEFORE Grant is enabled. Checkbox is NEVER pre-ticked.
 *   ม.19 — Decline/hide is never presented as an error. No red color.
 *
 * States:
 *   default — copy + buttons visible
 *   loading — Grant button shows spinner, both buttons disabled
 *   error   — error panel (testID: consent-jit-error-panel-{type}) + retry
 *   offline — same as error but different copy
 *
 * Swipe-to-dismiss: DISABLED. User must explicitly tap Grant or Decline.
 *
 * SECURITY: never logs accessToken; no health data in this component.
 * testIDs: first-run-consent.md §5 (consent-jit-* prefix).
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  StyleSheet,
  ScrollView,
} from 'react-native';

import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import {
  requiresParentalAttestation,
  isGrantEnabled,
} from './jitConsentLogic';
import {
  JIT_SHEET_TESTID,
  JIT_GRANT_BTN_TESTID,
  JIT_DECLINE_BTN_TESTID,
  JIT_ERROR_PANEL_TESTID,
  JIT_RETRY_BTN_TESTID,
  JIT_PARENTAL_ATTEST_TESTID,
  type JitConsentType,
} from './jitConsentSheetLogic';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface JitConsentSheetProps {
  /** The consent type to present — must be one of the 4 JIT types (§3.2) */
  type: JitConsentType;
  /** Called when user taps Grant (or "Grant & include" for sensitive_lab) */
  onGrant: () => void;
  /** Called when user taps Decline / "Not now" / "Hide notes" */
  onDecline: () => void;
  /** True while the POST is in flight — disables buttons, shows spinner */
  isLoading: boolean;
  /**
   * Non-null when the last POST attempt failed.
   * Shown as an error panel with a Retry button.
   */
  error: string | null;
  /** Called when user taps Retry in the error panel */
  onRetry: () => void;
  /** Whether the sheet is visible (allows caller to animate out cleanly) */
  visible: boolean;
  /**
   * Parental attestation checkbox state (ม.20).
   * Owned by the caller (useJitConsent.parentalAttested) — single source of truth.
   * NEVER pre-set to true; the caller's hook initialises it to false.
   * Only relevant for infant_feeding + child_health.
   */
  parentalAttested: boolean;
  /**
   * Callback to toggle the parental attestation checkbox.
   * Delegates to useJitConsent.setParentalAttested so hook and sheet stay in sync.
   */
  onParentalAttest: (v: boolean) => void;
}

// ─── i18n key maps ────────────────────────────────────────────────────────────

const TITLE_KEY: Record<JitConsentType, string> = {
  pdf_egress:            'consent.pdf_egress.title',
  sensitive_lab_results: 'consent.sensitive_lab.title',
  infant_feeding:        'consent.infant_feeding.title',
  child_health:          'consent.child_health.title',
};

const BODY_COPY_KEY: Record<JitConsentType, string> = {
  pdf_egress:            'consent.pdf_egress.body_copy',
  sensitive_lab_results: 'consent.sensitive_lab.body_copy',
  infant_feeding:        'consent.infant_feeding.body_copy',
  child_health:          'consent.child_health.body_copy',
};

const GRANT_BTN_KEY: Record<JitConsentType, string> = {
  pdf_egress:            'consent.pdf_egress.grant_btn',
  sensitive_lab_results: 'consent.sensitive_lab.grant_btn',
  infant_feeding:        'consent.infant_feeding.grant_btn',
  child_health:          'consent.child_health.grant_btn',
};

const PARENTAL_ATTEST_KEY: Partial<Record<JitConsentType, string>> = {
  infant_feeding: 'consent.infant_feeding.parental_attest_label',
  child_health:   'consent.child_health.parental_attest_label',
};

// ─── Component ────────────────────────────────────────────────────────────────

export function JitConsentSheet({
  type,
  onGrant,
  onDecline,
  isLoading,
  error,
  onRetry,
  visible,
  parentalAttested,
  onParentalAttest,
}: JitConsentSheetProps): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // parentalAttested is now owned by the caller (useJitConsent) — single source of truth.
  const grantEnabled = isGrantEnabled(type, parentalAttested) && !isLoading;
  const declineEnabled = !isLoading;
  const needsAttestation = requiresParentalAttestation(type);
  const attestTestId = JIT_PARENTAL_ATTEST_TESTID[type];
  const attestKey = PARENTAL_ATTEST_KEY[type];

  // sensitive_lab_results "decline" is "Hide notes" — different label
  const isSensitiveLab = type === 'sensitive_lab_results';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      // Swipe-to-dismiss disabled: onRequestClose does nothing on Android back btn
      onRequestClose={() => { /* blocked per spec */ }}
      accessibilityViewIsModal
    >
      <View style={styles.overlay}>
        <View
          testID={JIT_SHEET_TESTID[type]}
          style={styles.sheet}
          accessibilityLabel={t(TITLE_KEY[type] as Parameters<typeof t>[0])}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Title */}
            <Text style={styles.title}>
              {t(TITLE_KEY[type] as Parameters<typeof t>[0])}
            </Text>

            {/* Body copy */}
            <Text style={styles.body}>
              {t(BODY_COPY_KEY[type] as Parameters<typeof t>[0])}
            </Text>

            {/* Additional notes for sensitive_lab_results (task 113 R1/R1b,
             * ruling §12 N5 points 5/7): hide-note (existing), plus the two
             * NEW informed-consent lines — irreversibility-once-shared and
             * may-contain-third-party/family-data. Both are plain declarative
             * facts, not warnings (§0's "attention without anxiety" — no red,
             * no alarm iconography), rendered in the order specified by
             * first-run-consent.md §3.2b / pdf-doctor-ui.md §2.2.6. */}
            {isSensitiveLab && (
              <>
                <Text style={styles.noteCaption}>
                  {t('consent.sensitive_lab.hide_note')}
                </Text>
                <Text style={styles.noteCaption}>
                  {t('consent.sensitive_lab.irreversible_note')}
                </Text>
                <Text style={styles.noteCaption}>
                  {t('consent.sensitive_lab.third_party_note')}
                </Text>
              </>
            )}

            {/* Additional note for child_health (browse note) */}
            {type === 'child_health' && (
              <Text style={styles.noteCaption}>
                {t('consent.child_health.browse_note')}
              </Text>
            )}

            {/* Consent text version caption */}
            <Text style={styles.versionCaption}>
              {t('consent.text_version.label')} v1.0
            </Text>

            {/* Error panel (§5: consent-jit-error-panel-{type}) */}
            {error !== null && (
              <View
                testID={JIT_ERROR_PANEL_TESTID[type]}
                style={styles.errorPanel}
              >
                <Text style={styles.errorText}>
                  {t('consent.jit.save_failed')}
                </Text>
                <TouchableOpacity
                  testID={JIT_RETRY_BTN_TESTID[type]}
                  onPress={onRetry}
                  style={styles.retryBtn}
                  accessibilityRole="button"
                  accessibilityLabel={t('consent.jit.retry_btn')}
                >
                  <Text style={styles.retryBtnLabel} accessibilityElementsHidden>
                    {t('consent.jit.retry_btn')} ›
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Parental attestation checkbox (ม.20) — infant_feeding + child_health */}
            {needsAttestation && attestTestId && attestKey && (
              <TouchableOpacity
                testID={attestTestId}
                style={styles.attestRow}
                onPress={() => onParentalAttest(!parentalAttested)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: parentalAttested }}
                accessibilityLabel={t(attestKey as Parameters<typeof t>[0])}
              >
                <View
                  style={[
                    styles.checkboxOuter,
                    parentalAttested && styles.checkboxOuterChecked,
                  ]}
                >
                  {parentalAttested && (
                    <Text style={styles.checkmark} accessibilityElementsHidden>
                      ✓
                    </Text>
                  )}
                </View>
                <Text style={styles.attestLabel}>
                  {t(attestKey as Parameters<typeof t>[0])}
                </Text>
              </TouchableOpacity>
            )}

            {/*
             * Grant / Grant & include button — filled color.accent.interactive
             * (amber-700). (Stale-comment fix, task 105: this previously said
             * "Primary rose/600" — that was the deprecated Clean palette label
             * left over from before the ห้องแม่ migration; the code has used
             * t.button.primary.bg = amber-700 all along, only the comment was
             * wrong. See first-run-consent.md §3.2b's button-token table.)
             */}
            <TouchableOpacity
              testID={JIT_GRANT_BTN_TESTID[type]}
              style={[styles.grantBtn, !grantEnabled && styles.grantBtnDisabled]}
              onPress={grantEnabled ? onGrant : undefined}
              disabled={!grantEnabled}
              accessibilityRole="button"
              accessibilityLabel={t(GRANT_BTN_KEY[type] as Parameters<typeof t>[0])}
              accessibilityState={{ disabled: !grantEnabled }}
            >
              {isLoading ? (
                <ActivityIndicator color={theme.color.text.onDark} />
              ) : (
                <Text style={[styles.grantBtnLabel, !grantEnabled && styles.grantBtnLabelDisabled]}>
                  {t(GRANT_BTN_KEY[type] as Parameters<typeof t>[0])}
                </Text>
              )}
            </TouchableOpacity>

            {/*
             * Decline / Not now / Hide notes button.
             * (Stale-comment fix, task 105: this previously said "Quiet
             * rose/700 text-only" — deprecated Clean-palette label left over
             * from before the ห้องแม่ migration.)
             *
             * R4 (pdf-doctor-ui.md §2.2.6 / first-run-consent.md §3.2b task
             * task 113 follow-up): equalized to the SAME visual weight as Grant —
             * same full-width size, same corner radius (t.radius.md), same
             * type scale (t.type.body.size via declineBtnLabel) — only the
             * fill differs (outlined amber-700-on-ivory, not a bare-text/
             * hairline ghost). This resolves the N5.4 no-dark-pattern tension
             * from the previous filled-Primary/quiet-text-only asymmetry,
             * which read as a nudge-to-grant. Applies to EVERY caller of this
             * shared sheet (first-run JIT flow + the Doctor-PDF Toggle JIT
             * entry) — intended, since both inherit this sheet as-is.
             */}
            <TouchableOpacity
              testID={JIT_DECLINE_BTN_TESTID[type]}
              style={[styles.declineBtn, !declineEnabled && styles.declineBtnDisabledContainer]}
              onPress={declineEnabled ? onDecline : undefined}
              disabled={!declineEnabled}
              accessibilityRole="button"
              accessibilityLabel={
                isSensitiveLab
                  ? t('consent.sensitive_lab.hide_btn')
                  : t('consent.jit.decline_btn')
              }
              accessibilityState={{ disabled: !declineEnabled }}
            >
              <Text style={[styles.declineBtnLabel, !declineEnabled && styles.declineBtnLabelDisabled]}>
                {isSensitiveLab
                  ? t('consent.sensitive_lab.hide_btn')
                  : t('consent.jit.decline_btn')}
              </Text>
            </TouchableOpacity>

            {/* Change-later note */}
            <Text style={styles.changeLaterNote}>
              {t('consent.jit.change_later_note')}
            </Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ─── Styles — ห้องแม่ Phase 2 B4: full semantic T.* migration ────────────────

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: t.scrim.color,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: t.color.surface.base,
    borderTopLeftRadius: t.radius.lg,
    borderTopRightRadius: t.radius.lg,
    maxHeight: '85%',
  },
  scrollContent: {
    padding: 24,
    paddingBottom: 40,
  },

  title: {
    fontFamily: t.type.label.fontFamily,  // Sarabun-SemiBold (was Looped-SemiBold — B4 fix)
    fontSize: t.type.heading2.size,
    lineHeight: t.type.heading2.lineHeight,
    color: t.color.text.heading,
    marginBottom: 12,
  },
  body: {
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.primary,
    marginBottom: 12,
  },
  noteCaption: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    lineHeight: t.type.caption.lineHeight,
    color: t.color.text.primary,
    marginBottom: 8,
  },
  versionCaption: {
    fontFamily: t.type.micro.fontFamily,
    fontSize: t.type.micro.size,
    color: t.color.text.primary,
    marginBottom: 16,
  },

  // Error panel
  errorPanel: {
    backgroundColor: t.color.surface.subtle,
    borderRadius: t.radius.sm,
    padding: 12,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  errorText: {
    flex: 1,
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
  },
  // >=48dp tap target (a11y essentials — touch targets must be >=48dp).
  retryBtn: { marginLeft: 8, minHeight: 48, justifyContent: 'center' },
  retryBtnLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
  },

  // Parental attestation checkbox
  attestRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 20,
    paddingVertical: 4,
  },
  checkboxOuter: {
    width: 22,
    height: 22,
    borderRadius: t.radius.sm,
    borderWidth: 2,
    borderColor: t.color.accent.identity,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    marginTop: 1,
    backgroundColor: t.color.surface.subtle,
  },
  checkboxOuterChecked: {
    backgroundColor: t.color.surface.wash.roselle,
    borderColor: t.color.accent.identity,
  },
  checkmark: {
    fontFamily: t.type.label.fontFamily,
    fontSize: 14,
    color: t.color.text.heading,
    lineHeight: 18,
  },
  attestLabel: {
    flex: 1,
    fontFamily: t.type.body.fontFamily,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    color: t.color.text.heading,
  },

  // Grant button (amber-700 — B4 spec)
  grantBtn: {
    backgroundColor: t.button.primary.bg,
    borderRadius: t.radius.md,
    minHeight: t.button.primary.height,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  grantBtnDisabled: {
    backgroundColor: t.scrim.amber,
  },
  grantBtnLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    color: t.color.text.onDark,
  },
  grantBtnLabelDisabled: {
    color: t.color.text.onDark,
    opacity: 0.7,
  },

  // Decline / Not now / Hide notes button.
  // R4 (task 113 follow-up, first-run-consent.md §3.2b): EQUAL visual
  // weight to Grant — same full-width sizing (minHeight = button.primary.height,
  // same borderRadius) — outlined amber-700-on-ivory, never a bare-text/
  // hairline-only ghost (which would read as a dark-pattern nudge-to-grant,
  // N5.4). Only the fill differs from Grant (outlined vs filled).
  declineBtn: {
    backgroundColor: t.color.surface.base,
    borderWidth: 1.5,
    borderColor: t.color.accent.interactive,
    borderRadius: t.button.primary.radius,
    minHeight: t.button.primary.height,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  declineBtnDisabledContainer: {
    opacity: 0.5,
  },
  declineBtnLabel: {
    fontFamily: t.type.label.fontFamily,
    fontSize: t.type.body.size,
    // Same amber-700 accent as Grant's fill — the equal-weight sibling
    // action, not a demoted quiet/ghost label (R4).
    color: t.color.accent.interactive,
  },
  declineBtnLabelDisabled: {
    opacity: 0.7,
  },

  // Change-later note
  changeLaterNote: {
    fontFamily: t.type.caption.fontFamily,
    fontSize: t.type.caption.size,
    color: t.color.text.primary,
    textAlign: 'center',
    marginTop: 4,
  },
});
}
