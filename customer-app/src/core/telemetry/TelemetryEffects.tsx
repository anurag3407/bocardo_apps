import { useSegments } from 'expo-router';
import { useEffect } from 'react';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { consentRecord } from '@/core/api/generated/consent/consent';
import { useSession } from '@/core/auth/session-store';
import { env } from '@/core/config/env';
import { POLICY_VERSION, useConsent } from './consent-store';
import { identifyUser, resetUser, trackScreen } from './telemetry';
import { screenName } from './usage';

// Serialize rapid preference changes so a delayed "Allow" cannot overwrite a newer refusal.
let syncTail = Promise.resolve();

export function TelemetryEffects() {
  const screen = screenName(useSegments());
  const userId = useSession((s) => s.session?.user.id ?? null);
  const pendingSync = useConsent((s) => s.pendingSync);
  const decision = useConsent((s) => s.decision);
  const analytics = useConsent((s) => s.analytics);

  useEffect(() => {
    if (userId) identifyUser(userId);
    else resetUser();
  }, [userId]);

  useEffect(() => {
    trackScreen(screen);
  }, [screen, analytics, userId]);

  useEffect(() => {
    if (!pendingSync || !decision) return;
    syncTail = syncTail.then(async () => {
      const s = useConsent.getState();
      if (s.decision !== decision || s.owner !== userId || !s.pendingSync ||
          s.analytics === null || s.version !== POLICY_VERSION) return;
      if ((useSession.getState().session?.user.id ?? null) !== userId) return;
      const result = await consentRecord({
        app: env.app,
        analytics: s.analytics,
        policyVersion: POLICY_VERSION,
        anonymousId: s.anonymousId,
        source: s.source,
        platform: Platform.OS,
        appVersion: Constants.expoConfig?.version,
      });
      // An anonymous response to a signed-in request isn't proof of profile sync.
      if (!userId || (result.answeredVersion === POLICY_VERSION && result.analytics === s.analytics)) {
        useConsent.getState().markSynced(decision);
      }
    }).catch(() => undefined); // Local refusal applies immediately; retry on next mount/sign-in.
  }, [pendingSync, decision, userId]);

  return null;
}
