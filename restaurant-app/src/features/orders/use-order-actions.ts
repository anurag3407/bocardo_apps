import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import type { PartnerOrder } from '@/core/api/generated/model';
import {
  getPartnerListOrdersQueryKey,
  getPartnerOrderQueryKey,
  partnerAccept,
  partnerCancel,
  partnerExtendPrep,
  partnerReady,
  partnerReject,
} from '@/core/api/generated/partner/partner';
import { useSession } from '@/core/auth/session-store';
import { track } from '@/core/telemetry';
import { usePartnerAlarmStore } from './order-alarm-store';
import { intentKey, type KitchenAction } from './order-policy';
import { boardKey } from './use-active-orders';

const EVENTS: Record<KitchenAction['kind'], string> = {
  accept: 'partner_order_accepted',
  reject: 'partner_order_rejected',
  ready: 'partner_order_marked_ready',
  extend: 'partner_prep_extended',
  cancel: 'partner_order_cancelled',
};

/** The alarm, detail screen and order board all operate on the same ticket. */
export function useOrderActions(rid: string, order: PartnerOrder) {
  const qc = useQueryClient();
  const user = useSession((s) => s.session?.user.id);
  const isCurrent = () => !!user && useSession.getState().session?.user.id === user;
  const id = order.id;
  const mutationKey = ['kitchen', user, rid, id];
  const pending = useIsMutating({ mutationKey }) > 0;
  const list = getPartnerListOrdersQueryKey(rid);
  const detail = getPartnerOrderQueryKey(rid, id);
  const mutation = useMutation({
    mutationKey,
    mutationFn: (action: KitchenAction) => {
      const opts = { headers: { 'Idempotency-Key': intentKey(order, action) } };
      switch (action.kind) {
        case 'accept': return partnerAccept(rid, id, { prepMinutes: action.prepMinutes }, opts);
        case 'reject': return partnerReject(rid, id, { reason: action.reason }, opts);
        case 'ready': return partnerReady(rid, id, opts);
        case 'extend': return partnerExtendPrep(rid, id, { extraMinutes: action.extraMinutes }, opts);
        case 'cancel': return partnerCancel(rid, id, { reason: action.reason }, opts);
      }
    },
    onSuccess: async (updated, action) => {
      if (!isCurrent()) return;
      await Promise.all([qc.cancelQueries({ queryKey: boardKey(rid) }), qc.cancelQueries({ queryKey: detail })]);
      if (!isCurrent()) return;
      usePartnerAlarmStore.getState().dismiss(id);
      qc.setQueryData(detail, updated);
      qc.setQueryData<PartnerOrder[]>(boardKey(rid), (current) =>
        current?.flatMap((row) => row.id !== id ? [row]
          : updated.status === 'CANCELLED' || updated.status === 'REJECTED' ? [] : [updated]));
      track(EVENTS[action.kind]);
    },
    onError: (e, action) => {
      if (!isCurrent()) return;
      track('partner_order_action_failed', { action: action.kind });
      Alert.alert('Could not update this order', errorMessage(e));
    },
    onSettled: async () => {
      if (!isCurrent()) return;
      await Promise.all([qc.invalidateQueries({ queryKey: list }), qc.invalidateQueries({ queryKey: detail })]);
    },
  });

  return {
    pending,
    working: mutation.isPending ? mutation.variables?.kind : null,
    act: (action: KitchenAction) => {
      // QueryClient reflects the first press synchronously, before React rerenders.
      if (!isCurrent() || qc.isMutating({ mutationKey })) return;
      mutation.mutate(action);
    },
  };
}
