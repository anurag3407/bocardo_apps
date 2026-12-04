import { Suspense } from 'react';
import { RoleGate } from '@/components/ui';
import { AnalyticsFilters, AnalyticsNav } from '@/features/analytics/scope';

export default function AnalyticsLayout({ children }: LayoutProps<'/analytics'>) {
  return (
    <RoleGate permission="analytics.view">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Analytics</h1>
          <p className="mt-0.5 text-sm text-muted">Growth, speed, partners and customers. Every number links back to the orders behind it.</p>
        </div>
        <AnalyticsFilters />
      </div>
      {/* the tabs read the current URL, so they stream in after the static shell */}
      <Suspense fallback={<div className="mb-6 h-10 border-b border-border" />}>
        <AnalyticsNav />
      </Suspense>
      {children}
    </RoleGate>
  );
}
