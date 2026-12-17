export function secondsUntil(iso: string, now = Date.now()) {
  const ms = Date.parse(iso) - now;
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 1000)) : 0;
}

export function mayReceiveOffer(state: {
  online: boolean;
  approved: boolean;
  checkingTrip: boolean;
  hasTrip: boolean;
  changingDuty: boolean;
  syncFailed: boolean;
}) {
  return state.online && state.approved && !state.checkingTrip && !state.hasTrip &&
    !state.changingDuty && !state.syncFailed;
}

export function canRetryOffer(status: number, expiresAt: string, now = Date.now()) {
  return (status === 0 || status === 408 || status === 429 || status >= 500) && secondsUntil(expiresAt, now) > 0;
}

export function cleanOtp(value: string) {
  return value.replace(/\D/g, '').slice(0, 4);
}

export function canCompleteDelivery(input: {
  otp: string;
  cashDue: boolean;
  cashConfirmed: boolean;
  photoRequired: boolean;
  photoUploaded: boolean;
  uploading: boolean;
}) {
  return /^\d{4}$/.test(input.otp) && (!input.cashDue || input.cashConfirmed) &&
    (!input.photoRequired || input.photoUploaded) && !input.uploading;
}
