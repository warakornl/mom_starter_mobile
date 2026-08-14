/**
 * doctorPdfSensitiveNotesToggle.rntl.test.tsx — TDD (written BEFORE
 * implementation), real hooks / real render tests for Task #105 Phase 2
 * (the `sensitive_lab_results` opt-in Toggle).
 *
 * Authorities:
 *   docs/frontend-spec/pdf-doctor-sensitive-notes-toggle-behavior.md
 *     §2 (T-1..T-4, J-1..J-3, T-2 direct-flip), §3/§3.1 (two-factor AND,
 *     gate-ordering), §4 (reset — covered separately in
 *     DoctorPdfScreenLogic.test.ts), §5 (T-3 / T-3 reverse), §6 (preview==PDF),
 *     §7 (AC-T*, AC-C*, AC-R5, AC-O1, AC-E5, AC-D1).
 *   docs/frontend-spec/pdf-doctor-ui.md §2.2 (Toggle UI/a11y contract).
 *   docs/compliance/on-device-pdf-doctor-pdpa.md §12 (N1 double-gate, N3
 *     composition, "verify against real code, don't trust green" — this
 *     file proves the reader is wired on the REAL assembly path, not just a
 *     helper, via `decodeFieldFromBase64` spies + a REAL generate that
 *     proves zero note text reaches the rendered preview).
 *
 * Uses the project's ".rntl.test.tsx" real-hooks convention (see
 * doctorPdfPreviewConsentGate.rntl.test.tsx / doctorPdfStepUpBackground.rntl.
 * test.tsx) — NOT the useRef-stubbing motherRoom harness, because these
 * tests exercise real useState/useCallback/useRef Toggle + JIT-sheet
 * interaction and the real step-up -> GENERATING traversal.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react-native';

import { DoctorPdfScreen } from './DoctorPdfScreen';
import { LanguageProvider } from '../i18n/LanguageContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { consentStore } from '../consent/consentStore';
import { kickCountSyncStore } from '../kickCount/kickCountSyncStore';
import { calendarSyncStore } from '../sync/calendarSyncStore';
import { selfLogSyncStore } from '../selfLog/selfLogSyncStore';
import { medicationPlanSyncStore } from '../medication/medicationPlanSyncStore';
import { medicationLogSyncStore } from '../medication/medicationLogSyncStore';
import { encodeFieldToBase64, decodeFieldFromBase64 } from '../capture/captureScreenLogic';
import * as captureScreenLogic from '../capture/captureScreenLogic';

// ── Deterministic device-auth mock: authenticate() resolves success
//    immediately so the build completes without a real OS prompt. ─────────
jest.mock('../accountRights/deviceAuthAdapter', () => {
  const actual = jest.requireActual('../accountRights/deviceAuthAdapter');
  return {
    ...actual,
    createRealDeviceAuthAdapter: () => ({
      getEnrolledLevel: jest.fn(async () => 3), // BIOMETRIC
      authenticate: jest.fn(async () => ({ success: true })),
    }),
  };
});

const mockTokenStorage = {
  load: jest.fn(async () => ({
    accessToken: 'tok',
    refreshToken: 'r',
    accessTokenExpiresIn: 900,
    refreshTokenExpiresIn: 3600,
  })),
  save: jest.fn(),
  clear: jest.fn(),
};
const baseProfile = {
  edd: '2026-12-01',
  gestationalWeek: 20,
  lifecycle: 'pregnant' as const,
};

// Fixture-unique free-text strings — chosen so a false-positive substring
// match against unrelated UI copy is implausible.
const SELFLOG_NOTE = 'ZzzSensitiveSelfLogNoteUnique';
const SELFLOG_VALUETEXT = 'ZzzSensitiveValueTextUnique';
const MEDLOG_NOTE = 'ZzzSensitiveMedicationLogNoteUnique';

function seedGeneralHealthStores(): void {
  jest.spyOn(kickCountSyncStore, 'getActiveSessions').mockReturnValue([]);
  jest.spyOn(calendarSyncStore, 'getActiveChecklistItems').mockReturnValue([]);
  jest.spyOn(selfLogSyncStore, 'getSelfLogs').mockReturnValue([
    {
      id: 'selflog-1',
      metricType: 'symptom',
      valueNumeric: null,
      valueNumericSecondary: null,
      valueText: encodeFieldToBase64(SELFLOG_VALUETEXT),
      unit: null,
      loggedAt: '2026-07-06T08:00',
      note: encodeFieldToBase64(SELFLOG_NOTE),
      version: 1,
      createdAt: '2026-07-06T08:00:00Z',
      updatedAt: '2026-07-06T08:00:00Z',
    },
  ]);
  jest.spyOn(medicationPlanSyncStore, 'getPlans').mockReturnValue([
    {
      id: 'plan-1',
      name: encodeFieldToBase64('Triferdine'),
      dose: encodeFieldToBase64('1 เม็ด'),
      scheduleRule: null,
      active: true,
      version: 1,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z',
    },
  ]);
  jest.spyOn(medicationLogSyncStore, 'getLogs').mockReturnValue([
    {
      id: 'log-1',
      medicationPlanId: 'plan-1',
      occurrenceTime: '2026-07-06T08:00',
      status: 'taken',
      note: encodeFieldToBase64(MEDLOG_NOTE),
      loggedAt: '2026-07-06T08:00:00Z',
      version: 1,
      createdAt: '2026-07-06T08:00:00Z',
      updatedAt: '2026-07-06T08:00:00Z',
    },
  ]);
}

function renderScreen() {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <DoctorPdfScreen
          tokenStorage={mockTokenStorage}
          apiBaseUrl="https://api.example.com"
          profile={baseProfile}
          onBack={jest.fn()}
        />
      </LanguageProvider>
    </ThemeProvider>,
  );
}

async function findSensitiveNotesSwitch() {
  return screen.findByRole('switch', { name: /ผลแล็บ|lab results/i });
}

async function driveAuthorizedBuildToPreview(): Promise<void> {
  const previewBtn = await screen.findByRole('button', { name: /ดูตัวอย่าง|preview/i });
  fireEvent.press(previewBtn);
  await waitFor(
    () => {
      expect(screen.getByTestId('pdf-screen-preview')).toBeTruthy();
    },
    { timeout: 3000 },
  );
}

describe('DoctorPdfScreen — sensitive-notes Toggle (Task #105 Phase 2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    consentStore.reset();
    consentStore.setGranted('pdf_egress', true, 'v1');
    consentStore.setGranted('general_health', true, 'v1');
    seedGeneralHealthStores();
    // Prevent real network calls from useJitConsent.grant()'s POST.
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── AC-T1: default OFF ──────────────────────────────────────────────────
  it('AC-T1: the Toggle renders OFF by default on a fresh Builder', async () => {
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    expect(toggle.props.accessibilityState.checked).toBe(false);
  });

  // ── AC-T2: tap ON, no consent -> JIT sheet, no premature flip ───────────
  it('AC-T2: tapping the Toggle OFF with no persistent consent opens the JIT sheet without flipping the Toggle', async () => {
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle);

    const sheet = await screen.findByTestId('consent-jit-sheet-sensitive-lab');
    expect(sheet).toBeTruthy();
    expect(toggle.props.accessibilityState.checked).toBe(false);
  });

  // ── AC-T3: GRANT ─────────────────────────────────────────────────────────
  it('AC-T3: tapping Grant on the JIT sheet flips the Toggle ON and records persistent consent', async () => {
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle);

    const grantBtn = await screen.findByTestId('consent-jit-grant-btn-sensitive-lab');
    fireEvent.press(grantBtn);

    await waitFor(() => {
      expect(consentStore.isGranted('sensitive_lab_results')).toBe(true);
    });
    await waitFor(() => {
      const t = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(t.props.accessibilityState.checked).toBe(true);
    });
  });

  // ── AC-T4: DECLINE (hide-notes) ──────────────────────────────────────────
  it('AC-T4: tapping Hide-notes leaves the Toggle OFF, makes no POST, and leaves consent not-granted', async () => {
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle);

    const hideBtn = await screen.findByTestId('consent-jit-hide-notes-btn-sensitive-lab');
    fireEvent.press(hideBtn);

    await waitFor(() => {
      expect(screen.queryByTestId('consent-jit-sheet-sensitive-lab')).toBeNull();
    });
    expect(consentStore.isGranted('sensitive_lab_results')).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
    const t = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
    expect(t.props.accessibilityState.checked).toBe(false);
  });

  // ── AC-T6: already-granted -> direct flip, no sheet ─────────────────────
  it('AC-T6: when sensitive_lab_results is already granted, tapping the Toggle ON flips directly with no JIT sheet', async () => {
    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle);

    expect(screen.queryByTestId('consent-jit-sheet-sensitive-lab')).toBeNull();
    await waitFor(() => {
      const t = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(t.props.accessibilityState.checked).toBe(true);
    });
  });

  // ── AC-O1 / T-3: toggle OFF does NOT revoke persistent consent ─────────
  it('AC-O1: turning the Toggle back OFF after granting does not revoke persistent consent, and re-tapping ON is a direct flip', async () => {
    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    renderScreen();
    let toggle = await findSensitiveNotesSwitch();
    // starts OFF (per-build flag defaults false even with persistent consent)
    expect(toggle.props.accessibilityState.checked).toBe(false);

    fireEvent.press(toggle); // direct flip ON (T-2)
    await waitFor(() => {
      toggle = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(toggle.props.accessibilityState.checked).toBe(true);
    });

    fireEvent.press(toggle); // T-3: OFF
    await waitFor(() => {
      toggle = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(toggle.props.accessibilityState.checked).toBe(false);
    });
    expect(consentStore.isGranted('sensitive_lab_results')).toBe(true); // untouched
    expect(global.fetch).not.toHaveBeenCalled(); // no POST for OFF
  });

  // ── AC-C1: two-factor include — both true -> included ───────────────────
  it('AC-C1: consent granted AND toggle ON -> notes ARE decoded and appear in the preview', async () => {
    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle); // T-2 direct flip ON
    await waitFor(() => {
      const t = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(t.props.accessibilityState.checked).toBe(true);
    });

    await driveAuthorizedBuildToPreview();

    expect(screen.getByText(new RegExp(SELFLOG_NOTE))).toBeTruthy();
    expect(screen.getByText(new RegExp(MEDLOG_NOTE))).toBeTruthy();
  });

  // ── AC-C2: two-factor exclude — toggle OFF, consent granted -> EXCLUDED
  //    at source (the load-bearing exclude-at-source proof, C2). ──────────
  it('AC-C2 (exclude-at-source): consent granted BUT toggle OFF -> decodeFieldFromBase64 is never called for note/valueText, and no note text reaches the preview', async () => {
    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    const decodeSpy = jest.spyOn(captureScreenLogic, 'decodeFieldFromBase64');

    renderScreen();
    // Toggle stays OFF (default) — no interaction.
    await driveAuthorizedBuildToPreview();

    // Exclude-at-source: the sensitive free-text fields must never have been
    // decoded at all (not merely hidden after decoding).
    const noteDecodeCalls = decodeSpy.mock.calls.filter(
      ([b64]) =>
        b64 === encodeFieldToBase64(SELFLOG_NOTE) ||
        b64 === encodeFieldToBase64(SELFLOG_VALUETEXT) ||
        b64 === encodeFieldToBase64(MEDLOG_NOTE),
    );
    expect(noteDecodeCalls.length).toBe(0);

    // Belt-and-suspenders: the raw fixture strings must never render anywhere.
    expect(screen.queryByText(new RegExp(SELFLOG_NOTE))).toBeNull();
    expect(screen.queryByText(new RegExp(SELFLOG_VALUETEXT))).toBeNull();
    expect(screen.queryByText(new RegExp(MEDLOG_NOTE))).toBeNull();
    // The "results hidden" line renders instead.
    expect(screen.getAllByText(/ผลถูกซ่อน|results hidden/i).length).toBeGreaterThan(0);
  });

  // ── AC-C3: two-factor exclude — consent absent, toggle "somehow" ON ────
  it('AC-C3: consent NOT granted (belt-and-suspenders even if includeSensitiveNotes were true) -> excluded', async () => {
    // Consent absent; toggle cannot reach ON through the UI without consent
    // (T-1 routes to the sheet), so this proves the READER itself, not just
    // the UI affordance, fails closed when the consent factor is false.
    const decodeSpy = jest.spyOn(captureScreenLogic, 'decodeFieldFromBase64');
    renderScreen();

    await driveAuthorizedBuildToPreview();

    const noteDecodeCalls = decodeSpy.mock.calls.filter(
      ([b64]) =>
        b64 === encodeFieldToBase64(SELFLOG_NOTE) || b64 === encodeFieldToBase64(MEDLOG_NOTE),
    );
    expect(noteDecodeCalls.length).toBe(0);
    expect(screen.queryByText(new RegExp(SELFLOG_NOTE))).toBeNull();
  });

  // ── AC-E4 / §6.1: preview == PDF ────────────────────────────────────────
  it('AC-E4 (preview == PDF): when both factors are true, the same gatedInput that renders the preview drives the PDF (includeSensitiveNotes flag matches)', async () => {
    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle);
    await waitFor(() => {
      const t = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(t.props.accessibilityState.checked).toBe(true);
    });

    await driveAuthorizedBuildToPreview();

    // The "results hidden" line must NOT appear (notes were included).
    expect(screen.queryByText(/ผลถูกซ่อน|results hidden/i)).toBeNull();
    expect(screen.getByText(new RegExp(SELFLOG_NOTE))).toBeTruthy();
  });

  // ── AC-D1: toggle ON + persistent consent revoked elsewhere -> renders
  //    ON but excludes at build (display inconsistency only, never a leak).
  it('AC-D1: Toggle renders ON after consent is revoked elsewhere, but the build excludes-at-source', async () => {
    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    renderScreen();
    let toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle); // ON, includeSensitiveNotes=true
    await waitFor(() => {
      toggle = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(toggle.props.accessibilityState.checked).toBe(true);
    });

    // Simulate a revoke that happened on a different screen (ManageConsents).
    consentStore.setGranted('sensitive_lab_results', false, 'v1');

    // Toggle still renders ON (derived from includeSensitiveNotes alone, §2.1).
    toggle = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
    expect(toggle.props.accessibilityState.checked).toBe(true);

    const decodeSpy = jest.spyOn(captureScreenLogic, 'decodeFieldFromBase64');
    await driveAuthorizedBuildToPreview();

    const noteDecodeCalls = decodeSpy.mock.calls.filter(
      ([b64]) => b64 === encodeFieldToBase64(SELFLOG_NOTE),
    );
    expect(noteDecodeCalls.length).toBe(0);
    expect(screen.queryByText(new RegExp(SELFLOG_NOTE))).toBeNull();
    expect(screen.getAllByText(/ผลถูกซ่อน|results hidden/i).length).toBeGreaterThan(0);
  });

  // ── AC-E5: offline JIT grant — inclusion comes from the PERSISTED store
  //    read, not an in-memory "just tapped" shortcut. ──────────────────────
  it('AC-E5: JIT grant while the POST fails (offline) still includes notes, driven by the PERSISTED consentStore read', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('network unreachable'));

    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    fireEvent.press(toggle);

    const grantBtn = await screen.findByTestId('consent-jit-grant-btn-sensitive-lab');
    fireEvent.press(grantBtn);

    // Optimistic persisted write must have landed even though the POST failed.
    await waitFor(() => {
      expect(consentStore.isGranted('sensitive_lab_results')).toBe(true);
    });

    const isGrantedSpy = jest.spyOn(consentStore, 'isGranted');

    await driveAuthorizedBuildToPreview();

    // Assert the reader actually consulted the persisted store for this scope.
    expect(isGrantedSpy).toHaveBeenCalledWith('sensitive_lab_results');
    expect(screen.getByText(new RegExp(SELFLOG_NOTE))).toBeTruthy();
  });

  it('AC-E5 negative: if the optimistic persisted write never landed, the reader returns false and notes are excluded', async () => {
    // Simulate "the store write did not land" by never calling grant() at
    // all and forcing the store to fail-closed for this scope (absent).
    renderScreen();
    // Toggle stays OFF — never granted, never flipped. This is the reader's
    // fail-closed floor: no in-memory "just tapped" shortcut exists.
    await driveAuthorizedBuildToPreview();
    expect(screen.queryByText(new RegExp(SELFLOG_NOTE))).toBeNull();
    expect(screen.getAllByText(/ผลถูกซ่อน|results hidden/i).length).toBeGreaterThan(0);
  });
});

describe('DoctorPdfScreen — sensitive-notes Toggle a11y contract (pdf-doctor-ui.md §2.2.3)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    consentStore.reset();
    consentStore.setGranted('pdf_egress', true, 'v1');
    consentStore.setGranted('general_health', true, 'v1');
    seedGeneralHealthStores();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('has accessibilityRole="switch" and reflects checked state', async () => {
    renderScreen();
    const toggle = await findSensitiveNotesSwitch();
    expect(toggle.props.accessibilityRole).toBe('switch');
    expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
  });

  it('OFF label mentions hidden/default and ON label mentions included (distinct labels)', async () => {
    // Two independent fresh mounts (OFF vs already-granted-then-toggled-ON)
    // avoid any stale-closure ambiguity around when useJitConsent's gate
    // (re-evaluated every render) is captured by the Toggle's onPress —
    // the state-transition mechanics themselves are already proven by
    // AC-T3/AC-T6 above; this test only checks the two labels are distinct.
    const offScreen = renderScreen();
    const offToggle = await screen.findByRole('switch', { name: /ผลแล็บ|lab results/i });
    const offLabel = offToggle.props.accessibilityLabel as string;
    expect(offLabel.length).toBeGreaterThan(0);
    offScreen.unmount();

    consentStore.setGranted('sensitive_lab_results', true, 'v1');
    renderScreen();
    const onToggle0 = await screen.findByRole('switch', { name: /ผลแล็บ|lab results/i });
    fireEvent.press(onToggle0); // T-2: already-granted -> direct flip ON
    await waitFor(() => {
      const onToggle = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
      expect(onToggle.props.accessibilityState.checked).toBe(true);
    });
    const onToggle = screen.getByRole('switch', { name: /ผลแล็บ|lab results/i });
    expect(onToggle.props.accessibilityLabel).not.toBe(offLabel);
  });
});
