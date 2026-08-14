/**
 * contractionNavReachability.test.ts — TDD guard (TASK #135, DoD: routed,
 * no dead features) proving the contraction module is REACHABLE end-to-end:
 *
 *   HomeTabScreen (contraction AccentRow, gated §5.1)
 *     → BottomTabNavigator (onContraction handler)
 *     → RootNavigator (Stack.Screen name="ContractionHistory")
 *   RootNavigator registers ALL 5 contraction routes:
 *     ContractionTimer / ContractionManualEntry / ContractionHistory /
 *     ContractionDetail / ContractionConfirmation
 *   Every outbound action from each registered screen source resolves to a
 *   route that is ALSO registered (no orphan navigate() calls).
 *
 * Approach: pure-node source inspection (mirrors
 * pregnancySummaryReachability.test.ts / doctorReportRouteOptions.test.ts —
 * this repo's established pattern for nav-wiring regression guards).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { RootStackParamList } from './types';

const ROOT_NAVIGATOR_SRC = fs.readFileSync(path.join(__dirname, 'RootNavigator.tsx'), 'utf8');
const BOTTOM_TAB_SRC = fs.readFileSync(path.join(__dirname, 'BottomTabNavigator.tsx'), 'utf8');
const NAV_TYPES_SRC = fs.readFileSync(path.join(__dirname, 'types.ts'), 'utf8');
const HOME_TAB_SRC = fs.readFileSync(path.join(__dirname, '../screens/HomeTabScreen.tsx'), 'utf8');
const TIMER_SRC = fs.readFileSync(path.join(__dirname, '../contractions/ContractionTimerScreen.tsx'), 'utf8');
const MANUAL_SRC = fs.readFileSync(
  path.join(__dirname, '../contractions/ContractionManualEntryScreen.tsx'),
  'utf8',
);
const HISTORY_SRC = fs.readFileSync(
  path.join(__dirname, '../contractions/ContractionHistoryScreen.tsx'),
  'utf8',
);
const CONFIRMATION_SRC = fs.readFileSync(
  path.join(__dirname, '../contractions/ContractionConfirmationScreen.tsx'),
  'utf8',
);

const CONTRACTION_ROUTES = [
  'ContractionTimer',
  'ContractionManualEntry',
  'ContractionHistory',
  'ContractionDetail',
  'ContractionConfirmation',
] as const;

describe('Contraction module — type registration (RootStackParamList)', () => {
  it('all 5 route names are typed in RootStackParamList', () => {
    // Compile-time proof: this assignment fails to type-check if any of
    // these keys is missing from RootStackParamList.
    type _AssertRoutesExist = {
      [K in typeof CONTRACTION_ROUTES[number]]: K extends keyof RootStackParamList ? true : never;
    };
    const proof: _AssertRoutesExist = {
      ContractionTimer: true,
      ContractionManualEntry: true,
      ContractionHistory: true,
      ContractionDetail: true,
      ContractionConfirmation: true,
    };
    expect(proof).toBeTruthy();
  });
});

describe('Contraction module — RootNavigator registers all 5 screens', () => {
  for (const route of CONTRACTION_ROUTES) {
    it(`registers Stack.Screen name="${route}"`, () => {
      expect(ROOT_NAVIGATOR_SRC).toMatch(new RegExp(`name="${route}"`));
    });
  }

  it('imports every contraction screen component', () => {
    expect(ROOT_NAVIGATOR_SRC).toMatch(/import\s*{\s*ContractionTimerScreen\s*}/);
    expect(ROOT_NAVIGATOR_SRC).toMatch(/import\s*{\s*ContractionManualEntryScreen\s*}/);
    expect(ROOT_NAVIGATOR_SRC).toMatch(/import\s*{\s*ContractionHistoryScreen\s*}/);
    expect(ROOT_NAVIGATOR_SRC).toMatch(/import\s*{\s*ContractionDetailScreen\s*}/);
    expect(ROOT_NAVIGATOR_SRC).toMatch(/import\s*{\s*ContractionConfirmationScreen\s*}/);
  });
});

describe('Contraction module — Home entry row wired end-to-end (no dead feature)', () => {
  it('HomeTabScreen renders a contraction AccentRow gated by sections.showContractionCard', () => {
    expect(HOME_TAB_SRC).toMatch(/sections\.showContractionCard/);
    expect(HOME_TAB_SRC).toMatch(/onPress=\{onContraction\}/);
  });

  it('BottomTabNavigator wires onContraction -> navigation.navigate(\'ContractionHistory\')', () => {
    expect(BOTTOM_TAB_SRC).toMatch(/onContraction=\{\(\)\s*=>\s*navigation\.navigate\('ContractionHistory'\)\}/);
  });
});

describe('Contraction module — every outbound navigate() call resolves to a registered route', () => {
  /** Extract every navigation.navigate('<Route>') / navigate('<Route>') literal target from a source string. */
  function extractNavigateTargets(src: string): string[] {
    const matches = [...src.matchAll(/navigation\.navigate\('([A-Za-z]+)'/g)];
    return matches.map((m) => m[1]);
  }

  it('ContractionTimerScreen only navigates to registered routes', () => {
    const targets = extractNavigateTargets(TIMER_SRC);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      expect(ROOT_NAVIGATOR_SRC).toMatch(new RegExp(`name="${target}"`));
    }
    // Specifically proves the S1 -> S2 and S1 -> S4 edges from the UI spec §1.
    expect(targets).toContain('ContractionManualEntry');
    expect(targets).toContain('ContractionConfirmation');
  });

  it('ContractionManualEntryScreen only navigates to registered routes', () => {
    const targets = extractNavigateTargets(MANUAL_SRC);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      expect(ROOT_NAVIGATOR_SRC).toMatch(new RegExp(`name="${target}"`));
    }
    expect(targets).toContain('ContractionConfirmation');
  });

  it('ContractionHistoryScreen only navigates to registered routes', () => {
    const targets = extractNavigateTargets(HISTORY_SRC);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      expect(ROOT_NAVIGATOR_SRC).toMatch(new RegExp(`name="${target}"`));
    }
    // Specifically proves the S3 -> S1 and S3 -> S2 and S3 -> S3a edges (§1).
    expect(targets).toContain('ContractionTimer');
    expect(targets).toContain('ContractionManualEntry');
    expect(targets).toContain('ContractionDetail');
  });

  it('ContractionConfirmationScreen only navigates to registered routes (S4 -> S3 "ดูประวัติ"/"เสร็จ")', () => {
    const targets = extractNavigateTargets(CONFIRMATION_SRC);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      expect(ROOT_NAVIGATOR_SRC).toMatch(new RegExp(`name="${target}"`));
    }
    expect(targets).toEqual(['ContractionHistory', 'ContractionHistory']);
  });
});

describe('Contraction module — SD-9 (no health values in route params)', () => {
  it('ContractionDetail param type carries only eventId (a UUID string), no health fields', () => {
    // Type-level proof via NAV_TYPES_SRC text — the param block for
    // ContractionDetail must be exactly `{ eventId: string }`.
    const match = NAV_TYPES_SRC.match(/ContractionDetail:\s*\{\s*eventId:\s*string\s*\};/);
    expect(match).not.toBeNull();
  });

  it('ContractionConfirmation param type carries only eventId', () => {
    const match = NAV_TYPES_SRC.match(/ContractionConfirmation:\s*\{\s*eventId:\s*string\s*\};/);
    expect(match).not.toBeNull();
  });

  it('ContractionTimer and ContractionManualEntry and ContractionHistory carry NO params (undefined)', () => {
    expect(NAV_TYPES_SRC).toMatch(/ContractionTimer:\s*undefined;/);
    expect(NAV_TYPES_SRC).toMatch(/ContractionManualEntry:\s*undefined;/);
    expect(NAV_TYPES_SRC).toMatch(/ContractionHistory:\s*undefined;/);
  });
});
