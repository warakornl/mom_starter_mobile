/**
 * ContractionDisclaimer — always-on disclaimer + fail-closed trigger-list slot.
 *
 * contraction-logging-ui.md §7: both blocks appear, IN THIS ORDER, on every
 * screen that shows contraction content (S1, S2, S3, S3a, S4):
 *   (1) trigger-list slot, then (2) disclaimer.
 *
 * §7.2 (INV-C6): the disclaimer renders on 100% of renders, VERBATIM legal
 * §4.3 copy — regardless of trigger-list sign-off state. This is the one
 * piece of content in this module that is NEVER gated.
 *
 * §7.3: the trigger-list slot is a fail-closed placeholder — it renders
 * NOTHING (not a "coming soon" card, not a grey placeholder box) until:
 *   clinical_signoff === true AND verify_flag === false AND legal_signoff === true
 * Today: legal_signoff is DRAFT (not yet through legal-reviewer) and
 * clinical_signoff has not run — the predicate is FALSE, so the slot occupies
 * ZERO layout space (behaves exactly as if the slot were absent from the tree).
 * This is a content-manifest gate, not a manual reminder (§7.4 CI check).
 *
 * Security: this component renders zero health data — only static content.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';

// ─── Content-manifest gate (§7.3) ──────────────────────────────────────────────

/**
 * CONTRACTION_TRIGGER_LIST_SIGNOFF — the fail-closed content-manifest flags.
 *
 * legal_signoff: DRAFT per docs/legal/contraction-triggerlist-analysis.md
 *   (rev1, NOT yet through legal-reviewer — §5 "ยังไม่ปลดล็อกให้ ship").
 * clinical_signoff: has not run (no clinician review yet).
 *
 * BINDING: do NOT flip these to true without an actual sign-off record. This
 * is the single source of truth the CI content-manifest gate (§7.4) checks
 * against — flipping it without real sign-off would ship unvetted clinical
 * content (exactly what green-tests-can-hide-a-shell warns about).
 */
export const CONTRACTION_TRIGGER_LIST_SIGNOFF = {
  clinicalSignoff: false,
  verifyFlag: false,
  legalSignoff: false,
} as const;

/** Pure predicate — mirrors §7.3's boolean expression exactly. */
export function shouldShowTriggerList(flags: {
  clinicalSignoff: boolean;
  verifyFlag: boolean;
  legalSignoff: boolean;
}): boolean {
  return flags.clinicalSignoff === true && flags.verifyFlag === false && flags.legalSignoff === true;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ContractionDisclaimer(): React.JSX.Element {
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  const showTriggerList = shouldShowTriggerList(CONTRACTION_TRIGGER_LIST_SIGNOFF);

  return (
    <View style={styles.container} testID="contraction-disclaimer-block">
      {/*
        §7.3: trigger-list slot — renders NOTHING today (fail-closed). When
        the flags above flip to signed-off, this conditional starts rendering
        the real content (draft shape not authored here — clinician/legal
        finalize the copy before this activates; this component only owns
        the gate, not the eventual content).
      */}
      {showTriggerList && (
        <View testID="contraction-trigger-list-slot" />
      )}

      {/* §7.2 / INV-C6: disclaimer — ALWAYS renders, verbatim, unconditional. */}
      <Text style={styles.disclaimerText} testID="contraction-disclaimer-text">
        {t('contraction.disclaimer')}
      </Text>
    </View>
  );
}

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
    container: {
      marginTop: t.spacing[6], // 24dp — full section boundary from numeric content (§7.3 constraint 2)
    },
    disclaimerText: {
      fontFamily: t.type.caption.fontFamily, // Sarabun-Regular
      fontSize: t.type.caption.size, // 13sp minimum (§7.2 — not type.micro)
      lineHeight: t.type.caption.lineHeight,
      color: t.color.text.primary, // #7A3A52 roselle-700 (7.70:1 AAA)
    },
  });
}
