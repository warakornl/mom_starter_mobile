/**
 * kickCountBackButtonReachability.test.ts — back-button-standard regression
 * guard for the 5 kick-count (นับลูกดิ้น) screens.
 *
 * These screens were DEFERRED in the earlier app-wide back-button sweep
 * (docs/frontend-spec/back-button-standard.md) and still relied on the
 * native iOS stack header (`headerBackTitle`) instead of the standardized
 * icon-only <BackButton>. This test pins the fix — same bug class as
 * VaccineHistory (commit 054e713) and ProfileInfoEdit
 * (profileInfoEditReachability.test.ts).
 *
 * Pure source-inspection (no RNTL) for the RootNavigator wiring checks,
 * mirroring backButtonStandard.regression.test.ts / profileInfoEditReachability.test.ts.
 */

import * as fs from 'fs';
import * as path from 'path';

const ROOT_NAVIGATOR_SRC = fs.readFileSync(
  path.join(__dirname, 'RootNavigator.tsx'),
  'utf8',
);

const KICK_COUNT_DIR = path.join(__dirname, '../kickCount');

function readScreenSrc(fileName: string): string {
  return fs.readFileSync(path.join(KICK_COUNT_DIR, fileName), 'utf8');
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

// ─── A: RootNavigator wiring — headerShown:false, no headerBackTitle ──────────

const ROUTES = [
  'KickCountHome',
  'KickCountCounting',
  'KickCountSummary',
  'KickCountHistory',
  'KickCountDetail',
];

describe('[Reachability] kick-count Stack.Screen routes hide the native header', () => {
  it.each(ROUTES)(
    '%s: RootNavigator.tsx sets headerShown:false and does NOT carry headerBackTitle',
    (screenName) => {
      const block = extractScreenBlock(ROOT_NAVIGATOR_SRC, screenName);
      expect(block).not.toBe('');
      expect(block).toContain('headerShown: false');
      expect(block).not.toContain('headerBackTitle');
    },
  );
});

// ─── B: each screen component renders the shared BackButton ──────────────────

const SCREEN_FILES: Record<string, string> = {
  KickCountHome: 'KickCountHomeScreen.tsx',
  KickCountCounting: 'KickCountCountingScreen.tsx',
  KickCountSummary: 'KickCountSummaryScreen.tsx',
  KickCountHistory: 'KickCountHistoryScreen.tsx',
  KickCountDetail: 'KickCountDetailScreen.tsx',
};

describe('[Reachability] kick-count screens import and render the shared BackButton', () => {
  it.each(Object.entries(SCREEN_FILES))(
    '%s (%s): imports BackButton from components/BackButton',
    (_routeName, fileName) => {
      const src = readScreenSrc(fileName);
      expect(src).toMatch(
        /import\s*\{\s*BackButton\s*\}\s*from\s*['"].*components\/BackButton['"]/,
      );
    },
  );

  it.each(Object.entries(SCREEN_FILES))(
    '%s (%s): renders at least one <BackButton',
    (_routeName, fileName) => {
      const src = readScreenSrc(fileName);
      const renderCount = (src.match(/<BackButton/g) ?? []).length;
      expect(renderCount).toBeGreaterThan(0);
    },
  );
});

// ─── B2: every top-level screen-state testID has a BackButton in its block ───
// (more precise than a bare return-count heuristic — avoids false positives
// from nested render-prop helpers like FlatList's renderItem/ListHeaderComponent).

const STATE_TEST_IDS: Record<string, string[]> = {
  'KickCountHomeScreen.tsx': ['kick-home-loading', 'kick-home-error', 'kick-home-loss', 'kick-home-ready'],
  'KickCountCountingScreen.tsx': ['kick-counting-loading', 'kick-draft-resume-sheet', 'kick-counting-screen'],
  'KickCountSummaryScreen.tsx': ['kick-summary-loading', 'kick-summary-not-found', 'kick-summary-screen'],
  'KickCountHistoryScreen.tsx': ['kick-history-loading', 'kick-history-error', 'kick-history-empty', 'kick-history-list'],
  'KickCountDetailScreen.tsx': ['kick-detail-loading', 'kick-detail-not-found', 'kick-detail-screen'],
};

describe('[Reachability] every kick-count render-state testID block contains a back/close affordance (no stuck state)', () => {
  it.each(
    Object.entries(STATE_TEST_IDS).flatMap(([fileName, testIds]) =>
      testIds.map((testId) => [fileName, testId] as [string, string]),
    ),
  )('%s state "%s" has its stable back/close testID within ~1500 chars of the state testID (a screen-owned top bar may sit just above the state container, or be followed by a long in-code doc comment)', (fileName, testId) => {
    const src = readScreenSrc(fileName);
    const idx = src.indexOf(`testID="${testId}"`);
    expect(idx).toBeGreaterThanOrEqual(0);
    const window = src.slice(Math.max(0, idx - 1500), idx + 1500);
    // Affordance-agnostic reachability: the state's exit control carries the
    // screen's stable back testID — a ‹ BackButton on most states, or the
    // ✕ CloseIcon on KickCountCountingScreen's active-count state (design:
    // ✕ signals possible loss of the in-progress count). Assert the testID is
    // present, not a specific component name.
    const backTestId = EXPECTED_TEST_IDS[fileName];
    expect(window).toContain(`testID="${backTestId}"`);
  });
});

// ─── C: stable, screen-specific testIDs for Maestro e2e ──────────────────────

const EXPECTED_TEST_IDS: Record<string, string> = {
  'KickCountHomeScreen.tsx': 'kick-home-back-btn',
  'KickCountCountingScreen.tsx': 'kick-counting-back-btn',
  'KickCountSummaryScreen.tsx': 'kick-summary-back-btn',
  'KickCountHistoryScreen.tsx': 'kick-history-back-btn',
  'KickCountDetailScreen.tsx': 'kick-detail-back-btn',
};

describe('[Reachability] kick-count BackButton instances carry stable, screen-specific testIDs', () => {
  it.each(Object.entries(EXPECTED_TEST_IDS))(
    '%s uses testID="%s" on every <BackButton instance',
    (fileName, testID) => {
      const src = readScreenSrc(fileName);
      // Match each <BackButton ...> opening tag up to its own closing `/>` or
      // `>` — NOT a naive [^>]* which stops early at a `>` embedded inside a
      // prop value like `onPress={() => navigation.goBack()}` (no `>` there,
      // but arrow-function props CAN contain one, e.g. `x => y`). Anchor on
      // "<BackButton" then take everything up to the next line that ends the
      // JSX element (closes with `/>`).
      const backButtonBlocks = src.match(/<BackButton\b[\s\S]*?\/>/g) ?? [];
      expect(backButtonBlocks.length).toBeGreaterThan(0);
      for (const block of backButtonBlocks) {
        expect(block).toContain(`testID="${testID}"`);
      }
    },
  );
});

// ─── D: KickCountCountingScreen — cancel/leave-guard semantics preserved ──────

describe('[Reachability] KickCountCountingScreen preserves its cancel/leave-guard safety behavior', () => {
  const src = readScreenSrc('KickCountCountingScreen.tsx');

  it('still guards discard behind the leave-guard modal when count >= 1 (handleCancelPress unchanged)', () => {
    expect(src).toContain('handleCancelPress');
    expect(src).toContain('setShowLeaveGuard(true)');
  });

  it('the bottom-bar cancel control ("ยกเลิก") is untouched — still wired to handleCancelPress, not the new BackButton', () => {
    const block = src.slice(src.indexOf('kick-cancel-btn') - 200, src.indexOf('kick-cancel-btn') + 50);
    expect(block).toContain('handleCancelPress');
  });

  it('the loss-state "กลับ" control keeps calling navigation.goBack() directly (unaffected by the standardization — full-page replacement, not the counting top bar)', () => {
    const block = src.slice(
      src.indexOf('kick-counting-loss-back-btn') - 200,
      src.indexOf('kick-counting-loss-back-btn') + 50,
    );
    expect(block).toContain('navigation.goBack()');
  });
});

// ─── F: Summary back ESCAPES to KickCountHome, never a bare goBack() ──────────
// mobile-reviewer HIGH: Summary is reached via navigate('KickCountSummary') from
// Counting.handleFinalize, leaving Counting mounted at phase='saving' (init effect
// has [] deps → won't remount). A bare goBack() lands the mother on that FROZEN
// "saving" screen. The affordance-presence check (section B2) CANNOT catch this —
// it asserts the testID exists, not where onPress goes. This section pins the exit
// DESTINATION so the regression (which slipped through once, on the main/found
// state that is the ONLY production entry) can never return.

describe('[Reachability] KickCountSummaryScreen back button escapes to KickCountHome (not a frozen goBack)', () => {
  const src = readScreenSrc('KickCountSummaryScreen.tsx');

  it('defines handleBack navigating to KickCountHome', () => {
    expect(src).toMatch(/const\s+handleBack\s*=\s*\(\)\s*=>\s*navigation\.navigate\(\s*['"]KickCountHome['"]\s*\)/);
  });

  it('EVERY kick-summary-back-btn instance is wired to handleBack — none use goBack()', () => {
    const blocks = src.match(/<BackButton\b[\s\S]*?\/>/g) ?? [];
    const summaryBacks = blocks.filter((b) => b.includes('kick-summary-back-btn'));
    // all three render states (loading / not-found / main-found)
    expect(summaryBacks.length).toBe(3);
    for (const b of summaryBacks) {
      expect(b).toContain('onPress={handleBack}');
      expect(b).not.toContain('goBack');
    }
  });
});

// ─── E: active-count uses a ✕ CloseIcon (not ‹ BackButton) ───────────────────
// design-reviewer HIGH: a ‹ glyph on the active-count state reads as a safe pop,
// but pressing it can discard the in-progress count. The control must be a
// ✕ CloseIcon (owner's rule: close=✕ when progress may be lost), wired to the
// SAME handleCancelPress so the leave-guard behaviour is unchanged.

describe('[Reachability] KickCountCountingScreen active-count uses a ✕ CloseIcon, not a ‹ BackButton', () => {
  const src = readScreenSrc('KickCountCountingScreen.tsx');

  it('imports CloseIcon', () => {
    expect(src).toMatch(/import\s*\{\s*CloseIcon\s*\}\s*from\s*['"][^'"]*icons\/CloseIcon['"]/);
  });

  it('the active-count exit control (testID kick-counting-back-btn) renders a <CloseIcon wired to handleCancelPress', () => {
    // The active-count instance is the LAST kick-counting-back-btn in the file
    // (loading + draft-resume states keep their ‹ BackButton above it).
    const idx = src.lastIndexOf('testID="kick-counting-back-btn"');
    expect(idx).toBeGreaterThanOrEqual(0);
    const block = src.slice(idx - 100, idx + 800);
    expect(block).toContain('<CloseIcon');
    expect(block).toContain('onPress={handleCancelPress}');
    // and it is NOT a BackButton (which would render the ‹ glyph)
    expect(block).not.toContain('<BackButton');
  });
});
