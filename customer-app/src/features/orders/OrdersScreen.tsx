import { router } from 'expo-router';
import { FlatList, StyleSheet, View } from 'react-native';
import { useOrdersList } from '@/core/api/generated/orders/orders';
import { formatDateTime, formatPaise } from '@/lib/format';
import type { OrderSummary } from '@/core/api/generated/model';
import { Art, Badge, Button, Card, EmptyState, ErrorState, Icon, Loading, Row, Screen, ScreenTitle, spacing, Text, useTheme } from '@/ui';
import { ACTIVE_STATUSES } from './status-copy';
import { useReorder } from './use-reorder';

export function OrdersScreen() {
  // the 50 most recent orders; older history is available from support
  const orders = useOrdersList({ limit: 50 }, { query: {
    refetchOnMount: 'always',
    refetchInterval: (query) => query.state.data?.items.some((o) => ACTIVE_STATUSES.includes(o.status)) ? 45_000 : false,
  } });
  const { reorderingId, reorderById } = useReorder();

  if (orders.isLoading) return <Loading />;
  if (orders.error) return <ErrorState error={orders.error} onRetry={() => orders.refetch()} />;
  const items = orders.data?.items ?? [];

  return (
    <Screen padded={false} tone="surface">
      <FlatList
        data={items}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, flexGrow: 1 }}
        ListHeaderComponent={<ScreenTitle title="Your orders" subtitle="Track a delivery or order again" right={<Art name="scooter" size={60} motion="pop" />} />}
        ListHeaderComponentStyle={{ marginBottom: spacing.sm }}
        ListEmptyComponent={<EmptyState icon="receipt-outline" title="No orders yet" message="Your past orders will show up here." action={{ label: 'Order now', onPress: () => router.navigate('/') }} />}
        refreshing={orders.isRefetching}
        onRefresh={() => orders.refetch()}
        renderItem={({ item: o }) => (
          <OrderRow
            order={o}
            reordering={reorderingId === o.id}
            reorderDisabled={reorderingId !== null && reorderingId !== o.id}
            onReorder={() => void reorderById(o.id)}
          />
        )}
      />
    </Screen>
  );
}

function OrderRow({
  order: o,
  reordering,
  reorderDisabled,
  onReorder,
}: {
  order: OrderSummary;
  reordering: boolean;
  reorderDisabled: boolean;
  onReorder: () => void;
}) {
  const t = useTheme();
  const live = ACTIVE_STATUSES.includes(o.status);
  const tone = live ? 'brand' : o.status === 'DELIVERED' ? 'success' : 'danger';
  return (
    <Card onPress={() => router.push(`/order/${o.id}`)} style={[{ gap: spacing.md }, live && { borderWidth: 1.5, borderColor: t.brand }]}>
      <Row gap={spacing.md}>
        <Art name={live ? 'bag' : o.status === 'DELIVERED' ? 'done' : 'cloche'} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" numberOfLines={1}>{o.restaurant.name}</Text>
          <Text variant="caption" muted>{formatDateTime(o.createdAt)} · #{o.shortCode}</Text>
        </View>
      </Row>
      <Row style={{ flexWrap: 'wrap' }}>
        <Badge label={o.status.replace(/_/g, ' ').toLowerCase()} tone={tone} icon={live ? 'radio-button-on' : o.status === 'DELIVERED' ? 'checkmark-circle' : 'close-circle'} />
      </Row>
      <View style={[styles.dashed, { borderColor: t.border }]} />
      <Text muted numberOfLines={2}>{o.itemsPreview}</Text>
      <Row justify="space-between" gap={spacing.md} style={{ flexWrap: 'wrap' }}>
        <Text variant="subheading">{formatPaise(o.totalPaise)}</Text>
        {live ? (
          <Row gap={4}>
            <Text variant="label" color={t.brandText}>Track order</Text>
            <Icon name="chevron-forward" size={16} color={t.brandText} />
          </Row>
        ) : (
          <Row gap={spacing.sm}>
            <Row gap={2}>
              <Text variant="caption" color={t.textMuted}>Details</Text>
              <Icon name="chevron-forward" size={14} color={t.textMuted} />
            </Row>
            <Button
              title="Reorder"
              icon="refresh"
              kind="secondary"
              size="sm"
              loading={reordering}
              disabled={reorderDisabled}
              onPress={(e) => {
                e.stopPropagation?.();
                onReorder();
              }}
            />
          </Row>
        )}
      </Row>
    </Card>
  );
}

const styles = StyleSheet.create({
  dashed: { borderTopWidth: 1, borderStyle: 'dashed' },
});
