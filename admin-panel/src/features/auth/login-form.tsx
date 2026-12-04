'use client';

import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorNote, Logo } from '@/components/ui';
import { supabase } from '@/core/auth/supabase-browser';

/**
 * Google sign-in for console admins. Only Google accounts whose email already belongs to an
 * admin can get in: the database refuses new Google sign-ups (before_user_created hook), and
 * the callback route and the API both check the admin role.
 */
export function LoginForm({ initialError }: { initialError: string | null }) {
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);

  const signIn = async () => {
    setLoading(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        queryParams: { prompt: 'select_account' },
      },
    });
    // On success the browser is already navigating to Google.
    if (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8">
        <Logo size={40} className="mb-8 lg:hidden" />
        <h2 className="text-2xl font-extrabold tracking-tight">Welcome back</h2>
        <p className="mt-1 text-sm text-muted">Sign in to the operations console with your Google account.</p>
      </div>
      <Button type="button" onClick={signIn} loading={loading} className="h-11 w-full">
        <GoogleMark />
        Continue with Google
      </Button>
      {error ? <div className="mt-4"><ErrorNote error={new Error(error)} /></div> : null}
      <p className="mt-8 flex items-center gap-1.5 text-xs text-subtle">
        <ShieldCheck className="size-3.5" aria-hidden />
        Invited admins only. Admin access is audited.
      </p>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0 rounded-full bg-white p-px" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.56c2.08-1.92 3.28-4.74 3.28-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.77c-.98.66-2.23 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.42 3.45 1.18 4.94l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.96 10.96 0 0 0 12 1 11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
  );
}
