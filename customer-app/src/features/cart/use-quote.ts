import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { ordersQuote } from '@/core/api/generated/orders/orders';
import { useCart } from './cart-store';
import { buildQuoteRequest, quoteMatches } from './checkout-policy';

const QUOTE_REFRESH_MS = 4 * 60_000; // server quotes live 5 minutes

/** Debounce network calls, not invalidation: never expose a previous address or cart's quote. */
export function useQuote(addressId: string | null) {
  const { restaurantId, lines, couponCode, tipPaise } = useCart();
  const request = useMemo(
    () => buildQuoteRequest({ restaurantId, lines, couponCode, tipPaise }, addressId),
    [addressId, restaurantId, lines, couponCode, tipPaise],
  );
  const [settled, setSettled] = useState(request);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(request), 350);
    return () => clearTimeout(timer);
  }, [request]);
  const current = quoteMatches(request, settled);
  const quote = useQuery({
    queryKey: ['quote', settled],
    queryFn: ({ signal }) => ordersQuote(settled!, { signal }),
    enabled: current,
    retry: false,
    staleTime: QUOTE_REFRESH_MS,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchInterval: QUOTE_REFRESH_MS,
  });
  return {
    request,
    data: current ? quote.data : undefined,
    error: current ? quote.error : null,
    refetch: quote.refetch,
    isFetching: !!request && (!current || quote.isFetching || quote.isPending),
  };
}
