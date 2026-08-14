/**
 * ContractionDisclaimer.test.tsx — TDD for the always-on disclaimer (INV-C6)
 * and the fail-closed trigger-list slot (§7.3).
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { ContractionDisclaimer, shouldShowTriggerList, CONTRACTION_TRIGGER_LIST_SIGNOFF } from './ContractionDisclaimer';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <ThemeProvider>
      <LanguageProvider>{ui}</LanguageProvider>
    </ThemeProvider>,
  );
}

describe('shouldShowTriggerList — pure predicate (§7.3)', () => {
  it('is false when nothing is signed off', () => {
    expect(shouldShowTriggerList({ clinicalSignoff: false, verifyFlag: false, legalSignoff: false })).toBe(false);
  });

  it('is false when only clinical is signed', () => {
    expect(shouldShowTriggerList({ clinicalSignoff: true, verifyFlag: false, legalSignoff: false })).toBe(false);
  });

  it('is false when only legal is signed', () => {
    expect(shouldShowTriggerList({ clinicalSignoff: false, verifyFlag: false, legalSignoff: true })).toBe(false);
  });

  it('is false when verifyFlag is true even if both signoffs are true (verify_flag must be false)', () => {
    expect(shouldShowTriggerList({ clinicalSignoff: true, verifyFlag: true, legalSignoff: true })).toBe(false);
  });

  it('is true ONLY when clinical=true AND verifyFlag=false AND legal=true', () => {
    expect(shouldShowTriggerList({ clinicalSignoff: true, verifyFlag: false, legalSignoff: true })).toBe(true);
  });
});

describe('CONTRACTION_TRIGGER_LIST_SIGNOFF — current build state (BINDING fail-closed default)', () => {
  it('is NOT signed off today (legal doc rev1 is DRAFT, clinical has not run)', () => {
    expect(CONTRACTION_TRIGGER_LIST_SIGNOFF.legalSignoff).toBe(false);
    expect(CONTRACTION_TRIGGER_LIST_SIGNOFF.clinicalSignoff).toBe(false);
  });

  it('the current flags resolve shouldShowTriggerList to false', () => {
    expect(shouldShowTriggerList(CONTRACTION_TRIGGER_LIST_SIGNOFF)).toBe(false);
  });
});

describe('<ContractionDisclaimer /> — render (INV-C6 always-on + §7.3 fail-closed)', () => {
  it('always renders the disclaimer text block', () => {
    renderWithProviders(<ContractionDisclaimer />);
    expect(screen.getByTestId('contraction-disclaimer-text')).toBeTruthy();
  });

  it('renders the disclaimer copy verbatim (contains the "not a medical diagnosis" phrase)', () => {
    renderWithProviders(<ContractionDisclaimer />);
    const node = screen.getByTestId('contraction-disclaimer-text');
    const text = node.props.children;
    expect(String(text)).toMatch(/ไม่ใช่การวินิจฉัยหรือคำแนะนำทางการแพทย์/);
  });

  it('trigger-list slot is ABSENT from the tree (fail-closed — renders nothing, not a placeholder)', () => {
    renderWithProviders(<ContractionDisclaimer />);
    expect(screen.queryByTestId('contraction-trigger-list-slot')).toBeNull();
  });
});
