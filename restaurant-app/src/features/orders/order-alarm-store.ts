import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { PartnerOrder } from '@/core/api/generated/model';
import { jsonStorage } from '@/core/storage/kv';

const MAX_DISMISSED_IDS = 300;

interface PartnerAlarmState {
  dismissedIds: string[];
  realtimeConnected: boolean;
  dismiss: (ids: string | string[]) => void;
  setRealtimeConnected: (connected: boolean) => void;
}

export const usePartnerAlarmStore = create<PartnerAlarmState>()(
  persist(
    (set) => ({
      dismissedIds: [],
      realtimeConnected: false,
      dismiss: (ids) => {
        const list = Array.isArray(ids) ? ids : [ids];
        if (!list.length) return;
        set((state) => {
          const next = [...state.dismissedIds.filter((id) => !list.includes(id)), ...list];
          return { dismissedIds: next.slice(-MAX_DISMISSED_IDS) };
        });
      },
      setRealtimeConnected: (realtimeConnected) => set({ realtimeConnected }),
    }),
    {
      name: 'bocardo-partner-dismissed-alarms',
      storage: createJSONStorage(() => jsonStorage),
      partialize: (state) => ({ dismissedIds: state.dismissedIds }),
    },
  ),
);

export function isOrderAlarming(
  order: Pick<PartnerOrder, 'id' | 'status'>,
  dismissedIds: readonly string[],
): boolean {
  return (order.status === 'ACCEPTED' || order.status === 'PLACED') && !dismissedIds.includes(order.id);
}
