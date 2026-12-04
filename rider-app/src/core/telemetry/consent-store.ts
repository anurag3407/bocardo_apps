import * as Crypto from 'expo-crypto';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Product-analytics consent (DPDP Act 2023: free, specific, informed, withdrawable).
 *  - Essential (always on): the app itself, plus anonymous crash reports needed to keep it working.
 *  - Analytics (opt-in): PostHog usage events and the account id on crash reports.
 *
 * Bump POLICY_VERSION when the privacy notice changes materially: everyone is asked again.
 * Keep it in step with the API's CONSENT_POLICY_VERSION.
 */
export const POLICY_VERSION = '2026-12-04';

interface ConsentState {
  /** null until the person answers. */
  analytics: boolean | null;
  version: string | null;
  decidedAt: string | null;
  /** Per-install id, so an answer given before sign-in is still in the consent log. */
  anonymousId: string;
  /** The last answer not yet written to the API's consent log (offline / signed out). */
  pendingSync: boolean;
  decide: (analytics: boolean) => void;
  markSynced: () => void;
}

const syncStorage = {
  getItem: (name: string) => Storage.getItemSync(name),
  setItem: (name: string, value: string) => Storage.setItemSync(name, value),
  removeItem: (name: string) => void Storage.removeItemSync(name),
};

export const useConsent = create<ConsentState>()(
  persist(
    (set) => ({
      analytics: null,
      version: null,
      decidedAt: null,
      anonymousId: Crypto.randomUUID(),
      pendingSync: false,
      decide: (analytics) =>
        set({ analytics, version: POLICY_VERSION, decidedAt: new Date().toISOString(), pendingSync: true }),
      markSynced: () => set({ pendingSync: false }),
    }),
    {
      name: 'bocardo-consent',
      storage: createJSONStorage(() => syncStorage),
      partialize: ({ analytics, version, decidedAt, anonymousId, pendingSync }) => ({
        analytics,
        version,
        decidedAt,
        anonymousId,
        pendingSync,
      }),
    },
  ),
);

/** True when the person has not answered for the current policy version. */
export const needsConsentPrompt = (s: Pick<ConsentState, 'analytics' | 'version'>) =>
  s.analytics === null || s.version !== POLICY_VERSION;

export const analyticsAllowed = () => {
  const s = useConsent.getState();
  return s.analytics === true && s.version === POLICY_VERSION;
};
