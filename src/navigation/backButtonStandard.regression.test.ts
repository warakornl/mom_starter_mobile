/**
 * backButtonStandard.regression.test.ts — app-wide regression guard for
 * docs/frontend-spec/back-button-standard.md.
 *
 * This test does NOT assert on any single screen — it scans the whole `src`
 * tree so a FUTURE screen cannot silently reintroduce either bug class this
 * standardization pass fixed:
 *
 *   (1) A pushed Stack.Screen sets `headerBackTitle` in RootNavigator.tsx
 *       WITHOUT a matching `headerShown: false` in the SAME options block —
 *       i.e. the route intends a custom in-screen back control (signalled by
 *       headerBackTitle being present at all — it only ever matters when the
 *       native header is visible) but never suppressed the native header,
 *       so the native-stack header paints ON TOP of / INSTEAD OF the
 *       screen's own control (the ProfileInfoEdit / VaccineHistory /
 *       BirthEvent bug class fixed in this pass).
 *
 *       NOTE: `headerBackTitle` is also legitimately used on screens that
 *       intentionally rely on the NATIVE header (no custom in-screen back
 *       control at all) — those are fine BY DEFINITION, since there is only
 *       ONE back affordance in that case. This guard therefore only fails
 *       for the specific screens this pass converted to <BackButton> (the
 *       KNOWN_CUSTOM_BACK_SCREENS list below) — if any of those regress to
 *       carrying `headerBackTitle` again, or drop `headerShown: false`,
 *       this test catches it. Any NEW screen added with its own back button
 *       must be added to this list (see back-button-standard.md §2 checklist).
 *
 *   (2) A back/close control's rendered text mixes the "‹" or "←" glyph with
 *       the word "กลับ" or "ปิด" (e.g. "‹ กลับ", "‹ ปิด", "← ปิด") — the
 *       exact hybrid glyph+label styles (B/C) this pass eliminated in favor
 *       of icon-only BackButton (back) / CloseIcon (close). Scoped to JSX
 *       source under src/ (excluding tests and this guard's own doc comment).
 */

import * as fs from 'fs';
import * as path from 'path';

const SRC_DIR = path.join(__dirname, '..');

const ROOT_NAVIGATOR_SRC = fs.readFileSync(
  path.join(__dirname, 'RootNavigator.tsx'),
  'utf8',
);

// ─── Helper: walk src/ for .tsx source files (excluding tests) ───────────────

function listSourceTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSourceTsxFiles(full));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.tsx') &&
      !entry.name.includes('.test.')
    ) {
      out.push(full);
    }
  }
  return out;
}

function extractScreenBlock(src: string, screenName: string): string {
  const marker = `name="${screenName}"`;
  const startIdx = src.indexOf(marker);
  if (startIdx === -1) return '';
  const endMarker = '</Stack.Screen>';
  const endIdx = src.indexOf(endMarker, startIdx);
  if (endIdx === -1) return src.slice(startIdx);
  return src.slice(startIdx, endIdx + endMarker.length);
}

// ─── (1) Screens converted to a shared BackButton MUST be headerShown:false ──

// Every route this pass converted to render <BackButton> (or already relied
// on it, per docs/frontend-spec/back-button-standard.md §3) in its own top
// bar. Add to this list whenever a new screen adopts <BackButton>.
const KNOWN_CUSTOM_BACK_SCREENS = [
  'VaccineHistory',
  'ProfileInfoEdit',
  'AutoDecrementSettings',
  'SubUnitSetup',
  'SupplyItemPicker',
  'PregnancySummary',
  'ContractionTimer',
  'DoctorReport',
  'BirthEvent',
  'Suggestions',
  'FeedingLog',
  'Capture',
  'KickCountHome',
  'KickCountCounting',
  'KickCountSummary',
  'KickCountHistory',
  'KickCountDetail',
];

/**
 * A screen's options may be inline (`options={{ ..., headerShown: false }}`)
 * OR indirected through a named constant (`options={SOME_CONST}`, e.g.
 * DoctorReport → DOCTOR_REPORT_ROUTE_OPTIONS). For the indirected case, this
 * resolves the imported constant's own source file and checks it there
 * instead of failing on the inline block (which legitimately has neither
 * literal).
 */
function screenDeclaresHeaderShownFalse(block: string): boolean {
  if (block.includes('headerShown: false')) return true;

  const optionsRefMatch = block.match(/options=\{(\w+)\}/);
  if (!optionsRefMatch) return false;
  const constName = optionsRefMatch[1];

  const importMatch = ROOT_NAVIGATOR_SRC.match(
    new RegExp(`import\\s*\\{\\s*${constName}\\s*\\}\\s*from\\s*'(\\.[^']+)'`),
  );
  if (!importMatch) return false;

  const importedPath = path.join(__dirname, `${importMatch[1]}.ts`);
  if (!fs.existsSync(importedPath)) return false;
  const importedSrc = fs.readFileSync(importedPath, 'utf8');
  return /headerShown:\s*false/.test(importedSrc);
}

function screenDeclaresHeaderBackTitle(block: string): boolean {
  if (block.includes('headerBackTitle')) return true;

  const optionsRefMatch = block.match(/options=\{(\w+)\}/);
  if (!optionsRefMatch) return false;
  const constName = optionsRefMatch[1];

  const importMatch = ROOT_NAVIGATOR_SRC.match(
    new RegExp(`import\\s*\\{\\s*${constName}\\s*\\}\\s*from\\s*'(\\.[^']+)'`),
  );
  if (!importMatch) return false;

  const importedPath = path.join(__dirname, `${importMatch[1]}.ts`);
  if (!fs.existsSync(importedPath)) return false;
  const importedSrc = fs.readFileSync(importedPath, 'utf8');
  return importedSrc.includes('headerBackTitle');
}

describe('[Regression] back-button-standard.md §2 — custom-back screens must hide the native header', () => {
  it.each(KNOWN_CUSTOM_BACK_SCREENS)(
    '%s: Stack.Screen options carry headerShown: false and NOT headerBackTitle (inline or via an imported route-options constant)',
    (screenName) => {
      const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, screenName);
      expect(block).not.toBe('');
      expect(screenDeclaresHeaderShownFalse(block)).toBe(true);
      expect(screenDeclaresHeaderBackTitle(block)).toBe(false);
    },
  );
});

// ─── (2) No hybrid glyph+label back/close control anywhere in src/ ───────────

describe('[Regression] back-button-standard.md §6 — no "‹ กลับ" / "‹ ปิด" / "← ปิด" hybrid glyph+label controls', () => {
  const FORBIDDEN_PATTERNS: RegExp[] = [
    /‹\s*กลับ/,
    /‹\s*ปิด/,
    /←\s*ปิด/,
  ];

  it('no .tsx source file under src/ renders a "‹"/"←" glyph directly adjacent to "กลับ"/"ปิด"', () => {
    const offenders: string[] = [];
    for (const file of listSourceTsxFiles(SRC_DIR)) {
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of FORBIDDEN_PATTERNS) {
        if (pattern.test(content)) {
          offenders.push(`${path.relative(SRC_DIR, file)} matches ${pattern}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('i18n message catalog (messages.ts) does not bake a "‹"/"←" glyph into a back/close label value', () => {
    const messagesSrc = fs.readFileSync(
      path.join(SRC_DIR, 'i18n', 'messages.ts'),
      'utf8',
    );
    // Values are the string on the right of `: '...'` — scan line-by-line so
    // this stays robust to catalog growth without parsing the whole object.
    const offenders: string[] = [];
    for (const line of messagesSrc.split('\n')) {
      for (const pattern of FORBIDDEN_PATTERNS) {
        if (pattern.test(line)) {
          offenders.push(line.trim());
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
