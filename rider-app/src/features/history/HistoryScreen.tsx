import { useInfiniteQuery } from '@tanstack/react-query';
import { FlatList, View } from 'react-native';
import { getRidersHistoryQueryKey, ridersHistory } from '@/core/api/generated/rider/rider';
import { formatDateTime, formatPaise } from '@/lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, IconBadge, Loading, Row, Screen, ScreenTitle, spacing, Text, useTheme } from '@/ui';

export function HistoryScreen() {
  const t = useTheme();
  const history = useInfiniteQuery({
    queryKey: [...getRidersHistoryQueryKey(), 'pages'],
    queryFn: ({ pageParam, signal }) => ridersHistory({ cursor: pageParam, limit: 20 }, { signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last, _, __, seen) => last.nextCursor && !seen.includes(last.nextCursor) ? last.nextCursor : undefined,
    staleTime: 60_000,
  });
  if (history.isLoading) return <Loading label="Loading trips…" />;
  if (!history.data && history.error) return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  const records = history.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Screen padded={false} tone="surface">
      <FlatList
        data={records}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
        refreshing={history.isRefetching}
        onRefresh={() => history.refetch()}
        ListHeaderComponent={<ScreenTitle title="Trips" subtitle="Your recent deliveries" />}
        ListHeaderComponentStyle={{ marginBottom: spacing.md }}
        ListFooterComponent={history.error || history.hasNextPage ? (
          <Button
            title={history.error ? 'Retry loading trips' : 'Show older trips'}
            kind="outline" loading={history.isFetchingNextPage} disabled={history.isFetching}
            onPress={() => {
              if (history.isRefetchError) void history.refetch();
              else void history.fetchNextPage();
            }}
          />
        ) : undefined}
        ListEmptyComponent={<EmptyState icon="bicycle-outline" title="No trips yet" message="Completed deliveries will show up here." />}
        renderItem={({ item: o }) => {
          const done = o.status === 'DELIVERED';
          return (
            <Card>
              <Row gap={spacing.md}>
                <IconBadge name={done ? 'checkmark-done' : 'close'} size={40} background={done ? t.successSoft : t.surface} color={done ? t.successText : t.textMuted} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="subheading" numberOfLines={1}>{o.restaurant.name}</Text>
                  <Text variant="caption" muted>{formatDateTime(o.createdAt)} · #{o.shortCode}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text variant="subheading" color={done ? t.successText : t.text}>{formatPaise(o.payoutPaise)}</Text>
                  <Badge label={o.status.toLowerCase().replace('_', ' ')} tone={done ? 'success' : 'neutral'} />
                </View>
              </Row>
            </Card>
          );
        }}
      />
    </Screen>
  );
}
