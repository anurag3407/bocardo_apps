import { Stack, useLocalSearchParams } from 'expo-router';
import { startCall } from '@/core/calls/start-call';
import { usePartnerOrder } from '@/core/api/generated/partner/partner';
import { useCurrentRestaurant } from '@/features/outlet/selected-restaurant';
import { formatPaise, formatTime } from '@/lib/format';
import { Card, Divider, ErrorState, Icon, IconButton, ListItem, Loading, Row, Screen, spacing, Text, useTheme, VegMark } from '@/ui';
import { KitchenActions } from './KitchenActions';
import { kitchenOptions } from './order-policy';

export function OrderDetailScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const outlet = useCurrentRestaurant();
  const { current } = outlet;
  const rid = current?.id ?? '';
  const order = usePartnerOrder(rid, id, { query: { enabled: !!rid && !!id, refetchInterval: (query) => ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(query.state.data?.status ?? '') ? 15_000 : false } });
  if (outlet.isLoading || order.isLoading) return <Loading label="Opening order…" />;
  if (!current || !id) return <ErrorState error={outlet.error ?? new Error('Choose an outlet to see this order.')} onRetry={() => void outlet.refetch()} />;
  if (order.error || !order.data) return <ErrorState error={order.error} onRetry={() => order.refetch()} />;
  const o = order.data;
  const live = kitchenOptions(o, current.memberRole, current.avgPrepMinutes).canCall;

  return (
    <Screen scroll tone="surface" edges={['bottom']} contentStyle={{ gap: spacing.md }}>
      <Stack.Screen options={{ title: `Order #${o.shortCode}` }} />
      <Card style={{ backgroundColor: t.sky, gap: spacing.xs }}>
        <Text variant="overline" color={t.ink} style={{ opacity: 0.7 }}>Status</Text>
        <Text variant="title" color={t.ink} style={{ textTransform: 'capitalize' }}>{o.status.replace('_', ' ').toLowerCase()}</Text>
        <Text color={t.ink} style={{ opacity: 0.75 }}>
          {o.customerName} · placed {formatTime(o.placedAt)}{o.prepMinutes ? ` · prep ${o.prepMinutes} min` : ''}
        </Text>
      </Card>

      <Card style={{ gap: spacing.md }}>
        <Text variant="heading">Items</Text>
        {o.items.map((i, idx) => (
          <Row key={idx} justify="space-between" gap={spacing.md}>
            <Row gap={spacing.sm} style={{ flex: 1 }}>
              <VegMark veg={i.isVeg} />
              <Text style={{ flex: 1 }}>
                <Text variant="subheading" color={t.brandText}>{i.quantity} × </Text>
                {i.name}{i.variantName ? ` (${i.variantName})` : ''}
                {i.addons.length ? ' + ' + i.addons.map((addon) => addon.name).join(', ') : ''}
              </Text>
            </Row>
            <Text>{formatPaise(i.lineTotalPaise)}</Text>
          </Row>
        ))}
        <Divider />
        <Row justify="space-between">
          <Text variant="heading">Item total</Text>
          <Text variant="heading">{formatPaise(o.itemTotalPaise)}</Text>
        </Row>
      </Card>

      {o.customerNote ? (
        <Card style={{ backgroundColor: t.sunSoft }}>
          <Row gap={spacing.sm} style={{ alignItems: 'flex-start' }}>
            <Icon name="document-text" size={18} color={t.warningText} />
            <Text style={{ flex: 1 }}>{o.customerNote}</Text>
          </Row>
        </Card>
      ) : null}

      {current.status === 'active' ? <KitchenActions order={o} restaurant={current} detail /> : null}
      {live || o.rider ? <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
        {live ? <ListItem icon="call-outline" title={`Call ${o.customerName}`} subtitle="Masked number — your phone stays private" onPress={() => void startCall(id, 'customer')} /> : null}
        {o.rider ? (
          <>
            {live ? <Divider inset={48} /> : null}
            <ListItem
              icon="bicycle-outline"
              title={o.rider.name ?? 'Delivery partner'}
              subtitle={o.rider.vehicleNumber ?? undefined}
              right={live ? <IconButton name="call" label="Call rider" onPress={() => void startCall(id, 'rider')} size={36} background={t.successSoft} color={t.successText} /> : undefined}
            />
          </>
        ) : null}
      </Card> : null}

      {o.cancelReason ? (
        <Row gap={spacing.sm}>
          <Icon name="information-circle" size={16} color={t.dangerText} />
          <Text color={t.dangerText} style={{ flex: 1 }}>{o.cancelReason}</Text>
        </Row>
      ) : null}
    </Screen>
  );
}
