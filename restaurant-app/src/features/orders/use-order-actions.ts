import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { Alert } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import {
  getPartnerListOrdersQueryKey,
  partnerAccept,
  partnerCancel,
  partnerExtendPrep,
  partnerReady,
  partnerReject,
} from '@/core/api/generated/partner/partner';
import type { RejectOrderDtoReason } from '@/core/api/generated/model';
import { track } from '@/core/telemetry';

type Action =
  | { kind: 'accept'; prepMinutes: number }
  | { kind: 'reject'; reason: RejectOrderDtoReason }
  | { kind: 'ready' }
  | { kind: 'extend'; extraMinutes: number }
  | { kind: 'cancel'; reason: string };

const ACTION_EVENT: Record<Action['kind'], string> = {
  accept: 'partner_order_accepted',
  reject: 'partner_order_rejected',
  ready: 'partner_order_marked_ready',
  extend: 'partner_prep_extended',
  cancel: 'partner_order_cancelled',
};

/** Every order action, with an idempotency key so a double-tap never double-acts. */
export function useOrderActions(restaurantId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, action }: { orderId: string; action: Action }) => {
      const opts = { headers: { 'Idempotency-Key': Crypto.randomUUID() } };
      switch (action.kind) {
        case 'accept':
          return partnerAccept(restaurantId, orderId, { prepMinutes: action.prepMinutes }, opts);
        case 'reject':
          return partnerReject(restaurantId, orderId, { reason: action.reason }, opts);
        case 'ready':
          return partnerReady(restaurantId, orderId, opts);
        case 'extend':
          return partnerExtendPrep(restaurantId, orderId, { extraMinutes: action.extraMinutes }, opts);
        case 'cancel':
          return partnerCancel(restaurantId, orderId, { reason: action.reason }, opts);
      }
    },
    onSuccess: (_res, { orderId, action }) => {
      const { kind, ...details } = action;
      track(ACTION_EVENT[kind], {
        restaurant_id: restaurantId,
        order_id: orderId,
        ...details,
      });
    },
    onError: (e, { action }) => {
      track('partner_order_action_failed', { restaurant_id: restaurantId, action: action.kind });
      Alert.alert('Action failed', errorMessage(e));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: getPartnerListOrdersQueryKey(restaurantId) }),
  });
}
