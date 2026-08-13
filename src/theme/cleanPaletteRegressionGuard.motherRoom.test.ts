/**
 * cleanPaletteRegressionGuard.motherRoom.test.ts — regression guard for the
 * deprecated Clean palette leaking back into live code.
 *
 * Context: Fable5 UX review found deprecated Clean-palette hex values leaking
 * into shipped code THREE times, in files with no guard test covering them.
 * Two of the leaks failed WCAG AA contrast:
 *   - #94818A at 16px on #FBF6F1 = 3.39:1 (fails AA body text ≥4.5:1)
 *   - #94818A at 11-12px on white = 3.64:1 (fails AA body text ≥4.5:1)
 *
 * This test asserts NONE of the banned Clean-palette hex codes appear in the
 * three files implicated in the 3rd leak:
 *   - src/navigation/RootNavigator.tsx        (header options — headerTintColor/font)
 *   - src/pdfReport/doctorReportAssembler.ts  (doctor PDF report HTML/CSS)
 *   - src/pdfReport/reportCharts.ts           (doctor PDF chart SVG colors)
 *
 * All three must use `src/theme/tokens.ts` (ห้องแม่ / Mother's Room) tokens only.
 *
 * Pure-Node environment — reads source files as text, no RN imports needed.
 */

import * as fs from 'fs';
import * as path from 'path';

// ─── Banned Clean-palette hex codes (deprecated; superseded by Mother's Room) ─

const BANNED_HEX = [
  '#94818A', // Clean ink-faint — 3.39:1–3.64:1 on light bg, FAILS AA body text
  '#A8505A', // Clean rose (old h1 accent)
  '#3A2A30', // Clean ink (old heading/tint color)
  '#5F4A52', // Clean ink-soft (old secondary text / bar fill)
  '#4C6B57', // Clean deep green
  '#6E9079', // Clean sage
  '#B96A28', // Clean honey/700 (old focus ring)
  '#C0762B', // Clean honey variant
  '#FBF3EE', // Clean cream surface
  '#E4EBE4', // Clean pale sage surface
  '#B85C66', // Clean rose/600
  '#8E3A44', // Clean rose/700
];

const FILES_UNDER_GUARD = [
  '../navigation/RootNavigator.tsx',
  '../pdfReport/doctorReportAssembler.ts',
  '../pdfReport/reportCharts.ts',
];

describe('Clean palette regression guard — no banned Clean hex in live code', () => {
  for (const relPath of FILES_UNDER_GUARD) {
    const absPath = path.resolve(__dirname, relPath);
    const source = fs.readFileSync(absPath, 'utf8');

    describe(relPath, () => {
      for (const hex of BANNED_HEX) {
        it(`does not contain banned Clean hex ${hex}`, () => {
          expect(source.toUpperCase()).not.toContain(hex);
        });
      }

      it('does not reference deprecated IBMPlexSans font family (use Sarabun)', () => {
        expect(source).not.toMatch(/IBMPlexSans/);
      });
    });
  }
});
