import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import type { PartnerOrder, PartnerRestaurant } from '@/core/api/generated/model';
import { formatPaise, formatTime } from '@/lib/format';
import { Badge, Button, Card, Icon, radius, Row, spacing, Text, useTheme, VegMark } from '@/ui';
import { isOrderAlarming, usePartnerAlarmStore } from './order-alarm-store';
import { KitchenActions } from './KitchenActions';

export function OrderCard({ order: o, restaurant, disabled }: { order: PartnerOrder; restaurant: PartnerRestaurant; disabled?: boolean }) {
  const t = useTheme();
  const dismissedIds = usePartnerAlarmStore((s) => s.dismissedIds);
  const dismiss = usePartnerAlarmStore((s) => s.dismiss);
  const alarming = isOrderAlarming(o, dismissedIds);


  return (
    <Card style={[{ gap: spacing.md }, alarming && { borderWidth: 2, borderColor: t.brand }]}>
      <Pressable onPress={() => router.push(`/order/${o.id}`)} accessibilityRole="button" accessibilityLabel={`View order #${o.shortCode}`}>
        <Row justify="space-between" gap={spacing.md}>
          <View style={{ flex: 1, gap: 2 }}>
            <Row gap={spacing.sm} style={{ flexWrap: 'wrap' }}>
              <Text variant="heading">#{o.shortCode}</Text>
              <Badge label={o.paymentMethod === 'cod' ? 'Cash' : 'Paid'} tone={o.paymentMethod === 'cod' ? 'warning' : 'success'} icon={o.paymentMethod === 'cod' ? 'cash' : 'checkmark-circle'} />
            </Row>
            <Text variant="caption" muted>
              {o.customerName} · {formatTime(o.acceptedAt ?? o.placedAt ?? o.createdAt)}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text variant="heading">{formatPaise(o.itemTotalPaise)}</Text>
            <Row gap={2}>
              <Text variant="caption" color={t.brandText}>Details</Text>
              <Icon name="chevron-forward" size={12} color={t.brandText} />
            </Row>
          </View>
        </Row>
      </Pressable>

      <View style={[styles.items, { backgroundColor: t.surface }]}>
        {o.items.map((i, idx) => (
          <Row key={idx} gap={spacing.sm} style={{ alignItems: 'flex-start' }}>
            <View style={{ paddingTop: 3 }}><VegMark veg={i.isVeg} /></View>
            <Text variant="subheading" color={t.brandText} style={{ minWidth: 26 }}>{i.quantity}×</Text>
            <Text style={{ flex: 1 }}>{i.name}{i.variantName ? ` (${i.variantName})` : ''}{i.addons.length ? ` + ${i.addons.map((a) => a.name).join(', ')}` : ''}</Text>
          </Row>
        ))}
      </View>
      {o.customerNote ? (
        <Row gap={spacing.sm} style={[styles.note, { backgroundColor: t.sunSoft }]}>
          <Icon name="document-text" size={16} color={t.warningText} />
          <Text variant="label" style={{ flex: 1 }}>{o.customerNote}</Text>
        </Row>
      ) : null}

      {alarming ? (
        <Button
          title="Dismiss alarm"
          icon="notifications-off"
          kind="outline"
          onPress={() => dismiss(o.id)}
          style={{ borderColor: t.brand }}
        />
      ) : null}

      <KitchenActions order={o} restaurant={restaurant} disabled={disabled} />

      {o.rider ? (
        <Row gap={spacing.sm}>
          <Icon name="bicycle" size={16} color={t.successText} />
          <Text variant="caption" muted style={{ flex: 1 }}>
            {o.rider.name ?? 'Rider'}{o.rider.vehicleNumber ? ` · ${o.rider.vehicleNumber}` : ''}{o.dispatchStatus === 'AT_RESTAURANT' ? ' · waiting at counter' : ''}
          </Text>
        </Row>
      ) : (
        <Row gap={spacing.sm}>
          <Icon name="search" size={14} color={t.textSubtle} />
          <Text variant="caption" subtle>Assigning a delivery partner…</Text>
        </Row>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  items: { borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  note: { borderRadius: radius.md, padding: spacing.md, alignItems: 'flex-start' },
});
