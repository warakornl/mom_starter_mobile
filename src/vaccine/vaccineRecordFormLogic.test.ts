/**
 * vaccineRecordFormLogic tests — TDD RED → GREEN.
 *
 * Mirrors medicationPlanFormLogic.test.ts's consent-gate + validation +
 * build-input coverage, adapted for VaccineRecordInput (no schedule picker;
 * required fields are vaccineName + administeredOn; brand/dose optional).
 *
 * Covers:
 *  - buildVaccineRecordInput: base64-encodes vaccineName/brand/dose; omits
 *    optional fields when blank; administeredOn passes through plaintext.
 *  - validateVaccineRecord: required-field errors for vaccineName + administeredOn.
 *  - isVaccineSaveEnabled: Save-button predicate (both required fields present).
 *  - orchestrateVaccineSave: general_health consent-gated orchestration
 *    (mirrors orchestrateMedSave — gate / persist / skip).
 *  - resolvePendingVaccineSave: useFocusEffect pending-save resolution.
 */

import {
  buildVaccineRecordInput,
  validateVaccineRecord,
  isVaccineSaveEnabled,
  orchestrateVaccineSave,
  resolvePendingVaccineSave,
} from './vaccineRecordFormLogic';
import { decodeFieldFromBase64 } from '../capture/captureScreenLogic';

// ─── buildVaccineRecordInput ──────────────────────────────────────────────────

describe('buildVaccineRecordInput', () => {
  it('base64-encodes vaccineName', () => {
    const input = buildVaccineRecordInput('บาดทะยัก', '2026-06-01', '', '');
    expect(decodeFieldFromBase64(input.vaccineName)).toBe('บาดทะยัก');
  });

  it('passes administeredOn through as plaintext', () => {
    const input = buildVaccineRecordInput('Tetanus', '2026-06-01', '', '');
    expect(input.administeredOn).toBe('2026-06-01');
  });

  it('omits brand when blank (null, not empty string)', () => {
    const input = buildVaccineRecordInput('Tetanus', '2026-06-01', '', '');
    expect(input.brand).toBeNull();
  });

  it('omits dose when blank (null, not empty string)', () => {
    const input = buildVaccineRecordInput('Tetanus', '2026-06-01', '', '');
    expect(input.dose).toBeNull();
  });

  it('base64-encodes brand when present', () => {
    const input = buildVaccineRecordInput('Tetanus', '2026-06-01', 'Pfizer', '');
    expect(decodeFieldFromBase64(input.brand!)).toBe('Pfizer');
  });

  it('base64-encodes dose when present', () => {
    const input = buildVaccineRecordInput('Tetanus', '2026-06-01', '', '0.5 มล.');
    expect(decodeFieldFromBase64(input.dose!)).toBe('0.5 มล.');
  });

  it('trims whitespace before encoding vaccineName', () => {
    const input = buildVaccineRecordInput('  Tetanus  ', '2026-06-01', '', '');
    expect(decodeFieldFromBase64(input.vaccineName)).toBe('Tetanus');
  });

  it('trims whitespace before encoding brand/dose', () => {
    const input = buildVaccineRecordInput('Tetanus', '2026-06-01', '  Pfizer  ', '  0.5 มล.  ');
    expect(decodeFieldFromBase64(input.brand!)).toBe('Pfizer');
    expect(decodeFieldFromBase64(input.dose!)).toBe('0.5 มล.');
  });

  it('whitespace-only brand/dose are treated as blank (omitted)', () => {
    const input = buildVaccineRecordInput('Tetanus', '2026-06-01', '   ', '   ');
    expect(input.brand).toBeNull();
    expect(input.dose).toBeNull();
  });
});

// ─── validateVaccineRecord ────────────────────────────────────────────────────

describe('validateVaccineRecord', () => {
  it('returns nameError when vaccineName is blank', () => {
    const errors = validateVaccineRecord('', '2026-06-01');
    expect(errors.nameError).toBeTruthy();
  });

  it('returns nameError when vaccineName is whitespace-only', () => {
    const errors = validateVaccineRecord('   ', '2026-06-01');
    expect(errors.nameError).toBeTruthy();
  });

  it('returns dateError when administeredOn is blank', () => {
    const errors = validateVaccineRecord('Tetanus', '');
    expect(errors.dateError).toBeTruthy();
  });

  it('returns no errors when both required fields are present', () => {
    const errors = validateVaccineRecord('Tetanus', '2026-06-01');
    expect(errors.nameError).toBe('');
    expect(errors.dateError).toBe('');
  });

  it('returns both errors when both required fields are blank', () => {
    const errors = validateVaccineRecord('', '');
    expect(errors.nameError).toBeTruthy();
    expect(errors.dateError).toBeTruthy();
  });
});

// ─── isVaccineSaveEnabled ─────────────────────────────────────────────────────

describe('isVaccineSaveEnabled', () => {
  it('false when vaccineName is empty', () => {
    expect(isVaccineSaveEnabled('', '2026-06-01')).toBe(false);
  });

  it('false when administeredOn is empty', () => {
    expect(isVaccineSaveEnabled('Tetanus', '')).toBe(false);
  });

  it('false when vaccineName is whitespace-only', () => {
    expect(isVaccineSaveEnabled('   ', '2026-06-01')).toBe(false);
  });

  it('true when both required fields are present', () => {
    expect(isVaccineSaveEnabled('Tetanus', '2026-06-01')).toBe(true);
  });

  it('true regardless of optional brand/dose (not part of the predicate)', () => {
    expect(isVaccineSaveEnabled('Tetanus', '2026-06-01')).toBe(true);
  });
});

// ─── orchestrateVaccineSave ───────────────────────────────────────────────────

describe('orchestrateVaccineSave', () => {
  it('skip when saveEnabled is false', () => {
    const result = orchestrateVaccineSave({
      saveEnabled: false,
      consentGranted: true,
      vaccineName: 'Tetanus',
      administeredOn: '2026-06-01',
      brand: '',
      dose: '',
    });
    expect(result.action).toBe('skip');
  });

  it('gate when saveEnabled true but consent not granted — payload built from live values', () => {
    const result = orchestrateVaccineSave({
      saveEnabled: true,
      consentGranted: false,
      vaccineName: 'Tetanus',
      administeredOn: '2026-06-01',
      brand: '',
      dose: '',
    });
    expect(result.action).toBe('gate');
    if (result.action === 'gate') {
      expect(decodeFieldFromBase64(result.payload.vaccineName)).toBe('Tetanus');
      expect(result.payload.administeredOn).toBe('2026-06-01');
    }
  });

  it('persist when saveEnabled true and consent granted', () => {
    const result = orchestrateVaccineSave({
      saveEnabled: true,
      consentGranted: true,
      vaccineName: 'Tetanus',
      administeredOn: '2026-06-01',
      brand: 'Pfizer',
      dose: '0.5 มล.',
    });
    expect(result.action).toBe('persist');
    if (result.action === 'persist') {
      expect(decodeFieldFromBase64(result.payload.vaccineName)).toBe('Tetanus');
      expect(decodeFieldFromBase64(result.payload.brand!)).toBe('Pfizer');
    }
  });
});

// ─── resolvePendingVaccineSave ────────────────────────────────────────────────

describe('resolvePendingVaccineSave', () => {
  const payload = { vaccineName: 'x', administeredOn: '2026-06-01', brand: null, dose: null };

  it('hold when no pending payload', () => {
    const result = resolvePendingVaccineSave(null, null, true, true);
    expect(result.action).toBe('hold');
  });

  it('hold when consent not yet granted', () => {
    const result = resolvePendingVaccineSave(payload, null, false, true);
    expect(result.action).toBe('hold');
  });

  it('persist-add when consent granted and no editId', () => {
    const result = resolvePendingVaccineSave(payload, null, true, true);
    expect(result.action).toBe('persist-add');
    expect(result.toast).toBe('saved');
  });

  it('persist-edit when consent granted and editId present', () => {
    const result = resolvePendingVaccineSave(payload, 'some-id', true, true);
    expect(result.action).toBe('persist-edit');
  });

  it('toast is savedLocalOnly when cloud_storage not granted', () => {
    const result = resolvePendingVaccineSave(payload, null, true, false);
    expect(result.toast).toBe('savedLocalOnly');
  });
});
