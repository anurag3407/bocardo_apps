import { Image } from 'expo-image';
import { Pressable, StyleSheet, View } from 'react-native';
import type { RestaurantCard, TrendingDish } from '@/core/api/generated/model';
import { formatDistance, formatPaise } from '@/lib/format';
import { Gradient, Icon, radius, RatingBadge, Row, spacing, Text, useTheme, VegMark } from '@/ui';

const PALETTE = ['#6CDCF9', '#B4F55A', '#FFD452', '#FFB088', '#C4B5FD'];
const tint = (id: string) => PALETTE[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];

/** Poster card for horizontal carousels: photo, dark scrim, name + rating + ETA on top. */
export function RestaurantTile({ restaurant: r, onPress, width = 168 }: { restaurant: RestaurantCard; onPress: () => void; width?: number }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${r.name}, ${r.etaMinutes} minutes${r.ratingCount ? `, rated ${r.ratingAvg.toFixed(1)}` : ''}`}
      style={({ pressed }) => [{ width, opacity: r.isOpen ? 1 : 0.55, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      <View style={[styles.poster, { height: width * 1.08, backgroundColor: tint(r.id) }]}>
        {r.coverImageUrl ? (
          <Image source={r.coverImageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} recyclingKey={r.id} />
        ) : (
          <Text style={styles.fallbackGlyph} accessible={false}>🍽️</Text>
        )}
        <Gradient name="scrim" vertical style={styles.scrim} />
        <View style={styles.eta}>
          <Icon name="flash" size={11} color={t.ink} />
          <Text variant="caption" color={t.ink} style={{ fontWeight: '800' }}>{r.etaMinutes} min</Text>
        </View>
        <View style={styles.posterText}>
          <Text variant="subheading" color="#FFFFFF" numberOfLines={2} style={{ fontWeight: '800' }}>{r.name}</Text>
        </View>
      </View>
      <Row gap={6} style={{ marginTop: spacing.sm }}>
        {r.ratingCount > 0 ? <RatingBadge value={r.ratingAvg} size="sm" /> : <Text variant="caption" color={t.brandText} style={{ fontWeight: '800' }}>NEW</Text>}
        <Text variant="caption" muted numberOfLines={1} style={{ flex: 1 }}>{formatDistance(r.distanceM)} · {r.cuisines[0] ?? ''}</Text>
      </Row>
    </Pressable>
  );
}

/** Dish card for "Trending near you": dish photo, veg mark, price, and the kitchen it's from. */
export function DishTile({ dish, onPress }: { dish: TrendingDish; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${dish.name}, ${formatPaise(dish.pricePaise)}, from ${dish.restaurant.name}`} style={({ pressed }) => [styles.dish, { backgroundColor: t.surfaceRaised, borderColor: t.border, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      <View style={[styles.dishImg, { backgroundColor: tint(dish.itemId) }]}>
        {dish.imageUrl ? <Image source={dish.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} recyclingKey={dish.itemId} /> : <Text style={{ fontSize: 40 }} accessible={false}>🍲</Text>}
        {dish.orderCount > 0 ? (
          <View style={[styles.hot, { backgroundColor: t.accent }]}>
            <Icon name="flame" size={10} color="#FFFFFF" />
            <Text variant="caption" color="#FFFFFF" style={{ fontWeight: '800', fontSize: 10 }}>{dish.orderCount}+ ordered</Text>
          </View>
        ) : null}
      </View>
      <View style={{ padding: spacing.sm, gap: 3 }}>
        <Row gap={6}>
          <VegMark veg={dish.isVeg} />
          <Text variant="label" numberOfLines={1} style={{ flex: 1, fontWeight: '700' }}>{dish.name}</Text>
        </Row>
        <Text variant="caption" muted numberOfLines={1}>{dish.restaurant.name}</Text>
        <Text variant="label" style={{ fontWeight: '800' }}>{formatPaise(dish.pricePaise)}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  poster: { borderRadius: radius.lg, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  fallbackGlyph: { fontSize: 46 },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '60%' },
  eta: { position: 'absolute', top: spacing.sm, left: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#FFFFFF', borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 3 },
  posterText: { position: 'absolute', left: spacing.sm, right: spacing.sm, bottom: spacing.sm },
  dish: { width: 150, borderRadius: radius.lg, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  dishImg: { height: 112, alignItems: 'center', justifyContent: 'center' },
  hot: { position: 'absolute', bottom: 6, left: 6, flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 2 },
});
