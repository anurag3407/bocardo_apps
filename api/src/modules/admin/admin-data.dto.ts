import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** `?refresh=true` bypasses the cache. */
const envBooleanQuery = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

// ── Data explorer ───────────────────────────────────────────────────────────

const DataColumnSchema = z
  .object({
    name: z.string(),
    type: z.string(),
    nullable: z.boolean(),
    /** Values are replaced by "[redacted]" (credentials, OTP material, push tokens). */
    redacted: z.boolean(),
  })
  .meta({ id: 'DataColumn' });

export class DataTableListDto extends createZodDto(
  z.array(
    z
      .object({
        key: z.string(),
        group: z.string(),
        rowEstimate: z.number(),
        primaryKey: z.array(z.string()),
        columns: z.array(DataColumnSchema),
      })
      .meta({ id: 'DataTableInfo' }),
  ),
) {}

const DataFilterSchema = z
  .object({
    column: z.string().max(63),
    op: z.enum(['eq', 'neq', 'contains', 'gt', 'gte', 'lt', 'lte', 'is_null', 'not_null']),
    value: z.string().max(500).optional(),
  })
  .meta({ id: 'DataFilter' });
export type DataFilter = z.infer<typeof DataFilterSchema>;

export class DataRowsQueryDto extends createZodDto(
  z.object({
    q: z.string().max(200).optional(),
    sort: z.string().max(63).optional(),
    dir: z.enum(['asc', 'desc']).default('desc'),
    limit: z.coerce.number().int().min(1).max(10_000).optional(),
    offset: z.coerce.number().int().min(0).max(10_000_000).optional(),
    /** JSON array of { column, op, value } (query strings can't carry objects). */
    filters: z
      .string()
      .max(4_000)
      .optional()
      .transform((raw, ctx) => {
        if (!raw) return undefined;
        try {
          return z.array(DataFilterSchema).max(10).parse(JSON.parse(raw));
        } catch {
          ctx.addIssue({
            code: 'custom',
            message: 'filters must be a JSON array of {column, op, value}',
          });
          return z.NEVER;
        }
      }),
  }),
) {}

export class DataRowsDto extends createZodDto(
  z.object({
    table: z.string(),
    columns: z.array(DataColumnSchema),
    rows: z.array(z.record(z.string(), z.unknown())),
    total: z.number(),
    totalIsEstimate: z.boolean(),
    limit: z.number(),
    offset: z.number(),
  }),
) {}

// ── Product analytics (PostHog) ─────────────────────────────────────────────

export class ProductAnalyticsQueryDto extends createZodDto(
  z.object({
    days: z.coerce
      .number()
      .int()
      .refine((d) => [1, 7, 14, 30, 90].includes(d))
      .default(7),
    refresh: envBooleanQuery,
  }),
) {}

export class ProductAnalyticsDto extends createZodDto(
  z.object({
    days: z.number().int(),
    /** False until POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID are set on the API. */
    configured: z.boolean(),
    posthogUrl: z.string().nullable(),
    /** Sections that failed to load (the rest still render). */
    errors: z.array(z.string()),
    totals: z.object({
      events: z.number(),
      users: z.number(),
      sessions: z.number(),
      /** People seen in the last 30 minutes. */
      activeNow: z.number(),
    }),
    dailyActive: z.array(z.object({ date: z.string(), app: z.string(), users: z.number() })),
    topEvents: z.array(z.object({ event: z.string(), count: z.number(), users: z.number() })),
    topScreens: z.array(
      z.object({ screen: z.string(), app: z.string(), views: z.number(), users: z.number() }),
    ),
    funnel: z.array(z.object({ step: z.string(), users: z.number() })),
    platforms: z.array(
      z.object({ app: z.string(), os: z.string(), appVersion: z.string(), users: z.number() }),
    ),
    consent: z.array(z.object({ app: z.string(), granted: z.number(), declined: z.number() })),
  }),
) {}

// ── App health (Sentry) ─────────────────────────────────────────────────────

export class AppErrorsQueryDto extends createZodDto(
  z.object({
    period: z.enum(['24h', '7d', '14d']).default('24h'),
    /** Sentry search syntax, e.g. "is:unresolved level:fatal". */
    query: z.string().max(200).optional(),
    refresh: envBooleanQuery,
  }),
) {}

export class AppErrorsDto extends createZodDto(
  z.object({
    /** False until SENTRY_AUTH_TOKEN and SENTRY_ORG are set on the API. */
    configured: z.boolean(),
    period: z.string(),
    sentryUrl: z.string().nullable(),
    errors: z.array(z.string()),
    projects: z.array(
      z.object({
        slug: z.string(),
        name: z.string(),
        platform: z.string().nullable(),
        openIssues: z.number(),
        crashFreeSessions: z.number().nullable(),
        sessions: z.number(),
      }),
    ),
    issues: z.array(
      z
        .object({
          id: z.string(),
          shortId: z.string(),
          title: z.string(),
          culprit: z.string().nullable(),
          level: z.string(),
          project: z.string(),
          count: z.number(),
          users: z.number(),
          firstSeen: z.string().nullable(),
          lastSeen: z.string().nullable(),
          permalink: z.string().nullable(),
          trend: z.array(z.number()),
        })
        .meta({ id: 'AppErrorIssue' }),
    ),
  }),
) {}
