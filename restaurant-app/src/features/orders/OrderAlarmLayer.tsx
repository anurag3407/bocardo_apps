import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getPartnerListOrdersQueryKey, usePartnerListOrders } from '@/core/api/generated/partner/partner';
import { pollWhileRealtime, useRealtime } from '@/core/realtime/use-realtime';
import { useCurrentRestaurant } from '@/features/outlet/selected-restaurant';
import { formatPaise, formatTime } from '@/lib/format';
import { Badge, Button, Card, Icon, IconBadge, radius, Row, spacing, Text, useTheme, VegMark } from '@/ui';
import { isOrderAlarming, usePartnerAlarmStore } from './order-alarm-store';
import { useRinger } from './use-ringer';

/**
 * App-wide listener & blocking alarm modal for incoming auto-accepted orders.
 * Mounted above navigation stacks so switching tabs or opening menus never stops the alarm
 * until kitchen staff explicitly tap Dismiss.
 */
export function OrderAlarmLayer() {
  const t = useTheme();
  const qc = useQueryClient();
  const { current } = useCurrentRestaurant();
  const rid = current?.status === 'active' ? current.id : '';

  const dismissedIds = usePartnerAlarmStore((s) => s.dismissedIds);
  const dismiss = usePartnerAlarmStore((s) => s.dismiss);
  const setRealtimeConnected = usePartnerAlarmStore((s) => s.setRealtimeConnected);

  const refreshOrders = useCallback(
    () => void qc.invalidateQueries({ queryKey: getPartnerListOrdersQueryKey(rid) }),
    [qc, rid],
  );
  const live = useRealtime(rid ? `restaurant:${rid}` : null, refreshOrders, { onSubscribed: refreshOrders });

  useEffect(() => {
    setRealtimeConnected(live);
  }, [live, setRealtimeConnected]);

  const orders = usePartnerListOrders(
    rid,
    { scope: 'active', limit: 50 },
    { query: { enabled: !!rid, refetchInterval: pollWhileRealtime(live, 10_000, 30_000) } },
  );

  const alarming = (orders.data?.items ?? []).filter((o) => isOrderAlarming(o, dismissedIds));
  useRinger(alarming.length > 0);

  if (!alarming.length) return null;

  const dismissAll = () => dismiss(alarming.map((o) => o.id));
  const openOrder = (orderId: string) => {
    dismiss(orderId);
    router.push(`/order/${orderId}`);
  };

  return (
    <Modal visible animationType="fade" transparent={false} onRequestClose={() => undefined}>
      <SafeAreaView style={[styles.container, { backgroundColor: t.brand }]} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <IconBadge name="notifications" size={64} background="rgba(255,255,255,0.2)" color="#FFFFFF" />
          <View style={{ alignItems: 'center', gap: spacing.xs }}>
            <Text variant="title" color="#FFFFFF" style={{ fontSize: 26, textAlign: 'center' }}>
              {alarming.length === 1 ? 'New order received' : `${alarming.length} new orders received`}
            </Text>
            <Text color="rgba(255,255,255,0.9)" style={{ textAlign: 'center' }}>
              Auto-accepted — alarm keeps ringing until dismissed
            </Text>
          </View>
        </View>

        <ScrollView style={styles.list} contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.md }}>
          {alarming.map((o) => (
            <Card key={o.id} style={{ gap: spacing.md }}>
              <Row justify="space-between" gap={spacing.md}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Row gap={spacing.sm}>
                    <Text variant="heading">#{o.shortCode}</Text>
                    <Badge
                      label={o.paymentMethod === 'cod' ? 'Cash' : 'Paid'}
                      tone={o.paymentMethod === 'cod' ? 'warning' : 'success'}
                      icon={o.paymentMethod === 'cod' ? 'cash' : 'checkmark-circle'}
                    />
                  </Row>
                  <Text variant="caption" muted>
                    {o.customerName} · {formatTime(o.acceptedAt ?? o.placedAt ?? o.createdAt)}
                  </Text>
                </View>
                <Text variant="heading">{formatPaise(o.itemTotalPaise)}</Text>
              </Row>

              <View style={[styles.items, { backgroundColor: t.surface }]}>
                {o.items.map((item, idx) => (
                  <Row key={idx} gap={spacing.sm} style={{ alignItems: 'flex-start' }}>
                    <View style={{ paddingTop: 3 }}>
                      <VegMark veg={item.isVeg} />
                    </View>
                    <Text variant="subheading" color={t.brandText} style={{ minWidth: 26 }}>
                      {item.quantity}×
                    </Text>
                    <Text style={{ flex: 1 }}>
                      {item.name}
                      {item.variantName ? ` (${item.variantName})` : ''}
                      {item.addons.length ? ` + ${item.addons.map((a) => a.name).join(', ')}` : ''}
                    </Text>
                  </Row>
                ))}
              </View>

              {o.customerNote ? (
                <Row gap={spacing.sm} style={[styles.note, { backgroundColor: t.sunSoft }]}>
                  <Icon name="document-text" size={16} color={t.warningText} />
                  <Text variant="label" style={{ flex: 1 }}>{o.customerNote}</Text>
                </Row>
              ) : null}

              {alarming.length > 1 ? (
                <Row gap={spacing.sm}>
                  <Button title="Open" kind="secondary" onPress={() => openOrder(o.id)} style={{ flex: 1 }} />
                  <Button title="Dismiss" icon="notifications-off" onPress={() => dismiss(o.id)} style={{ flex: 1 }} />
                </Row>
              ) : null}
            </Card>
          ))}
        </ScrollView>

        <View style={styles.footer}>
          {alarming.length === 1 ? (
            <Row gap={spacing.sm}>
              <Button
                title="View details"
                kind="secondary"
                onPress={() => openOrder(alarming[0].id)}
                style={{ flex: 1 }}
              />
              <Button
                title="Dismiss alarm"
                icon="notifications-off"
                size="lg"
                onPress={dismissAll}
                style={{ flex: 2, backgroundColor: t.ink }}
              />
            </Row>
          ) : (
            <Button
              title={`Dismiss all alarms (${alarming.length})`}
              icon="notifications-off"
              size="lg"
              onPress={dismissAll}
              style={{ backgroundColor: t.ink }}
            />
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: spacing.lg, justifyContent: 'space-between' },
  header: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.lg },
  list: { flex: 1 },
  items: { borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  note: { borderRadius: radius.md, padding: spacing.md, alignItems: 'flex-start' },
  footer: { paddingVertical: spacing.lg },
});
