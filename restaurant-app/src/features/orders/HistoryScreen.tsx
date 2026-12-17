import { useInfiniteQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { FlatList, View } from 'react-native';
import { getPartnerListOrdersQueryKey, partnerListOrders } from '@/core/api/generated/partner/partner';
import { useCurrentRestaurant } from '@/features/outlet/selected-restaurant';
import { formatDateTime, formatPaise } from '@/lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, IconBadge, Loading, Row, Screen, spacing, Text, useTheme } from '@/ui';

export function HistoryScreen() {
  const t = useTheme();
  const outlet = useCurrentRestaurant();
  const rid = outlet.current?.id ?? '';
  const history = useInfiniteQuery({
    queryKey: [...getPartnerListOrdersQueryKey(rid, { scope: 'history' }), 'pages'],
    queryFn: ({ pageParam, signal }) => partnerListOrders(rid, { scope: 'history', cursor: pageParam, limit: 30 }, { signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last, _, __, seen) => last.nextCursor && !seen.includes(last.nextCursor) ? last.nextCursor : undefined,
    enabled: !!rid,
  });
  if (outlet.isLoading || history.isLoading) return <Loading label="Loading orders…" />;
  if (!rid) return <ErrorState error={outlet.error ?? new Error('Choose an outlet to see past orders.')} onRetry={() => void outlet.refetch()} />;
  if (!history.data && history.error) return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  const records = history.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Screen padded={false} tone="surface" edges={['bottom']}>
      <FlatList
        data={records}
        refreshing={history.isRefetching}
        onRefresh={() => void history.refetch()}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
        ListFooterComponent={history.error || history.hasNextPage ? (
          <Button
            title={history.error ? 'Retry loading orders' : 'Show older orders'}
            kind="outline" loading={history.isFetchingNextPage} disabled={history.isFetching}
            onPress={() => {
              if (history.isRefetchError) void history.refetch();
              else void history.fetchNextPage();
            }}
          />
        ) : undefined}
        ListEmptyComponent={<EmptyState icon="time-outline" title="No past orders" message="Completed and cancelled orders show up here." />}
        renderItem={({ item: o }) => (
          <Card onPress={() => router.push(`/order/${o.id}`)}>
            <Row gap={spacing.md}>
              <IconBadge
                name={o.status === 'DELIVERED' ? 'checkmark-done' : 'close'}
                size={40}
                background={o.status === 'DELIVERED' ? t.successSoft : t.dangerSoft}
                color={o.status === 'DELIVERED' ? t.successText : t.dangerText}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="subheading">#{o.shortCode} · {o.customerName}</Text>
                <Text variant="caption" muted>{formatDateTime(o.createdAt)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text variant="subheading">{formatPaise(o.itemTotalPaise)}</Text>
                <Badge label={o.status.toLowerCase()} tone={o.status === 'DELIVERED' ? 'success' : 'danger'} />
              </View>
            </Row>
          </Card>
        )}
      />
    </Screen>
  );
}
