import { z } from 'zod';
import { AppError } from '../errors/app-error';

export const Uuid = z.uuid();
export const IsoDate = z.string().describe('ISO-8601 timestamp');
export const Paise = z.number().int().describe('Amount in paise (₹1 = 100)');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Today's calendar date (`YYYY-MM-DD`) in IST. */
export const todayIstIso = (): string => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** True if `isoDate` (`YYYY-MM-DD`) represents an age between `minAge` and `maxAge` in IST. */
export function isAgeInRange(isoDate: string, minAge: number, maxAge = 100): boolean {
  const [y, m, d] = isoDate.split('-').map(Number);
  const [ty, tm, td] = todayIstIso().split('-').map(Number);
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age--;
  return age >= minAge && age <= maxAge;
}

/** True if `isoDate` (`YYYY-MM-DD`) is strictly after today in IST. */
export const isFutureIsoDate = (isoDate: string): boolean => isoDate > todayIstIso();

/** Validated `YYYY-MM-DD` DOB schema requiring the applicant to be 18–100 years old. */
export const DobIsoDate = z.iso
  .date('Date of birth must be a valid YYYY-MM-DD date')
  .refine((v) => isAgeInRange(v, 18), 'Rider must be between 18 and 100 years old');

/** Validated `YYYY-MM-DD` expiry date schema requiring a future calendar date. */
export const FutureIsoDate = (label = 'Expiry date') =>
  z.iso
    .date(`${label} must be a valid YYYY-MM-DD date`)
    .refine(isFutureIsoDate, `${label} must be in the future`);

/**
 * Parse a `YYYY-MM-DD` string into a UTC-midnight `Date` after verifying calendar validity.
 * Guards PostgreSQL `date` columns against `Invalid Date` (`0NaN-NaN-NaN...`) serialization.
 */
export function parseIsoDateOnly(value: string, fieldLabel = 'Date'): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw AppError.badRequest('INVALID_DATE', `${fieldLabel} must be in YYYY-MM-DD format`);
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw AppError.badRequest('INVALID_DATE', `${fieldLabel} is not a valid calendar date`);
  }
  return dt;
}

export const LatLngQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

/** Query-string boolean: only "true"/"1" are true. (`z.coerce.boolean()` turns "false" into true.) */
export const QueryBool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

export const CursorQuery = z.object({
  cursor: z
    .string()
    .optional()
    .describe('Opaque cursor from the previous page')
    .refine((v) => !v || !Number.isNaN(Date.parse(v)), {
      message: 'cursor must be an ISO-8601 timestamp',
    }),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
export const isoRequired = (d: Date): string => d.toISOString();

export const OkSchema = z.object({ ok: z.literal(true) });
export const OK = { ok: true as const };
