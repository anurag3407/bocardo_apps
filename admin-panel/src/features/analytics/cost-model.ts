import type { AnalyticsDto } from '@/core/api/generated/model';

type CostInput = Pick<AnalyticsDto, 'revenue' | 'totals' | 'previous'> & Partial<Pick<AnalyticsDto, 'costs'>>;

const amount = (v: number | undefined): v is number => Number.isSafeInteger(v);
const positiveOrZero = (v: number | undefined): v is number => amount(v) && v >= 0;

/** All amounts are integer paise. A zero is data; null means not reported or not reconciled. */
export function costSummary({ revenue: r, totals: t, previous: p, costs: c }: CostInput) {
  const gross = r.itemTotalPaise + r.packagingFeePaise + r.deliveryFeePaise + r.platformFeePaise + r.taxPaise + r.tipPaise;
  const billMatches = positiveOrZero(gross) && gross - r.discountPaise === t.gmvPaise;
  const reported = c && positiveOrZero(c.deliveredRefundPaise) && positiveOrZero(c.otherRefundPaise) &&
    positiveOrZero(c.pendingRefundPaise) && positiveOrZero(c.failedRefundCount) ? c : null;
  const net = reported && reported.deliveredRefundPaise <= t.gmvPaise ? t.gmvPaise - reported.deliveredRefundPaise : null;
  const covered = t.delivered > 0 && c?.settledDeliveries === t.delivered && billMatches &&
    [r.restaurantEarningsPaise, r.riderEarningsPaise, r.platformEarningsPaise].every(amount) &&
    r.restaurantEarningsPaise + r.riderEarningsPaise + r.platformEarningsPaise + r.taxPaise === t.gmvPaise &&
    r.platformEarningsPaise === t.platformRevenuePaise && r.riderEarningsPaise >= r.tipPaise;
  const partners = covered ? r.restaurantEarningsPaise + r.riderEarningsPaise : null;
  const deliveryPay = covered ? r.riderEarningsPaise - r.tipPaise : null;
  const platform = covered ? r.platformEarningsPaise : null;
  const previousPlatform = p.delivered > 0 && c?.previousSettledDeliveries === p.delivered && amount(p.platformRevenuePaise)
    ? p.platformRevenuePaise : null;
  const coverage = !t.delivered ? 'No deliveries yet' : !c ? 'Cost report unavailable'
    : covered ? 'All deliveries matched'
      : c.settledDeliveries < t.delivered
        ? `${c.settledDeliveries} of ${t.delivered} deliveries matched`
        : 'Delivery totals need checking';
  return { gross, billMatches, reported, net, covered, partners, deliveryPay, platform, previousPlatform, coverage };
}

export function perDelivery(paise: number | null, count: number): number | null {
  if (paise === null || count <= 0) return null;
  return Math.sign(paise) * Math.round(Math.abs(paise) / count);
}
