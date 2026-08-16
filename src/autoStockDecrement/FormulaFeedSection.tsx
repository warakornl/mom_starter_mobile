/**
 * FormulaFeedSection — Screen 3 (component): formula-feed chip for feeding log form.
 *
 * A controlled component that adds a "formula feed" chip to the feeding log surface.
 * The parent manages isActive and amount state; this component handles rendering
 * and consent-gating.
 *
 * FW-1 HARD (§7.1):
 *   - Chip label = 'formulaFeed.chip' i18n key ONLY → 'ให้นมผง'.
 *   - NO brand names, product names, reorder prompts, or health claims anywhere
 *     on this component surface.
 *   - Amount field: numeric input only — no copy beyond the label and placeholder.
 *
 * Consent gate (INV-ASD-1 dual-gate):
 *   - Required: infant_feeding + general_health.
 *   - If either is missing → chip is disabled + advisory shown ('formulaFeed.consentGate').
 *   - Amount field NEVER shown without both consents.
 *
 * A11y (containment rule):
 *   - Chip = <TouchableOpacity accessibilityRole="checkbox"> standing alone —
 *     NEVER inside accessible={true} View wrapper (containment rule).
 *   - accessibilityState.checked mirrors isActive.
 *   - TextInput has accessibilityLabel.
 *
 * INV-ASD-8: usesRemainingInOpenContainer must NEVER appear in this component.
 *
 * Source:
 *   auto-stock-decrement-ui.md §4, auto-stock-decrement-screens.md §3,
 *   auto-stock-decrement-functional.md §T-F.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';

import { useT } from '../i18n/LanguageContext';
import { useTheme, type ThemeTokens } from '../theme/ThemeContext';
import { consentStore } from '../consent/consentStore';
import type { ConsentType } from '../consent/types';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface FormulaFeedSectionProps {
  /** Whether the formula-feed chip is selected / active */
  isActive: boolean;
  /** Called when the user toggles the chip */
  onToggle: (active: boolean) => void;
  /** Current amount (scoops / units) — shown only when isActive=true and consent granted */
  amount: number;
  /** Called when user changes the amount field */
  onAmountChange: (amount: number) => void;
  /** Navigate to consent flow when advisory CTA is pressed */
  onNavigateConsent?: (consentType: ConsentType) => void;
  /**
   * Called when the mother confirms the formula feed (T-F trigger entry point).
   *
   * The parent must wire this to commitFormulaFeedDecrement (via feedingSessionStore)
   * to fire the stock-decrement side-effect. Required for the T-F path to run.
   *
   * Only called when: isActive=true, consent granted, amount > 0 (or null for default).
   * Receives the amount in sub-units (null = use mapping.defaultQty per D-2).
   *
   * NEVER log the amount value (K-8 / INV-ASD-8).
   */
  onSubmitFormulaFeed?: (amountSubUnits: number | null) => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** INV-ASD-1 dual-gate: both must be granted for formula-feed logging */
const FORMULA_FEED_REQUIRED_CONSENTS: ConsentType[] = ['infant_feeding', 'general_health'];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formulaFeedConsentGranted(): boolean {
  return FORMULA_FEED_REQUIRED_CONSENTS.every((c) => consentStore.isGranted(c));
}

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * Stateless controlled component — reads consent from store synchronously.
 * useT() is mocked as a plain function in unit tests.
 */
export function FormulaFeedSection(props: FormulaFeedSectionProps): React.JSX.Element {
  const { isActive, onToggle, amount, onAmountChange, onNavigateConsent, onSubmitFormulaFeed } = props;
  const { t } = useT();
  const { t: theme } = useTheme();
  const styles = makeStyles(theme);

  // Bug B fix: the amount TextInput used to be fully controlled by the
  // parent's numeric `amount` (value={String(amount)}). Clearing the field
  // produced text="" → parseInt("")=NaN → the old guard `!isNaN(n) && n >= 0`
  // was false → onAmountChange was never called → the controlled value
  // snapped straight back to the last committed number, so the mother could
  // never actually clear/retype it (it "looked frozen").
  //
  // Fix: hold an editable local string draft for the input's `value`. Every
  // keystroke updates the draft immediately (so the field always reflects
  // what the mother is typing, including empty/in-progress states like "").
  // A coerced number is committed to the parent via onAmountChange on every
  // change: empty or non-numeric text commits 0 (a valid, explicit "cleared"
  // value); valid non-negative integers commit as-is. The >=0 constraint and
  // keyboardType/maxLength are unchanged — parent's numeric `amount` contract
  // is preserved (onAmountChange only ever receives a non-negative integer).
  const [amountDraft, setAmountDraft] = useState(String(amount));

  // Synchronous consent check (offline-first — consentStore is always in-memory)
  const consentGranted = formulaFeedConsentGranted();

  // Only show the amount field when: consent granted AND chip is active
  const showAmountField = consentGranted && isActive;

  return (
    <View style={styles.container}>
      {/*
       * Formula-feed chip — accessibilityRole="checkbox" (toggle semantics).
       * FW-1: label is the i18n key 'formulaFeed.chip' ONLY → 'ให้นมผง'.
       * Containment rule: chip is a standalone TouchableOpacity sibling,
       * NEVER inside an accessible={true} View wrapper.
       */}
      <TouchableOpacity
        style={[styles.chip, isActive && styles.chipActive, !consentGranted && styles.chipDisabled]}
        onPress={() => {
          if (!consentGranted) {
            onNavigateConsent?.('infant_feeding');
            return;
          }
          onToggle(!isActive);
        }}
        accessibilityRole="checkbox"
        accessibilityLabel={t('formulaFeed.chip')}
        accessibilityState={{ checked: isActive, disabled: !consentGranted }}
        disabled={false}  // touchable always; handler guards consent
      >
        <Text style={[styles.chipLabel, isActive && styles.chipLabelActive]}>
          {t('formulaFeed.chip')}
        </Text>
      </TouchableOpacity>

      {/* Consent advisory — shown when consent is missing */}
      {!consentGranted && (
        <View style={styles.consentAdvisory}>
          <Text style={styles.consentAdvisoryText}>
            {t('formulaFeed.consentGate')}
          </Text>
          {onNavigateConsent && (
            <TouchableOpacity
              style={styles.consentLink}
              onPress={() => onNavigateConsent('infant_feeding')}
              accessibilityRole="button"
              accessibilityLabel={t('autoDecrement.advisory.consentCta')}
            >
              <Text style={styles.consentLinkText}>
                {t('autoDecrement.advisory.consentCta')}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Amount field — shown only when consent granted AND chip is active */}
      {showAmountField && (
        <View style={styles.amountRow}>
          <Text style={styles.amountLabel}>
            {t('formulaFeed.amountLabel')}
          </Text>
          {/*
           * Amount input: numeric only — no brand/promo copy (FW-1).
           * accessibilityLabel required (a11y).
           */}
          <TextInput
            style={styles.amountInput}
            value={amountDraft}
            onChangeText={(text) => {
              // Always update the draft first so the field visually reflects
              // exactly what the mother typed (including "" mid-edit) —
              // this is what stops the "can't clear it" freeze.
              setAmountDraft(text);
              const n = parseInt(text, 10);
              // Empty/invalid text commits 0 (explicit cleared value) rather
              // than silently refusing the change; valid non-negative
              // integers commit as-is. Parent's numeric contract (>=0,
              // integer) is preserved either way.
              const committed = !isNaN(n) && n >= 0 ? n : 0;
              onAmountChange(committed);
            }}
            keyboardType="number-pad"
            placeholder={t('formulaFeed.amountPlaceholder')}
            placeholderTextColor={theme.input.placeholder}
            accessibilityLabel={t('formulaFeed.amountLabel')}
            maxLength={3}
          />
        </View>
      )}

      {/*
       * Submit button — T-F trigger entry point (auto-stock-decrement-functional.md §2).
       * Shown only when: chip is active + consent granted + onSubmitFormulaFeed wired.
       * Containment rule: standalone TouchableOpacity sibling (not inside accessible View).
       * FW-1: label key 'formulaFeed.submit' → neutral Thai verb only, no brand copy.
       * NEVER log amountSubUnits (K-8 / INV-ASD-8).
       */}
      {showAmountField && onSubmitFormulaFeed && (
        <TouchableOpacity
          style={styles.submitBtn}
          onPress={() => onSubmitFormulaFeed(amount > 0 ? amount : null)}
          accessibilityRole="button"
          accessibilityLabel={t('formulaFeed.submit')}
        >
          <Text style={styles.submitBtnText}>
            {t('formulaFeed.submit')}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
// ALL values from ห้องแม่ tokens — ZERO inline hex/px literals (outside tokens.ts).

function makeStyles(t: ThemeTokens) {
  return StyleSheet.create({
  container: {
    gap: t.spacing[2],
  },
  chip: {
    alignSelf: 'flex-start',
    paddingHorizontal: t.spacing[3],
    paddingVertical: t.spacing[2],
    borderRadius: t.radius.pill,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    backgroundColor: t.color.surface.subtle,
    minHeight: 48,
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: t.color.surface.subtle,
    borderColor: t.color.accent.interactive,
  },
  chipDisabled: {
    opacity: 0.5,
  },
  chipLabel: {
    color: t.color.text.primary,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    fontFamily: t.type.body.fontFamily,
  },
  chipLabelActive: {
    color: t.color.accent.interactive,
    fontFamily: t.type.label.fontFamily,
    fontWeight: t.type.label.fontWeight,
    lineHeight: t.type.label.lineHeight,
  },
  consentAdvisory: {
    backgroundColor: t.color.surface.wash.amber,
    borderRadius: t.radius.sm,
    padding: t.spacing[3],
    marginTop: t.spacing[1],
  },
  consentAdvisoryText: {
    color: t.color.text.heading,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    fontFamily: t.type.body.fontFamily,
  },
  consentLink: {
    marginTop: t.spacing[2],
    minHeight: 48,
    justifyContent: 'center',
  },
  consentLinkText: {
    color: t.color.accent.interactive,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    fontFamily: t.type.label.fontFamily,
    fontWeight: t.type.label.fontWeight,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.spacing[3],
    marginTop: t.spacing[2],
  },
  amountLabel: {
    flex: 1,
    color: t.color.text.primary,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    fontFamily: t.type.body.fontFamily,
  },
  amountInput: {
    minWidth: 64,
    minHeight: 48,
    borderWidth: 1,
    borderColor: t.color.surface.divider,
    borderRadius: t.radius.sm,
    paddingHorizontal: t.spacing[3],
    color: t.color.text.heading,
    fontSize: t.type.body.size,
    lineHeight: t.type.body.lineHeight,
    fontFamily: t.type.body.fontFamily,
    // Review fix: nested surface background (was transparent/unset — no
    // token — inconsistent with every other text input in this cluster).
    backgroundColor: t.input.bg,
    textAlign: 'center',
  },
  submitBtn: {
    alignSelf: 'flex-start',
    backgroundColor: t.color.accent.interactive,
    // Review fix: align CTA shape with t.button.primary.radius (was radius.sm,
    // inconsistent with the primary-button treatment used elsewhere).
    borderRadius: t.button.primary.radius,
    paddingHorizontal: t.spacing[4],
    minHeight: 48,
    justifyContent: 'center',
    marginTop: t.spacing[2],
  },
  submitBtnText: {
    color: t.color.surface.base,
    fontSize: t.type.label.size,
    lineHeight: t.type.label.lineHeight,
    fontFamily: t.type.label.fontFamily,
    fontWeight: t.type.label.fontWeight,
  },
});
}
