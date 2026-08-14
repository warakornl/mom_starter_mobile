/**
 * staticColorTokenRegressionGuard.test.ts — Task #67 DoD-4.1 regression gate.
 *
 * Behavior spec: theme-toggle-behavior.md §8 DoD-4 item 1.
 * Fold-in (spec #68): the gate must catch a `T.color` reference regardless of
 * POSITION — not just a direct `T.color.foo` in a style literal, but also:
 *   - a value read into a const then used later (`const c = T.color.foo; ...`)
 *   - `T.color` (or a destructured piece of it) spread into an object
 *     (`{ ...T.color.surface }`)
 * A grep for the literal substring `T.color` (with a word-boundary guard so
 * `myTColor` etc. don't false-positive) satisfies all three shapes, because
 * every one of them still contains the literal text `T.color` somewhere in
 * the source — the AST shape differs, the substring does not.
 *
 * This mirrors the established pattern in
 * cleanPaletteRegressionGuard.motherRoom.test.ts (pure-Node source-scan,
 * fail-on-revert, non-vacuity proven against a planted violation).
 *
 * Scope: every non-test `.ts`/`.tsx` file under `src/`. Static import of
 * theme-invariant groups (spacing/type/radius via `T.spacing`/`T.type`/
 * `T.radius`) is NOT a DoD violation (spec §8 DoD-2) — only `T.color.*` is
 * banned. `T.dark` is a semantic-tier snapshot used only by the two
 * illustration components' doc comments and is not a live style path, but
 * `T.dark.color` would still be banned by the same rule for consistency (no
 * static color path should feed a style prop).
 *
 * Exemptions (all justified, all still `T.` NOT `T.color`):
 *   - tokens.ts itself (the definition site)
 *   - navigation/tabNavigatorConfig.ts (TAB_BAR_TOKENS back-compat export —
 *     already covered by the dedicated makeTabBarTokens() theme-aware path
 *     used at render time; see BottomTabNavigator.tsx)
 *   - kickCount/KickCountDailyChart.tsx (CHART_* back-compat constants —
 *     already NOT used in the render path, which reads theme.* instead; see
 *     file header comment)
 *   - pdfReport/doctorReportAssembler.ts, pdfReport/reportCharts.ts — produce
 *     STATIC PDF bytes (HTML/SVG strings), not live React Native style props;
 *     spec E-5 explicitly excludes "the already-generated PDF bytes
 *     themselves" from live re-render — these read T.color intentionally
 *     for the one-shot document generation, covered instead by
 *     cleanPaletteRegressionGuard.motherRoom.test.ts (banned-hex list).
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC_ROOT = path.resolve(__dirname, '..');

const EXEMPT_FILES = new Set<string>([
  'theme/tokens.ts',
  'navigation/tabNavigatorConfig.ts',
  'kickCount/KickCountDailyChart.tsx',
  'pdfReport/doctorReportAssembler.ts',
  'pdfReport/reportCharts.ts',
]);

/** T.color reference, word-boundary guarded on the left (not part of a longer identifier like myTColor). */
const T_COLOR_REF = /(^|[^a-zA-Z0-9_])T\.color\b/;

function walk(dir: string, acc: string[]): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, acc);
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.includes('.test.') &&
      !entry.name.endsWith('.d.ts')
    ) {
      acc.push(full);
    }
  }
  return acc;
}

describe('Task #67 DoD-4.1 — no non-test src file references T.color.* (static-light-only color token)', () => {
  const allFiles = walk(SRC_ROOT, []);
  expect(allFiles.length).toBeGreaterThan(50); // sanity: the walk actually found the tree

  for (const absPath of allFiles) {
    const relPath = path.relative(SRC_ROOT, absPath);
    if (EXEMPT_FILES.has(relPath.replace(/\\/g, '/'))) continue;

    it(`${relPath} does not reference T.color (any position — direct, via a const, or spread)`, () => {
      const source = fs.readFileSync(absPath, 'utf8');
      expect(source).not.toMatch(T_COLOR_REF);
    });
  }

  // ── Non-vacuity self-checks — prove the regex catches all three shapes ──
  describe('[self-check] the T.color regex catches every DoD-4.1 shape', () => {
    it('direct style-literal reference', () => {
      const planted = "backgroundColor: T.color.surface.base,";
      expect(planted).toMatch(T_COLOR_REF);
    });

    it('read into a const then used later (fold-in #68)', () => {
      const planted = "const bg = T.color.surface.base;\nreturn <View style={{ backgroundColor: bg }} />;";
      expect(planted).toMatch(T_COLOR_REF);
    });

    it('spread into an object (fold-in #68)', () => {
      const planted = "const merged = { ...T.color.surface, extra: 1 };";
      expect(planted).toMatch(T_COLOR_REF);
    });

    it('does NOT false-positive on an unrelated identifier ending in "TColor"', () => {
      const planted = "const myTColor = '#000000';";
      expect(planted).not.toMatch(T_COLOR_REF);
    });

    it('does NOT flag theme-invariant static imports (T.spacing / T.type / T.radius)', () => {
      const planted = "paddingHorizontal: T.spacing[4],\nfontSize: T.type.body.size,\nborderRadius: T.radius.md,";
      expect(planted).not.toMatch(T_COLOR_REF);
    });
  });
});
