import { usePathname, useGlobalSearchParams } from 'expo-router';
import { useEffect, useRef } from 'react';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { consentRecord } from '@/core/api/generated/consent/consent';
import { useSession } from '@/core/auth/session-store';
import { env } from '@/core/config/env';
import { useConsent } from './consent-store';
import { identifyUser, resetUser, trackScreen } from './telemetry';

/**
 * Mounted once at the root: screen views, identify on sign-in / reset on sign-out, and writing
 * consent answers to the API's consent log (retried until it succeeds).
 */
export function TelemetryEffects() {
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const userId = useSession((s) => s.session?.user.id ?? null);
  const roles = useSession((s) => s.roles);
  const pendingSync = useConsent((s) => s.pendingSync);
  const analytics = useConsent((s) => s.analytics);
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || pathname === lastPath.current) return;
    lastPath.current = pathname;
    // route template ("/restaurant/[id]") groups screens; ids go in properties
    trackScreen(templateOf(pathname, params), { path: pathname });
  }, [pathname, params]);

  useEffect(() => {
    if (userId) identifyUser(userId, { roles: roles.join(',') });
    else resetUser();
  }, [userId, roles, analytics]);

  useEffect(() => {
    if (!pendingSync || analytics === null) return;
    const s = useConsent.getState();
    consentRecord({
      app: env.app,
      analytics,
      policyVersion: s.version ?? '',
      anonymousId: s.anonymousId,
      source: 'prompt',
      platform: Platform.OS,
      appVersion: Constants.expoConfig?.version,
    })
      .then(() => useConsent.getState().markSynced())
      .catch(() => undefined); // retried on the next launch / sign-in
  }, [pendingSync, analytics, userId]);

  return null;
}

/** "/restaurant/8f3…" + { id } → "/restaurant/[id]" */
function templateOf(pathname: string, params: Record<string, string | string[] | undefined>) {
  let out = pathname;
  for (const [key, value] of Object.entries(params)) {
    const v = Array.isArray(value) ? value.join('/') : value;
    if (v && v.length > 2) out = out.replace(`/${v}`, `/[${key}]`);
  }
  return out;
}
