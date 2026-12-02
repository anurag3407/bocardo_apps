'use client';

import {
  Activity,
  Bike,
  Clock,
  IndianRupee,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  Smartphone,
  Store,
  TriangleAlert,
  UserCheck,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, Button, Card, ErrorNote, PageHeader, Stat, StatSkeleton } from '@/components/ui';
import { BarChart } from '@/components/ui/charts';
import { useAdminInsightsAnalytics, useAdminOpsOverview } from '@/core/api/generated/admin/admin';
import { useAccess } from '@/core/auth/use-access';
import { useHealthReady } from '@/core/api/generated/health/health';
import { useCityScope } from '@/features/common/city-picker';
import { formatDateTime, formatPaise, humanize } from '@/lib/format';

export function OverviewView() {
  const { cityId, picker } = useCityScope();
  const overview = useAdminOpsOverview({ cityId }, { query: { refetchInterval: 15_000 } });
  const health = useHealthReady({ query: { refetchInterval: 30_000 } });
  const { can } = useAccess();
  const trend = useAdminInsightsAnalytics(
    { cityId, days: 14 },
    { query: { enabled: can('analytics.view'), staleTime: 5 * 60_000 } },
  );
  const o = overview.data;
  const pending = o ? o.pendingRestaurants + o.pendingRiders : 0;

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle={
          overview.dataUpdatedAt
            ? `Today · updated ${formatDateTime(new Date(overview.dataUpdatedAt).toISOString())}`
            : 'Today, refreshed every 15 seconds'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={health.isError ? 'danger' : health.isSuccess ? 'success' : 'neutral'}>
              <Activity className="size-3" aria-hidden />
              {health.isError ? 'API degraded' : health.isSuccess ? 'API ready' : 'Checking API'}
            </Badge>
            <Button
              variant="ghost"
              onClick={() => {
                void overview.refetch();
                void health.refetch();
              }}
              loading={overview.isFetching}
              aria-label="Refresh overview"
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </Button>
            {picker}
          </div>
        }
      />
      <ErrorNote error={overview.error} />
      {overview.isLoading && !o ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <StatSkeleton key={i} />
          ))}
        </div>
      ) : o ? (
        <div className="flex flex-col gap-8">
          {pending > 0 && can('approvals.view') ? (
            <Link
              href="/approvals"
              className="flex items-center gap-4 rounded-2xl bg-gradient-to-r from-sun to-lime p-4 text-ink shadow-card transition hover:brightness-[1.03]">
              <span className="grid size-11 place-items-center rounded-xl bg-white/70"><UserCheck className="size-5" /></span>
              <div className="flex-1">
                <div className="font-bold">{pending} partner application{pending > 1 ? 's' : ''} waiting for review</div>
                <div className="text-sm opacity-75">{o.pendingRestaurants} restaurants · {o.pendingRiders} riders</div>
              </div>
              <span className="text-sm font-bold">Open inbox →</span>
            </Link>
          ) : null}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="GMV today" icon={<IndianRupee />} value={formatPaise(o.gmvTodayPaise)} />
            <Link href="/orders" className="transition hover:scale-[1.01]">
              <Stat
                label="Orders today"
                icon={<ShoppingBag />}
                value={o.ordersToday}
                hint={`${o.deliveredToday} delivered · ${o.cancelledToday} cancelled`}
              />
            </Link>
            <Stat
              label="Avg delivery time"
              icon={<Clock />}
              value={o.avgDeliveryMinutesToday ? `${o.avgDeliveryMinutesToday} min` : '—'}
            />
            <Link href="/orders?status=failed_dispatch" className="transition hover:scale-[1.01]">
              <Stat
                label="Dispatch failures"
                icon={<TriangleAlert />}
                value={o.dispatchFailed}
                tone={o.dispatchFailed ? 'danger' : undefined}
                hint="Orders with no rider found"
              />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Link href="/riders" className="transition hover:scale-[1.01]">
              <Stat
                label="Riders online"
                icon={<Bike />}
                value={o.ridersOnline}
                hint={`${o.ridersBusy} on a delivery`}
              />
            </Link>
            <Link href="/restaurants" className="transition hover:scale-[1.01]">
              <Stat label="Restaurants open" icon={<Store />} value={o.restaurantsOpen} />
            </Link>
            <Link href="/approvals" className="transition hover:scale-[1.01]">
              <Stat
                label="Pending approvals"
                icon={<UserCheck />}
                value={o.pendingRestaurants + o.pendingRiders}
                tone={o.pendingRestaurants + o.pendingRiders > 0 ? 'success' : undefined}
                hint={`${o.pendingRestaurants} restaurants · ${o.pendingRiders} riders`}
              />
            </Link>
            <Link href="/tickets" className="transition hover:scale-[1.01]">
              <Stat
                label="Open tickets"
                icon={<MessageSquareWarning />}
                value={o.openTickets}
                tone={o.openTickets > 0 ? 'danger' : undefined}
              />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="OTP SMS sent (1h)" icon={<Smartphone />} value={o.otpSentLastHour} hint="Billed SMS" />
            <Stat
              label="OTP requests blocked (1h)"
              icon={<ShieldAlert />}
              value={o.otpBlockedLastHour}
              tone={o.otpBlockedLastHour > 50 ? 'danger' : undefined}
              hint="No verified ticket — likely bots / SMS pumping"
            />
          </div>
          {trend.data ? (
            <Card
              title="Orders, last 14 days"
              actions={
                <Link href="/analytics" className="text-xs font-semibold text-brand-text hover:underline">
                  Full analytics →
                </Link>
              }>
              <BarChart
                ariaLabel="Orders per day, last 14 days"
                height={160}
                data={trend.data.daily.map((d) => ({
                  label: new Date(`${d.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
                  value: d.orders,
                }))}
              />
            </Card>
          ) : null}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[15px] font-bold tracking-tight">Active orders by stage</h2>
              <Link href="/live" className="text-xs font-semibold text-brand-text hover:underline">
                Open live map →
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              {['PAYMENT_PENDING', 'PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'].map((s) => (
                <Stat key={s} label={humanize(s)} value={o.activeByStatus[s] ?? 0} />
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
