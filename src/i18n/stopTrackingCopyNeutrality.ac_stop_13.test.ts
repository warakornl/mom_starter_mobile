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
 *
 * qa defect fix (§6.1 rename gap): the reopen-side scan above only checked
 * `loss.reopen.*` + `loss.navTitle` — it MISSED `ReopenConfirmScreen.tsx`'s
 * `ERROR_KEY` lookup table, which still referenced `loss.error.*` (a THIRD
 * sub-namespace the original hardcoded-subset scan never covered). Rather
 * than add `loss.error.*` as a fourth hardcoded prefix (same class of bug
 * would just recur under a fifth, sixth... sub-namespace), the scan below
 * is GENERALIZED: it fails when ANY live (non-test) file contains a quoted
 * string literal matching the i18n-key shape `loss.<segment>(.<segment>)*`
 * — i.e. any `'loss.xxx'` / `"loss.xxx"` / `` `loss.xxx` `` literal, which
 * is how every i18n key reference in this codebase looks (`t('loss.foo')`,
 * or indirected through a lookup table like ERROR_KEY was). This catches
 * the whole class, not just the specific keys QA happened to find.
 *
 * False-positive care: the pattern requires a literal DOT immediately after
 * "loss" inside a quote, so it does NOT match:
 *   - English prose mentioning the word "loss" in a comment (no quotes/dot)
 *   - unrelated identifiers that merely contain "loss" without a dot, e.g.
 *     `kick.lossReplacement` (different namespace), `styles.lossContainer`,
 *     `testID="kick-counting-loss"`, or the DB marker `'loss_event'`
 *     (underscore, not dot — and it is also explicitly carved out by name
 *     below as extra insurance since it is a documented non-UI marker).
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

describe('AC-STOP-13 — no LIVE (non-test) source references any `loss.*` i18n key (generalized)', () => {
  const SRC_ROOT = path.join(__dirname, '..');

  // Any quoted string literal shaped like an i18n key under the deprecated
  // `loss.` namespace — 'loss.xxx', "loss.xxx", or `loss.xxx` — covers
  // direct t('loss.foo') calls AND indirected references (e.g. a lookup
  // table whose values are later passed to t(), which is exactly how the
  // ReopenConfirmScreen ERROR_KEY defect shipped). Requires a literal `.`
  // immediately after "loss" inside the quote, so prose ("...after loss.")
  // and unrelated identifiers (kick.lossReplacement, styles.lossContainer,
  // 'loss_event') do not match — see file-header note above.
  const LOSS_KEY_LITERAL = /['"`]loss\.[a-zA-Z0-9_.]+['"`]/g;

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
      // catalog itself keeps loss.* key DEFINITIONS (deprecated, not live —
      // no screen/logic file may ever *reference* one, but the catalog must
      // keep defining them so nothing throws if a stray reference existed
      // during migration). This is the one intentional carve-out.
      if (full === path.join(__dirname, 'messages.ts')) continue;
      out.push(full);
    }
    return out;
  }

  it('no live screen/module source contains a `loss.<key>` i18n-key-shaped string literal', () => {
    const files = listSourceFiles(SRC_ROOT);
    const offenders: Array<{ file: string; matches: string[] }> = [];

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      const matches = src.match(LOSS_KEY_LITERAL) ?? [];
      if (matches.length > 0) {
        offenders.push({ file: path.relative(SRC_ROOT, file), matches });
      }
    }

    expect(offenders).toEqual([]);
  });

  // Fail-on-revert self-proof: this fixture (never imported by production
  // code — it exists ONLY inside this .test.ts file, so listSourceFiles
  // never scans it) demonstrates the matcher fires on exactly the shape of
  // the real defect (a `loss.error.*` key hidden behind a lookup-table
  // indirection), not just a direct t('loss....') call.
  it('self-check: the LOSS_KEY_LITERAL pattern matches the ReopenConfirmScreen defect shape', () => {
    const fixture = `
      const ERROR_KEY = {
        consentRequired: 'loss.error.consentRequired',
        conflict: "loss.error.conflict",
        offline: \`loss.error.offlineQueued\`,
      };
    `;
    expect(fixture.match(LOSS_KEY_LITERAL)).toEqual([
      "'loss.error.consentRequired'",
      '"loss.error.conflict"',
      '`loss.error.offlineQueued`',
    ]);
  });

  // Fail-on-revert self-proof: prose/unrelated-identifier false positives
  // from the class of names this codebase actually has must NOT match.
  it('self-check: the LOSS_KEY_LITERAL pattern does NOT match prose or unrelated identifiers', () => {
    const fixture = `
      // Kick counting is a pregnancy-progress activity with no meaning after loss.
      // not a loss state (GAP-2)
      styles.lossContainer
      testID="kick-counting-loss"
      t('kick.lossReplacement')
      verb: 'loss_event',
    `;
    expect(fixture.match(LOSS_KEY_LITERAL)).toBeNull();
  });
});
