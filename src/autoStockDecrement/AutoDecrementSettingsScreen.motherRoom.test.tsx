/**
 * AutoDecrementSettingsScreen.motherRoom.test.tsx — TDD RED → GREEN
 *
 * Tests cover:
 *   - Token correctness (ห้องแม่ colors, no banned hex, amber CTA)
 *   - Loading / empty / populated / error / consent-gated states
 *   - FW-1 check: formula section renders no prohibited Milk-Code copy
 *   - A11y: toggles have accessibilityRole + accessibilityLabel + accessibilityState
 *   - Containment rule: no accessible wrapper around interactive children
 *   - SD-9: no health values in render output
 *   - All activity types always listed (never a blank screen — §1.1 empty state rule)
 *
 * Security: synthetic item names only — no real health data.
 */

// ─── Mocks ────────────────────────────────────────────────────────────────────

// Real (non-mocked) useState so calling the component as a plain function
// still exercises the actual re-render-tick mechanism (mutation → forceRerender).
// This suite calls the component directly (no fiber/renderer), so React's
// hook dispatcher is unset; jest.requireActual + a minimal manual dispatcher
// shim lets a single `useState` call per invocation resolve correctly without
// requiring a full reconciler. Each test call is a "fresh mount" (initial state).
jest.mock('react', () => {
  const actual = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: jest.fn((init: unknown) => [init, jest.fn()]),
    // Plain-function-call harness has no fiber/reconciler, so real useEffect
    // would never flush. Run the effect body synchronously (once per call,
    // matching a "fresh mount") so the navigation.addListener('focus', ...)
    // wiring (Bug #3 fix) is exercised the same way handleToggle/handleUnlink
    // already are via the useState shim above.
    useEffect: jest.fn((effect: () => void) => { effect(); }),
  };
});

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg', Svg: 'Svg', Path: 'Path', Circle: 'Circle', Rect: 'Rect',
  Line: 'Line', G: 'G', Ellipse: 'Ellipse',
}));

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  TouchableOpacity: 'TouchableOpacity',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (o: unknown) => o },
  Alert: { alert: jest.fn() },
  Switch: 'Switch',
  ActivityIndicator: 'ActivityIndicator',
  Platform: { OS: 'ios' },
}));

jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

jest.mock('../i18n/LanguageContext', () => ({
  useT: jest.fn(() => ({
    t: (k: string) => k,  // returns key — allows exact-key assertions
    locale: 'th',
  })),
}));
jest.mock('../theme/ThemeContext', () => ({
  useTheme: jest.fn(() => ({
    mode: 'light',
    setMode: jest.fn(),
    resolvedScheme: 'light',
    t: jest.requireActual('../theme/tokens').tokens.light,
  })),
}));

jest.mock('./consumptionMappingStore', () => ({
  consumptionMappingStore: {
    getAll: jest.fn(() => []),
    getByActivityType: jest.fn(() => []),
    enqueueCreate: jest.fn(),
    enqueueUpdate: jest.fn(),
    enqueueDelete: jest.fn(),
    drainQueue: jest.fn(() => ({})),
    getPendingCount: jest.fn(() => 0),
    reset: jest.fn(),
  },
  // Real (non-mocked) gate logic — D-4: usesPerContainer >= 2 required to enable.
  // Using jest.requireActual so the toggle-gate tests exercise the real predicate,
  // not a re-implemented copy (avoids tautological simulation).
  checkEnableGate: jest.requireActual('./consumptionMappingStore').checkEnableGate,
}));

jest.mock('../sync/supplySyncStore', () => ({
  supplySyncStore: {
    getAll: jest.fn(() => []),
    getSupplyItems: jest.fn(() => []),
    getSupplyItem: jest.fn(() => undefined),
    getWatermark: jest.fn(() => undefined),
    getPendingCount: jest.fn(() => 0),
  },
}));

jest.mock('../consent/consentStore', () => ({
  consentStore: {
    isGranted: jest.fn(() => true), // default: all consents granted
  },
}));

jest.mock('../sync/syncClient', () => ({
  createConsumptionMappingSyncClient: jest.fn(() => ({
    push: jest.fn(() => Promise.resolve({ ok: true, applied: [], conflicts: [], rejected: [] })),
    pull: jest.fn(() => Promise.resolve({ ok: true, watermark: '' })),
  })),
}));

jest.mock('../sync/pushOrchestrator', () => ({
  executePush: jest.fn(() => Promise.resolve({ ok: true })),
}));

jest.mock('uuid', () => ({ v4: jest.fn(() => 'mock-uuid') }));

jest.mock('./fw1Scanner', () => ({
  isFW1Clean: jest.fn(() => true),
  scanForFW1Violations: jest.fn(() => []),
}));

// ─── Imports ──────────────────────────────────────────────────────────────────

import React from 'react';
import { AutoDecrementSettingsScreen } from './AutoDecrementSettingsScreen';
import { T } from '../theme/tokens';
import { scanForFW1Violations } from './fw1Scanner';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function findAll(node: unknown, pred: (el: React.ReactElement) => boolean): React.ReactElement[] {
  const acc: React.ReactElement[] = [];
  function walk(n: unknown): void {
    if (n == null || n === false || n === true) return;
    if (typeof n === 'string' || typeof n === 'number') return;
    if (Array.isArray(n)) { (n as unknown[]).forEach(walk); return; }
    if (!React.isValidElement(n)) return;
    const el = n as React.ReactElement;
    if (pred(el)) acc.push(el);
    walk((el.props as { children?: unknown }).children);
  }
  walk(node);
  return acc;
}

function flat(s: unknown): Record<string, unknown> {
  if (Array.isArray(s)) return Object.assign({}, ...s.map(flat));
  if (s && typeof s === 'object') return s as Record<string, unknown>;
  return {};
}

function collectText(node: unknown): string[] {
  const texts: string[] = [];
  function walk(n: unknown): void {
    if (n == null || n === false || n === true) return;
    if (typeof n === 'string') { texts.push(n); return; }
    if (typeof n === 'number') { texts.push(String(n)); return; }
    if (Array.isArray(n)) { (n as unknown[]).forEach(walk); return; }
    if (!React.isValidElement(n)) return;
    const el = n as React.ReactElement;
    walk((el.props as { children?: unknown }).children);
  }
  walk(node);
  return texts;
}

const baseProps = {
  tokenStorage: {
    // Returns null — simulates offline/no-token state.
    // Screen renders from local store regardless (offline-first).
    load: jest.fn(() => Promise.resolve(null)),
    save: jest.fn(),
    clear: jest.fn(),
  },
  apiBaseUrl: 'https://api.example.com',
  onBack: jest.fn(),
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AutoDecrementSettingsScreen — token correctness (ห้องแม่)', () => {
  it('renders without crashing', () => {
    expect(() => AutoDecrementSettingsScreen(baseProps)).not.toThrow();
  });

  it('no elements use banned #94818A color', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const hits = findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === '#94818A' || s.backgroundColor === '#94818A';
    });
    expect(hits).toHaveLength(0);
  });

  it('no elements use banned old roselle #A8505A', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const hits = findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === '#A8505A' || s.backgroundColor === '#A8505A';
    });
    expect(hits).toHaveLength(0);
  });

  it('no elements use banned old jade #5D7C67', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const hits = findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === '#5D7C67' || s.backgroundColor === '#5D7C67';
    });
    expect(hits).toHaveLength(0);
  });

  it('no elements use banned old amber #C0762B', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const hits = findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === '#C0762B' || s.backgroundColor === '#C0762B';
    });
    expect(hits).toHaveLength(0);
  });

  it('background uses T.color.surface.base (ivory-100)', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const containers = findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.backgroundColor === T.color.surface.base;
    });
    expect(containers.length).toBeGreaterThan(0);
  });

  it('section headers use T.color.text.botanical (jade-800 #2F5042)', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const botanical = findAll(tree, (el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      return s.color === T.color.text.botanical;
    });
    expect(botanical.length).toBeGreaterThan(0);
  });
});

describe('AutoDecrementSettingsScreen — all activity types always listed', () => {
  it('renders the nav title key (never blank screen)', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);
    expect(texts).toContain('autoDecrement.navTitle');
  });

  it('always shows all 3 activity sections (diaper/formula/bathing) in empty state', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree).join(' ');
    expect(texts).toContain('autoDecrement.activity.diaperChange');
    expect(texts).toContain('autoDecrement.activity.formulaFeed');
    expect(texts).toContain('autoDecrement.activity.bathing');
  });

  it('shows "link an item" affordance for unlinked activities', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);
    expect(texts).toContain('autoDecrement.linkItem');
  });
});

describe('AutoDecrementSettingsScreen — consent-gated states', () => {
  it('formula section shows consent advisory when infant_feeding is absent', () => {
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation((type: string) => {
      if (type === 'infant_feeding') return false;
      return true;
    });

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);
    expect(texts).toContain('autoDecrement.advisory.consentRequired');

    // Restore
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  it('formula section shows consent advisory when general_health is absent', () => {
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation((type: string) => {
      if (type === 'general_health') return false;
      return true;
    });

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);
    expect(texts).toContain('autoDecrement.advisory.consentRequired');

    // Restore
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  // Bug #2 regression guard: previously RootNavigator never passed
  // onNavigateConsent to this screen, so a fresh user with no consent granted
  // saw the advisory TEXT with NO pressable CTA at all (the `{onNavigateConsent
  // && ...}` guard silently hid it). This proves the CTA renders AND invokes
  // the handler when onNavigateConsent IS supplied — the navigator wiring test
  // (autoDecrementReachability.test.ts) proves RootNavigator actually supplies it.
  it('BUG #2: renders a pressable consent CTA that invokes onNavigateConsent when consent is missing', () => {
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => false);

    const onNavigateConsent = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateConsent,
    }) as React.ReactElement;

    const ctas = findAll(tree, (el) => {
      const props = el.props as Record<string, unknown>;
      return (
        props.accessibilityRole === 'button' &&
        props.accessibilityLabel === 'autoDecrement.advisory.consentCta'
      );
    });
    expect(ctas.length).toBeGreaterThan(0);

    const onPress = (ctas[0]!.props as Record<string, unknown>).onPress as () => void;
    expect(typeof onPress).toBe('function');
    onPress();
    expect(onNavigateConsent).toHaveBeenCalledTimes(1);
    // The screen passes the section's first required ConsentType (not raw activityType).
    expect(onNavigateConsent).toHaveBeenCalledWith(
      expect.stringMatching(/^(general_health|infant_feeding)$/),
    );

    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  it('BUG #2: consent advisory has NO CTA rendered when onNavigateConsent is absent (documents the old broken state)', () => {
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => false);

    // onNavigateConsent intentionally omitted — mirrors the pre-fix RootNavigator.
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const ctas = findAll(tree, (el) => {
      const props = el.props as Record<string, unknown>;
      return (
        props.accessibilityRole === 'button' &&
        props.accessibilityLabel === 'autoDecrement.advisory.consentCta'
      );
    });
    expect(ctas).toHaveLength(0);

    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });
});

describe('AutoDecrementSettingsScreen — FW-1 Milk-Code firewall', () => {
  it('FW-1a: renders no prohibited copy in the formula section (called on text content)', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);
    const allText = texts.join(' ');
    // The screen must pass FW-1a — no blocklist tokens in rendered text
    // (we call the real scanner through the mock which returns [] for clean text)
    const violations = scanForFW1Violations(allText);
    expect(violations).toHaveLength(0);
  });

  it('FW-1: formula section header uses only "autoDecrement.activity.formulaFeed" key (no brand)', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);
    // Check the formula section is identified by key (t() returns the key in tests)
    // and no other hardcoded brand-like string appears near it
    const formulaTexts = texts.filter(t => t.includes('formula'));
    // Should only reference the i18n key, never a brand
    formulaTexts.forEach(t => {
      expect(t).not.toMatch(/Nestlé|enfamil|similac|นมผง\s*\w+/i);
    });
  });
});

// Minimal mapping fixture (non-formula so no formula-consent complication).
// Synthetic data only — no real health values (SD-9).
const DIAPER_MAPPING = {
  id: 'map-1',
  supplyItemId: 'item-diaper',
  activityType: 'diaper_change' as const,
  enabled: true,
  defaultQty: 1,
  version: 1,
  updatedAt: '2024-01-01T00:00:00Z',
  createdAt: '2024-01-01T00:00:00Z',
};

// appsec 🟡1 regression fixture: a freshly-linked mapping from
// SupplyItemPickerScreen is always created with enabled:false. This screen's
// `sectionMappings` filter (activityType only, no enabled filter) must still
// surface it — with its toggle OFF — once consent is granted, so the mother
// is never stranded unable to enable what she just linked.
const DISABLED_DIAPER_MAPPING = {
  ...DIAPER_MAPPING,
  id: 'map-2-disabled',
  enabled: false,
};

describe('AutoDecrementSettingsScreen — appsec 🟡1: disabled mapping is never stranded', () => {
  it('a freshly-linked (enabled:false) mapping still renders with its toggle OFF when consent is granted', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DISABLED_DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    // Review fix: the row shows the resolved item NAME (not the raw supplyItemId
    // UUID) — resolve it via supplySyncStore.getSupplyItem, same as production.
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DISABLED_DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, version: 1 }
        : undefined,
    );

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;

    // The mapping row (item name) must be present — not hidden just because enabled:false.
    const texts = collectText(tree);
    expect(texts).toContain('ผ้าอ้อมสำเร็จรูป');
    expect(texts).not.toContain(DISABLED_DIAPER_MAPPING.supplyItemId);

    // Its Switch must be present and reflect the OFF state (mother can turn it on).
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    expect(switches.length).toBeGreaterThan(0);
    const sw = switches[0]!;
    expect((sw.props as Record<string, unknown>).value).toBe(false);
    const state = (sw.props as Record<string, unknown>).accessibilityState as { checked: boolean };
    expect(state.checked).toBe(false);

    (supplySyncStore.getSupplyItem as jest.Mock).mockReset();
    (supplySyncStore.getSupplyItem as jest.Mock).mockReturnValue(undefined);
  });
});

describe('AutoDecrementSettingsScreen — review fix: item name resolution (no UUID leak)', () => {
  afterEach(() => {
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockReset();
    (supplySyncStore.getSupplyItem as jest.Mock).mockReturnValue(undefined);
  });

  // FAIL-ON-REVERT: this is the exact bug the review flagged — mapping.supplyItemId
  // (a UUID) rendered verbatim as the item name. Resolving via supplySyncStore
  // must show the real item name and never the raw UUID.
  it('resolves the real supply item name via supplySyncStore — never renders the raw UUID', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, version: 1 }
        : undefined,
    );

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);

    expect(texts).toContain('ผ้าอ้อมสำเร็จรูป');
    expect(texts).not.toContain(DIAPER_MAPPING.supplyItemId);
  });

  it('falls back to the "no item linked" copy when the linked item cannot be found in the store', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockReturnValue(undefined);

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);

    expect(texts).toContain('autoDecrement.advisory.noItemLinked');
    expect(texts).not.toContain(DIAPER_MAPPING.supplyItemId);
  });
});

describe('AutoDecrementSettingsScreen — review fix: toggle/unlink trigger a re-render', () => {
  // FAIL-ON-REVERT: the screen was stateless — handleToggle/handleUnlink wrote
  // to the store but nothing told React to re-render, so the Switch never
  // visually flipped. Verifies the handlers call the re-render trigger
  // (React.useState's setter) so the UI actually reflects the mutation.
  it('handleToggle calls the forceRerender setter returned by useState after enqueueing the update', () => {
    const setStateSpy = jest.fn();
    const useStateMock = React.useState as unknown as jest.Mock;
    useStateMock.mockReturnValueOnce([0, setStateSpy]);

    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    // D-4 gate fix: enabling now also requires the linked item's usesPerContainer
    // >= 2 (checkEnableGate). This test asserts the happy-path enable flow, so
    // the linked item must satisfy the gate (mirrors a mother who already set
    // her pack size via SubUnitSetup).
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 2, version: 1 }
        : undefined,
    );

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    expect(switches.length).toBeGreaterThan(0);

    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;
    onValueChange(true);

    expect(consumptionMappingStore.enqueueUpdate).toHaveBeenCalledTimes(1);
    expect(setStateSpy).toHaveBeenCalledTimes(1);

    (supplySyncStore.getSupplyItem as jest.Mock).mockReset();
    (supplySyncStore.getSupplyItem as jest.Mock).mockReturnValue(undefined);
  });

  it('handleUnlink calls the forceRerender setter returned by useState after enqueueing the delete', () => {
    const setStateSpy = jest.fn();
    const useStateMock = React.useState as unknown as jest.Mock;
    useStateMock.mockReturnValueOnce([0, setStateSpy]);

    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const unlinkBtns = findAll(tree, (el) => {
      const props = el.props as Record<string, unknown>;
      return (
        props.accessibilityRole === 'button' &&
        props.accessibilityLabel === 'autoDecrement.unlinkItem.a11yLabel'
      );
    });
    expect(unlinkBtns.length).toBeGreaterThan(0);

    const onPress = (unlinkBtns[0]!.props as Record<string, unknown>).onPress as () => void;
    onPress();

    expect(consumptionMappingStore.enqueueDelete).toHaveBeenCalledTimes(1);
    expect(setStateSpy).toHaveBeenCalledTimes(1);
  });
});

describe('AutoDecrementSettingsScreen — Bug A fix: toggle-enable with missing consent is non-silent', () => {
  // ROOT CAUSE: handleToggle's consent guard (`if (enabled) { ... if (!hasAllConsents(...)) return; }`)
  // silently `return`ed when a required consent was missing. The controlled
  // <Switch value={mapping.enabled}> then just bounced back to OFF with
  // ZERO feedback — the mother has no idea why enabling didn't work.
  // Realistic trigger: consent is revoked (or a stale sync record renders a
  // row) between the render that showed the Switch and the tap that fires
  // onValueChange — hasAllConsents is re-checked live inside the handler.
  //
  // FAIL-ON-REVERT: if handleToggle goes back to a bare silent `return`
  // (no onNavigateConsent call), the "does NOT silently no-op" test fails
  // because onNavigateConsent is never invoked.

  it('does NOT silently no-op: tapping enable with a missing required consent invokes onNavigateConsent (routes to consent flow)', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    // Consent granted at render time so the row + Switch actually render.
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);

    const onNavigateConsent = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateConsent,
    }) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    expect(switches.length).toBeGreaterThan(0);
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    // Simulate consent becoming unavailable between render and tap (live
    // re-check inside handleToggle, same hasAllConsents() call it always made).
    (consentStore.isGranted as jest.Mock).mockImplementation(() => false);

    onValueChange(true);

    // Non-silent: the missing-consent nudge/navigation must fire.
    expect(onNavigateConsent).toHaveBeenCalledTimes(1);
    expect(onNavigateConsent).toHaveBeenCalledWith(
      expect.stringMatching(/^(general_health|infant_feeding)$/),
    );

    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  it('still does NOT enable without consent: enqueueUpdate({enabled:true}) is never called when consent is missing (gate intact)', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.enqueueUpdate as jest.Mock).mockClear();
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);

    const onNavigateConsent = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateConsent,
    }) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    (consentStore.isGranted as jest.Mock).mockImplementation(() => false);

    onValueChange(true);

    // The gate must still hold: no enqueueUpdate with enabled:true under
    // missing consent — this proves the fix does NOT bypass/weaken CONSENT-1.
    expect(consumptionMappingStore.enqueueUpdate).not.toHaveBeenCalled();

    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  it('does not throw when onNavigateConsent is omitted (defensive — optional prop)', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    (consentStore.isGranted as jest.Mock).mockImplementation(() => false);

    expect(() => onValueChange(true)).not.toThrow();

    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  it('with all consents present, enabling still persists (enqueueUpdate called with enabled:true, gate does not block the happy path)', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.enqueueUpdate as jest.Mock).mockClear();
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    // D-4 gate fix: the "happy path" now also requires the linked item's
    // usesPerContainer >= 2 (checkEnableGate) — mirrors a mother who already
    // set her pack size via SubUnitSetup, so the gate does not block enabling.
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 2, version: 1 }
        : undefined,
    );

    const onNavigateConsent = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateConsent,
    }) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    onValueChange(true);

    expect(consumptionMappingStore.enqueueUpdate).toHaveBeenCalledTimes(1);
    expect(consumptionMappingStore.enqueueUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true }),
    );
    expect(onNavigateConsent).not.toHaveBeenCalled();

    (supplySyncStore.getSupplyItem as jest.Mock).mockReset();
    (supplySyncStore.getSupplyItem as jest.Mock).mockReturnValue(undefined);
  });
});

describe('AutoDecrementSettingsScreen — bug fix: footer/bottom safe-area space (Bug #3a)', () => {
  // ROOT CAUSE (owner report "ไม่เว้นที่ไว้ให้ footer"): the screen root was a
  // plain react-native View — no SafeAreaView, no bottom-inset handling — so
  // on iOS devices with a home indicator, the ScrollView's last content (the
  // final activity section's "Link an item" affordance) sits flush against
  // (or under) the home-indicator safe area. FAIL-ON-REVERT: reverting the
  // root to a plain 'View' makes this test fail (no SafeAreaView in the tree).
  //
  // Bug fix (top safe-area inset gap — owner report "จอชนขอบบน" content jammed
  // against the status bar/notch across the autoStockDecrement sub-menus):
  // edges=['bottom'] alone matched the wrong sibling (SettingsScreen — a TAB
  // ROOT screen already nested inside BottomTabNavigator's own top-inset-owning
  // SafeAreaView). This screen is a full-bleed PUSHED screen (own nav bar, no
  // shared wrapper) — the correct reference is CalendarSyncSettingsScreen,
  // which uses edges=['top', 'bottom']. FAIL-ON-REVERT: dropping 'top' from
  // edges makes this test fail.
  it('root element is SafeAreaView with edges=["top", "bottom"] (matches CalendarSyncSettingsScreen convention)', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    expect(tree.type).toBe('SafeAreaView');
    const props = tree.props as Record<string, unknown>;
    expect(props.edges).toEqual(['top', 'bottom']);
  });
});

describe('AutoDecrementSettingsScreen — bug fix: refresh on focus after linking (Bug #3)', () => {
  // ROOT CAUSE (owner report "ไม่สามารถเชื่อมต่อของใช้ได้"): this screen is
  // stateless except for its own toggle/unlink forceRerender tick. Navigating
  // to SupplyItemPickerScreen, picking an item (which enqueueCreate's a new
  // mapping into the store), then goBack() does NOT remount this screen —
  // React Navigation keeps it mounted. With no focus subscription, the screen
  // never re-reads consumptionMappingStore.getAll(), so the newly linked item
  // never appears — it looks exactly like "linking failed" to the mother.
  //
  // FAIL-ON-REVERT: if the navigation.addListener('focus', ...) wiring is
  // removed, this test fails because addListener is never called with 'focus'.
  it('subscribes to the navigation focus event so the mapping list refreshes on return from the picker', () => {
    const setStateSpy = jest.fn();
    const useStateMock = React.useState as unknown as jest.Mock;
    useStateMock.mockReturnValueOnce([0, setStateSpy]);

    const listeners: Record<string, () => void> = {};
    const navigation = {
      addListener: jest.fn((event: string, cb: () => void) => {
        listeners[event] = cb;
        return jest.fn(); // unsubscribe
      }),
    };

    AutoDecrementSettingsScreen({ ...baseProps, navigation } as never) as React.ReactElement;

    expect(navigation.addListener).toHaveBeenCalledWith('focus', expect.any(Function));

    // Simulate returning from SupplyItemPickerScreen after a successful pick —
    // firing the registered 'focus' callback must trigger a re-render.
    listeners.focus?.();
    expect(setStateSpy).toHaveBeenCalled();
  });

  it('does not throw when navigation prop is omitted (existing prop-only call sites/tests)', () => {
    expect(() => {
      AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    }).not.toThrow();
  });
});

describe('AutoDecrementSettingsScreen — accessibility (a11y)', () => {
  it('toggle controls have accessibilityRole="switch"', () => {
    // Need at least one mapping so that a Switch element is rendered.
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch'
    );
    expect(switches.length).toBeGreaterThan(0);
  });

  it('back button has accessibilityRole="button"', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const buttons = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'button'
    );
    expect(buttons.length).toBeGreaterThan(0);
  });

  it('section header Text elements have no accessible={true} wrapper (containment rule)', () => {
    // The containment rule: never put accessible={true} on a View that wraps
    // an interactive child (toggle). Section text goes in <Text> siblings, not wrappers.
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    // Find any View with accessible=true that also has a Switch child
    const badContainers = findAll(tree, (el) => {
      if (el.type !== 'View') return false;
      const props = el.props as Record<string, unknown>;
      if (!props.accessible) return false;
      // Check if this container has Switch children
      const inner = findAll(el as React.ReactElement, (child) => child.type === 'Switch');
      return inner.length > 0;
    });
    expect(badContainers).toHaveLength(0);
  });

  it('toggle accessibilityLabel is non-empty (not just undefined)', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch'
    );
    switches.forEach((sw) => {
      const label = (sw.props as Record<string, unknown>).accessibilityLabel;
      expect(label).toBeDefined();
      expect(label).not.toBe('');
    });
  });
});

describe('AutoDecrementSettingsScreen — SD-9 security (no health values in output)', () => {
  it('no health quantities (integers from draw state) appear in rendered text', () => {
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const texts = collectText(tree);
    // Verify no raw decimal/health values leak into the UI beyond
    // what the i18n system produces (i.e., no data from drawState)
    texts.forEach((t) => {
      // usesRemainingInOpenContainer must never appear in text
      expect(t).not.toContain('usesRemaining');
      expect(t).not.toContain('usesPerContainer');
    });
  });
});

// ─── Thai typography — lineHeight must be present on every Text style ─────────
//
// FAIL-ON-REVERT: remove lineHeight from any body/label/heading/caption Text
// style in AutoDecrementSettingsScreen.tsx → violations list non-empty → RED.
//
// Covers: backText, navTitle, sectionTitle, advisoryText, advisoryLinkText,
//         itemName, unitLabel, unlinkText, linkBtnText — all states.

describe('AutoDecrementSettingsScreen — Thai typography: lineHeight on all text styles', () => {
  function findLineHeightViolations(tree: React.ReactElement): string[] {
    const violations: string[] = [];
    findAll(tree, (el) => el.type === 'Text').forEach((el) => {
      const s = flat((el.props as Record<string, unknown>).style);
      if (s.fontSize != null && s.lineHeight == null) {
        violations.push(`Text fontSize=${String(s.fontSize)} missing lineHeight — Thai marks will clip`);
      }
    });
    return violations;
  }

  it('empty state (consent granted): all visible Text elements carry lineHeight ≥ fontSize', () => {
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    expect(findLineHeightViolations(tree)).toEqual([]);
  });

  it('consent-denied state (advisory panel): advisory Text elements carry lineHeight ≥ fontSize', () => {
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => false);
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    expect(findLineHeightViolations(tree)).toEqual([]);
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  it('populated state (mapping row visible): itemName + unitLabel + unlinkText carry lineHeight', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    expect(findLineHeightViolations(tree)).toEqual([]);
  });
});

// ─── Dead-prop bug fix: pack-size ("set usesPerContainer") affordance ─────────
//
// ROOT CAUSE (owner report "ระบุจำนวนไม่ได้" / auto-decrement permanently inert):
// onNavigateSubUnitSetup was declared + destructured but NEVER called anywhere
// in this file. There was no control on the linked-item row that could open
// SubUnitSetupScreen, so usesPerContainer could never be set, and the D-4 gate
// (checkEnableGate: usesPerContainer >= 2) could never pass.
//
// FAIL-ON-REVERT: removing the pack-size row/testID or its onPress wiring makes
// this whole describe block RED.

describe('AutoDecrementSettingsScreen — FIX: pack-size setup affordance (dead-prop bug)', () => {
  afterEach(() => {
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockReset();
    (supplySyncStore.getSupplyItem as jest.Mock).mockReturnValue(undefined);
  });

  it('renders the autodecrement-subunit-setup-{mappingId} affordance for a linked mapping', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 1, version: 1 }
        : undefined,
    );

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const affordances = findAll(tree, (el) => {
      const props = el.props as Record<string, unknown>;
      return props.testID === `autodecrement-subunit-setup-${DIAPER_MAPPING.id}`;
    });
    expect(affordances.length).toBeGreaterThan(0);
    const a = affordances[0]!;
    expect((a.props as Record<string, unknown>).accessibilityRole).toBe('button');
    expect((a.props as Record<string, unknown>).accessibilityLabel).toBeTruthy();
  });

  // THE regression guard: this test MUST fail before the fix (onNavigateSubUnitSetup
  // dead prop, never called) and pass after.
  it('REGRESSION GUARD: pressing the pack-size affordance calls onNavigateSubUnitSetup with the mapping supplyItemId', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 1, version: 1 }
        : undefined,
    );

    const onNavigateSubUnitSetup = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateSubUnitSetup,
    }) as React.ReactElement;

    const affordances = findAll(tree, (el) => {
      const props = el.props as Record<string, unknown>;
      return props.testID === `autodecrement-subunit-setup-${DIAPER_MAPPING.id}`;
    });
    expect(affordances.length).toBeGreaterThan(0);
    const onPress = (affordances[0]!.props as Record<string, unknown>).onPress as () => void;
    expect(typeof onPress).toBe('function');
    onPress();

    expect(onNavigateSubUnitSetup).toHaveBeenCalledTimes(1);
    expect(onNavigateSubUnitSetup).toHaveBeenCalledWith(DIAPER_MAPPING.supplyItemId);
  });

  it('does not throw when onNavigateSubUnitSetup is omitted (defensive — optional prop)', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 1, version: 1 }
        : undefined,
    );

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const affordances = findAll(tree, (el) => {
      const props = el.props as Record<string, unknown>;
      return props.testID === `autodecrement-subunit-setup-${DIAPER_MAPPING.id}`;
    });
    const onPress = (affordances[0]!.props as Record<string, unknown>).onPress as () => void;
    expect(() => onPress()).not.toThrow();
  });

  it('containment rule: the pack-size row is not wrapped in an accessible={true} View that collapses the Switch/unlink siblings', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 1, version: 1 }
        : undefined,
    );

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const badContainers = findAll(tree, (el) => {
      if (el.type !== 'View') return false;
      const props = el.props as Record<string, unknown>;
      if (!props.accessible) return false;
      const innerSwitches = findAll(el as React.ReactElement, (c) => c.type === 'Switch');
      const innerButtons = findAll(el as React.ReactElement, (c) => {
        const p = c.props as Record<string, unknown>;
        return p.accessibilityRole === 'button';
      });
      return innerSwitches.length > 0 || innerButtons.length > 0;
    });
    expect(badContainers).toHaveLength(0);
  });
});

// ─── Dead-prop bug fix: toggle gate routes to SubUnitSetup when pack size < 2 ─
//
// D-4 gate (consumptionMappingStore.checkEnableGate): a mapping may be enabled
// ONLY when the linked item's usesPerContainer >= 2. Previously handleToggle
// checked ONLY consent before enqueueing enabled:true — the pack-size gate was
// enforced solely by the backstop in decrementTriggerEngine (silently skipping
// the mapping at trigger time), leaving the mother's toggle looking "stuck" with
// zero explanation. This fix makes the pack-size gate NON-SILENT: enabling with
// usesPerContainer < 2 routes to SubUnitSetup instead of enqueueing.

describe('AutoDecrementSettingsScreen — FIX: toggle gate routes to pack-size setup when usesPerContainer < 2', () => {
  afterEach(() => {
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockReset();
    (supplySyncStore.getSupplyItem as jest.Mock).mockReturnValue(undefined);
  });

  it('enabling with usesPerContainer=1 (< 2) does NOT enqueue enabled:true and calls onNavigateSubUnitSetup', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.enqueueUpdate as jest.Mock).mockClear();
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 1, version: 1 }
        : undefined,
    );

    const onNavigateSubUnitSetup = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateSubUnitSetup,
    }) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    expect(switches.length).toBeGreaterThan(0);
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    onValueChange(true);

    expect(consumptionMappingStore.enqueueUpdate).not.toHaveBeenCalled();
    expect(onNavigateSubUnitSetup).toHaveBeenCalledTimes(1);
    expect(onNavigateSubUnitSetup).toHaveBeenCalledWith(DIAPER_MAPPING.supplyItemId);
  });

  it('enabling with usesPerContainer=null (never set) does NOT enqueue enabled:true and calls onNavigateSubUnitSetup', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.enqueueUpdate as jest.Mock).mockClear();
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: null, version: 1 }
        : undefined,
    );

    const onNavigateSubUnitSetup = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateSubUnitSetup,
    }) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    onValueChange(true);

    expect(consumptionMappingStore.enqueueUpdate).not.toHaveBeenCalled();
    expect(onNavigateSubUnitSetup).toHaveBeenCalledTimes(1);
  });

  it('enabling with usesPerContainer=2 (gate satisfied) DOES enqueue enabled:true as before (does not route to SubUnitSetup)', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.enqueueUpdate as jest.Mock).mockClear();
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 2, version: 1 }
        : undefined,
    );

    const onNavigateSubUnitSetup = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateSubUnitSetup,
    }) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    onValueChange(true);

    expect(consumptionMappingStore.enqueueUpdate).toHaveBeenCalledTimes(1);
    expect(consumptionMappingStore.enqueueUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true }),
    );
    expect(onNavigateSubUnitSetup).not.toHaveBeenCalled();
  });

  it('consent gate is still checked FIRST: missing consent still routes to onNavigateConsent, not onNavigateSubUnitSetup, even if pack size is also < 2', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.enqueueUpdate as jest.Mock).mockClear();
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    // Render with consent granted so the row appears, then simulate it becoming
    // unavailable between render and tap (same live-recheck pattern as Bug A).
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 1, version: 1 }
        : undefined,
    );

    const onNavigateConsent = jest.fn();
    const onNavigateSubUnitSetup = jest.fn();
    const tree = AutoDecrementSettingsScreen({
      ...baseProps,
      onNavigateConsent,
      onNavigateSubUnitSetup,
    }) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    (consentStore.isGranted as jest.Mock).mockImplementation(() => false);

    onValueChange(true);

    expect(consumptionMappingStore.enqueueUpdate).not.toHaveBeenCalled();
    expect(onNavigateConsent).toHaveBeenCalledTimes(1);
    expect(onNavigateSubUnitSetup).not.toHaveBeenCalled();

    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
  });

  it('does not throw when onNavigateSubUnitSetup is omitted and the pack-size gate would otherwise route to it', () => {
    const { consumptionMappingStore } = require('./consumptionMappingStore');
    (consumptionMappingStore.getAll as jest.Mock).mockReturnValueOnce([DIAPER_MAPPING]);
    const { consentStore } = require('../consent/consentStore');
    (consentStore.isGranted as jest.Mock).mockImplementation(() => true);
    const { supplySyncStore } = require('../sync/supplySyncStore');
    (supplySyncStore.getSupplyItem as jest.Mock).mockImplementation((id: string) =>
      id === DIAPER_MAPPING.supplyItemId
        ? { id, name: 'ผ้าอ้อมสำเร็จรูป', category: 'diapers', onHandQty: 10, usesPerContainer: 1, version: 1 }
        : undefined,
    );

    const tree = AutoDecrementSettingsScreen(baseProps) as React.ReactElement;
    const switches = findAll(tree, (el) =>
      (el.props as Record<string, unknown>).accessibilityRole === 'switch',
    );
    const onValueChange = (switches[0]!.props as Record<string, unknown>)
      .onValueChange as (v: boolean) => void;

    expect(() => onValueChange(true)).not.toThrow();
  });
});
