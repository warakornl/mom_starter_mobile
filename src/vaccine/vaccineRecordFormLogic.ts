/**
 * vaccineRecordFormLogic — pure business logic for VaccineRecordFormSheet.
 *
 * Extracted for unit-testability; the form sheet imports and wires these.
 * Mirrors medicationPlanFormLogic.ts's shape but simpler (no schedule picker):
 *
 *  - buildVaccineRecordInput: base64 vaccineName/brand/dose + plaintext administeredOn
 *  - validateVaccineRecord:   required-field validation (vaccineName + administeredOn)
 *  - isVaccineSaveEnabled:    aggregate Save-button predicate
 *  - orchestrateVaccineSave:  consent-gated orchestration (mirrors
 *                             orchestrateMedSave / captureScreenLogic.orchestrateSave —
 *                             stale-callback-safe, holds payload in ref)
 *  - resolvePendingVaccineSave: useFocusEffect pending-save resolution
 *
 * Security:
 *  - NEVER log vaccineName, brand, or dose — opaque base64 ciphertext (SD-2/SD-5).
 *  - encodeFieldToBase64 output must not be logged.
 *  - administeredOn is plaintext (a bare date is not itself sensitive — matches
 *    expenses.incurredOn precedent) but is still health-adjacent context; do
 *    not combine with vaccineName in a log line.
 */

import type { VaccineRecordInput } from '../sync/syncTypes';
import { encodeFieldToBase64 } from '../capture/captureScreenLogic';

// ─── Toast variant (shared with the list screen) ──────────────────────────────
export type VaccineToastVariant = 'saved' | 'savedLocalOnly' | 'deleted' | 'error';

// ─── Validation errors ────────────────────────────────────────────────────────

/**
 * Field-level validation error set for the vaccine record form.
 * Each string is an i18n message key (or '' when the field is valid).
 */
export interface VaccineValidationErrors {
  /** Non-empty when vaccineName is blank (typo-guard: "add a vaccine name"). */
  nameError: string;
  /** Non-empty when administeredOn is blank ("pick a date"). */
  dateError: string;
}

// ─── Save orchestration result ────────────────────────────────────────────────

/**
 * Result of orchestrateVaccineSave — tells the caller what to do next.
 *
 *  skip    — saveEnabled was false; nothing to do.
 *  gate    — general_health consent absent; payload is the freshly-built
 *            VaccineRecordInput. Caller stores it in a ref and persists it
 *            after consent is granted.
 *  persist — consent already granted; caller should call
 *            store.addRecord(payload) or store.updateRecord(id, payload).
 */
export type VaccineSaveOrchestrationResult =
  | { action: 'skip' }
  | { action: 'gate'; payload: VaccineRecordInput }
  | { action: 'persist'; payload: VaccineRecordInput };

// ─── buildVaccineRecordInput ──────────────────────────────────────────────────

/**
 * Build a VaccineRecordInput from raw form values.
 *
 * - vaccineName, brand, dose are base64-encoded (opaque, ruling-4 posture).
 * - brand/dose are omitted (null) when blank.
 * - administeredOn passes through verbatim (plaintext floating-civil date).
 *
 * Security: NEVER log vaccineName, brand, dose, or the returned input (SD-2/SD-5).
 *
 * @param vaccineName    Verbatim, user-typed vaccine name (plaintext)
 * @param administeredOn Floating-civil "YYYY-MM-DD" date the vaccine was given
 * @param brand          Verbatim, user-typed brand text (plaintext; '' = absent)
 * @param dose           Verbatim, user-typed dose/amount text (plaintext; '' = absent)
 */
export function buildVaccineRecordInput(
  vaccineName: string,
  administeredOn: string,
  brand: string,
  dose: string,
): VaccineRecordInput {
  const trimmedBrand = brand.trim();
  const trimmedDose = dose.trim();

  return {
    // Security: base64-encoding is the MVP ciphertext posture (ruling-4 carry-forward)
    vaccineName: encodeFieldToBase64(vaccineName.trim()),
    administeredOn,
    brand: trimmedBrand ? encodeFieldToBase64(trimmedBrand) : null,
    dose: trimmedDose ? encodeFieldToBase64(trimmedDose) : null,
  };
}

// ─── validateVaccineRecord — required-field validation ────────────────────────

/**
 * Validate the vaccine record form's required fields.
 *
 * Returns a VaccineValidationErrors object; each field is '' when valid, or an
 * opaque error-token string when invalid (caller maps to i18n key for display).
 *
 * TONE: typo-guard only. Never clinical or judgmental copy.
 *
 * @param vaccineName    Raw (non-encoded) vaccine name from the form
 * @param administeredOn Raw "YYYY-MM-DD" date value from the form ('' = unset)
 */
export function validateVaccineRecord(
  vaccineName: string,
  administeredOn: string,
): VaccineValidationErrors {
  const errors: VaccineValidationErrors = {
    nameError: '',
    dateError: '',
  };

  if (!vaccineName.trim()) {
    errors.nameError = 'vaccine.errorNameRequired';
  }

  if (!administeredOn.trim()) {
    errors.dateError = 'vaccine.errorDateRequired';
  }

  return errors;
}

// ─── isVaccineSaveEnabled ─────────────────────────────────────────────────────

/**
 * Returns true when both required fields (vaccineName, administeredOn) are
 * in a storable state. Optional fields (brand/dose) never gate Save.
 *
 * @param vaccineName    Raw (non-encoded) vaccine name
 * @param administeredOn Raw "YYYY-MM-DD" date value ('' = unset)
 */
export function isVaccineSaveEnabled(
  vaccineName: string,
  administeredOn: string,
): boolean {
  return Boolean(vaccineName.trim()) && Boolean(administeredOn.trim());
}

// ─── resolvePendingVaccineSave ─────────────────────────────────────────────────

/**
 * Pure orchestration for the useFocusEffect pending-save path.
 *
 * Extracted so it can be unit-tested without React hooks or store state.
 * The caller (VaccineRecordListScreen) holds pendingPayloadRef and
 * pendingEditIdRef; this function decides whether to consume them.
 *
 * Returns:
 *  hold         — nothing to do (no payload, or consent not yet granted).
 *  persist-add  — call store.addRecord(payload) then show toast.
 *  persist-edit — call store.updateRecord(editId, payload) then show toast.
 *
 * The correct toast variant is driven by cloudGranted:
 *  true  → 'saved'          (cloud_storage granted — will sync)
 *  false → 'savedLocalOnly' (local-only save)
 *
 * Security: NEVER log any argument (SD-2/SD-5 — health data).
 */
export interface ResolvePendingVaccineSaveResult {
  action: 'persist-add' | 'persist-edit' | 'hold';
  toast?: VaccineToastVariant;
}

export function resolvePendingVaccineSave(
  pendingPayload: VaccineRecordInput | null,
  pendingEditId: string | null,
  consentGranted: boolean,
  cloudGranted: boolean,
): ResolvePendingVaccineSaveResult {
  if (!pendingPayload) return { action: 'hold' };
  if (!consentGranted) return { action: 'hold' };

  const toast: VaccineToastVariant = cloudGranted ? 'saved' : 'savedLocalOnly';

  if (pendingEditId) {
    return { action: 'persist-edit', toast };
  }
  return { action: 'persist-add', toast };
}

// ─── orchestrateVaccineSave ───────────────────────────────────────────────────

/**
 * Pure orchestration for the vaccine record Save action.
 *
 * Builds the VaccineRecordInput from CURRENT form values (not a memoised
 * snapshot), then decides the action based on consent state.
 *
 * Mirror of orchestrateMedSave / captureScreenLogic.orchestrateSave.
 *
 * Security: NEVER log any param value (SD-2/SD-5 — health data).
 *
 * @param params.saveEnabled     True when both required fields are filled
 * @param params.consentGranted  True when general_health is granted
 * @param params.vaccineName     Raw vaccine name (plaintext)
 * @param params.administeredOn  Raw "YYYY-MM-DD" date value
 * @param params.brand           Raw brand text (plaintext; '' = absent)
 * @param params.dose            Raw dose text (plaintext; '' = absent)
 */
export function orchestrateVaccineSave(params: {
  saveEnabled: boolean;
  consentGranted: boolean;
  vaccineName: string;
  administeredOn: string;
  brand: string;
  dose: string;
}): VaccineSaveOrchestrationResult {
  if (!params.saveEnabled) return { action: 'skip' };

  // Build payload from CURRENT params — no stale closure
  const payload = buildVaccineRecordInput(
    params.vaccineName,
    params.administeredOn,
    params.brand,
    params.dose,
  );

  // general_health gate (mirrors medication-plan-ui.md §7.2)
  if (!params.consentGranted) {
    return { action: 'gate', payload };
  }

  return { action: 'persist', payload };
}
