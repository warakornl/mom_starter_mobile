/**
 * stopTrackingCopyNeutrality.ac_stop_13.test.ts
 *
 * TDD — stop-pregnancy-tracking-change-spec.md §8 AC-STOP-13(a): closed
 * forbidden-term denylist on every `stopTracking.*` string value, tested
 * SEPARATELY for TH and EN (each catalog asserted independently).
 *
 * Denylist (verbatim from spec): แท้ง, สูญเสีย, เสียชีวิต, miscarriage, loss,
 * stillbirth, D&C, termination — plus no assumed-feeling/blame/celebration
 * glyph-emoji/countdown-week language.
 *
 * NOTE (spec explicit carve-out): the internal marker string 'loss_event'
 * and file/route names are NOT user-facing copy and are out of scope for
 * this denylist — this test runs ONLY on stopTracking.* string VALUES.
 */

import { catalog } from './messages';

const TH_FORBIDDEN = ['แท้ง', 'สูญเสีย', 'เสียชีวิต'];
const EN_FORBIDDEN = ['miscarriage', 'loss', 'stillbirth', 'd&c', 'termination'];

function stopTrackingEntries(locale: 'th' | 'en'): Array<[string, string]> {
  return Object.entries(catalog[locale]).filter(([k]) => k.startsWith('stopTracking.')) as Array<
    [string, string]
  >;
}

describe('AC-STOP-13(a) — TH forbidden-term denylist (stopTracking.* only)', () => {
  const entries = stopTrackingEntries('th');

  it('has at least one stopTracking.* key in the TH catalog', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(TH_FORBIDDEN)('no stopTracking.* TH string contains forbidden term "%s"', (term) => {
    const offenders = entries.filter(([, v]) => v.includes(term));
    expect(offenders).toEqual([]);
  });

  it('no TH string contains a celebratory emoji/glyph', () => {
    // eslint-disable-next-line no-misleading-character-class
    const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    const offenders = entries.filter(([, v]) => emojiPattern.test(v));
    expect(offenders).toEqual([]);
  });
});

describe('AC-STOP-13(a) — EN forbidden-term denylist (stopTracking.* only)', () => {
  const entries = stopTrackingEntries('en');

  it('has at least one stopTracking.* key in the EN catalog', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(EN_FORBIDDEN)('no stopTracking.* EN string contains forbidden term "%s" (case-insensitive)', (term) => {
    const offenders = entries.filter(([, v]) => v.toLowerCase().includes(term));
    expect(offenders).toEqual([]);
  });

  it('no EN string contains a celebratory emoji/glyph', () => {
    // eslint-disable-next-line no-misleading-character-class
    const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    const offenders = entries.filter(([, v]) => emojiPattern.test(v));
    expect(offenders).toEqual([]);
  });
});

describe('AC-STOP-13 — no countdown/week language in stopTracking.* copy', () => {
  it('no TH or EN stopTracking.* value mentions "สัปดาห์" (week) or digit+week patterns', () => {
    const all = [...stopTrackingEntries('th'), ...stopTrackingEntries('en')];
    const offenders = all.filter(([, v]) => v.includes('สัปดาห์') || /\bweek\b/i.test(v));
    expect(offenders).toEqual([]);
  });
});
