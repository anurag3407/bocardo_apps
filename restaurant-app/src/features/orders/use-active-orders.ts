import { useQuery } from '@tanstack/react-query';
import { getPartnerListOrdersQueryKey, partnerListOrders } from '@/core/api/generated/partner/partner';
import { collectActiveOrders } from './order-policy';

export function boardKey(rid: string) {
  return getPartnerListOrdersQueryKey(rid, { scope: 'active' });
}

/** A shared snapshot for the alarm and board. The always-mounted alarm owns polling. */
export function useActiveOrders(rid: string, interval: number | false = false) {
  return useQuery({
    queryKey: boardKey(rid),
    queryFn: ({ signal }) => collectActiveOrders((cursor) => {
      if (signal.aborted) throw new Error('Order refresh cancelled');
      return partnerListOrders(rid, { scope: 'active', limit: 50, cursor }, { signal });
    }),
    enabled: !!rid,
    refetchInterval: interval,
  });
}
