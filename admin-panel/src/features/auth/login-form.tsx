'use client';

import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, ErrorNote, Input, Logo } from '@/components/ui';
import { isAdmin, type AdminClaims } from '@/core/auth/claims';
import { supabase } from '@/core/auth/supabase-browser';

/** Email + password, then TOTP when the admin has MFA enrolled (required for production admins). */
export function LoginForm({ notAdmin }: { notAdmin: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfa, setMfa] = useState<{ factorId: string } | null>(null);
  const [enroll, setEnroll] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(notAdmin ? 'This account does not have console access.' : null);
  const [loading, setLoading] = useState(false);
  const requireMfa =
    process.env.NEXT_PUBLIC_REQUIRE_ADMIN_MFA !== 'false' && process.env.NODE_ENV === 'production';

  const finish = async () => {
    // new JWT may carry freshly granted admin claims
    await supabase.auth.refreshSession();
    if (requireMfa) {
      const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (level?.currentLevel !== 'aal2') {
        await supabase.auth.signOut();
        setError('Two-factor authentication is required for console access.');
        setLoading(false);
        return;
      }
    }
    const { data } = await supabase.auth.getClaims();
    const claims = data?.claims as AdminClaims | undefined;
    if (!isAdmin(claims)) {
      await supabase.auth.signOut();
      setError('This account does not have console access.');
      setLoading(false);
      return;
    }
    router.replace('/');
    router.refresh();
  };

  const beginEnrollment = async () => {
    // Clean up any abandoned unverified TOTP factors so re-enrollment never collides on friendlyName.
    const { data: existing } = await supabase.auth.mfa.listFactors();
    const unverified = (existing?.all ?? []).filter(
      (f) => f.factor_type === 'totp' && f.status === 'unverified',
    );
    await Promise.all(
      unverified.map((f) => supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => undefined)),
    );

    const { data, error: enrollError } = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'Bocardo console',
    });
    if (enrollError || !data) {
      await supabase.auth.signOut();
      setError(enrollError?.message ?? 'Could not start two-factor setup. Contact a super admin.');
      setLoading(false);
      return;
    }
    setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    setLoading(false);
  };

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (err) {
      setError(err.message);
      setLoading(false);
      return;
    }
    const { data: aal, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalError) {
      await supabase.auth.signOut();
      setError('Could not verify the security level of this session. Sign in again.');
      setLoading(false);
      return;
    }
    if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
      const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
      const totp = factors?.totp?.[0];
      if (factorsError || !totp) {
        // Fail closed: an admin session must never fall back to password-only.
        await supabase.auth.signOut();
        setError('Two-factor authentication is required for console access. Contact a super admin.');
        setLoading(false);
        return;
      }
      setMfa({ factorId: totp.id });
      setLoading(false);
      return;
    }
    // No verified factor yet: let the admin enroll instead of locking them out.
    if (requireMfa && aal?.currentLevel !== 'aal2') {
      await beginEnrollment();
      return;
    }
    await finish();
  };

  const pendingFactorId = mfa?.factorId ?? enroll?.factorId;

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingFactorId) return;
    setLoading(true);
    setError(null);
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({
      factorId: pendingFactorId,
      code,
    });
    if (err) {
      setError(err.message);
      setLoading(false);
      return;
    }
    await finish();
  };

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8">
        <Logo size={40} className="mb-8 lg:hidden" />
        <h2 className="text-2xl font-extrabold tracking-tight">{pendingFactorId ? 'Two-step verification' : 'Welcome back'}</h2>
        <p className="mt-1 text-sm text-muted">
          {enroll
            ? 'Scan the QR code with an authenticator app, then enter the 6-digit code.'
            : pendingFactorId
              ? 'Enter the 6-digit code from your authenticator app.'
              : 'Sign in to the operations console.'}
        </p>
      </div>
      {pendingFactorId ? (
        <form onSubmit={verify} className="flex flex-col gap-4">
          {enroll ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-surface p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={enroll.qr} alt="Authenticator QR code" className="size-44" />
              <p className="text-center text-xs text-subtle">
                Cannot scan? Enter this key:
                <br />
                <span className="font-mono text-text">{enroll.secret}</span>
              </p>
            </div>
          ) : null}
          <Input label="Authenticator code" inputMode="numeric" autoFocus maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className="h-11 text-center font-mono text-lg tracking-[0.5em]" />
          <Button type="submit" loading={loading} className="h-11">Verify</Button>
        </form>
      ) : (
        <form onSubmit={signIn} className="flex flex-col gap-4">
          <Input label="Email" type="email" autoComplete="email" placeholder="admin@bocardo.in" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-11" />
          <Input label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="h-11" />
          <Button type="submit" loading={loading} className="mt-2 h-11">Sign in</Button>
        </form>
      )}
      {error ? <div className="mt-4"><ErrorNote error={new Error(error)} /></div> : null}
      <p className="mt-8 flex items-center gap-1.5 text-xs text-subtle">
        <ShieldCheck className="size-3.5" aria-hidden />
        Admin access is audited. MFA is required in production.
      </p>
    </div>
  );
}
