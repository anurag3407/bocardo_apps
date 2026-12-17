import * as Crypto from 'expo-crypto';
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** Keep this version aligned with the API. Old decisions default to no analytics. */
export const POLICY_VERSION = '2026-12-04';

interface ConsentState {
  analytics: boolean | null;
  version: string | null;
  decidedAt: string | null;
  anonymousId: string;
  /** Account scope, never a token. A different account must answer for itself. */
  owner: string | null;
  decision: string | null;
  source: 'prompt' | 'settings' | 'sign_in';
  pendingSync: boolean;
  bindOwner: (userId: string | null) => void;
  decide: (analytics: boolean) => void;
  markSynced: (decision: string) => void;
}

const syncStorage = {
  getItem: (name: string) => Storage.getItemSync(name),
  setItem: (name: string, value: string) => Storage.setItemSync(name, value),
  removeItem: (name: string) => void Storage.removeItemSync(name),
};

export const useConsent = create<ConsentState>()(
  persist(
    (set, get) => ({
      analytics: null,
      version: null,
      decidedAt: null,
      anonymousId: Crypto.randomUUID(),
      owner: null,
      decision: null,
      source: 'prompt',
      pendingSync: false,
      bindOwner: (owner) => {
        const s = get();
        if (s.owner === owner) return;
        if (s.owner) {
          // Sign-out and direct account switches rotate the per-install pseudonym too.
          set({ owner, analytics: null, version: null, decidedAt: null, decision: null,
            pendingSync: false, anonymousId: Crypto.randomUUID(), source: 'prompt' });
        } else if (s.analytics !== null && s.version === POLICY_VERSION) {
          // A choice made on the login screen was logged anonymously; bind it once after login.
          set({ owner, pendingSync: true, decision: Crypto.randomUUID(), source: 'sign_in' });
        } else {
          set({ owner });
        }
      },
      decide: (analytics) => set({
        analytics, version: POLICY_VERSION, decidedAt: new Date().toISOString(),
        decision: Crypto.randomUUID(), source: needsConsentPrompt(get()) ? 'prompt' : 'settings',
        pendingSync: true,
      }),
      markSynced: (decision) => {
        if (get().decision === decision) set({ pendingSync: false });
      },
    }),
    {
      name: 'bocardo-consent',
      storage: createJSONStorage(() => syncStorage),
      // Legacy choices were not bound to an account. Never attach them to a new profile.
      version: 1,
      migrate: () => ({
        analytics: null, version: null, decidedAt: null, anonymousId: Crypto.randomUUID(),
        owner: null, decision: null, source: 'prompt' as const, pendingSync: false,
      }),
      partialize: ({ analytics, version, decidedAt, anonymousId, owner, decision, source, pendingSync }) => ({
        analytics, version, decidedAt, anonymousId, owner, decision, source, pendingSync,
      }),
    },
  ),
);

export const needsConsentPrompt = (s: Pick<ConsentState, 'analytics' | 'version'>) =>
  typeof s.analytics !== 'boolean' || s.version !== POLICY_VERSION;

export const analyticsAllowed = () => {
  const s = useConsent.getState();
  return s.analytics === true && s.version === POLICY_VERSION;
};
