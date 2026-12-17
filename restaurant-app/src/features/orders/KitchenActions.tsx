import { Alert, View } from 'react-native';
import type { PartnerOrder, PartnerRestaurant } from '@/core/api/generated/model';
import { formatTime } from '@/lib/format';
import { Button, Icon, Row, spacing, Text, useTheme } from '@/ui';
import { kitchenOptions } from './order-policy';
import { useOrderActions } from './use-order-actions';

export function KitchenActions({ restaurant, order, detail, disabled }: {
  restaurant: PartnerRestaurant;
  order: PartnerOrder;
  detail?: boolean;
  disabled?: boolean;
}) {
  const t = useTheme();
  const { act, pending, working } = useOrderActions(restaurant.id, order);
  const { accepting, preparing, ready, prepMinutes, extension, canCancel } =
    kitchenOptions(order, restaurant.memberRole, restaurant.avgPrepMinutes);
  if (!accepting && !preparing && !ready) return null;
  const locked = pending || disabled;
  const decline = () => Alert.alert('Decline #' + order.shortCode + '?', 'Choose why you cannot take this order.', [
    { text: 'Item sold out', onPress: () => act({ kind: 'reject', reason: 'ITEMS_UNAVAILABLE' }) },
    { text: 'Kitchen too busy', onPress: () => act({ kind: 'reject', reason: 'TOO_BUSY' }) },
    { text: 'Go back', style: 'cancel' },
  ]);
  const cancel = () => Alert.alert('Cancel #' + order.shortCode + '?', 'Only cancel if your kitchen cannot fulfil this order. The customer will be notified.', [
    { text: 'Item sold out', onPress: () => act({ kind: 'cancel', reason: 'An item ran out' }) },
    { text: 'Kitchen issue', onPress: () => act({ kind: 'cancel', reason: 'Kitchen issue' }) },
    { text: 'Keep order', style: 'cancel' },
  ]);

  return (
    <View style={{ gap: spacing.sm }}>
      {accepting ? (
        <>
          <Text variant="label" color={t.warningText}>
            {order.acceptBy ? 'Respond by ' + formatTime(order.acceptBy) : 'Waiting for your decision'}
          </Text>
          <Button title={'Accept · ' + prepMinutes + ' min prep'} icon="checkmark-circle" loading={working === 'accept'} disabled={locked}
            onPress={() => act({ kind: 'accept', prepMinutes })} />
          <Button title="Decline order" kind="outline" disabled={locked} loading={working === 'reject'} onPress={decline} />
        </>
      ) : null}
      {preparing ? (
        <>
          <Row gap={spacing.sm}>
            <Icon name="time-outline" size={16} color={t.warningText} />
            <Text variant="label" style={{ flex: 1 }}>
              {order.prepMinutes ? order.prepMinutes + ' min prep' : 'Preparing order'}
              {order.acceptedAt && order.prepMinutes ? ' · Ready by ' + formatTime(new Date(Date.parse(order.acceptedAt) + order.prepMinutes * 60_000).toISOString()) : ''}
            </Text>
          </Row>
          <Row style={{ flexWrap: 'wrap' }}>
            {extension > 0 ? (
              <Button title={'+' + extension + ' min'} accessibilityLabel={'Extend prep by ' + extension + ' minutes'}
                kind="secondary" disabled={locked} loading={working === 'extend'} style={{ flexGrow: 1, flexBasis: 94 }}
                onPress={() => act({ kind: 'extend', extraMinutes: extension })} />
            ) : null}
            <Button title="Mark ready" icon="bag-check" disabled={locked} loading={working === 'ready'}
              style={{ flexGrow: 2, flexBasis: 148 }} onPress={() => act({ kind: 'ready' })} />
          </Row>
        </>
      ) : null}
      {ready ? (
        <Row gap={spacing.sm}>
          <Icon name="checkmark-circle" size={18} color={t.successText} />
          <Text variant="label" style={{ flex: 1 }} color={t.successText}>
            {order.dispatchStatus === 'AT_RESTAURANT' ? 'Match the order number before handing over the bag.' : 'Packed. Keep the order ready for pickup.'}
          </Text>
        </Row>
      ) : null}
      {detail && canCancel ? (
        <Button title="Cancel order" icon="close-circle-outline" kind="ghost" disabled={locked} loading={working === 'cancel'} onPress={cancel} />
      ) : null}
    </View>
  );
}
