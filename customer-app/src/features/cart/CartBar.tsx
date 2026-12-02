import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatPaise } from '@/lib/format';
import { elevation, Gradient, Icon, radius, spacing, Text, useTheme } from '@/ui';
import { cartCount, cartSubtotal, useCart } from './cart-store';

/** Floating "View cart" bar shown across Home, Search and Restaurant screens whenever the cart has items. */
export function CartBar() {
  const t = useTheme();
  const { lines, restaurantName } = useCart();
  if (!lines.length) return null;
  const count = cartCount(lines);
  return (
    <Pressable
      onPress={() => router.push('/cart')}
      style={({ pressed }) => [styles.bar, { transform: [{ scale: pressed ? 0.98 : 1 }] }, elevation(3, t)]}
      accessibilityRole="button"
      accessibilityLabel={`View cart, ${count} items`}>
      <Gradient name="brand" style={styles.fill}>
        <View style={[styles.bag, { backgroundColor: t.sun }]}>
          <Icon name="bag-handle" size={18} color={t.ink} />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="subheading" color={t.textInverse} style={{ fontWeight: '800' }}>
            {count} item{count > 1 ? 's' : ''} · {formatPaise(cartSubtotal(lines))}
          </Text>
          <Text variant="caption" color={t.textInverse} style={{ opacity: 0.88 }} numberOfLines={1}>
            From {restaurantName}
          </Text>
        </View>
        <View style={styles.cta}>
          <Text variant="subheading" color={t.textInverse} style={{ fontWeight: '800' }}>View Cart</Text>
          <Icon name="chevron-forward" size={18} color={t.textInverse} />
        </View>
      </Gradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: spacing.lg, borderRadius: radius.lg },
  fill: { borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md, overflow: 'hidden' },
  bag: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  cta: { flexDirection: 'row', alignItems: 'center', gap: 2 },
});
