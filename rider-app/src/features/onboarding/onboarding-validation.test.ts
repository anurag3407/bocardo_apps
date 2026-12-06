import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addDaysIso,
  calculateAgeYears,
  daysInMonth,
  formatDisplayDate,
  isValidIsoDate,
  subtractYearsIso,
} from '../../ui/date-utils';
import {
  normalizeDlNumber,
  normalizeVehicleNumber,
  validateStep1,
  validateStep2,
  validateStep3,
  validateStep4,
} from './onboarding-validation';

describe('date-utils', () => {
  it('validates real calendar dates and rejects swapped or invalid dates', () => {
    assert.equal(isValidIsoDate('1998-05-15'), true);
    assert.equal(isValidIsoDate('2024-02-29'), true);
    assert.equal(isValidIsoDate('2025-02-29'), false);
    assert.equal(isValidIsoDate('1998-25-05'), false);
    assert.equal(isValidIsoDate('2026-02-30'), false);
    assert.equal(isValidIsoDate('2026-04-31'), false);
    assert.equal(isValidIsoDate('15-05-1998'), false);
  });

  it('computes leap-aware days in month and formats display dates', () => {
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(daysInMonth(2025, 2), 28);
    assert.equal(formatDisplayDate('1998-05-15'), '15 May 1998');
    assert.equal(formatDisplayDate(null), '—');
    assert.equal(addDaysIso('2026-12-31', 1), '2027-01-01');
    assert.equal(subtractYearsIso('2024-02-29', 18), '2006-02-28');
    assert.equal(calculateAgeYears('2008-12-07', '2026-12-06'), 17);
    assert.equal(calculateAgeYears('2008-12-06', '2026-12-06'), 18);
  });
});

describe('rider onboarding step validators', () => {
  const validStep1 = {
    fullName: 'Rahul Sharma',
    dob: '1998-05-15',
    currentAddress: 'Flat 402, Green Glen Layout, Bengaluru 560103',
    emergencyContactName: 'Sunita Sharma',
    emergencyContactPhone: '9876543210',
    todayIso: '2026-12-06',
  };

  it('rejects swapped or underage DOB in step 1 instead of passing NaN', () => {
    assert.equal(validateStep1(validStep1).valid, true);
    assert.equal(validateStep1({ ...validStep1, dob: '1998-25-05' }).valid, false);
    assert.equal(validateStep1({ ...validStep1, dob: '1998-02-30' }).valid, false);
    assert.equal(validateStep1({ ...validStep1, dob: '2010-01-01' }).valid, false);
  });

  it('normalizes hyphenated vehicle numbers and rejects invalid DL or expiry in step 2', () => {
    assert.equal(normalizeVehicleNumber('mh-12-ab-1234'), 'MH12AB1234');
    assert.equal(normalizeDlNumber('dl-14 20110012345'), 'DL1420110012345');

    const baseStep2 = {
      vehicleType: 'motorcycle' as const,
      vehicleNumber: 'MH-12-AB-1234',
      rcDocumentPath: 'uid/rc.jpg',
      licenseNumber: 'DL-1420110012345',
      licenseExpiryDate: '2030-12-31',
      licenseFrontPath: 'uid/dl_front.jpg',
      todayIso: '2026-12-06',
    };
    assert.equal(validateStep2(baseStep2).valid, true);
    assert.equal(validateStep2({ ...baseStep2, licenseNumber: '1234567890' }).valid, false);
    assert.equal(validateStep2({ ...baseStep2, licenseExpiryDate: '2030-31-12' }).valid, false);
    assert.equal(validateStep2({ ...baseStep2, licenseExpiryDate: '2026-12-06' }).valid, false);
    assert.equal(validateStep2({ ...baseStep2, vehicleType: 'bicycle', vehicleNumber: '', licenseNumber: '' }).valid, true);
  });

  it('validates step 3 KYC with spaced Aadhaar and step 4 bank details', () => {
    const s3 = validateStep3({
      aadhaarNumber: '1234 5678 9012',
      hasExistingAadhaar: false,
      aadhaarFrontPath: 'uid/aadhaar.jpg',
      panNumber: 'abcde1234f',
      panCardPath: 'uid/pan.jpg',
    });
    assert.equal(s3.valid, true);

    const s4 = validateStep4({
      bankBeneficiaryName: 'Rahul Sharma',
      bankName: 'HDFC Bank',
      bankAccountNumber: '123456789012',
      confirmAccountNumber: '123456789012',
      hasExistingBankAccount: false,
      bankIfsc: 'hdfc0001234',
      bankChequeDocumentPath: 'uid/cheque.jpg',
    });
    assert.equal(s4.valid, true);
  });
});
