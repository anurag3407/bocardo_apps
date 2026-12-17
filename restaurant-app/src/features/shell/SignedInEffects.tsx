import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { refreshClaims } from '@/core/auth/auth-actions';
import { useSession } from '@/core/auth/session-store';
import { enablePush, onNotificationTap, refreshPushRegistration, type PushData } from '@/core/notifications/push';

/** Side effects that only make sense with a session: push registration + deep links from taps. */
export function SignedInEffects() {
  const qc = useQueryClient();
  const token = useSession((s) => s.session?.access_token);

  useEffect(() => {
    if (token) void refreshPushRegistration();
  }, [token]);

  // Foreground retry: recovers push when the first registration after login failed.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshPushRegistration();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const handle = (data: PushData) => {
      if (data.type === 'account_status') void refreshClaims();
      void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('/partner/') });
    };
    let closed = false;
    let off: (() => void) | undefined;
    // new-order pushes refresh the board immediately (realtime may lag on weak networks)
    enablePush(handle)
      .then((unsubscribe) => {
        if (closed) unsubscribe();
        else off = unsubscribe;
      })
      .catch(() => undefined); // push is best-effort; realtime + polling still work
    const offTap = onNotificationTap((data) => {
      handle(data);
      if (data.orderId) router.push(`/order/${data.orderId}`);
    });
    return () => {
      closed = true;
      off?.();
      offTap();
    };
  }, [qc]);

  return null;
}
