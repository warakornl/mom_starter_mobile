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
 *
 * mobile-reviewer BLOCKER fix (reopen-side neutralize gap): the "หยุด"
 * (stop) side was neutralized in an earlier pass but "เปิดกลับ" (reopen)
 * side kept referencing the old sensitive `loss.reopen.*` / `loss.navTitle`
 * keys in LIVE (non-test) screens. This file now also (a) asserts the
 * `stopTracking.reopen.*` + `stopTracking.navTitle` keys exist and pass the
 * same denylist, and (b) source-scans every live screen file to prove none
 * of them reference `loss.reopen.*` / `loss.navTitle` anymore — a grep-based
 * fail-on-revert so a future edit can't silently reintroduce the sensitive
 * keys into a real screen while this test still stays green.
 */

import fs from 'fs';
import path from 'path';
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

// ─── Reopen-side neutralize gap (mobile-reviewer BLOCKER) ────────────────────

const REOPEN_KEYS = [
  'stopTracking.reopen.entry',
  'stopTracking.reopen.confirm.title',
  'stopTracking.reopen.confirm.body',
  'stopTracking.reopen.confirm.quietConfirm',
  'stopTracking.navTitle',
] as const;

describe('AC-STOP-13 — stopTracking.reopen.* + stopTracking.navTitle exist and are neutral', () => {
  it.each(REOPEN_KEYS)('TH catalog has a non-empty value for "%s"', (key) => {
    expect(typeof catalog.th[key as keyof typeof catalog.th]).toBe('string');
    expect((catalog.th[key as keyof typeof catalog.th] as string).length).toBeGreaterThan(0);
  });

  it.each(REOPEN_KEYS)('EN catalog has a non-empty value for "%s"', (key) => {
    expect(typeof catalog.en[key as keyof typeof catalog.en]).toBe('string');
    expect((catalog.en[key as keyof typeof catalog.en] as string).length).toBeGreaterThan(0);
  });

  it.each(TH_FORBIDDEN)(
    'no stopTracking.reopen.*/navTitle TH value contains forbidden term "%s"',
    (term) => {
      const offenders = REOPEN_KEYS.filter((k) =>
        (catalog.th[k as keyof typeof catalog.th] as string).includes(term),
      );
      expect(offenders).toEqual([]);
    },
  );

  it.each(EN_FORBIDDEN)(
    'no stopTracking.reopen.*/navTitle EN value contains forbidden term "%s" (case-insensitive)',
    (term) => {
      const offenders = REOPEN_KEYS.filter((k) =>
        (catalog.en[k as keyof typeof catalog.en] as string).toLowerCase().includes(term),
      );
      expect(offenders).toEqual([]);
    },
  );
});

describe('AC-STOP-13 — no LIVE (non-test) screen references loss.reopen.* or loss.navTitle', () => {
  const SRC_ROOT = path.join(__dirname, '..');

  function listSourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...listSourceFiles(full));
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      if (/\.test\.(ts|tsx)$/.test(entry.name)) continue;
      if (entry.name.endsWith('.motherRoom.test.tsx')) continue;
      if (full === path.join(__dirname, 'messages.ts')) continue; // catalog itself keeps loss.* (deprecated, not live)
      out.push(full);
    }
    return out;
  }

  it('no live screen/module source contains `loss.reopen.` or `loss.navTitle`', () => {
    const files = listSourceFiles(SRC_ROOT);
    const offenders: Array<{ file: string; matches: string[] }> = [];

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      const matches = [
        ...(src.match(/loss\.reopen\.[a-zA-Z.]+/g) ?? []),
        ...(src.match(/loss\.navTitle/g) ?? []),
      ];
      if (matches.length > 0) {
        offenders.push({ file: path.relative(SRC_ROOT, file), matches });
      }
    }

    expect(offenders).toEqual([]);
  });
});
