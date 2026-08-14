/**
 * tokens.darkComponent.test.ts — TDD guard for Task #67 STEP 0.
 *
 * Adds the 24 dark component-token values from docs/frontend-spec/
 * dark-mode-settings-toggle-and-token-audit.md §2.5 into `tokens.dark`
 * (via `darkColor`), plus the missing `surface.wash.roselle` dark value
 * (design-review fold-in #69: named Tier-1 primitive `roselleWashDark`
 * = #3D2530, NOT a floating literal).
 *
 * These tests MUST go RED before tokens.ts is edited, GREEN after.
 *
 * Pure-Node environment — no RN imports required.
 */

import { T, tokens } from './tokens';

describe('tokens.dark — surface.wash.roselle (missing semantic slot)', () => {
  it('tokens.dark.color.surface.wash.roselle is the named primitive roselleWashDark (#3D2530)', () => {
    expect(tokens.dark.color.surface.wash.roselle).toBe('#3D2530');
  });

  it('T.dark.surface.wash.roselle (flat back-compat export) matches tokens.dark.color.surface.wash.roselle', () => {
    expect(T.dark.surface.wash.roselle).toBe(tokens.dark.color.surface.wash.roselle);
  });
});

describe('tokens.dark — component tier (audit §2.5, 24 values)', () => {
  // ── input (6 keys) ──────────────────────────────────────────────────────
  it('dark input.bg reuses dark.surface.subtle (#2E2227)', () => {
    expect(tokens.dark.input.bg).toBe('#2E2227');
  });
  it('dark input.text reuses dark.text.heading (#F5E6EC)', () => {
    expect(tokens.dark.input.text).toBe('#F5E6EC');
  });
  it('dark input.placeholder reuses dark.text.primary (#EDD4DC)', () => {
    expect(tokens.dark.input.placeholder).toBe('#EDD4DC');
  });
  it('dark input.border.default reuses dark.surface.divider (#3D3039)', () => {
    expect(tokens.dark.input.border.default).toBe('#3D3039');
  });
  it('dark input.border.focused is amber-300 (#F5C96A)', () => {
    expect(tokens.dark.input.border.focused).toBe('#F5C96A');
  });
  it('dark input.border.error is roselle-400 (#D4809A) — corrected 5.35:1 contrast vs input bg, NOT the doc typo 3.52', () => {
    expect(tokens.dark.input.border.error).toBe('#D4809A');
  });
  it('dark input.errorText is dark.text.primary (#EDD4DC) — NOT a straight alias of light roselle-700', () => {
    expect(tokens.dark.input.errorText).toBe('#EDD4DC');
    expect(tokens.dark.input.errorText).not.toBe(T.input.errorText);
  });

  // ── button (2 keys) ──────────────────────────────────────────────────────
  it('dark button.secondary.border reuses dark.surface.divider (#3D3039)', () => {
    expect(tokens.dark.button.secondary.border).toBe('#3D3039');
  });
  it('dark button.secondary.text is dark.text.primary (#EDD4DC) — NOT a straight alias of light roselle-700', () => {
    expect(tokens.dark.button.secondary.text).toBe('#EDD4DC');
    expect(tokens.dark.button.secondary.text).not.toBe(T.button.secondary.text);
  });

  // ── tab (5 keys) ─────────────────────────────────────────────────────────
  it('dark tab.active.icon/label is dark.text.heading (#F5E6EC) — highest-priority fix (1.26:1 if reused)', () => {
    expect(tokens.dark.tab.active.icon.color).toBe('#F5E6EC');
    expect(tokens.dark.tab.active.label.color).toBe('#F5E6EC');
  });
  it('dark tab.inactive.icon/label is dark.text.primary (#EDD4DC)', () => {
    expect(tokens.dark.tab.inactive.icon.color).toBe('#EDD4DC');
    expect(tokens.dark.tab.inactive.label.color).toBe('#EDD4DC');
  });
  it('dark tab.bar.background is dark.surface.base (#241A1E) — matches screen bg', () => {
    expect(tokens.dark.tab.bar.background).toBe('#241A1E');
  });
  it('dark tab.bar.borderColor is dark.surface.divider (#3D3039)', () => {
    expect(tokens.dark.tab.bar.borderColor).toBe('#3D3039');
  });
  it('dark tab.bar.focusRingColor is amber-300 (#F5C96A)', () => {
    expect(tokens.dark.tab.bar.focusRingColor).toBe('#F5C96A');
  });

  // ── progress (1 key) ─────────────────────────────────────────────────────
  it('dark progress.track.color is dark.surface.divider (#3D3039)', () => {
    expect(tokens.dark.progress.track.color).toBe('#3D3039');
  });

  // ── skeleton (1 key) ─────────────────────────────────────────────────────
  it('dark skeleton.color reuses dark.surface.subtle (#2E2227)', () => {
    expect(tokens.dark.skeleton.color).toBe('#2E2227');
  });

  // ── errorPanel (3 keys) ──────────────────────────────────────────────────
  it('dark errorPanel.bg reuses dark.surface.subtle (#2E2227)', () => {
    expect(tokens.dark.errorPanel.bg).toBe('#2E2227');
  });
  it('dark errorPanel.headline is dark.text.heading (#F5E6EC) — NOT alias of light roselle-900', () => {
    expect(tokens.dark.errorPanel.headline).toBe('#F5E6EC');
    expect(tokens.dark.errorPanel.headline).not.toBe(T.errorPanel.headline);
  });
  it('dark errorPanel.body is dark.text.secondary (#C4D9CB) — NOT alias of light jade-600', () => {
    expect(tokens.dark.errorPanel.body).toBe('#C4D9CB');
    expect(tokens.dark.errorPanel.body).not.toBe(T.errorPanel.body);
  });

  // ── offlinePill (2 keys) ─────────────────────────────────────────────────
  it('dark offlinePill.bg reuses dark.surface.subtle (#2E2227)', () => {
    expect(tokens.dark.offlinePill.bg).toBe('#2E2227');
  });
  it('dark offlinePill.text is dark.text.secondary (#C4D9CB) — NOT alias of light jade-600', () => {
    expect(tokens.dark.offlinePill.text).toBe('#C4D9CB');
    expect(tokens.dark.offlinePill.text).not.toBe(T.offlinePill.text);
  });

  // ── scrim (2 keys) ───────────────────────────────────────────────────────
  it('dark scrim.color is a neutral black overlay (rgba(0,0,0,0.55))', () => {
    expect(tokens.dark.scrim.color).toBe('rgba(0,0,0,0.55)');
  });
  it('dark scrim.amber reuses the amber-700 hue at bumped opacity', () => {
    expect(tokens.dark.scrim.amber).toBe('rgba(154,95,10,0.55)');
  });

  // ── list.row.accentBar + botanical (duplicate-path drift fix) ────────────
  it('dark list.row.accentBar.pregnancy/health mirror color.list.bar (no drift)', () => {
    expect(tokens.dark.list.row.accentBar.pregnancy).toBe(tokens.dark.color.list.bar.pregnancy);
    expect(tokens.dark.list.row.accentBar.health).toBe(tokens.dark.color.list.bar.health);
  });
  it('dark botanical.stroke.color mirrors color.accent.botanical (no drift)', () => {
    expect(tokens.dark.botanical.stroke.color).toBe(tokens.dark.color.accent.botanical);
  });
  it('dark button.primary.bg mirrors color.accent.interactive (no drift)', () => {
    expect(tokens.dark.button.primary.bg).toBe(tokens.dark.color.accent.interactive);
  });
  it('dark progress.fill.color mirrors color.accent.milestone (no drift)', () => {
    expect(tokens.dark.progress.fill.color).toBe(tokens.dark.color.accent.milestone);
  });
  it('dark focus.ring.color mirrors color.accent.milestone (no drift)', () => {
    expect(tokens.dark.focus.ring.color).toBe(tokens.dark.color.accent.milestone);
  });
});

describe('tokens.dark — full shape parity with tokens.light (R6 shallow-merge contract)', () => {
  it('tokens.dark has all the same top-level keys as tokens.light', () => {
    const lightKeys = Object.keys(tokens.light).sort();
    const darkKeys = Object.keys(tokens.dark).sort();
    expect(darkKeys).toEqual(lightKeys);
  });

  it('theme-invariant groups (spacing, radius, type) are identical light vs dark', () => {
    expect(tokens.dark.spacing).toEqual(tokens.light.spacing);
    expect(tokens.dark.radius).toEqual(tokens.light.radius);
    expect(tokens.dark.type).toEqual(tokens.light.type);
  });
});

describe('tokens.dark — zero banned Clean-palette hex regression', () => {
  const BANNED_HEX = [
    '#94818A', '#A8505A', '#3A2A30', '#5F4A52', '#4C6B57', '#6E9079',
    '#B96A28', '#C0762B', '#FBF3EE', '#E4EBE4', '#B85C66', '#8E3A44',
  ];

  it('no dark token value equals a banned Clean-palette hex', () => {
    const flat = JSON.stringify(tokens.dark).toUpperCase();
    for (const hex of BANNED_HEX) {
      expect(flat).not.toContain(hex);
    }
  });
});
