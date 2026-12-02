import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCatalogHomeFeed, useCatalogNearby } from '@/core/api/generated/catalog/catalog';
import { useCouponsList } from '@/core/api/generated/promotions/promotions';
import type { CatalogNearbySort, Coupon, HomeSection, RestaurantCard as Restaurant } from '@/core/api/generated/model';
import { useUsersMe } from '@/core/api/generated/users/users';
import { NamePrompt } from '@/features/account/NamePrompt';
import { useEnsureDeliveryLocation } from '@/features/location/use-ensure-location';
import { CartBar } from '@/features/cart/CartBar';
import { formatPaise } from '@/lib/format';
import {
  Chip,
  elevation,
  EmptyState,
  ErrorState,
  Gradient,
  Icon,
  IconButton,
  OfferCard,
  radius,
  Row,
  Skeleton,
  spacing,
  Text,
  useTheme,
  type GradientName,
  type IconName,
} from '@/ui';
import { RestaurantCard } from './RestaurantCard';
import { DishTile, RestaurantTile } from './RestaurantTile';

const SORTS: { key: CatalogNearbySort; label: string; icon: IconName }[] = [
  { key: 'delivery_time', label: 'Fastest', icon: 'flash' },
  { key: 'rating', label: 'Rated 4+', icon: 'star' },
  { key: 'cost_low', label: 'Budget', icon: 'wallet' },
];

const CUISINE_EMOJI: [RegExp, string][] = [
  [/biryani/i, '🍛'],
  [/pizza|italian/i, '🍕'],
  [/burger|american|fast/i, '🍔'],
  [/chinese|asian|momo/i, '🥡'],
  [/south/i, '🥞'],
  [/north|punjabi|mughlai/i, '🍲'],
  [/dessert|sweet|bakery|cake/i, '🍰'],
  [/ice ?cream/i, '🍨'],
  [/beverage|juice|shake|tea|coffee|cafe/i, '🥤'],
  [/roll|wrap|kebab|shawarma/i, '🌯'],
  [/thali/i, '🍱'],
  [/healthy|salad/i, '🥗'],
  [/street|chaat/i, '🥙'],
  [/seafood|fish/i, '🐟'],
  [/chicken|grill|bbq|tandoor/i, '🍗'],
];
const cuisineEmoji = (c: string) => CUISINE_EMOJI.find(([re]) => re.test(c))?.[1] ?? '🍽️';

const SECTION_ICON: Record<string, { icon: IconName; color: 'brand' | 'accent' | 'success' | 'grape' | 'sun' }> = {
  order_again: { icon: 'refresh-circle', color: 'brand' },
  for_you: { icon: 'sparkles', color: 'grape' },
  popular: { icon: 'flame', color: 'accent' },
  fastest: { icon: 'flash', color: 'sun' },
  top_rated: { icon: 'star', color: 'success' },
  new: { icon: 'rocket', color: 'brand' },
};

const OFFER_GRADIENTS: GradientName[] = ['offer', 'brand', 'dusk', 'fresh'];

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Late-night cravings?';
  if (h < 11) return 'Good morning! Breakfast?';
  if (h < 16) return 'Lunch time, sorted.';
  if (h < 19) return 'Snack o’clock?';
  return 'What’s for dinner?';
}

function offerTitle(c: Coupon) {
  return c.discountType === 'percent' ? `${c.discountValue}% OFF` : `${formatPaise(c.discountValue)} OFF`;
}

function offerSubtitle(c: Coupon) {
  const parts = [c.description ?? (c.firstOrderOnly ? 'On your first order' : 'On your order')];
  if (c.minOrderPaise > 0) parts.push(`above ${formatPaise(c.minOrderPaise)}`);
  return parts.join(' ');
}

export function HomeScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { location, gpsError } = useEnsureDeliveryLocation();
  const me = useUsersMe({ query: { staleTime: 10 * 60_000 } });
  const firstName = me.data?.fullName?.trim().split(/\s+/)[0];
  const [cuisine, setCuisine] = useState<string | undefined>();
  const [vegOnly, setVegOnly] = useState(false);
  const [sort, setSort] = useState<CatalogNearbySort | undefined>();
  const narrowed = !!(cuisine || vegOnly || sort);

  const coords = { lat: location?.lat ?? 0, lng: location?.lng ?? 0 };
  // one request renders the whole discovery page; the server caches per area
  const feed = useCatalogHomeFeed(coords, { query: { enabled: !!location, staleTime: 2 * 60_000, retry: 1 } });
  // an API without /home-feed (older deploy) or a failed feed falls back to the plain nearby list
  const filtering = narrowed || feed.isError;
  // filtered list only when the user narrows things down
  const nearby = useCatalogNearby(
    { ...coords, cuisine, vegOnly: vegOnly || undefined, sort: sort ?? 'relevance' },
    { query: { enabled: !!location && filtering } },
  );
  const coupons = useCouponsList({}, { query: { enabled: !!location, staleTime: 10 * 60_000 } });
  const offers = useMemo(() => (coupons.data ?? []).filter((c) => !c.restaurantId).slice(0, 6), [coupons.data]);

  const open = (r: Restaurant) => router.push(`/restaurant/${r.id}`);
  const clearFilters = () => {
    setCuisine(undefined);
    setVegOnly(false);
    setSort(undefined);
  };

  const hero = (
    <Gradient name="hero" style={[styles.hero, { paddingTop: insets.top + spacing.sm }]}>
      <Row justify="space-between" gap={spacing.md}>
        <Pressable onPress={() => router.push('/addresses?pick=1')} accessibilityRole="button" accessibilityLabel="Change delivery location" style={{ flex: 1 }}>
          <Row gap={6}>
            <Icon name="location" size={22} color={t.sun} />
            <Text variant="heading" color="#FFFFFF" numberOfLines={1} style={{ flexShrink: 1 }}>{location?.label ?? 'Choose a location'}</Text>
            <Icon name="chevron-down" size={18} color="#FFFFFF" />
          </Row>
          <Text variant="caption" color="rgba(255,255,255,0.8)" style={{ marginLeft: 28 }} numberOfLines={1}>Delivering here</Text>
        </Pressable>
        <IconButton name="person" label="Account" onPress={() => router.push('/account')} background="rgba(255,255,255,0.22)" color="#FFFFFF" />
      </Row>
      <View style={{ gap: 2 }}>
        <Text variant="title" color="#FFFFFF" style={{ fontSize: 26, lineHeight: 32 }}>{firstName ? `Hi ${firstName} 👋` : 'Hungry? 😋'}</Text>
        <Text color="rgba(255,255,255,0.88)">{greeting()}</Text>
      </View>
      <Pressable onPress={() => router.push('/search')} style={[styles.search, { backgroundColor: t.surfaceRaised }, elevation(2, t)]} accessibilityRole="search" accessibilityLabel="Search for dishes or restaurants">
        <Icon name="search" size={20} color={t.brand} />
        <Text muted style={{ flex: 1 }}>Search “biryani”, “pizza”…</Text>
        <View style={[styles.searchDivider, { backgroundColor: t.border }]} />
        <Icon name="mic-outline" size={18} color={t.textMuted} />
      </Pressable>
    </Gradient>
  );

  const quickFilters = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.inset, { gap: spacing.sm, paddingVertical: spacing.xs }]}>
      <Chip label="Pure veg" icon="leaf" active={vegOnly} onPress={() => setVegOnly((v) => !v)} />
      {SORTS.map((s) => (
        <Chip key={s.key} label={s.label} icon={s.icon} active={sort === s.key} onPress={() => setSort((cur) => (cur === s.key ? undefined : s.key))} />
      ))}
      {narrowed ? <Chip label="Clear" icon="close-circle" active={false} onPress={clearFilters} /> : null}
    </ScrollView>
  );

  const cuisines = feed.data?.cuisines ?? (nearby.data?.cuisines ?? []).map((name) => ({ name, count: 0 }));
  const cuisineRail = cuisines.length ? (
    <View style={{ gap: spacing.md }}>
      <SectionTitle title="What’s on your mind?" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.inset, { gap: spacing.md }]}>
        {cuisines.map((c, i) => {
          const active = cuisine === c.name;
          const bg = [t.skySoft, t.limeSoft, t.sunSoft, t.peachSoft, t.grapeSoft][i % 5];
          return (
            <Pressable key={c.name} onPress={() => setCuisine((cur) => (cur === c.name ? undefined : c.name))} accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={c.count ? `${c.name}, ${c.count} restaurants` : c.name} style={styles.cuisine}>
              <View style={[styles.cuisineDisc, { backgroundColor: bg, borderColor: active ? t.brand : 'transparent' }]}>
                <Text style={{ fontSize: 34 }} accessible={false}>{cuisineEmoji(c.name)}</Text>
              </View>
              <Text variant="caption" color={active ? t.brandText : t.text} style={{ fontWeight: active ? '800' : '600' }} numberOfLines={1}>{c.name}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  ) : null;

  const offersRail = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={300 + spacing.md} decelerationRate="fast" contentContainerStyle={[styles.inset, { gap: spacing.md }]}>
      {offers.length
        ? offers.map((c, i) => (
            <OfferCard key={c.id} title={offerTitle(c)} subtitle={offerSubtitle(c)} emoji={['🎉', '🍕', '🍔', '🥗'][i % 4]} gradient={OFFER_GRADIENTS[i % OFFER_GRADIENTS.length]} cta={`Use ${c.code}`} />
          ))
        : [
            <OfferCard key="fast" title="Hot & fast" subtitle="Kitchens that deliver in record time near you" emoji="⚡" gradient="offer" cta="Fastest first" onPress={() => setSort('delivery_time')} />,
            <OfferCard key="veg" title="Pure veg picks" subtitle="100% vegetarian kitchens around you" emoji="🥗" gradient="fresh" cta="Show veg" onPress={() => setVegOnly(true)} />,
            <OfferCard key="top" title="Crowd favourites" subtitle="The best-rated places in your area" emoji="⭐" gradient="dusk" cta="Top rated" onPress={() => setSort('rating')} />,
          ]}
    </ScrollView>
  );

  const sectionRail = (s: HomeSection) => {
    const meta = SECTION_ICON[s.key] ?? { icon: 'restaurant' as IconName, color: 'brand' as const };
    const color = { brand: t.brand, accent: t.accent, success: t.success, grape: t.grape, sun: t.warning }[meta.color];
    return (
      <View key={s.key} style={{ gap: spacing.md }}>
        <SectionTitle title={s.title} subtitle={s.subtitle} icon={meta.icon} iconColor={color} />
        <FlatList
          horizontal
          data={s.restaurants}
          keyExtractor={(r) => `${s.key}-${r.id}`}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.inset, { gap: spacing.md }]}
          renderItem={({ item }) => <RestaurantTile restaurant={item} onPress={() => open(item)} />}
        />
      </View>
    );
  };

  const discovery = feed.data ? (
    <View style={{ gap: spacing.xl, paddingTop: spacing.lg }}>
      {offersRail}
      {quickFilters}
      {cuisineRail}
      {feed.data.sections.map(sectionRail)}
      {feed.data.trendingDishes.length ? (
        <View style={{ gap: spacing.md }}>
          <SectionTitle title="Trending near you" subtitle="What your neighbours are ordering" icon="trending-up" iconColor={t.accent} />
          <FlatList
            horizontal
            data={feed.data.trendingDishes}
            keyExtractor={(d) => d.itemId}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.inset, { gap: spacing.md }]}
            renderItem={({ item }) => <DishTile dish={item} onPress={() => open(item.restaurant)} />}
          />
        </View>
      ) : null}
      <SectionTitle title="All restaurants" subtitle={`${feed.data.restaurants.length} delivering to you`} />
    </View>
  ) : null;

  const filteredHeader = (
    <View style={{ gap: spacing.lg, paddingTop: spacing.lg }}>
      {quickFilters}
      {cuisineRail}
      {nearby.data ? <Text variant="overline" muted style={styles.inset}>{nearby.data.restaurants.length} restaurants{cuisine ? ` · ${cuisine}` : ''}</Text> : null}
    </View>
  );

  let body;
  const active = filtering ? nearby : feed;
  if (!location) {
    body = gpsError ? (
      <EmptyState icon="location-outline" title="Where should we deliver?" message={gpsError} action={{ label: 'Add an address', onPress: () => router.push('/addresses/new') }} />
    ) : (
      <LoadingFeed label="Finding your location…" />
    );
  } else if (active.isLoading) body = <LoadingFeed />;
  else if (active.error) body = <ErrorState error={active.error} onRetry={() => active.refetch()} />;
  else if (!active.data?.serviceable) {
    body = (
      <EmptyState
        icon="map-outline"
        title="We’re not here yet"
        message="Bocardo doesn’t deliver to this location yet. Try another address."
        action={{ label: 'Change location', onPress: () => router.push('/addresses?pick=1') }}
      />
    );
  }

  const list = filtering ? (nearby.data?.restaurants ?? []) : (feed.data?.restaurants ?? []);

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      {body ? (
        <View style={{ flex: 1 }}>
          {hero}
          {body}
        </View>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ paddingBottom: 140 }}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <>
              {hero}
              {filtering ? filteredHeader : discovery}
            </>
          }
          ListHeaderComponentStyle={{ marginBottom: spacing.md }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.lg }} />}
          ListEmptyComponent={
            <EmptyState icon="funnel-outline" title="No restaurants match" message="Try removing a filter." action={{ label: 'Clear filters', onPress: clearFilters }} />
          }
          refreshing={filtering ? nearby.isRefetching : feed.isRefetching}
          onRefresh={() => (filtering ? nearby.refetch() : feed.refetch())}
          renderItem={({ item }) => (
            <View style={styles.inset}>
              <RestaurantCard restaurant={item} onPress={() => open(item)} />
            </View>
          )}
        />
      )}
      <CartBar />
      <NamePrompt />
    </View>
  );
}

function SectionTitle({ title, subtitle, icon, iconColor }: { title: string; subtitle?: string | null; icon?: IconName; iconColor?: string }) {
  return (
    <Row gap={spacing.sm} style={styles.inset}>
      {icon ? <Icon name={icon} size={20} color={iconColor} /> : null}
      <View style={{ flex: 1 }}>
        <Text variant="heading" style={{ fontSize: 18 }}>{title}</Text>
        {subtitle ? <Text variant="caption" muted>{subtitle}</Text> : null}
      </View>
    </Row>
  );
}

function LoadingFeed({ label }: { label?: string }) {
  return (
    <View style={{ gap: spacing.xl, paddingTop: spacing.xl }}>
      {label ? <Text muted center>{label}</Text> : null}
      <View style={[styles.inset, { flexDirection: 'row', gap: spacing.md }]}>
        <Skeleton width={300} height={132} radius={radius.lg} />
        <Skeleton width={80} height={132} radius={radius.lg} />
      </View>
      <View style={[styles.inset, { flexDirection: 'row', gap: spacing.md }]}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} width={72} height={72} radius={36} />
        ))}
      </View>
      <View style={[styles.inset, { flexDirection: 'row', gap: spacing.md }]}>
        {[0, 1].map((i) => (
          <View key={i} style={{ gap: spacing.sm }}>
            <Skeleton width={168} height={180} radius={radius.lg} />
            <Skeleton width={120} height={14} />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: spacing.lg },
  hero: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.lg, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.lg, paddingHorizontal: spacing.lg, height: 54 },
  searchDivider: { width: 1, height: 22 },
  cuisine: { alignItems: 'center', gap: spacing.sm, width: 80 },
  cuisineDisc: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', borderWidth: 2.5 },
});
