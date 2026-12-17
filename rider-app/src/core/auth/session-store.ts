import type { Session } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { readPersistedSession } from '../storage/kv';
import { isSessionExpiringSoon, rolesFromToken, type AppRole } from './auth-policy';
import { supabase } from './supabase';
import { queryClient } from '../query/query-client';
import { stopTracking } from '../location/background-tracking';

export { rolesFromToken, type AppRole };

interface SessionState {
  status: 'loading' | 'signedOut' | 'signedIn';
  session: Session | null;
  roles: AppRole[];
}

export const useSession = create<SessionState>(() => ({ status: 'loading', session: null, roles: [] }));

// The provider survives forced sign-out, refresh-token expiry and account switches.
useSession.subscribe((next, previous) => {
  const owner = previous.session?.user?.id;
  if (owner && owner !== next.session?.user?.id) {
    queryClient.clear();
    void stopTracking().catch(() => undefined);
  }
});

const BOOT_GRACE_MS = 2_500;
const RECOVERY_BACKOFF_MS = [10_000, 62_000, 120_000] as const;

let started = false;
let authEpoch = 0;
let recoveryAttempt = 0;
let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
let recoveryInFlight: Promise<void> | null = null;

function clearRecoveryTimer() {
  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }
}

function apply(session: Session | null) {
  authEpoch += 1;
  if (session) {
    clearRecoveryTimer();
    recoveryAttempt = 0;
  }
  useSession.setState({
    session,
    status: session ? 'signedIn' : 'signedOut',
    roles: rolesFromToken(session?.access_token),
  });
}

function scheduleRecovery() {
  if (recoveryTimer) return;
  const delay = RECOVERY_BACKOFF_MS[Math.min(recoveryAttempt, RECOVERY_BACKOFF_MS.length - 1)];
  recoveryAttempt += 1;
  recoveryTimer = setTimeout(() => {
    recoveryTimer = null;
    if (AppState.currentState === 'active') {
      void recoverSession();
    }
  }, delay);
}

async function recoverSession(): Promise<void> {
  if (recoveryInFlight) return recoveryInFlight;
  recoveryInFlight = (async () => {
    const startEpoch = authEpoch;
    try {
      const persisted = await readPersistedSession();
      if (authEpoch !== startEpoch) return;
      if (!persisted) {
        apply(null);
        return;
      }

      const { data } = await supabase.auth.refreshSession();
      if (authEpoch !== startEpoch) return;
      if (data.session) {
        apply(data.session);
        return;
      }

      const stillPersisted = await readPersistedSession();
      if (authEpoch !== startEpoch) return;
      if (!stillPersisted) {
        apply(null);
        return;
      }

      if (useSession.getState().status !== 'signedIn') {
        apply(stillPersisted);
      }
      scheduleRecovery();
    } catch {
      const stillPersisted = await readPersistedSession().catch(() => null);
      if (authEpoch !== startEpoch) return;
      if (stillPersisted) {
        if (useSession.getState().status !== 'signedIn') {
          apply(stillPersisted);
        }
        scheduleRecovery();
      }
    } finally {
      recoveryInFlight = null;
    }
  })();
  return recoveryInFlight;
}

async function reconcileNullSession(epoch: number) {
  const persisted = await readPersistedSession();
  if (authEpoch !== epoch) return;
  if (persisted) {
    if (useSession.getState().status !== 'signedIn' || !useSession.getState().session) {
      useSession.setState({
        session: persisted,
        status: 'signedIn',
        roles: rolesFromToken(persisted.access_token),
      });
    }
    scheduleRecovery();
    return;
  }
  apply(null);
}

export function startSessionSync() {
  if (started) return;
  started = true;

  supabase.auth.onAuthStateChange((event, session) => {
    const eventEpoch = ++authEpoch;
    if (event === 'SIGNED_OUT') {
      clearRecoveryTimer();
      recoveryAttempt = 0;
      apply(null);
      return;
    }
    if (session) {
      apply(session);
      return;
    }
    // INITIAL_SESSION can deliver null when a boot refresh fails transiently (offline / 5xx).
    // Keep the user signed in whenever a valid refresh token is still persisted locally.
    void reconcileNullSession(eventEpoch);
  });

  const bootEpoch = authEpoch;
  let settled = false;

  void readPersistedSession().then((persisted) => {
    if (!persisted || settled || authEpoch !== bootEpoch) return;
    // Never leave the user stuck on the splash screen if GoTrue's boot retry loop stalls offline.
    const timer = setTimeout(() => {
      if (!settled && authEpoch === bootEpoch) {
        useSession.setState({
          session: persisted,
          status: 'signedIn',
          roles: rolesFromToken(persisted.access_token),
        });
        scheduleRecovery();
      }
    }, BOOT_GRACE_MS);

    void supabase.auth.getSession().finally(() => clearTimeout(timer));
  });

  supabase.auth
    .getSession()
    .then(({ data }) => {
      settled = true;
      if (authEpoch !== bootEpoch) return;
      if (data.session) {
        apply(data.session);
      } else {
        void reconcileNullSession(bootEpoch);
      }
    })
    .catch(() => {
      settled = true;
      if (authEpoch === bootEpoch) {
        void reconcileNullSession(bootEpoch);
      }
    });

  AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    const { status, session } = useSession.getState();
    if (status === 'signedIn' && (!session || isSessionExpiringSoon(session))) {
      void supabase.auth
        .getSession()
        .then(({ data }) => {
          if (data.session) apply(data.session);
          else void recoverSession();
        })
        .catch(() => {
          void recoverSession();
        });
    }
  });
}

export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
