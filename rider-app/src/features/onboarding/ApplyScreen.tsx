import { AccountPrivacy } from '@/features/shell/AccountPrivacy';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import type {
  RiderApplyDtoGender,
  RiderApplyDtoVehicleType,
  RiderProfile,
} from '@/core/api/generated/model';
import { ridersApply, ridersResubmit } from '@/core/api/generated/rider/rider';
import { refreshClaims, signOut } from '@/core/auth/auth-actions';
import { useSession } from '@/core/auth/session-store';
import {
  addDaysIso,
  Button,
  Card,
  DateField,
  Divider,
  formatDisplayDate,
  Icon,
  Input,
  Logo,
  radius,
  Row,
  Screen,
  spacing,
  subtractYearsIso,
  Text,
  todayIsoDate,
  useTheme,
} from '@/ui';
import { DocumentPickerField } from './DocumentPickerField';
import {
  normalizeDlNumber,
  normalizeVehicleNumber,
  validateStep1,
  validateStep2,
  validateStep3,
  validateStep4,
  type FieldErrors,
  type OnboardingField,
} from './onboarding-validation';
import { track } from '@/core/telemetry';

const VEHICLES: { key: RiderApplyDtoVehicleType; label: string; emoji: string }[] = [
  { key: 'motorcycle', label: 'Bike', emoji: '🏍️' },
  { key: 'scooter', label: 'Scooter', emoji: '🛵' },
  { key: 'ev', label: 'EV', emoji: '⚡' },
  { key: 'bicycle', label: 'Cycle', emoji: '🚲' },
];

const GENDERS: { key: RiderApplyDtoGender; label: string }[] = [
  { key: 'male', label: 'Male' },
  { key: 'female', label: 'Female' },
  { key: 'other', label: 'Other' },
];

const RELATIONS = ['Parent', 'Spouse', 'Sibling', 'Friend', 'Other'] as const;

interface ApplyScreenProps {
  initialProfile?: RiderProfile;
  onComplete?: () => void;
  onCancel?: () => void;
}

export function ApplyScreen({ initialProfile, onComplete, onCancel }: ApplyScreenProps) {
  const t = useTheme();
  const { session } = useSession();
  const userId = session?.user?.id ?? initialProfile?.id ?? '';

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [submitting, setSubmitting] = useState(false);

  // Form State
  const [fullName, setFullName] = useState(initialProfile?.fullName ?? '');
  const [dob, setDob] = useState(initialProfile?.dob ? initialProfile.dob.slice(0, 10) : '');
  const [gender, setGender] = useState<RiderApplyDtoGender>(
    (initialProfile?.gender as RiderApplyDtoGender) ?? 'male',
  );
  const [currentAddress, setCurrentAddress] = useState(initialProfile?.currentAddress ?? '');
  const [emergencyContactName, setEmergencyContactName] = useState(
    initialProfile?.emergencyContactName ?? '',
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(
    initialProfile?.emergencyContactPhone ?? '',
  );
  const [emergencyContactRelation, setEmergencyContactRelation] = useState(
    initialProfile?.emergencyContactRelation ?? 'Parent',
  );

  // Vehicle & DL
  const [vehicleType, setVehicleType] = useState<RiderApplyDtoVehicleType>(
    initialProfile?.vehicleType ?? 'motorcycle',
  );
  const [vehicleNumber, setVehicleNumber] = useState(initialProfile?.vehicleNumber ?? '');
  const [rcDocumentPath, setRcDocumentPath] = useState<string | null>(
    initialProfile?.rcDocumentPath ?? null,
  );
  const [licenseNumber, setLicenseNumber] = useState(initialProfile?.licenseNumber ?? '');
  const [licenseExpiryDate, setLicenseExpiryDate] = useState(
    initialProfile?.licenseExpiryDate ? initialProfile.licenseExpiryDate.slice(0, 10) : '',
  );
  const [licenseFrontPath, setLicenseFrontPath] = useState<string | null>(
    initialProfile?.licenseFrontPath ?? null,
  );
  const [licenseBackPath, setLicenseBackPath] = useState<string | null>(
    initialProfile?.licenseBackPath ?? null,
  );

  // KYC Docs (masked values returned by GET /rider/me are left blank so edits do not overwrite with bullets)
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [aadhaarFrontPath, setAadhaarFrontPath] = useState<string | null>(
    initialProfile?.aadhaarFrontPath ?? null,
  );
  const [aadhaarBackPath, setAadhaarBackPath] = useState<string | null>(
    initialProfile?.aadhaarBackPath ?? null,
  );
  const [panNumber, setPanNumber] = useState(initialProfile?.panNumber ?? '');
  const [panCardPath, setPanCardPath] = useState<string | null>(
    initialProfile?.panCardPath ?? null,
  );

  // Bank Account
  const [bankBeneficiaryName, setBankBeneficiaryName] = useState(
    initialProfile?.bankBeneficiaryName ?? '',
  );
  const [bankName, setBankName] = useState(initialProfile?.bankName ?? '');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [bankIfsc, setBankIfsc] = useState(initialProfile?.bankIfsc ?? '');
  const [bankChequeDocumentPath, setBankChequeDocumentPath] = useState<string | null>(
    initialProfile?.bankChequeDocumentPath ?? null,
  );

  const [declaration, setDeclaration] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  const todayIso = todayIsoDate();
  const minDob = subtractYearsIso(todayIso, 100);
  const maxDob = subtractYearsIso(todayIso, 18);
  const minExpiry = addDaysIso(todayIso, 1);
  const maxExpiry = `${new Date().getFullYear() + 30}-12-31`;

  const clearError = (field: OnboardingField) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const applyStepResult = (res: ReturnType<typeof validateStep1>): boolean => {
    setErrors(res.errors);
    if (!res.valid && res.firstError) {
      Alert.alert(res.firstError.title, res.firstError.message);
      return false;
    }
    return true;
  };

  const handleNext = () => {
    if (step === 1) {
      const res = validateStep1({
        fullName,
        dob,
        currentAddress,
        emergencyContactName,
        emergencyContactPhone,
        todayIso,
      });
      if (applyStepResult(res)) setStep(2);
    } else if (step === 2) {
      const res = validateStep2({
        vehicleType,
        vehicleNumber,
        rcDocumentPath,
        licenseNumber,
        licenseExpiryDate,
        licenseFrontPath,
        todayIso,
      });
      if (applyStepResult(res)) setStep(3);
    } else if (step === 3) {
      const res = validateStep3({
        aadhaarNumber,
        hasExistingAadhaar: Boolean(initialProfile?.aadhaarNumber),
        aadhaarFrontPath,
        panNumber,
        panCardPath,
      });
      if (applyStepResult(res)) setStep(4);
    } else if (step === 4) {
      const res = validateStep4({
        bankBeneficiaryName,
        bankName,
        bankAccountNumber,
        confirmAccountNumber,
        hasExistingBankAccount: Boolean(initialProfile?.bankAccountNumber),
        bankIfsc,
        bankChequeDocumentPath,
      });
      if (applyStepResult(res)) setStep(5);
    }
  };

  const submitApplication = async () => {
    if (!declaration) {
      Alert.alert('Declaration Required', 'Please confirm the statutory declaration to submit your application.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        fullName: fullName.trim(),
        dob: dob.trim(),
        gender,
        currentAddress: currentAddress.trim(),
        emergencyContactName: emergencyContactName.trim(),
        emergencyContactPhone: emergencyContactPhone.trim(),
        emergencyContactRelation,
        vehicleType,
        vehicleNumber: vehicleType !== 'bicycle' ? normalizeVehicleNumber(vehicleNumber) : undefined,
        licenseNumber: vehicleType !== 'bicycle' ? normalizeDlNumber(licenseNumber) : undefined,
        licenseExpiryDate: vehicleType !== 'bicycle' ? licenseExpiryDate.trim() : undefined,
        licenseFrontPath: vehicleType !== 'bicycle' ? (licenseFrontPath ?? undefined) : undefined,
        licenseBackPath: vehicleType !== 'bicycle' ? (licenseBackPath ?? undefined) : undefined,
        rcDocumentPath: vehicleType !== 'bicycle' ? (rcDocumentPath ?? undefined) : undefined,
        aadhaarNumber: aadhaarNumber.replace(/\s+/g, '') || undefined,
        aadhaarFrontPath: aadhaarFrontPath ?? undefined,
        aadhaarBackPath: aadhaarBackPath ?? undefined,
        panNumber: panNumber.trim().toUpperCase(),
        panCardPath: panCardPath ?? undefined,
        bankAccountNumber: bankAccountNumber.trim() || undefined,
        bankIfsc: bankIfsc.trim().toUpperCase(),
        bankBeneficiaryName: bankBeneficiaryName.trim(),
        bankName: bankName.trim(),
        bankChequeDocumentPath: bankChequeDocumentPath ?? undefined,
      };

      if (initialProfile) {
        await ridersResubmit(payload);
        track('rider_application_resubmitted');
        Alert.alert('Application Updated', 'Your updated application has been submitted for verification.');
        onComplete?.();
      } else {
        if (!payload.aadhaarNumber || !payload.bankAccountNumber) {
          Alert.alert('Missing Details', 'Aadhaar number and bank account number are required.');
          return;
        }
        await ridersApply({
          ...payload,
          aadhaarNumber: payload.aadhaarNumber,
          bankAccountNumber: payload.bankAccountNumber,
        });
        await refreshClaims();
        track('rider_application_submitted');
        Alert.alert('Application Submitted', 'Your rider onboarding application has been submitted successfully!');
        onComplete?.();
      }
    } catch (e) {
      Alert.alert('Submission Error', errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Screen
      scroll
      tone="surface"
      footer={
        step < 5 ? (
          <Row gap={spacing.sm}>
            {step > 1 ? (
              <Button
                title="Back"
                kind="secondary"
                size="lg"
                style={{ flex: 1 }}
                onPress={() => setStep((s) => (s - 1) as any)}
              />
            ) : onCancel ? (
              <Button
                title="Cancel"
                kind="secondary"
                size="lg"
                style={{ flex: 1 }}
                onPress={onCancel}
              />
            ) : null}
            <Button
              title="Continue"
              icon="arrow-forward"
              size="lg"
              style={{ flex: 2 }}
              onPress={handleNext}
            />
          </Row>
        ) : (
          <Row gap={spacing.sm}>
            <Button
              title="Back"
              kind="secondary"
              size="lg"
              style={{ flex: 1 }}
              onPress={() => setStep(4)}
            />
            <Button
              title={initialProfile ? 'Resubmit Application' : 'Submit Application'}
              icon="checkmark-circle"
              size="lg"
              loading={submitting}
              style={{ flex: 2 }}
              onPress={submitApplication}
            />
          </Row>
        )
      }>
      {/* Top Banner & Stepper */}
      <Card style={{ backgroundColor: t.sky, gap: spacing.md }}>
        <Row justify="space-between" style={{ alignItems: 'center' }}>
          <Logo size={40} wordmark tag="Delivery Partner" />
          {!initialProfile ? (
            <Button
              title="Sign out"
              kind="ghost"
              size="sm"
              icon="log-out-outline"
              onPress={() => void signOut()}
            />
          ) : null}
        </Row>
        <View style={{ gap: 4 }}>
          <Text variant="title" color={t.ink}>
            {initialProfile ? 'Update Rider Application' : 'Deliver with Bocardo'}
          </Text>
          <Text variant="caption" color={t.ink} style={{ opacity: 0.8 }}>
            Earn weekly with guaranteed payouts, flexible hours, and accidental insurance coverage.
          </Text>
        </View>

        {/* Step indicator pills */}
        <Row gap={spacing.xs}>
          {[1, 2, 3, 4, 5].map((s) => (
            <View
              key={s}
              style={{
                flex: 1,
                height: 4,
                borderRadius: 2,
                backgroundColor: step >= s ? t.brand : 'rgba(0,0,0,0.15)',
              }}
            />
          ))}
        </Row>
        <Text variant="caption" color={t.ink} style={{ fontWeight: '600' }}>
          Step {step} of 5:{' '}
          {step === 1
            ? 'Personal & Emergency Details'
            : step === 2
              ? 'Vehicle & Driving Licence'
              : step === 3
                ? 'Identity & KYC Documents'
                : step === 4
                  ? 'Bank Account & Payouts'
                  : 'Review & Declaration'}
        </Text>
      </Card>

      {/* STEP 1: Personal & Emergency Contact */}
      {step === 1 && (
        <Card style={{ gap: spacing.md }}>
          <Text variant="title" style={{ fontSize: 18 }}>Personal Information</Text>
          <Input
            label="Full Legal Name"
            placeholder="As printed on government ID"
            icon="person-outline"
            maxLength={80}
            value={fullName}
            error={errors.fullName}
            onChangeText={(v) => {
              setFullName(v);
              clearError('fullName');
            }}
          />
          <DateField
            label="Date of Birth"
            placeholder="Select date of birth"
            hint="Must be 18 years or older"
            value={dob}
            error={errors.dob}
            minDate={minDob}
            maxDate={maxDob}
            defaultYear={new Date().getFullYear() - 25}
            yearOrder="desc"
            sheetTitle="Date of Birth"
            sheetSubtitle="Must match your Aadhaar / PAN card (18+ years)"
            onChange={(iso) => {
              setDob(iso);
              clearError('dob');
            }}
          />

          <View style={{ gap: spacing.xs }}>
            <Text variant="label" muted>Gender</Text>
            <Row gap={spacing.sm}>
              {GENDERS.map((g) => {
                const active = gender === g.key;
                return (
                  <Pressable
                    key={g.key}
                    onPress={() => setGender(g.key)}
                    style={[
                      styles.choicePill,
                      {
                        backgroundColor: active ? t.brandSoft : t.surfaceRaised,
                        borderColor: active ? t.brand : t.border,
                      },
                    ]}>
                    <Text variant="label" color={active ? t.brandText : t.text}>
                      {g.label}
                    </Text>
                  </Pressable>
                );
              })}
            </Row>
          </View>

          <Input
            label="Current Residential Address"
            placeholder="House/Flat No., Street, Area, City, Pincode"
            icon="location-outline"
            maxLength={250}
            value={currentAddress}
            error={errors.currentAddress}
            onChangeText={(v) => {
              setCurrentAddress(v);
              clearError('currentAddress');
            }}
          />

          <Divider />

          <Text variant="title" style={{ fontSize: 18 }}>Emergency Contact</Text>
          <Text variant="caption" muted>
            Mandatory for rider safety. Contacted only in case of on-road medical or emergency events.
          </Text>

          <Input
            label="Emergency Contact Name"
            placeholder="Parent, Spouse, or Relative"
            icon="people-outline"
            maxLength={80}
            value={emergencyContactName}
            error={errors.emergencyContactName}
            onChangeText={(v) => {
              setEmergencyContactName(v);
              clearError('emergencyContactName');
            }}
          />

          <View style={{ gap: spacing.xs }}>
            <Text variant="label" muted>Relationship</Text>
            <Row gap={spacing.xs} style={{ flexWrap: 'wrap' }}>
              {RELATIONS.map((r) => {
                const active = emergencyContactRelation === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => setEmergencyContactRelation(r)}
                    style={[
                      styles.choicePill,
                      {
                        backgroundColor: active ? t.brandSoft : t.surfaceRaised,
                        borderColor: active ? t.brand : t.border,
                        paddingHorizontal: 12,
                      },
                    ]}>
                    <Text variant="caption" color={active ? t.brandText : t.text} style={{ fontWeight: '600' }}>
                      {r}
                    </Text>
                  </Pressable>
                );
              })}
            </Row>
          </View>

          <Input
            label="Emergency Contact Phone"
            placeholder="10-digit mobile number"
            icon="call-outline"
            keyboardType="phone-pad"
            maxLength={10}
            value={emergencyContactPhone}
            error={errors.emergencyContactPhone}
            onChangeText={(v) => {
              setEmergencyContactPhone(v);
              clearError('emergencyContactPhone');
            }}
          />
        </Card>
      )}

      {/* STEP 2: Vehicle & Driving Licence */}
      {step === 2 && (
        <Card style={{ gap: spacing.md }}>
          <Text variant="title" style={{ fontSize: 18 }}>Vehicle Information</Text>

          <View style={{ gap: spacing.sm }}>
            <Text variant="label" muted>Select Vehicle Type</Text>
            <Row gap={spacing.sm}>
              {VEHICLES.map((v) => {
                const active = vehicleType === v.key;
                return (
                  <Pressable
                    key={v.key}
                    onPress={() => setVehicleType(v.key)}
                    style={[
                      styles.vehicleCard,
                      {
                        borderColor: active ? t.brand : t.border,
                        backgroundColor: active ? t.brandSoft : t.surfaceRaised,
                      },
                    ]}>
                    <Text style={{ fontSize: 26 }}>{v.emoji}</Text>
                    <Text variant="label" color={active ? t.brandText : t.text}>
                      {v.label}
                    </Text>
                  </Pressable>
                );
              })}
            </Row>
          </View>

          {vehicleType !== 'bicycle' ? (
            <>
              <Input
                label="Vehicle Registration Number"
                placeholder="MH 12 AB 1234"
                icon="car-outline"
                autoCapitalize="characters"
                maxLength={16}
                value={vehicleNumber}
                error={errors.vehicleNumber}
                onChangeText={(v) => {
                  setVehicleNumber(v);
                  clearError('vehicleNumber');
                }}
              />

              <DocumentPickerField
                label="Vehicle RC Photo"
                hint="Upload clear photo of Registration Certificate"
                docType="rc"
                userId={userId}
                currentPath={rcDocumentPath}
                error={errors.rcDocumentPath}
                onUploaded={(path) => {
                  setRcDocumentPath(path);
                  clearError('rcDocumentPath');
                }}
                required
              />

              <Divider />

              <Text variant="title" style={{ fontSize: 18 }}>Driving Licence</Text>
              <Input
                label="Driving Licence Number"
                placeholder="e.g. DL-1420110012345"
                icon="card-outline"
                autoCapitalize="characters"
                maxLength={22}
                value={licenseNumber}
                error={errors.licenseNumber}
                onChangeText={(v) => {
                  setLicenseNumber(v);
                  clearError('licenseNumber');
                }}
              />
              <DateField
                label="Licence Expiry Date"
                placeholder="Select licence expiry date"
                hint="Must be valid beyond today"
                value={licenseExpiryDate}
                error={errors.licenseExpiryDate}
                minDate={minExpiry}
                maxDate={maxExpiry}
                defaultYear={new Date().getFullYear() + 5}
                yearOrder="asc"
                sheetTitle="Driving Licence Expiry"
                sheetSubtitle="Choose the Valid Till date printed on your licence"
                onChange={(iso) => {
                  setLicenseExpiryDate(iso);
                  clearError('licenseExpiryDate');
                }}
              />

              <DocumentPickerField
                label="Licence Front Photo"
                hint="Clear front photo showing name & expiry"
                docType="license_front"
                userId={userId}
                currentPath={licenseFrontPath}
                error={errors.licenseFrontPath}
                onUploaded={(path) => {
                  setLicenseFrontPath(path);
                  clearError('licenseFrontPath');
                }}
                required
              />

              <DocumentPickerField
                label="Licence Back Photo"
                hint="Clear back photo showing address"
                docType="license_back"
                userId={userId}
                currentPath={licenseBackPath}
                onUploaded={setLicenseBackPath}
              />
            </>
          ) : (
            <Card style={{ backgroundColor: t.surfaceRaised, gap: spacing.xs }}>
              <Row gap={spacing.xs} style={{ alignItems: 'center' }}>
                <Icon name="information-circle" size={18} color={t.brandText} />
                <Text variant="label" style={{ fontWeight: '600' }}>Bicycle Delivery</Text>
              </Row>
              <Text variant="caption" muted>
                Driving licence and motor vehicle RC are exempt for bicycle partners. Short-range deliveries (&lt; 3 km) will be prioritized.
              </Text>
            </Card>
          )}
        </Card>
      )}

      {/* STEP 3: Identity & KYC Documents */}
      {step === 3 && (
        <Card style={{ gap: spacing.md }}>
          <Text variant="title" style={{ fontSize: 18 }}>Government KYC Documents</Text>
          <Text variant="caption" muted>
            Required under Indian regulatory guidelines for on-demand fleet verification.
          </Text>

          <Input
            label="Aadhaar Number (12 Digits)"
            placeholder={initialProfile?.aadhaarNumber ? `Leave blank to keep ${initialProfile.aadhaarNumber}` : '1234 5678 9012'}
            icon="finger-print-outline"
            keyboardType="number-pad"
            maxLength={14}
            value={aadhaarNumber}
            error={errors.aadhaarNumber}
            onChangeText={(v) => {
              setAadhaarNumber(v);
              clearError('aadhaarNumber');
            }}
          />

          <DocumentPickerField
            label="Aadhaar Card Front Photo"
            hint="Front photo showing photo and Aadhaar number"
            docType="aadhaar_front"
            userId={userId}
            currentPath={aadhaarFrontPath}
            error={errors.aadhaarFrontPath}
            onUploaded={(path) => {
              setAadhaarFrontPath(path);
              clearError('aadhaarFrontPath');
            }}
            required
          />

          <DocumentPickerField
            label="Aadhaar Card Back Photo"
            hint="Back photo showing residential address"
            docType="aadhaar_back"
            userId={userId}
            currentPath={aadhaarBackPath}
            onUploaded={setAadhaarBackPath}
          />

          <Divider />

          <Input
            label="PAN Card Number"
            placeholder="ABCDE1234F"
            icon="document-text-outline"
            autoCapitalize="characters"
            maxLength={10}
            value={panNumber}
            error={errors.panNumber}
            onChangeText={(v) => {
              setPanNumber(v);
              clearError('panNumber');
            }}
          />

          <DocumentPickerField
            label="PAN Card Photo"
            hint="Clear scan or photo of original PAN card"
            docType="pan"
            userId={userId}
            currentPath={panCardPath}
            error={errors.panCardPath}
            onUploaded={(path) => {
              setPanCardPath(path);
              clearError('panCardPath');
            }}
            required
          />
        </Card>
      )}

      {/* STEP 4: Bank Account & Payouts */}
      {step === 4 && (
        <Card style={{ gap: spacing.md }}>
          <Text variant="title" style={{ fontSize: 18 }}>Bank Account Details</Text>
          <Text variant="caption" muted>
            Weekly delivery earnings, incentives, and tips will be deposited directly to this account every Wednesday.
          </Text>

          <Input
            label="Account Holder Name"
            placeholder="As on bank records / passbook"
            icon="person-outline"
            maxLength={120}
            value={bankBeneficiaryName}
            error={errors.bankBeneficiaryName}
            onChangeText={(v) => {
              setBankBeneficiaryName(v);
              clearError('bankBeneficiaryName');
            }}
          />

          <Input
            label="Bank Name"
            placeholder="e.g. HDFC Bank, SBI, ICICI"
            icon="business-outline"
            maxLength={100}
            value={bankName}
            error={errors.bankName}
            onChangeText={(v) => {
              setBankName(v);
              clearError('bankName');
            }}
          />

          <Input
            label="Bank Account Number"
            placeholder={initialProfile?.bankAccountNumber ? `Leave blank to keep ${initialProfile.bankAccountNumber}` : '9 to 18 digits'}
            icon="card-outline"
            keyboardType="number-pad"
            maxLength={18}
            secureTextEntry
            value={bankAccountNumber}
            error={errors.bankAccountNumber}
            onChangeText={(v) => {
              setBankAccountNumber(v);
              clearError('bankAccountNumber');
            }}
          />

          <Input
            label="Re-enter Bank Account Number"
            placeholder="Confirm bank account number"
            icon="card-outline"
            keyboardType="number-pad"
            maxLength={18}
            value={confirmAccountNumber}
            error={errors.confirmAccountNumber}
            onChangeText={(v) => {
              setConfirmAccountNumber(v);
              clearError('confirmAccountNumber');
            }}
          />

          <Input
            label="IFSC Code"
            placeholder="e.g. HDFC0001234"
            icon="barcode-outline"
            autoCapitalize="characters"
            maxLength={11}
            value={bankIfsc}
            error={errors.bankIfsc}
            onChangeText={(v) => {
              setBankIfsc(v);
              clearError('bankIfsc');
            }}
          />

          <DocumentPickerField
            label="Cancelled Cheque or Bank Passbook"
            hint="Photo showing your name, account number, and IFSC"
            docType="cheque"
            userId={userId}
            currentPath={bankChequeDocumentPath}
            error={errors.bankChequeDocumentPath}
            onUploaded={(path) => {
              setBankChequeDocumentPath(path);
              clearError('bankChequeDocumentPath');
            }}
            required
          />
        </Card>
      )}

      {/* STEP 5: Review & Declaration */}
      {step === 5 && (
        <Card style={{ gap: spacing.md }}>
          <Text variant="title" style={{ fontSize: 18 }}>Review Application</Text>

          <Card style={{ backgroundColor: t.surfaceRaised, gap: spacing.sm }}>
            <Row justify="space-between" style={{ alignItems: 'center' }}>
              <Text variant="label" muted>PERSONAL & EMERGENCY</Text>
              <Pressable onPress={() => setStep(1)}>
                <Text variant="caption" color={t.brandText} style={{ fontWeight: '700' }}>Edit</Text>
              </Pressable>
            </Row>
            <Text style={{ fontWeight: '600' }}>{fullName} ({gender.toUpperCase()})</Text>
            <Text variant="caption" muted>DOB: {formatDisplayDate(dob)}</Text>
            <Text variant="caption" muted>Emergency: {emergencyContactName} ({emergencyContactRelation}) - {emergencyContactPhone}</Text>
            <Text variant="caption" muted>Address: {currentAddress}</Text>
          </Card>

          <Card style={{ backgroundColor: t.surfaceRaised, gap: spacing.sm }}>
            <Row justify="space-between" style={{ alignItems: 'center' }}>
              <Text variant="label" muted>VEHICLE & LICENCE</Text>
              <Pressable onPress={() => setStep(2)}>
                <Text variant="caption" color={t.brandText} style={{ fontWeight: '700' }}>Edit</Text>
              </Pressable>
            </Row>
            <Text style={{ fontWeight: '600', textTransform: 'capitalize' }}>Vehicle: {vehicleType}</Text>
            {vehicleType !== 'bicycle' ? (
              <>
                <Text variant="caption" muted>Number: {normalizeVehicleNumber(vehicleNumber)}</Text>
                <Text variant="caption" muted>DL: {normalizeDlNumber(licenseNumber)} (Exp: {formatDisplayDate(licenseExpiryDate)})</Text>
              </>
            ) : null}
          </Card>

          <Card style={{ backgroundColor: t.surfaceRaised, gap: spacing.sm }}>
            <Row justify="space-between" style={{ alignItems: 'center' }}>
              <Text variant="label" muted>GOVERNMENT KYC</Text>
              <Pressable onPress={() => setStep(3)}>
                <Text variant="caption" color={t.brandText} style={{ fontWeight: '700' }}>Edit</Text>
              </Pressable>
            </Row>
            <Text variant="caption" muted>
              Aadhaar: {aadhaarNumber.trim() ? `•••• •••• ${aadhaarNumber.replace(/\s+/g, '').slice(-4)}` : (initialProfile?.aadhaarNumber ?? '—')}
            </Text>
            <Text variant="caption" muted>PAN: {panNumber.toUpperCase()}</Text>
          </Card>

          <Card style={{ backgroundColor: t.surfaceRaised, gap: spacing.sm }}>
            <Row justify="space-between" style={{ alignItems: 'center' }}>
              <Text variant="label" muted>WEEKLY PAYOUT BANK</Text>
              <Pressable onPress={() => setStep(4)}>
                <Text variant="caption" color={t.brandText} style={{ fontWeight: '700' }}>Edit</Text>
              </Pressable>
            </Row>
            <Text style={{ fontWeight: '600' }}>{bankName}</Text>
            <Text variant="caption" muted>
              Account: {bankAccountNumber.trim() ? `•••• •••• ${bankAccountNumber.trim().slice(-4)}` : (initialProfile?.bankAccountNumber ?? '—')}
            </Text>
            <Text variant="caption" muted>IFSC: {bankIfsc.toUpperCase()} | Beneficiary: {bankBeneficiaryName}</Text>
          </Card>

          <Divider />

          {/* Statutory Declaration */}
          <Pressable
            onPress={() => setDeclaration((d) => !d)}
            style={[styles.declarationRow, { borderColor: declaration ? t.brand : t.border }]}>
            <Icon
              name={declaration ? 'checkbox' : 'square-outline'}
              size={22}
              color={declaration ? t.brand : t.textMuted}
            />
            <Text variant="caption" style={{ flex: 1, lineHeight: 18 }}>
              I hereby declare that all information and KYC documents submitted are authentic, valid, and belong to me. I understand that false statements or expired documents will lead to disqualification or account termination under the Motor Vehicles Act and Bocardo Fleet Terms.
            </Text>
          </Pressable>
        </Card>
      )}
      <AccountPrivacy blocked={submitting ? 'Wait for your application to finish saving.' : undefined} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  choicePill: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  vehicleCard: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    borderWidth: 1.5,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  declarationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
});
