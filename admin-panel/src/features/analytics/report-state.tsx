'use client';

import { AlertCircle, LockKeyhole, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui';
import { ApiError } from '@/core/api/api-error';
import { useAdminInsightsAnalytics } from '@/core/api/generated/admin/admin';
import type { AdminInsightsAnalyticsParams } from '@/core/api/generated/model';
import { shortDate } from '@/lib/format';

export const denied = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 403);

const ist = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
});
export const asOf = (date: string | number) => `${ist.format(new Date(date))} IST`;

// Do not keep a different city's data as a placeholder while switching filters.
export function useSalesReport(params: AdminInsightsAnalyticsParams, enabled = true) {
  const query = useAdminInsightsAnalytics(params, {
    query: { enabled, staleTime: 60_000, refetchInterval: 120_000 },
  });
  const data = enabled && !denied(query.error) ? query.data : undefined;
  const first = data?.daily[0]?.date;
  const last = data?.daily.at(-1)?.date;
  const period = first && last ? `${shortDate(first)} – ${shortDate(last)}` : null;
  return { query, data, period };
}

export function ReportNotice({ error, retry, cached, offline = false, name = 'report' }: {
  error: unknown;
  retry: () => void;
  cached: boolean;
  offline?: boolean;
  name?: string;
}) {
  if (!error && !offline) return null;
  const restricted = denied(error);
  const Icon = restricted ? LockKeyhole : AlertCircle;
  const reason = restricted ? 'Your current access doesn’t include this view.'
    : offline ? 'You’re offline.' : `We couldn’t update the ${name}.`;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
      <Icon className="size-5 shrink-0" aria-hidden />
      <span className="min-w-36 flex-1">{reason} {cached && !restricted ? 'Showing the last saved figures, not live data.' : ''}</span>
      {!restricted && !offline && <Button variant="ghost" onClick={retry}><RefreshCw className="size-4" aria-hidden />Try again</Button>}
    </div>
  );
}
