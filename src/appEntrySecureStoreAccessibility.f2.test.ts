/**
 * appEntrySecureStoreAccessibility.f2.test.ts — F-2 (DR-4 item 3) regression
 * guard: every SecureStore.setItemAsync(...) call in App.tsx must pass
 * `{ keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }` as its
 * 3rd argument.
 *
 * Context: App.tsx wires consent state / consent queue / suggestion state /
 * profileVerbQueue / lifecycle snapshot persistence via bare
 * `SecureStore.setItemAsync(key, json)` with no 3rd argument. Default iOS
 * accessibility is AFTER_FIRST_UNLOCK, which follows iCloud Keychain
 * backup/restore — the lifecycle snapshot alone carries
 * motherFirstNameDecoded (real-name PII) + lifecycle + consent, so it must
 * never leave the device via iCloud backup. This mirrors the posture already
 * used by secureTokenStorage.ts and kickCountDraftStore.ts (both already
 * pass keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY).
 *
 * App.tsx has heavy module-eval-time side effects (fonts, splash screen,
 * SQLite bootstrap, device-calendar bridge) that make a full render/import
 * test disproportionate to this mechanical fix — a source-scan is the
 * established pattern in this repo for this class of guard (see
 * cleanPaletteRegressionGuard.motherRoom.test.ts). This scan is strict: it
 * finds every `SecureStore.setItemAsync(` call site in App.tsx and asserts
 * each one's 3rd argument is either the literal keychainAccessible option or
 * a reference to the shared SECURE_STORE_DEVICE_ONLY_OPTIONS constant
 * (verified separately to actually equal WHEN_UNLOCKED_THIS_DEVICE_ONLY) —
 * so a new unguarded call site added later also fails this test (not just
 * the 5 call sites known today).
 */
import * as fs from 'fs';
import * as path from 'path';

const APP_TSX_PATH = path.resolve(__dirname, '../App.tsx');

/**
 * Extracts each `SecureStore.setItemAsync(...)` call's full argument-list
 * text (balanced parens) from the source. Simple bracket-matching scanner —
 * sufficient for this file's straightforward call sites (no nested
 * setItemAsync calls exist in App.tsx).
 */
function extractSetItemAsyncCalls(source: string): string[] {
  const calls: string[] = [];
  const marker = 'SecureStore.setItemAsync(';
  let searchFrom = 0;
  for (;;) {
    const start = source.indexOf(marker, searchFrom);
    if (start === -1) break;
    const argsStart = start + marker.length;
    let depth = 1;
    let i = argsStart;
    while (i < source.length && depth > 0) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') depth--;
      i++;
    }
    calls.push(source.slice(argsStart, i - 1));
    searchFrom = i;
  }
  return calls;
}

describe('F-2 / DR-4 item 3 — App.tsx SecureStore.setItemAsync calls are device-only', () => {
  const source = fs.readFileSync(APP_TSX_PATH, 'utf8');
  const calls = extractSetItemAsyncCalls(source);

  it('finds at least the 5 known persistence call sites (sanity check the scanner works)', () => {
    // consent state, lifecycle snapshot, suggestion state, consent queue,
    // profileVerbQueue — fails loudly if the scanner regex/marker breaks.
    expect(calls.length).toBeGreaterThanOrEqual(5);
  });

  it('defines SECURE_STORE_DEVICE_ONLY_OPTIONS as WHEN_UNLOCKED_THIS_DEVICE_ONLY (the shared constant every call site relies on)', () => {
    expect(source).toMatch(
      /SECURE_STORE_DEVICE_ONLY_OPTIONS[\s\S]{0,80}keychainAccessible:\s*SecureStore\.WHEN_UNLOCKED_THIS_DEVICE_ONLY/,
    );
  });

  it('every extracted setItemAsync call has a 3rd argument that is either the literal option or the shared device-only constant', () => {
    for (const argsText of calls) {
      const topLevelParts = splitTopLevelCommas(argsText);
      expect(topLevelParts.length).toBeGreaterThanOrEqual(3);
      const thirdArg = topLevelParts[2];
      const isLiteral = /keychainAccessible:\s*SecureStore\.WHEN_UNLOCKED_THIS_DEVICE_ONLY/.test(thirdArg);
      const isSharedConstant = /SECURE_STORE_DEVICE_ONLY_OPTIONS/.test(thirdArg);
      expect(isLiteral || isSharedConstant).toBe(true);
    }
  });
});

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    if (ch === ')' || ch === '}' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) parts.push(current);
  return parts;
}
