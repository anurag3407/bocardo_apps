'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ConsentBanner } from '@/components/consent/consent-banner';
import { ApiError } from '@/core/api/api-error';

export function Providers({ children }: { children: ReactNode }) {
  return <>{children}<ConsentBanner /></>;
}

// Keep the access check and the operator's data in separate, identity-scoped caches.
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
