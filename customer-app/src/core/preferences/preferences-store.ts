import Storage from 'expo-sqlite/kv-store';
import { Appearance } from 'react-native';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type AppearancePref = 'system' | 'light' | 'dark';

interface State {
  /** Colour scheme the user picked; `system` follows the OS setting. */
  appearance: AppearancePref;
  /** Zomato-style Veg Mode: only kitchens that serve veg, and only their veg dishes. */
  vegMode: boolean;
  setAppearance: (appearance: AppearancePref) => void;
  setVegMode: (vegMode: boolean) => void;
}

// Synchronous storage so the saved theme is in place before the first frame: no light→dark flash.
const syncStorage = {
  getItem: (name: string) => Storage.getItemSync(name),
  setItem: (name: string, value: string) => Storage.setItemSync(name, value),
  removeItem: (name: string) => void Storage.removeItemSync(name),
};

/** On-device app preferences (not synced to the account). */
export const usePreferences = create<State>()(
  persist(
    (set) => ({
      appearance: 'system',
      vegMode: false,
      setAppearance: (appearance) => set({ appearance }),
      setVegMode: (vegMode) => set({ vegMode }),
    }),
    {
      name: 'bocardo-preferences',
      storage: createJSONStorage(() => syncStorage),
      partialize: ({ appearance, vegMode }) => ({ appearance, vegMode }),
    },
  ),
);

/** Native chrome (alerts, keyboards, pickers, tab bar, status bar) follows the in-app choice too. */
function applyNativeScheme(pref: AppearancePref) {
  Appearance.setColorScheme(pref === 'system' ? 'unspecified' : pref);
}

applyNativeScheme(usePreferences.getState().appearance);
usePreferences.subscribe((s, prev) => {
  if (s.appearance !== prev.appearance) applyNativeScheme(s.appearance);
});
