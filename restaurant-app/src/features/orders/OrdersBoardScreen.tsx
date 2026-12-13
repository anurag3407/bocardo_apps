import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { partnerHeartbeat, partnerSetOpen, usePartnerListOrders } from '@/core/api/generated/partner/partner';
import { OnboardingStatusView } from '@/features/onboarding/OnboardingStatusView';
import { useCurrentRestaurant } from '@/features/outlet/selected-restaurant';
import { EmptyState, ErrorState, Icon, Loading, radius, Row, Screen, spacing, Text, Toggle, toneColors, useTheme } from '@/ui';
import { OrderCard } from './OrderCard';
import { usePartnerAlarmStore } from './order-alarm-store';
import { track } from '@/core/telemetry';

const SECTIONS = [
  { key: 'ACCEPTED', title: 'Preparing', short: 'Preparing', tone: 'warning' },
  { key: 'READY', title: 'Ready for pickup', short: 'Ready', tone: 'success' },
  { key: 'PICKED_UP', title: 'Out for delivery', short: 'Out', tone: 'brand' },
] as const;

/** The tablet screen: live board synced with auto-accepted orders and global alarm overlay. */
export function OrdersBoardScreen() {
  useKeepAwake();
  const t = useTheme();
  const { current, isLoading: loadingOutlet, error: outletError, refetch: refetchOutlet } = useCurrentRestaurant();
  const rid = current?.id ?? '';
  const live = usePartnerAlarmStore((s) => s.realtimeConnected);
  const orders = usePartnerListOrders(
    rid,
    { scope: 'active', limit: 50 },
    { query: { enabled: !!rid, refetchInterval: live ? 30_000 : 10_000 } },
  );

  // liveness signal so ops can spot outlets whose device went offline
  useEffect(() => {
    if (!rid) return;
    const beat = () => void partnerHeartbeat(rid).catch(() => undefined);
    beat();
    const timer = setInterval(beat, 60_000);
    return () => clearInterval(timer);
  }, [rid]);

  const items = orders.data?.items ?? [];

  if (loadingOutlet) return <Loading />;
  // A failed outlet fetch is not "no outlet" — the tablet must be able to retry.
  if (outletError) return <ErrorState error={outletError} onRetry={() => void refetchOutlet()} />;
  if (!current) return <EmptyState icon="storefront-outline" title="No outlet found" />;
  if (current.status !== 'active') {
    return (
      <OnboardingStatusView
        restaurant={current}
        onRefresh={() => void refetchOutlet()}
        refreshing={loadingOutlet}
        onEditAndResubmit={() => router.push('/onboarding')}
      />
    );
  }

  const toggleOpen = async (isOpen: boolean) => {
    await partnerSetOpen(rid, { isOpen });
    track(isOpen ? 'outlet_opened' : 'outlet_closed', { restaurant_id: rid });
    await refetchOutlet();
  };

  const legacyPlaced = items.filter((o) => o.status === 'PLACED');
  const sections = [
    ...(legacyPlaced.length
      ? [{ key: 'PLACED' as const, title: 'Incoming', short: 'New', tone: 'danger' as const, data: legacyPlaced }]
      : []),
    ...SECTIONS.map((s) => ({ ...s, data: items.filter((o) => o.status === s.key) })).filter((s) => s.data.length),
  ];

  return (
    <Screen padded={false} tone="surface">
      <View style={[styles.header, { backgroundColor: t.background }]}>
        <Row justify="space-between" gap={spacing.md}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="overline" muted>Live orders</Text>
            <Text variant="title" numberOfLines={1}>{current.name}</Text>
          </View>
          <View style={[styles.status, { backgroundColor: current.isOpen ? t.successSoft : t.surface }]}>
            <View style={[styles.dot, { backgroundColor: current.isOpen ? t.success : t.textSubtle }]} />
            <Text variant="label" color={current.isOpen ? t.successText : t.textMuted}>{current.isOpen ? 'Online' : 'Offline'}</Text>
            <Toggle value={current.isOpen} onValueChange={toggleOpen} tone="success" accessibilityLabel="Outlet open for orders" />
          </View>
        </Row>
        {current.busyUntil ? (
          <Row gap={spacing.sm} style={[styles.banner, { backgroundColor: t.warningSoft }]}>
            <Icon name="pause-circle" size={18} color={t.warningText} />
            <Text variant="label" style={{ flex: 1 }}>Busy mode until {new Date(current.busyUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</Text>
          </Row>
        ) : null}
        <Row gap={spacing.sm}>
          {SECTIONS.map((s) => {
            const n = items.filter((o) => o.status === s.key).length;
            const c = toneColors(t, n ? s.tone : 'neutral');
            return (
              <View key={s.key} style={[styles.count, { backgroundColor: c.bg }]}>
                <Text variant="title" color={n ? c.fg : t.textSubtle} style={{ fontSize: 22 }}>{n}</Text>
                <Text variant="caption" color={n ? c.fg : t.textMuted} style={{ fontWeight: '700' }}>{s.short}</Text>
              </View>
            );
          })}
        </Row>
      </View>
      {orders.error ? (
        <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(o) => o.id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, flexGrow: 1 }}
          refreshing={orders.isRefetching}
          onRefresh={() => orders.refetch()}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => (
            <Row gap={spacing.sm} style={{ marginTop: spacing.md }}>
              <View style={[styles.dot, { backgroundColor: toneColors(t, section.tone).fg }]} />
              <Text variant="overline" muted>{section.title} · {section.data.length}</Text>
            </Row>
          )}
          renderItem={({ item }) => <OrderCard order={item} restaurantId={rid} />}
          ListEmptyComponent={
            orders.isLoading ? (
              <Loading />
            ) : (
              <EmptyState
                icon={current.isOpen ? 'notifications-outline' : 'moon-outline'}
                title={current.isOpen ? 'No active orders' : "You're offline"}
                message={current.isOpen ? 'New orders are auto-accepted and ring continuously until dismissed.' : 'Switch online to start receiving orders.'}
              />
            )
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { padding: spacing.lg, gap: spacing.md },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.pill, paddingLeft: spacing.md, paddingRight: spacing.xs, paddingVertical: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  banner: { borderRadius: radius.md, padding: spacing.md },
  count: { flex: 1, borderRadius: radius.md, paddingVertical: spacing.sm, alignItems: 'center' },
});
