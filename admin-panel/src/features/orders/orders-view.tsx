'use client';

import Link from 'next/link';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, DataTable, Input, PageHeader, Tabs } from '@/components/ui';
import { useAdminOpsOrders } from '@/core/api/generated/admin/admin';
import type { AdminOpsOrdersStatus } from '@/core/api/generated/model';
import { asOf, denied, ReportNotice } from '@/features/analytics/report-state';
import { useCityScope } from '@/features/common/city-picker';
import { formatDateTime, formatPaise, humanize, statusTone } from '@/lib/format';

const TABS: { key: AdminOpsOrdersStatus; label: string }[] = [
  { key: 'active', label: 'Active' },
  { key: 'failed_dispatch', label: 'No rider' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'cancelled', label: 'Cancelled / failed' },
  { key: 'all', label: 'All' },
];

const VALID_STATUSES = new Set<string>(TABS.map((t) => t.key));

export function OrdersView() {
  const searchParams = useSearchParams();
  const fromUrl = searchParams.get('status');
  const status = fromUrl && VALID_STATUSES.has(fromUrl) ? (fromUrl as AdminOpsOrdersStatus) : 'active';
  const initialQ = (searchParams.get('q') ?? '').slice(0, 40);
  const { cityId, picker } = useCityScope();
  const [input, setInput] = useState(initialQ);
  const [search, setSearch] = useState(initialQ);

  return (
    <>
      <PageHeader
        title="Orders"
        subtitle="Search by exact order code or at least four phone digits."
        actions={
          <>
            <form className="flex min-w-0 max-w-full items-center gap-2" onSubmit={(e) => {
              e.preventDefault();
              setSearch(input.trim());
            }}>
              <Input type="search" placeholder="Order code or phone" aria-label="Order code or phone" maxLength={40} value={input}
                onChange={(e) => { setInput(e.target.value); if (!e.target.value) setSearch(''); }} />
              <Button type="submit" aria-label="Search orders"><Search className="size-4" aria-hidden /></Button>
            </form>
            {picker}
          </>
        }
      />
      <Tabs value={status} onChange={(next) => window.history.replaceState(null, '', `/orders?status=${next}`)} tabs={TABS} />
      {search && <p className="mb-4 text-sm text-muted">Filtered by “{search}” <button className="ml-2 font-bold text-brand-text" type="button" onClick={() => {setSearch(''); setInput('');}}>Clear search</button></p>}
      <OrderResults key={JSON.stringify([cityId, status, search])} status={status} cityId={cityId} search={search} />
    </>
  );
}

function OrderResults({ status, cityId, search }: { status: AdminOpsOrdersStatus; cityId?: string; search: string }) {
  const router = useRouter();
  const [pages, setPages] = useState<string[]>([]);
  const live = !pages.length && (status === 'active' || status === 'failed_dispatch');
  const orders = useAdminOpsOrders(
    { status, q: search || undefined, cityId, limit: 30, cursor: pages.at(-1) },
    { query: { refetchInterval: live ? 15_000 : false } },
  );
  const page = denied(orders.error) ? undefined : orders.data;
  const next = page?.nextCursor;
  return (
    <div className="space-y-3">
      <ReportNotice error={orders.error} cached={!!page} offline={orders.isPaused} name="orders" retry={() => void orders.refetch()} />
      {page && <p className="text-xs text-muted">Last checked {asOf(orders.dataUpdatedAt)}{live && !orders.isError && !orders.isPaused ? ' · Updates every 15 seconds' : ''}</p>}
      {(page || orders.isLoading) && <DataTable
        rows={page?.items}
        empty={search ? 'No match in this tab. Try All or check the order code.' : 'No orders in this view.'}
        loading={orders.isLoading}
        rowKey={(o) => o.id}
        onRowClick={(o) => router.push(`/orders/${o.id}`)}
        columns={[
          { header: 'Order', cell: (o) => <Link prefetch={false} onClick={(e) => e.stopPropagation()} className="font-mono font-semibold text-brand-text hover:underline" href={`/orders/${o.id}`}>#{o.shortCode}</Link> },
          { header: 'Placed', cell: (o) => formatDateTime(o.createdAt) },
          { header: 'Restaurant', cell: (o) => o.restaurant.name },
          {
            header: 'Customer',
            cell: (o) => (
              <>
                {o.customerName ?? '—'}
                <div className="text-xs text-muted">{o.customerPhone}</div>
              </>
            ),
          },
          { header: 'Items', cell: (o) => <span className="line-clamp-2 text-muted">{o.itemsPreview}</span> },
          {
            header: 'Total',
            cell: (o) => (
              <>
                {formatPaise(o.totalPaise)} <span className="text-xs text-muted">{o.paymentMethod}</span>
              </>
            ),
          },
          {
            header: 'Status',
            cell: (o) => (
              <div className="flex flex-col gap-1">
                <Badge tone={statusTone(o.status)}>{humanize(o.status)}</Badge>
                <span className="text-xs text-muted">{humanize(o.dispatchStatus)}</span>
              </div>
            ),
          },
          { header: 'Rider', cell: (o) => o.riderName ?? '—' },
        ]}
      />}
      {(pages.length > 0 || next) && (
        <nav aria-label="Order pages" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <Button variant="ghost" disabled={!pages.length} onClick={() => setPages((p) => p.slice(0,-1))}><ArrowLeft className="size-4" aria-hidden />Newer</Button>
          <span aria-live="polite">Page {pages.length + 1}</span>
          <Button variant="ghost" disabled={!next || orders.isFetching} onClick={() => next && setPages((p) => [...p, next])}>Older<ArrowRight className="size-4" aria-hidden /></Button>
        </nav>
      )}
    </div>
  );
}
