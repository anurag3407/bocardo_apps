import { router, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCatalogHomeFeed, useCatalogNearby } from '@/core/api/generated/catalog/catalog';
import { useCouponsList } from '@/core/api/generated/promotions/promotions';
import type { CatalogNearbySort, Coupon, HomeSection, RestaurantCard as Restaurant } from '@/core/api/generated/model';
import { useUsersMe } from '@/core/api/generated/users/users';
import { NamePrompt } from '@/features/account/NamePrompt';
import { useEnsureDeliveryLocation } from '@/features/location/use-ensure-location';
import { CartBar } from '@/features/cart/CartBar';
import { formatPaise } from '@/lib/format';
import { usePreferences } from '@/core/preferences/preferences-store';
import { Art, Chip, EmptyState, ErrorState, foodArt, Icon, Logo, OfferCard, radius, Row, Skeleton, spacing, Text, useTheme, type IconName } from '@/ui';
import { RestaurantCard } from './RestaurantCard';
import { DishTile, RestaurantTile } from './RestaurantTile';

const SORTS: { key: CatalogNearbySort; label: string; icon: IconName }[] = [
  { key: 'delivery_time', label: 'Fastest', icon: 'flash' },
  { key: 'rating', label: 'Top rated', icon: 'star' },
  { key: 'cost_low', label: 'Budget', icon: 'wallet' },
];

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Late-night cravings?';
  if (h < 11) return 'What’s for breakfast?';
  if (h < 16) return 'What’s for lunch?';
  if (h < 19) return 'Snack o’clock?';
  return 'What’s for dinner?';
}

function offerTitle(c: Coupon) {
  return c.discountType === 'percent' ? `${c.discountValue}% OFF` : `${formatPaise(c.discountValue)} OFF`;
}

function offerSubtitle(c: Coupon) {
  const parts = [];
  if (c.firstOrderOnly) parts.push('First order');
  if (c.maxDiscountPaise) parts.push('Up to ' + formatPaise(c.maxDiscountPaise));
  if (c.minOrderPaise > 0) parts.push('Min. ' + formatPaise(c.minOrderPaise));
  return parts.join(' · ') || c.description || 'At checkout';
}

export function HomeScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { width, fontScale } = useWindowDimensions();
  const offerWidth = Math.max(220, Math.min(width - 48, 332));
  const { location, gpsError } = useEnsureDeliveryLocation();
  const me = useUsersMe({ query: { staleTime: 10 * 60_000 } });
  const firstName = me.data?.fullName?.trim().split(/\s+/)[0];
  const vegMode = usePreferences((s) => s.vegMode);
  const setVegMode = usePreferences((s) => s.setVegMode);
  const [cuisine, setCuisine] = useState<string | undefined>();
  const [sort, setSort] = useState<CatalogNearbySort | undefined>();
  const narrowed = !!(cuisine || sort);

  const coords = { lat: location?.lat ?? 0, lng: location?.lng ?? 0 };
  // Veg Mode (Zomato-style): kitchens that serve veg stay, their non-veg dishes are hidden in-app
  const veg = vegMode ? ({ vegMode: 'true' } as const) : {};
  // one request renders the whole discovery page; the server caches per area
  const feed = useCatalogHomeFeed({ ...coords, ...veg }, { query: { enabled: !!location, staleTime: 2 * 60_000, retry: 1 } });
  // an API without /home-feed (older deploy) or a failed feed falls back to the plain nearby list
  const filtering = narrowed || feed.isError;
  // filtered list only when the user narrows things down
  const nearby = useCatalogNearby(
    { ...coords, ...veg, cuisine, sort: sort ?? 'relevance' },
    { query: { enabled: !!location && filtering } },
  );
  const coupons = useCouponsList({}, { query: { enabled: !!location, staleTime: 10 * 60_000 } });
  const offers = useMemo(() => (coupons.data ?? []).filter((c) => !c.restaurantId).slice(0, 6), [coupons.data]);

  const open = (r: Restaurant) => router.push(`/restaurant/${r.id}`);
  const clearFilters = () => {
    setCuisine(undefined);
    setSort(undefined);
  };

  const header = (
    <View style={{ backgroundColor: t.sky, paddingTop: insets.top + spacing.sm, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl }}>
      {focused ? <StatusBar style="dark" /> : null}
      <View style={[styles.header, styles.column]}>
        <Row gap={spacing.md}>
          <View style={[styles.disc, { backgroundColor: t.ink }]}><Logo size={44} /></View>
          <Pressable onPress={() => router.push('/addresses?pick=1')} accessibilityRole="button" accessibilityLabel={'Deliver to ' + (location?.label ?? 'a new address') + '. Change location'} style={{ flex: 1, justifyContent: 'center', minHeight: 46 }}>
            <Text variant="overline" color={t.ink} numberOfLines={1}>Deliver to</Text>
            <Row gap={4}>
              <Text variant="heading" color={t.ink} numberOfLines={1} style={{ flexShrink: 1 }}>{location?.label ?? 'Choose location'}</Text>
              <Icon name="chevron-down" size={17} color={t.ink} />
            </Row>
          </Pressable>
          <Pressable onPress={() => router.navigate('/account')} accessibilityRole="button" accessibilityLabel="Account and settings" style={[styles.avatar, { backgroundColor: t.ink }]}>
            {firstName ? <Text variant="heading" color={t.lime}>{firstName[0]!.toUpperCase()}</Text> : <Icon name="person" size={19} color={t.lime} />}
          </Pressable>
        </Row>
        <Row gap={spacing.sm}>
          <Pressable onPress={() => router.navigate('/search')} style={[styles.search, { backgroundColor: t.surfaceRaised }]} accessibilityRole="button" accessibilityLabel="Search restaurants and dishes">
            <Icon name="search" size={21} color={t.brandText} />
            <Text muted numberOfLines={1} style={{ flex: 1 }}>{width < 370 || fontScale > 1.3 ? 'Search' : 'Find a dish or restaurant'}</Text>
          </Pressable>
          <VegModeSwitch value={vegMode} onChange={setVegMode} />
        </Row>
      </View>
    </View>
  );

  const cuisines = feed.data?.cuisines ?? (nearby.data?.cuisines ?? []).map((name) => ({ name, count: 0 }));
  const cuisineTabs = cuisines.length ? (
    <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.inset, { gap: spacing.md }]}>
        {[{ name: undefined as string | undefined, count: 0 }, ...cuisines].map((c, i) => {
          const active = cuisine === c.name;
          const label = c.name ?? 'All';
          const bg = [t.brandSoft, t.limeSoft, t.sunSoft, t.peachSoft][i % 4];
          return (
            <Pressable
              key={c.name ?? 'all-cuisines'}
              onPress={() => setCuisine((cur) => (c.name === undefined || cur === c.name ? undefined : c.name))}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={c.count ? `${label}, ${c.count} restaurants` : label}
              style={styles.tab}>
              <View style={[styles.tabDisc, { backgroundColor: active ? t.sky : bg, borderColor: active ? t.ink : 'transparent' }]}>
                <Art name={foodArt(c.name)} size={44} motion={active ? 'pop' : 'still'} />
              </View>
              <Text variant="label" color={active ? t.text : t.textMuted} style={{ fontWeight: active ? '800' : '600' }} numberOfLines={1}>{label}</Text>
              <View style={[styles.tabBar, { backgroundColor: active ? t.sky : 'transparent' }]} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  ) : null;

  const quickFilters = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.inset, { gap: spacing.sm, paddingVertical: spacing.xs }]}>
      {SORTS.map((s) => (
        <Chip key={s.key} label={s.label} icon={s.icon} active={sort === s.key} onPress={() => setSort((cur) => (cur === s.key ? undefined : s.key))} />
      ))}
      {narrowed ? <Chip label="Clear" icon="close-circle" active={false} onPress={clearFilters} /> : null}
    </ScrollView>
  );

  const offersRail = offers.length > 0 ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={offerWidth + spacing.md} decelerationRate="fast" contentContainerStyle={[styles.inset, { gap: spacing.md }]}>
      {offers.map((c, i) => (
        <OfferCard key={c.id} width={offerWidth} title={offerTitle(c)} subtitle={offerSubtitle(c)} code={c.code} tone={i % 2 ? 'lime' : 'sun'} />
      ))}
    </ScrollView>
  ) : null;

  const sectionRail = (s: HomeSection) => {
    return (
      <View key={s.key} style={{ gap: spacing.md }}>
        <SectionDivider title={s.title} />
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

  const list = filtering ? (nearby.data?.restaurants ?? []) : (feed.data?.restaurants ?? []);
  const trending = feed.data?.trendingDishes ?? [];

  const discovery = feed.data ? (
    <View style={{ gap: spacing.xl, paddingTop: spacing.md }}>
      {quickFilters}
      {offersRail}
      {feed.data.sections.filter((s) => s.restaurants.length).map(sectionRail)}
      {trending.length ? (
        <View style={{ gap: spacing.md }}>
          <SectionDivider title="Trending near you" />
          <FlatList
            horizontal
            data={trending}
            keyExtractor={(d) => d.itemId}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.inset, { gap: spacing.md }]}
            renderItem={({ item }) => <DishTile dish={item} onPress={() => router.push({ pathname: '/restaurant/[id]', params: { id: item.restaurant.id, dish: item.itemId } })} />}
          />
        </View>
      ) : null}
      <SectionDivider title={`Nearby restaurants · ${list.length}`} />
    </View>
  ) : null;

  const filteredHeader = (
    <View style={{ gap: spacing.lg, paddingTop: spacing.md }}>
      {quickFilters}
      {nearby.data ? <SectionDivider title={`${nearby.data.restaurants.length} restaurants${cuisine ? ` · ${cuisine}` : ''}`} /> : null}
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

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      {header}
      <View style={[styles.column, { flex: 1 }]}>
      {body ?? (
        <FlatList
          data={list}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ paddingBottom: spacing.xxl }}
          initialNumToRender={4}
          maxToRenderPerBatch={5}
          windowSize={7}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <>
              {!narrowed ? (
                <Row style={[styles.inset, { paddingTop: spacing.lg, paddingBottom: spacing.sm }]} justify="space-between">
                  <Text variant="title" style={{ flex: 1 }}>{greeting()}</Text>
                  <Art name="scooter" size={52} motion="pop" />
                </Row>
              ) : null}
              {cuisineTabs}
              {filtering ? filteredHeader : discovery}
            </>
          }
          ListHeaderComponentStyle={{ marginBottom: spacing.lg }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.lg }} />}
          ListEmptyComponent={
            vegMode && !narrowed ? (
              <EmptyState icon="leaf-outline" title="No veg dishes here yet" message="None of the kitchens delivering here have veg dishes available right now." action={{ label: 'Turn off Veg Mode', onPress: () => setVegMode(false) }} />
            ) : !narrowed ? (
              <EmptyState title="No restaurants nearby" message="Choose another delivery address or check back later." action={{ label: 'Change address', onPress: () => router.push('/addresses?pick=1') }} />
            ) : (
              <EmptyState icon="funnel-outline" title="No restaurants match" message="Try removing a filter." action={{ label: 'Clear filters', onPress: clearFilters }} />
            )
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
      <CartBar inTabs />
      </View>
      <NamePrompt />
    </View>
  );
}

function VegModeSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={() => onChange(!value)} accessibilityRole="switch" accessibilityLabel="Vegetarian dishes only" accessibilityState={{ checked: value }} style={[styles.veg, { backgroundColor: value ? t.lime : t.surfaceRaised }]}>
      <Text variant="label" color={value ? t.ink : t.text}>Veg</Text>
      <View style={[styles.vegTrack, { backgroundColor: value ? t.ink : t.textMuted, alignItems: value ? 'flex-end' : 'flex-start' }]}>
        <View style={styles.vegKnob} />
      </View>
    </Pressable>
  );
}

function SectionDivider({ title }: { title: string }) {
  const t = useTheme();
  return (
    <Row style={styles.inset}>
      <View style={{ width: 6, height: 20, borderRadius: 3, backgroundColor: t.sky }} />
      <Text variant="heading" style={{ flex: 1, fontSize: 20, lineHeight: 25 }}>{title}</Text>
    </Row>
  );
}

function LoadingFeed({ label }: { label?: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label ?? 'Loading restaurants'} accessibilityState={{ busy: true }} style={{ alignItems: 'center', gap: spacing.lg, paddingTop: spacing.xl, overflow: 'hidden' }}>
      <Art name="scooter" size={68} motion="loading" />
      <Text muted center>{label ?? 'Finding restaurants nearby…'}</Text>
      <View style={[styles.inset, { flexDirection: 'row', gap: spacing.lg }]}>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} width={60} height={60} radius={30} />
        ))}
      </View>
      {[0, 1].map((i) => (
        <View key={i} style={[styles.inset, { gap: spacing.sm, width: '100%' }]}>
          <Skeleton height={210} radius={22} />
          <Skeleton width="60%" height={18} />
          <Skeleton width="40%" height={14} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: spacing.lg },
  column: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.md },
  disc: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.lg, paddingHorizontal: spacing.md, minHeight: 52, paddingVertical: spacing.sm },
  veg: { alignItems: 'center', justifyContent: 'center', minHeight: 52, paddingHorizontal: spacing.md, paddingVertical: 5, gap: 3, borderRadius: radius.lg },
  vegTrack: { width: 34, height: 18, borderRadius: 9, padding: 2, justifyContent: 'center' },
  vegKnob: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#FFFFFF' },
  tab: { alignItems: 'center', gap: 6, paddingTop: spacing.sm, minWidth: 64, maxWidth: 108 },
  tabDisc: { width: 62, height: 62, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  tabBar: { height: 4, width: 32, borderRadius: radius.pill },
});
