'use client';

import { type ReactNode } from 'react';
import { useAdminInsightsAccess } from '@/core/api/generated/admin/admin';
import { supabase } from '@/core/auth/supabase-browser';
import { AdminIdentity, useVerifiedAdmin } from '@/core/auth/use-admin';
import { AdminPermissions } from '@/core/auth/use-access';
import { QueryProvider } from './providers';
import { ToastProvider } from '@/components/ui/toast';

function CheckingAccess() {
  return (
    <div role="status" className="grid min-h-screen place-items-center">
      <div className="flex items-center gap-3 text-sm font-semibold text-muted">
        <span className="live-dot size-3 rounded-full bg-sky" aria-hidden />Opening your dashboard…
      </div>
    </div>
  );
}

function AccessUnavailable() {
  return (
    <main className="mx-auto my-20 max-w-md space-y-4 rounded-3xl border border-border bg-surface p-6">
      <h1 className="text-xl font-bold">We couldn’t verify your access</h1>
      <p role="alert" className="text-sm text-muted">Check your connection or sign in again with your invited account.</p>
      <div className="flex gap-4 text-sm font-bold text-brand-text">
        <button type="button" onClick={() => window.location.reload()}>Try again</button>
        <button type="button" onClick={async () => {
          await supabase.auth.signOut({ scope: 'local' });
          window.location.replace('/login');
        }}>Sign in again</button>
      </div>
    </main>
  );
}

export function ConsoleSession({ children }: { children: ReactNode }) {
  const claims = useVerifiedAdmin();
  if (claims === undefined) return <CheckingAccess />;
  if (!claims) return <AccessUnavailable />;
  return (
    <AdminIdentity value={claims}>
      <QueryProvider key={`${claims.sub}:${claims.admin_role}`}>
        <AccessBoundary subject={claims.sub}>{children}</AccessBoundary>
      </QueryProvider>
    </AdminIdentity>
  );
}

function AccessBoundary({ subject, children }: { subject: string; children: ReactNode }) {
  const access = useAdminInsightsAccess({ query: { staleTime: 60_000, refetchInterval: 60_000, refetchOnWindowFocus: 'always' } });
  if (access.isLoading) return <CheckingAccess />;
  const matrix = access.data;
  if (access.isError || !matrix || matrix.me.userId !== subject || !matrix.me.role || !matrix.me.permissions.includes('dashboard.view')) {
    return <AccessUnavailable />;
  }
  // A live change in permissions starts a new cache, even before the JWT is refreshed.
  return (
    <AdminPermissions value={matrix}>
      <QueryProvider key={`${subject}:${matrix.me.role}:${matrix.me.permissions.join(',')}`}>
        <ToastProvider>{children}</ToastProvider>
      </QueryProvider>
    </AdminPermissions>
  );
}
