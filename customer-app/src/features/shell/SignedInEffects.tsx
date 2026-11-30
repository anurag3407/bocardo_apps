import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { enablePush, onNotificationTap, refreshPushRegistration } from '@/core/notifications/push';

/** Side effects that only make sense with a session: push registration + deep links from taps. */
export function SignedInEffects() {
  const qc = useQueryClient();

  useEffect(() => {
    // Foreground retry: recovers push when the first registration after login failed.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshPushRegistration();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let off: (() => void) | undefined;
    enablePush((data) => {
      if (data.orderId) void qc.invalidateQueries({ queryKey: [`/orders/${data.orderId}`] });
    })
      .then((unsubscribe) => (off = unsubscribe))
      .catch(() => undefined); // push is best-effort; realtime + polling still work
    return () => off?.();
  }, [qc]);

  useEffect(() => onNotificationTap((data) => data.orderId && router.push(`/order/${data.orderId}`)), []);

  return null;
}
