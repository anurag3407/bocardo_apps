import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '@/core/api/api-error';
import type { PartnerRestaurant } from '@/core/api/generated/model';
import { useActiveOrders } from './use-active-orders';
import { Alert, SectionList, StyleSheet, View } from 'react-native';
import { partnerHeartbeat, partnerSetOpen, getPartnerListQueryKey } from '@/core/api/generated/partner/partner';
import { OnboardingStatusView } from '@/features/onboarding/OnboardingStatusView';
import { useBusyUntil, useCurrentRestaurant } from '@/features/outlet/selected-restaurant';
import { Button, EmptyState, ErrorState, Icon, Loading, radius, Row, Screen, spacing, Text, Toggle, toneColors, useTheme } from '@/ui';
import { OrderCard } from './OrderCard';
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
  const rid = current?.status === 'active' ? current.id : '';
  const orders = useActiveOrders(rid);
  const busyUntil = useBusyUntil(current?.busyUntil);
  const qc = useQueryClient();
  const changing = useRef(false);
  const [pending, setPending] = useState(false);

  // liveness signal so ops can spot outlets whose device went offline
  useEffect(() => {
    if (!rid) return;
    const beat = () => void partnerHeartbeat(rid).catch(() => undefined);
    beat();
    const timer = setInterval(beat, 60_000);
    return () => clearInterval(timer);
  }, [rid]);

  const items = orders.data ?? [];

  if (loadingOutlet) return <Loading />;
  // A failed outlet fetch is not "no outlet" — the tablet must be able to retry.
  if (outletError && !current) return <ErrorState error={outletError} onRetry={() => void refetchOutlet()} />;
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
    if (changing.current) return;
    changing.current = true;
    setPending(true);
    try {
      const updated = await partnerSetOpen(rid, { isOpen });
      const queryKey = getPartnerListQueryKey();
      await qc.cancelQueries({ queryKey });
      qc.setQueryData<PartnerRestaurant[]>(queryKey, (rows) =>
        rows?.map((outlet) => outlet.id === rid ? updated : outlet));
      track(isOpen ? 'outlet_opened' : 'outlet_closed');
    } catch (error) {
      Alert.alert('Could not change opening status', errorMessage(error));
      void refetchOutlet();
    } finally {
      changing.current = false;
      setPending(false);
    }
  };

  const incoming = items.filter((o) => o.status === 'PLACED');
  const sections = [
    ...(incoming.length
      ? [{ key: 'PLACED' as const, title: 'Incoming', short: 'New', tone: 'danger' as const, data: incoming }]
      : []),
    ...SECTIONS.map((s) => ({ ...s, data: items.filter((o) => o.status === s.key) })).filter((s) => s.data.length),
  ];

  return (
    <Screen padded={false} tone="surface" edges={['top', 'left', 'right']}>
      <View style={[styles.header, { backgroundColor: t.background }]}>
        <Row justify="space-between" gap={spacing.md}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="overline" color={t.brandText}>Order board</Text>
            <Text variant="title" numberOfLines={1}>{current.name}</Text>
          </View>
          <View style={[styles.status, { backgroundColor: current.isOpen ? t.successSoft : t.surface }]}>
            <View style={[styles.dot, { backgroundColor: current.isOpen ? t.success : t.textSubtle }]} />
            <Text variant="label" color={current.isOpen ? t.successText : t.textMuted}>{current.isOpen ? 'Online' : 'Offline'}</Text>
            <Toggle disabled={pending || !!outletError} value={current.isOpen} onValueChange={toggleOpen} tone="success" accessibilityLabel="Outlet open for orders" />
          </View>
        </Row>
        {busyUntil ? (
          <Row gap={spacing.sm} style={[styles.banner, { backgroundColor: t.warningSoft }]}>
            <Icon name="pause-circle" size={18} color={t.warningText} />
            <Text variant="label" style={{ flex: 1 }}>Busy mode until {new Date(busyUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</Text>
          </Row>
        ) : null}
        <Row gap={spacing.sm} style={{ flexWrap: 'wrap' }}>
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
      {(orders.error && orders.data) || outletError ? (
        <Row style={[styles.banner, { backgroundColor: t.warningSoft }]}>
          <Text variant="caption" style={{ flex: 1 }} color={t.warningText}>
            {orders.error ? 'Showing the last update. Refresh before changing orders.' : 'Opening status may be out of date.'}
          </Text>
          <Button kind="outline" title="Retry" onPress={() => { void orders.refetch(); void refetchOutlet(); }} />
        </Row>
      ) : null}
      {orders.error && !orders.data ? (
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
          renderItem={({ item }) => <OrderCard order={item} restaurant={current} disabled={!!orders.error} />}
          ListEmptyComponent={
            orders.isLoading ? (
              <Loading label="Checking for orders…" />
            ) : (
              <EmptyState
                icon={current.isOpen ? 'notifications-outline' : 'moon-outline'}
                title={current.isOpen ? 'No active orders' : "You're offline"}
                message={current.isOpen ? 'Keep the app open. We’ll ring when an order arrives.' : 'Switch online to start receiving orders.'}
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
  count: { flexGrow: 1, flexBasis: 80, borderRadius: radius.md, paddingVertical: spacing.sm, alignItems: 'center' },
});
