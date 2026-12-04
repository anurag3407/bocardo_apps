import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../infra/database/database';
import { KV_STORE, type KvStore } from '../../infra/kv/kv-store';
import type {
  AppErrorsDto,
  AppErrorsQueryDto,
  ProductAnalyticsDto,
  ProductAnalyticsQueryDto,
} from './admin-data.dto';

const CACHE_SECONDS = 300;
const TIMEOUT_MS = 20_000;

/** The customer purchase funnel, in order (client events from the customer app). */
export const CUSTOMER_FUNNEL = [
  'restaurant_viewed',
  'item_added_to_cart',
  'checkout_started',
  'checkout_completed',
] as const;

type Rows = unknown[][];

/**
 * Reads PostHog (product analytics) and Sentry (errors) back into the console, so admins see
 * usage and app health next to the business data without logging into either tool.
 * Both are optional: without credentials the page explains what to configure.
 */
@Injectable()
export class AdminTelemetryService {
  private readonly logger = new Logger(AdminTelemetryService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Db,
    @Inject(KV_STORE) private readonly kv: KvStore,
  ) {}

  // ── Product analytics (PostHog) ───────────────────────────────────────────

  async productAnalytics(q: ProductAnalyticsQueryDto): Promise<ProductAnalyticsDto> {
    const days = q.days;
    const consent = await this.consentStats(days);
    const configured = !!(this.env.POSTHOG_PERSONAL_API_KEY && this.env.POSTHOG_PROJECT_ID);
    const empty = {
      days,
      configured,
      posthogUrl: this.posthogAppUrl(),
      errors: [] as string[],
      totals: { events: 0, users: 0, sessions: 0, activeNow: 0 },
      dailyActive: [],
      topEvents: [],
      topScreens: [],
      funnel: [],
      platforms: [],
      consent,
    };
    if (!configured) return empty;

    const cacheKey = `admin:posthog:v1:${days}`;
    const cached = await this.kv
      .get<Omit<ProductAnalyticsDto, 'consent'>>(cacheKey)
      .catch(() => null);
    if (cached && !q.refresh) return { ...cached, consent };

    const errors: string[] = [];
    const run = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        this.logger.warn(`posthog ${label}: ${(err as Error).message}`);
        errors.push(`${label}: ${(err as Error).message}`);
        return fallback;
      }
    };
    const range = `timestamp > now() - interval ${days} day`;
    const [totals, active, daily, events, screens, funnel, platforms] = await Promise.all([
      run(
        'totals',
        () =>
          this.hogql(
            `select count(), count(distinct person_id), count(distinct properties.$session_id) from events where ${range}`,
          ),
        [] as Rows,
      ),
      run(
        'active now',
        () =>
          this.hogql(
            `select count(distinct person_id) from events where timestamp > now() - interval 30 minute`,
          ),
        [] as Rows,
      ),
      run(
        'daily active',
        () =>
          this.hogql(
            `select toString(toDate(timestamp)) as d, coalesce(properties.app, 'unknown') as app, count(distinct person_id)
           from events where ${range} and event not in ('$feature_flag_called', '$set')
           group by d, app order by d`,
          ),
        [] as Rows,
      ),
      run(
        'top events',
        () =>
          this.hogql(
            `select event, count() as c, count(distinct person_id) from events where ${range}
           group by event order by c desc limit 30`,
          ),
        [] as Rows,
      ),
      run(
        'top screens',
        () =>
          this.hogql(
            `select coalesce(properties.$screen_name, properties.$pathname) as s, coalesce(properties.app, 'unknown') as app, count() as c, count(distinct person_id)
           from events where ${range} and event in ('$screen', '$pageview') and s is not null
           group by s, app order by c desc limit 30`,
          ),
        [] as Rows,
      ),
      run('funnel', () => this.funnel(days), [] as ProductAnalyticsDto['funnel']),
      run(
        'platforms',
        () =>
          this.hogql(
            `select coalesce(properties.app, 'unknown') as app, coalesce(properties.$os, properties.$browser, 'unknown') as os,
                  coalesce(properties.$app_version, '-') as v, count(distinct person_id) as u
           from events where ${range} group by app, os, v order by u desc limit 40`,
          ),
        [] as Rows,
      ),
    ]);

    const result: Omit<ProductAnalyticsDto, 'consent'> = {
      ...empty,
      errors,
      totals: {
        events: num(totals[0]?.[0]),
        users: num(totals[0]?.[1]),
        sessions: num(totals[0]?.[2]),
        activeNow: num(active[0]?.[0]),
      },
      dailyActive: daily.map((r) => ({ date: String(r[0]), app: String(r[1]), users: num(r[2]) })),
      topEvents: events.map((r) => ({ event: String(r[0]), count: num(r[1]), users: num(r[2]) })),
      topScreens: screens.map((r) => ({
        screen: String(r[0]),
        app: String(r[1]),
        views: num(r[2]),
        users: num(r[3]),
      })),
      funnel,
      platforms: platforms.map((r) => ({
        app: String(r[0]),
        os: String(r[1]),
        appVersion: String(r[2]),
        users: num(r[3]),
      })),
    };
    // don't pin a fully failed result (bad key, outage) for five minutes
    if (errors.length < 7)
      await this.kv.set(cacheKey, result, { ttlSeconds: CACHE_SECONDS }).catch(() => undefined);
    return { ...result, consent };
  }

  private async funnel(days: number): Promise<ProductAnalyticsDto['funnel']> {
    const res = await this.posthogQuery({
      kind: 'FunnelsQuery',
      series: CUSTOMER_FUNNEL.map((event) => ({ kind: 'EventsNode', event, name: event })),
      dateRange: { date_from: `-${days}d` },
      funnelsFilter: { funnelWindowInterval: 1, funnelWindowIntervalUnit: 'day' },
    });
    const steps = (Array.isArray(res.results?.[0]) ? res.results[0] : res.results) as
      { name?: string; custom_name?: string; count?: number; order?: number }[] | undefined;
    return (steps ?? []).map((s, i) => ({
      step: String(s.custom_name ?? s.name ?? CUSTOMER_FUNNEL[i] ?? `step ${i + 1}`),
      users: num(s.count),
    }));
  }

  private async hogql(query: string): Promise<Rows> {
    const res = await this.posthogQuery({ kind: 'HogQLQuery', query });
    return (res.results ?? []) as Rows;
  }

  private async posthogQuery(query: Record<string, unknown>): Promise<{ results?: unknown[] }> {
    const url = `${this.posthogApiHost()}/api/projects/${encodeURIComponent(this.env.POSTHOG_PROJECT_ID!)}/query/`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.env.POSTHOG_PERSONAL_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query, name: 'bocardo-console' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok)
      throw new Error(`HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return (await res.json()) as { results?: unknown[] };
  }

  /** us.i.posthog.com (ingestion) → us.posthog.com (app + query API). Self-hosted: same host. */
  private posthogApiHost() {
    return this.env.POSTHOG_HOST.replace(/\/+$/, '').replace('.i.posthog.com', '.posthog.com');
  }

  private posthogAppUrl() {
    if (!this.env.POSTHOG_PROJECT_ID) return null;
    return `${this.posthogApiHost()}/project/${this.env.POSTHOG_PROJECT_ID}`;
  }

  /** Latest answer per person/install within the window, by app. */
  private async consentStats(days: number): Promise<ProductAnalyticsDto['consent']> {
    const rows = await sql<{ app: string; granted: string; declined: string }>`
      with latest as (
        select distinct on (coalesce(user_id::text, anonymous_id, id::text), app) app, analytics
        from consent_records
        where created_at > now() - make_interval(days => ${days})
        order by coalesce(user_id::text, anonymous_id, id::text), app, created_at desc, id desc
      )
      select app::text, count(*) filter (where analytics) as granted, count(*) filter (where not analytics) as declined
      from latest group by app order by app`
      .execute(this.db)
      .catch(() => ({ rows: [] as { app: string; granted: string; declined: string }[] }));
    return rows.rows.map((r) => ({
      app: r.app,
      granted: num(r.granted),
      declined: num(r.declined),
    }));
  }

  // ── App health (Sentry) ───────────────────────────────────────────────────

  async appErrors(q: AppErrorsQueryDto): Promise<AppErrorsDto> {
    const configured = !!(this.env.SENTRY_AUTH_TOKEN && this.env.SENTRY_ORG);
    const base: AppErrorsDto = {
      configured,
      period: q.period,
      sentryUrl: this.env.SENTRY_ORG
        ? `${this.sentryWebHost()}/organizations/${this.env.SENTRY_ORG}/issues/`
        : null,
      errors: [],
      projects: [],
      issues: [],
    };
    if (!configured) return base;
    const cacheKey = `admin:sentry:v1:${q.period}:${q.query ?? ''}`;
    const cached = await this.kv.get<AppErrorsDto>(cacheKey).catch(() => null);
    if (cached && !q.refresh) return cached;

    const errors: string[] = [];
    const org = encodeURIComponent(this.env.SENTRY_ORG!);
    const [issues, projects, health] = await Promise.all([
      this.sentry<SentryIssue[]>(
        `/organizations/${org}/issues/?project=-1&statsPeriod=${q.period}&sort=freq&limit=50&query=${encodeURIComponent(q.query ?? 'is:unresolved')}`,
      ).catch((e: Error) => (errors.push(`issues: ${e.message}`), [] as SentryIssue[])),
      this.sentry<SentryProject[]>(`/organizations/${org}/projects/?all_projects=1`).catch(
        (e: Error) => (errors.push(`projects: ${e.message}`), [] as SentryProject[]),
      ),
      this.sentry<SentrySessions>(
        `/organizations/${org}/sessions/?project=-1&statsPeriod=${q.period}&interval=1d&field=crash_free_rate(session)&field=sum(session)&groupBy=project`,
      ).catch(() => null),
    ]);

    const crashFree = new Map<string, { rate: number | null; sessions: number }>();
    for (const g of health?.groups ?? []) {
      crashFree.set(String(g.by?.project), {
        rate: g.totals?.['crash_free_rate(session)'] ?? null,
        sessions: num(g.totals?.['sum(session)']),
      });
    }
    const issueCount = new Map<string, number>();
    for (const i of issues)
      issueCount.set(i.project?.slug ?? '', (issueCount.get(i.project?.slug ?? '') ?? 0) + 1);

    const result: AppErrorsDto = {
      ...base,
      errors,
      projects: projects.map((p) => ({
        slug: p.slug,
        name: p.name,
        platform: p.platform ?? null,
        openIssues: issueCount.get(p.slug) ?? 0,
        crashFreeSessions: crashFree.get(String(p.id))?.rate ?? null,
        sessions: crashFree.get(String(p.id))?.sessions ?? 0,
      })),
      issues: issues.map((i) => ({
        id: String(i.id),
        shortId: i.shortId ?? String(i.id),
        title: i.title ?? i.metadata?.title ?? 'Unknown error',
        culprit: i.culprit ?? null,
        level: i.level ?? 'error',
        project: i.project?.slug ?? '',
        count: num(i.count),
        users: num(i.userCount),
        firstSeen: i.firstSeen ?? null,
        lastSeen: i.lastSeen ?? null,
        permalink: i.permalink ?? null,
        trend: (i.stats?.['24h'] ?? i.stats?.['14d'] ?? []).map((p) => num(p[1])),
      })),
    };
    if (!errors.length)
      await this.kv.set(cacheKey, result, { ttlSeconds: 120 }).catch(() => undefined);
    return result;
  }

  private async sentry<T>(path: string): Promise<T> {
    const res = await fetch(`${this.env.SENTRY_API_URL.replace(/\/+$/, '')}/api/0${path}`, {
      headers: { authorization: `Bearer ${this.env.SENTRY_AUTH_TOKEN}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok)
      throw new Error(`HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  private sentryWebHost() {
    return this.env.SENTRY_API_URL.replace(/\/+$/, '');
  }
}

interface SentryIssue {
  id: string | number;
  shortId?: string;
  title?: string;
  culprit?: string;
  level?: string;
  count?: string | number;
  userCount?: number;
  firstSeen?: string;
  lastSeen?: string;
  permalink?: string;
  metadata?: { title?: string };
  project?: { slug: string };
  stats?: Record<string, [number, number][]>;
}
interface SentryProject {
  id: string | number;
  slug: string;
  name: string;
  platform?: string | null;
}
interface SentrySessions {
  groups?: { by?: { project?: number | string }; totals?: Record<string, number | null> }[];
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}
