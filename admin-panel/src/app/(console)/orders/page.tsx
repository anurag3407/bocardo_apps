import { Suspense } from 'react';
import { OrdersView } from '@/features/orders/orders-view';

export default function Page() {
  return (
    <Suspense fallback={<p className="text-muted">Loading orders…</p>}>
      <OrdersView />
    </Suspense>
  );
}
