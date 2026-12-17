import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { usePartnerList } from '@/core/api/generated/partner/partner';
import { jsonStorage } from '@/core/storage/kv';

const useSelected = create<{ id: string | null; select: (id: string) => void }>()(
  persist((set) => ({ id: null, select: (id) => set({ id }) }), { name: 'bocardo-selected-outlet', storage: createJSONStorage(() => jsonStorage) }),
);

/** The outlet this device operates (multi-outlet owners can switch). */
export function useCurrentRestaurant() {
  const list = usePartnerList();
  const { id, select } = useSelected();
  const restaurants = list.data ?? [];
  const current = restaurants.find((r) => r.id === id) ?? restaurants[0] ?? null;
  return { ...list, restaurants, current, select };
}

/** Expire the pause banner even if the kitchen doesn't receive an order while paused. */
export function useBusyUntil(value?: string | null) {
  const [now, setNow] = useState(Date.now);
  const end = value ? Date.parse(value) : 0;
  useEffect(() => {
    if (!(end > now)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, end - Date.now()) + 1);
    return () => clearTimeout(timer);
  }, [end, now]);
  return end > now ? value : null;
}
