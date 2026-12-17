import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { MenuItem } from '@/core/api/generated/model';
import { formatPaise } from '@/lib/format';
import { Badge, FoodPhoto, Icon, Quantity, radius, Row, spacing, Text, useTheme, VegMark } from '@/ui';
import { canOrderItem, firstPrice } from './menu-policy';

export function MenuItemRow({ item, quantity, disabled, onAdd, onRemove }: { item: MenuItem; quantity: number; disabled: boolean; onAdd: () => void; onRemove: () => void }) {
  const t = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stack = width / fontScale < 305;
  const available = canOrderItem(item);
  const limit = quantity >= item.maxPerOrder;
  const unavailable = disabled || !available || limit;
  const customizable = item.variants.length > 0 || item.addonGroups.length > 0;
  return (
    <View style={[styles.row, { borderBottomColor: t.border }, stack && { flexDirection: 'column' }]}>
      <View style={{ flexShrink: 1, flexGrow: 1, gap: spacing.xs }}>
        <Row gap={6} style={{ flexWrap: 'wrap' }}>
          <VegMark veg={item.isVeg} />
          {item.isBestseller ? <Badge label="Bestseller" tone="sun" icon="star" /> : null}
        </Row>
        <Text variant="heading">{item.name}</Text>
        <Text variant="subheading" color={t.brandText}>{item.variants.length && available ? 'From ' : ''}{formatPaise(firstPrice(item))}</Text>
        {item.description ? <Text variant="label" muted numberOfLines={3}>{item.description}</Text> : null}
        {!available ? <Text variant="label" color={t.dangerText}>Currently unavailable</Text> : null}
        {limit ? <Text variant="caption" muted>Maximum {item.maxPerOrder} per order</Text> : null}
      </View>
      <View style={[styles.side, stack && { alignSelf: 'center' }]}>
        <FoodPhoto uri={item.imageUrl} name={item.name} style={styles.photo} size={60} />
        <View style={{ marginTop: -20 }}>
          {quantity > 0 ? (
            <Quantity label={item.name} value={quantity} onMinus={onRemove} onPlus={onAdd} disablePlus={unavailable} />
          ) : (
            <Pressable onPress={onAdd} disabled={unavailable} accessibilityRole="button" accessibilityState={{ disabled: unavailable }} accessibilityLabel={'Add ' + item.name}
              style={({ pressed }) => [styles.add, { backgroundColor: unavailable ? t.surface : t.sky, borderColor: unavailable ? t.border : t.ink, opacity: pressed ? 0.75 : 1 }]}>
              <Text variant="subheading" color={unavailable ? t.textMuted : t.ink} style={{ fontWeight: '800' }}>{!available ? 'Sold out' : disabled ? 'Closed' : 'Add'}</Text>
              {!unavailable ? <Icon name="add" color={t.ink} size={18} /> : null}
            </Pressable>
          )}
        </View>
        {customizable && available ? <Text variant="caption" muted>Customise</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  side: { alignItems: 'center', gap: spacing.xs },
  photo: { width: 122, height: 110, borderRadius: radius.lg, paddingBottom: 12 },
  add: { minWidth: 104, minHeight: 44, paddingHorizontal: spacing.sm, borderWidth: 1.5, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
});
