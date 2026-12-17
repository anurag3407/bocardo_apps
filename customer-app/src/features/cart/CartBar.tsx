import { router } from 'expo-router';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatPaise } from '@/lib/format';
import { Art, Icon, radius, Row, spacing, Text, useTheme } from '@/ui';
import { cartCount, cartSubtotal, useCart } from './cart-store';

/** Occupies real layout space, never obscures a menu item, even with Dynamic Type. */
export function CartBar({ inTabs = false }: { inTabs?: boolean }) {
  const t = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const lines = useCart((s) => s.lines);
  const restaurantName = useCart((s) => s.restaurantName);
  if (!lines.length) return null;
  const count = cartCount(lines);
  // NativeTabs insets Android automatically; iOS supplies its tab inset via SafeAreaProvider.
  const inset = inTabs && Platform.OS === 'android' ? 0 : bottom;
  const total = formatPaise(cartSubtotal(lines));
  const label = count + (count === 1 ? ' item' : ' items') + ' · ' + total;
  const compact = width / fontScale < 350;
  return (
    <Pressable
      onPress={() => router.navigate('/cart')}
      style={({ pressed }) => [styles.bar, { marginBottom: Math.max(inset, spacing.sm), backgroundColor: t.ink, borderColor: t.sky, opacity: pressed ? 0.88 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={'View cart. ' + label + ' from ' + restaurantName}>
      {!compact ? <Art key={count} name="bag" size={40} motion="pop" /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="subheading" color={t.textInverse} style={{ fontWeight: '800' }} accessibilityLiveRegion="polite">{label}</Text>
        <Text variant="caption" color={t.textInverse} numberOfLines={1}>{restaurantName}</Text>
      </View>
      <Row gap={2} style={[styles.cta, { backgroundColor: t.sky }]}>
        <Text variant="subheading" color={t.ink} style={{ fontWeight: '800' }}>{compact ? 'Cart' : 'View cart'}</Text>
        <Icon name="chevron-forward" size={17} color={t.ink} />
      </Row>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { marginHorizontal: spacing.md, marginTop: spacing.sm, borderRadius: radius.lg, padding: spacing.sm, paddingLeft: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1 },
  cta: { borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
});
