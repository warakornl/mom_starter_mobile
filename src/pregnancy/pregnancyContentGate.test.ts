/**
 * pregnancyContentGate.test.ts — TDD for the canonical C-1.1 two-trigger
 * pregnancy-content suppression predicate.
 *
 * stop-pregnancy-tracking-change-spec.md §0.1:
 *   showPregnancyContent =
 *     (snapshot != null) && (lifecycle === 'pregnant') && (hasGeneralHealthConsent === true)
 *
 * RED-LINE: null/unknown snapshot or consent must NEVER default to showing
 * content — no `?? true` / `?? 'pregnant'` anywhere.
 */

import { showPregnancyContent, type PregnancyContentGateSnapshot } from './pregnancyContentGate';

function snap(
  lifecycle: 'pregnant' | 'postpartum' | 'ended',
  generalHealthConsented: boolean,
): PregnancyContentGateSnapshot {
  return { lifecycle, generalHealthConsented };
}

describe('showPregnancyContent (C-1.1 canonical predicate)', () => {
  it('true when snapshot present, lifecycle=pregnant, consent=true', () => {
    expect(showPregnancyContent(snap('pregnant', true))).toBe(true);
  });

  it('false when snapshot is null (GAP-2 fail-safe — never defaults to pregnant)', () => {
    expect(showPregnancyContent(null)).toBe(false);
  });

  it('false when lifecycle=ended (stop-tracking trigger), even with consent=true', () => {
    expect(showPregnancyContent(snap('ended', true))).toBe(false);
  });

  it('false when lifecycle=postpartum, even with consent=true', () => {
    expect(showPregnancyContent(snap('postpartum', true))).toBe(false);
  });

  it('false when pregnant but consent=false (C-1.1 GAP-A fail-safe — consent trigger independent of lifecycle)', () => {
    expect(showPregnancyContent(snap('pregnant', false))).toBe(false);
  });

  it('false when both lifecycle!==pregnant AND consent=false', () => {
    expect(showPregnancyContent(snap('ended', false))).toBe(false);
  });

  it('never defaults consent to true: undefined-as-any input suppresses, not permits', () => {
    // Simulates a caller accidentally passing an unknown/undefined consent value.
    const bad = { lifecycle: 'pregnant', generalHealthConsented: undefined } as unknown as PregnancyContentGateSnapshot;
    expect(showPregnancyContent(bad)).toBe(false);
  });
});
