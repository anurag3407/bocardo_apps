import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class RecordConsentDto extends createZodDto(
  z.object({
    app: z.enum(['customer', 'restaurant', 'rider', 'admin']),
    /** Opt-in to product analytics (PostHog) and linking crash reports to the account. */
    analytics: z.boolean(),
    policyVersion: z.string().trim().min(1).max(40),
    /** The install / browser id the app uses before sign-in. */
    anonymousId: z.string().trim().max(120).optional(),
    source: z.enum(['prompt', 'settings', 'banner', 'sign_in']).default('prompt'),
    platform: z.string().trim().max(20).optional(),
    appVersion: z.string().trim().max(40).optional(),
  }),
) {}

export class ConsentStateDto extends createZodDto(
  z.object({
    /** Current privacy-notice version; apps re-ask when theirs is older. */
    policyVersion: z.string(),
    /** The signed-in person's last answer, or null when never asked / anonymous. */
    analytics: z.boolean().nullable(),
    answeredVersion: z.string().nullable(),
    updatedAt: z.string().nullable(),
  }),
) {}
