import { Suspense } from 'react';
import { RidersView } from '@/features/riders/riders-view';

export default function Page() {
  return (
    <Suspense fallback={<p className="text-muted">Loading riders…</p>}>
      <RidersView />
    </Suspense>
  );
}
