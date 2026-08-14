/**
 * consentNudgeAndJitPolish.test.ts — ENFORCEMENT TEST (fail-on-revert).
 *
 * Task #40: ConsentNudgeModal + JitConsentSheet were skipped by the earlier
 * ห้องแม่ UX-fix batch that already landed on ManageConsentsScreen. This test
 * mirrors that sibling screen's guard (manageConsentsScreenTheme.test.ts) plus
 * two additional checks the sibling fix batch also enforced there:
 *
 *   1. tokens-only — ZERO hardcoded hex/rgba literals anywhere in either file.
 *   2. action hierarchy — the quiet/"not now"/"decline" text action must read
 *      as T.color.text.heading (calm confirmed-choice ink), matching
 *      ManageConsentsScreen's sheetQuietBtnLabel fix — NOT text.primary (body
 *      copy ink) and NEVER a reserved error/alarm color.
 *   3. tap targets — every text-only quiet/retry action needs a ≥48dp tap
 *      target (minHeight >= 48), not just centered text with a small margin.
 *
 * Design: pure-node source inspection (same pattern as
 * manageConsentsScreenTheme.test.ts). Deterministic, fail-on-revert — this
 * scans the ACTUAL component source files, so it fails the moment a
 * hardcoded hex/rgba is reintroduced or the hierarchy/tap-target fix reverts.
 * Non-vacuity is proven by asserting each regex/predicate actually matches a
 * planted violation string.
 */

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));
import * as fs from 'fs';
import * as path from 'path';

const NUDGE_PATH = path.join(__dirname, 'ConsentNudgeModal.tsx');
const JIT_PATH = path.join(__dirname, 'JitConsentSheet.tsx');

const ANY_HEX_LITERAL = /#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b/g;
const ANY_RGBA_LITERAL = /rgba?\(/g;

describe('ConsentNudgeModal + JitConsentSheet — ห้องแม่ tokens-only guard (#40)', () => {
  const nudgeSource = fs.readFileSync(NUDGE_PATH, 'utf8');
  const jitSource = fs.readFileSync(JIT_PATH, 'utf8');

  it('ConsentNudgeModal contains ZERO hardcoded hex color literals', () => {
    expect(nudgeSource.match(ANY_HEX_LITERAL) ?? []).toEqual([]);
  });

  it('ConsentNudgeModal contains ZERO rgba()/rgb() literals', () => {
    expect(nudgeSource.match(ANY_RGBA_LITERAL) ?? []).toEqual([]);
  });

  it('JitConsentSheet contains ZERO hardcoded hex color literals', () => {
    expect(jitSource.match(ANY_HEX_LITERAL) ?? []).toEqual([]);
  });

  it('JitConsentSheet contains ZERO rgba()/rgb() literals', () => {
    expect(jitSource.match(ANY_RGBA_LITERAL) ?? []).toEqual([]);
  });

  it('both read theme tokens via useTheme() (Task #67 runtime theme, not the static T import)', () => {
    expect(nudgeSource).toMatch(/from ['"]\.\.\/theme\/ThemeContext['"]/);
    expect(jitSource).toMatch(/from ['"]\.\.\/theme\/ThemeContext['"]/);
  });

  // ── Non-vacuity self-checks ─────────────────────────────────────────────
  it('[self-check] the hex regex actually matches a planted violation', () => {
    const planted = 'const x = { color: "#123ABC" };';
    expect(planted.match(ANY_HEX_LITERAL)).toEqual(['#123ABC']);
  });

  it('[self-check] the rgba regex actually matches a planted violation', () => {
    const planted = 'const x = { color: "rgba(0,0,0,0.5)" };';
    expect(planted.match(ANY_RGBA_LITERAL)).toEqual(['rgba(']);
  });
});

describe('ConsentNudgeModal — quiet action hierarchy + tap target (#40)', () => {
  const source = fs.readFileSync(NUDGE_PATH, 'utf8');

  it('notNowText (quiet/cancel action) uses T.color.text.heading, not text.primary', () => {
    const notNowTextBlock = source.match(/notNowText:\s*{[^}]*}/)?.[0] ?? '';
    expect(notNowTextBlock).toMatch(/t\.color\.text\.heading/);
    expect(notNowTextBlock).not.toMatch(/t\.color\.text\.primary/);
  });

  it('notNowBtn provides a >=48dp tap target', () => {
    const notNowBtnBlock = source.match(/notNowBtn:\s*{[^}]*}/)?.[0] ?? '';
    const heightMatch = notNowBtnBlock.match(/height:\s*(\d+)/);
    expect(heightMatch).not.toBeNull();
    expect(Number(heightMatch?.[1])).toBeGreaterThanOrEqual(48);
  });

  it('grant button stays on the primary token (destructive/primary hierarchy unchanged)', () => {
    const grantBtnBlock = source.match(/\n  grantBtn:\s*{[^}]*}/)?.[0] ?? '';
    expect(grantBtnBlock).toMatch(/t\.button\.primary\.bg/);
  });
});

describe('JitConsentSheet — quiet action hierarchy + tap target (#40)', () => {
  const source = fs.readFileSync(JIT_PATH, 'utf8');

  // R4 (task 105/113 follow-up, pdf-doctor-ui.md §2.2.6 / first-run-consent.md
  // §3.2b): Decline/"Hide notes" was equalized to the SAME visual weight as
  // Grant (N5.4 no-dark-pattern fix) — it is no longer a demoted quiet/
  // text-only action, so it intentionally no longer uses the quiet
  // text.heading ink; it now shares Grant's amber-700 accent (outlined,
  // not filled) to read as an equally-weighted sibling choice.
  it('declineBtnLabel (equal-weight "Hide notes"/decline action, R4) uses T.color.accent.interactive, matching Grant\'s accent — not a demoted quiet ink', () => {
    const declineLabelBlock = source.match(/declineBtnLabel:\s*{[^}]*}/)?.[0] ?? '';
    expect(declineLabelBlock).toMatch(/t\.color\.accent\.interactive/);
  });

  it('declineBtn is equal-weight to Grant (R4): same radius/height tokens as button.primary, outlined (not filled)', () => {
    const declineBtnBlock = source.match(/\n  declineBtn:\s*{[^}]*}/)?.[0] ?? '';
    expect(declineBtnBlock).toMatch(/minHeight:\s*t\.button\.primary\.height/);
    expect(declineBtnBlock).toMatch(/borderRadius:\s*t\.button\.primary\.radius/);
    expect(declineBtnBlock).toMatch(/borderColor:\s*t\.color\.accent\.interactive/);
    // Outlined, not filled — must NOT set the same solid accent backgroundColor as Grant.
    expect(declineBtnBlock).not.toMatch(/backgroundColor:\s*t\.button\.primary\.bg/);
  });

  it('retryBtn (error-panel quiet action) provides a >=48dp tap target', () => {
    const retryBtnBlock = source.match(/retryBtn:\s*{[^}]*}/)?.[0] ?? '';
    const minHeightMatch = retryBtnBlock.match(/minHeight:\s*(\d+)/);
    expect(minHeightMatch).not.toBeNull();
    expect(Number(minHeightMatch?.[1])).toBeGreaterThanOrEqual(48);
  });

  it('grant button stays on the primary token (destructive/primary hierarchy unchanged)', () => {
    const grantBtnBlock = source.match(/\n  grantBtn:\s*{[^}]*}/)?.[0] ?? '';
    expect(grantBtnBlock).toMatch(/t\.button\.primary\.bg/);
  });

  // ── Non-vacuity self-checks ─────────────────────────────────────────────
  it('[self-check] the minHeight regex actually matches a planted violation', () => {
    const planted = 'retryBtn: { marginLeft: 8 },';
    const match = planted.match(/minHeight:\s*(\d+)/);
    expect(match).toBeNull();
  });
});
