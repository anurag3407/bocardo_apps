'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { isAdmin, type AdminClaims } from './claims';
import { supabase } from './supabase-browser';

export const AdminIdentity = createContext<AdminClaims | null>(null);

/** One subscription for the entire console. Never call auth methods while its event lock is held. */
export function useVerifiedAdmin() {
  const [claims, setClaims] = useState<AdminClaims | null | undefined>(undefined);
  useEffect(() => {
    let sequence = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const turn = ++sequence;
      clearTimeout(timer);
      if (event === 'SIGNED_OUT' || !session) {
        setClaims(null);
        return;
      }
      // Do not render the previous operator's figures while verifying a different session.
      setClaims((previous) => previous?.sub === session.user.id ? previous : undefined);
      timer = setTimeout(async () => {
        try {
          const { data } = await supabase.auth.getClaims();
          const next = data?.claims as AdminClaims | undefined;
          if (turn === sequence) setClaims(next?.sub === session.user.id && isAdmin(next) ? next : null);
        } catch {
          if (turn === sequence) setClaims(null);
        }
      }, 0);
    });
    return () => {
      sequence++;
      clearTimeout(timer);
      data.subscription.unsubscribe();
    };
  }, []);
  return claims;
}

export function useAdmin() {
  const claims = useContext(AdminIdentity);
  return { claims, role: claims?.admin_role ?? null };
}
