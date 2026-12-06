import type { RiderApplyDtoVehicleType } from '../../core/api/generated/model';
import { calculateAgeYears, isValidIsoDate, todayIsoDate } from '../../ui/date-utils';

export type OnboardingField =
  | 'fullName'
  | 'dob'
  | 'currentAddress'
  | 'emergencyContactName'
  | 'emergencyContactPhone'
  | 'vehicleNumber'
  | 'rcDocumentPath'
  | 'licenseNumber'
  | 'licenseExpiryDate'
  | 'licenseFrontPath'
  | 'aadhaarNumber'
  | 'aadhaarFrontPath'
  | 'panNumber'
  | 'panCardPath'
  | 'bankBeneficiaryName'
  | 'bankName'
  | 'bankAccountNumber'
  | 'confirmAccountNumber'
  | 'bankIfsc'
  | 'bankChequeDocumentPath';

export type FieldErrors = Partial<Record<OnboardingField, string>>;

export interface ValidationResult {
  valid: boolean;
  errors: FieldErrors;
  firstError?: { title: string; message: string };
}

function result(
  errors: FieldErrors,
  titles: Partial<Record<OnboardingField, string>>,
): ValidationResult {
  const firstKey = Object.keys(errors)[0] as OnboardingField | undefined;
  return {
    valid: !firstKey,
    errors,
    firstError: firstKey
      ? { title: titles[firstKey] ?? 'Check Your Details', message: errors[firstKey]! }
      : undefined,
  };
}

export function normalizeVehicleNumber(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase();
}

export function normalizeDlNumber(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase();
}

export function validateStep1(input: {
  fullName: string;
  dob: string;
  currentAddress: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  todayIso?: string;
}): ValidationResult {
  const errors: FieldErrors = {};
  const today = input.todayIso ?? todayIsoDate();

  const name = input.fullName.trim();
  if (name.length < 2 || name.length > 80) {
    errors.fullName = 'Enter your full legal name (2–80 characters) as on your government ID.';
  }

  const dob = input.dob.trim();
  if (!isValidIsoDate(dob)) {
    errors.dob = 'Select a valid date of birth.';
  } else {
    const age = calculateAgeYears(dob, today);
    if (age === null || age < 18 || age > 100) {
      errors.dob = 'You must be between 18 and 100 years old to deliver with Bocardo.';
    }
  }

  const address = input.currentAddress.trim();
  if (address.length < 10 || address.length > 250) {
    errors.currentAddress = 'Enter your complete current address (10–250 characters).';
  }

  const ecName = input.emergencyContactName.trim();
  if (ecName.length < 2 || ecName.length > 80) {
    errors.emergencyContactName = 'Provide an emergency contact name (2–80 characters).';
  }

  if (!/^[6-9]\d{9}$/.test(input.emergencyContactPhone.trim())) {
    errors.emergencyContactPhone = 'Enter a valid 10-digit Indian mobile number.';
  }

  return result(errors, {
    fullName: 'Full Name Required',
    dob: 'Invalid Date of Birth',
    currentAddress: 'Address Required',
    emergencyContactName: 'Emergency Contact',
    emergencyContactPhone: 'Emergency Contact Phone',
  });
}

export function validateStep2(input: {
  vehicleType: RiderApplyDtoVehicleType;
  vehicleNumber: string;
  rcDocumentPath: string | null;
  licenseNumber: string;
  licenseExpiryDate: string;
  licenseFrontPath: string | null;
  todayIso?: string;
}): ValidationResult {
  if (input.vehicleType === 'bicycle') {
    return { valid: true, errors: {} };
  }

  const errors: FieldErrors = {};
  const today = input.todayIso ?? todayIsoDate();

  const cleanVeh = normalizeVehicleNumber(input.vehicleNumber);
  if (!/^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/.test(cleanVeh)) {
    errors.vehicleNumber = 'Enter a valid registration number (e.g. MH12AB1234 or KA01A1234).';
  }

  if (!input.rcDocumentPath) {
    errors.rcDocumentPath = 'Upload a clear photo of your Vehicle RC.';
  }

  const cleanDl = normalizeDlNumber(input.licenseNumber);
  if (!/^[A-Z]{2}[0-9A-Z]{8,18}$/.test(cleanDl)) {
    errors.licenseNumber = 'Enter a valid driving licence number starting with state code (e.g. DL1420110012345).';
  }

  const expiry = input.licenseExpiryDate.trim();
  if (!isValidIsoDate(expiry)) {
    errors.licenseExpiryDate = 'Select your driving licence expiry date.';
  } else if (expiry <= today) {
    errors.licenseExpiryDate = 'Your driving licence must be valid beyond today.';
  }

  if (!input.licenseFrontPath) {
    errors.licenseFrontPath = 'Upload the front photo of your driving licence.';
  }

  return result(errors, {
    vehicleNumber: 'Invalid Vehicle Number',
    rcDocumentPath: 'Vehicle RC Photo Needed',
    licenseNumber: 'Invalid Driving Licence',
    licenseExpiryDate: 'Invalid Licence Expiry',
    licenseFrontPath: 'DL Photo Needed',
  });
}

export function validateStep3(input: {
  aadhaarNumber: string;
  hasExistingAadhaar: boolean;
  aadhaarFrontPath: string | null;
  panNumber: string;
  panCardPath: string | null;
}): ValidationResult {
  const errors: FieldErrors = {};

  const cleanAadhaar = input.aadhaarNumber.replace(/\s+/g, '');
  if (cleanAadhaar || !input.hasExistingAadhaar) {
    if (!/^\d{12}$/.test(cleanAadhaar)) {
      errors.aadhaarNumber = 'Enter a valid 12-digit Aadhaar number.';
    }
  }

  if (!input.aadhaarFrontPath) {
    errors.aadhaarFrontPath = 'Upload the front photo of your Aadhaar card.';
  }

  const cleanPan = input.panNumber.trim().toUpperCase();
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
    errors.panNumber = 'Enter a valid 10-character PAN (e.g. ABCDE1234F).';
  }

  if (!input.panCardPath) {
    errors.panCardPath = 'Upload a photo of your PAN card.';
  }

  return result(errors, {
    aadhaarNumber: 'Invalid Aadhaar',
    aadhaarFrontPath: 'Aadhaar Photo Needed',
    panNumber: 'Invalid PAN Number',
    panCardPath: 'PAN Card Photo Needed',
  });
}

export function validateStep4(input: {
  bankBeneficiaryName: string;
  bankName: string;
  bankAccountNumber: string;
  confirmAccountNumber: string;
  hasExistingBankAccount: boolean;
  bankIfsc: string;
  bankChequeDocumentPath: string | null;
}): ValidationResult {
  const errors: FieldErrors = {};

  const beneficiary = input.bankBeneficiaryName.trim();
  if (beneficiary.length < 2 || beneficiary.length > 120) {
    errors.bankBeneficiaryName = 'Enter the account holder name as on bank records (2–120 characters).';
  }

  const bank = input.bankName.trim();
  if (bank.length < 2 || bank.length > 100) {
    errors.bankName = 'Enter your bank name (e.g. HDFC Bank, SBI).';
  }

  const cleanAcct = input.bankAccountNumber.trim();
  if (cleanAcct || !input.hasExistingBankAccount) {
    if (!/^\d{9,18}$/.test(cleanAcct)) {
      errors.bankAccountNumber = 'Bank account number must be 9 to 18 digits.';
    } else if (cleanAcct !== input.confirmAccountNumber.trim()) {
      errors.confirmAccountNumber = 'The re-entered bank account number does not match.';
    }
  }

  const cleanIfsc = input.bankIfsc.trim().toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
    errors.bankIfsc = 'Enter a valid 11-character IFSC code (e.g. HDFC0001234).';
  }

  if (!input.bankChequeDocumentPath) {
    errors.bankChequeDocumentPath = 'Upload a photo of your cancelled cheque or passbook.';
  }

  return result(errors, {
    bankBeneficiaryName: 'Beneficiary Name',
    bankName: 'Bank Name',
    bankAccountNumber: 'Invalid Bank Account',
    confirmAccountNumber: 'Account Number Mismatch',
    bankIfsc: 'Invalid IFSC Code',
    bankChequeDocumentPath: 'Bank Proof Required',
  });
}
