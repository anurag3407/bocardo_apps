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
import { usePreferences } from '@/core/preferences/preferences-store';
import { Chip, elevation, EmptyState, ErrorState, Icon, OfferCard, radius, Row, Skeleton, spacing, Text, useColorMode, useTheme, type GradientName, type IconName } from '@/ui';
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
    <View style={[styles.header, { paddingTop: insets.top + spacing.sm, backgroundColor: t.background }]}>
      <Row justify="space-between" gap={spacing.md}>
        <Pressable onPress={() => router.push('/addresses?pick=1')} accessibilityRole="button" accessibilityLabel="Change delivery location" style={{ flex: 1 }}>
          <Row gap={6}>
            <Icon name="location" size={22} color={t.accent} />
            <Text variant="heading" numberOfLines={1} style={{ flexShrink: 1, fontSize: 18, fontWeight: '800' }}>{location?.label ?? 'Choose a location'}</Text>
            <Icon name="chevron-down" size={16} color={t.text} />
          </Row>
          <Text variant="caption" muted style={{ marginLeft: 28 }} numberOfLines={1}>{firstName ? `Hi ${firstName} · ${greeting()}` : greeting()}</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/account')} accessibilityRole="button" accessibilityLabel="Account and settings" hitSlop={6} style={[styles.avatar, { backgroundColor: t.brandSoft, borderColor: t.border }]}>
          {firstName ? <Text variant="subheading" color={t.brandText} style={{ fontWeight: '800' }}>{firstName[0]!.toUpperCase()}</Text> : <Icon name="person" size={18} color={t.brandText} />}
        </Pressable>
      </Row>
      <Row gap={spacing.md}>
        <Pressable onPress={() => router.push('/search')} style={[styles.search, { backgroundColor: t.surfaceRaised, borderColor: t.border }, elevation(1, t)]} accessibilityRole="search" accessibilityLabel="Search for a restaurant or a dish">
          <Icon name="search" size={20} color={t.accent} />
          <Text muted numberOfLines={1} style={{ flex: 1 }}>Restaurant name or a dish…</Text>
          <View style={[styles.searchDivider, { backgroundColor: t.border }]} />
          <Icon name="mic-outline" size={20} color={t.accent} />
        </Pressable>
        <VegModeSwitch value={vegMode} onChange={setVegMode} />
      </Row>
    </View>
  );

  const cuisines = feed.data?.cuisines ?? (nearby.data?.cuisines ?? []).map((name) => ({ name, count: 0 }));
  const cuisineTabs = cuisines.length ? (
    <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.inset, { gap: spacing.lg }]}>
        {[{ name: undefined as string | undefined, count: 0 }, ...cuisines].map((c, i) => {
          const active = cuisine === c.name;
          const label = c.name ?? 'All';
          const bg = [t.surface, t.skySoft, t.limeSoft, t.sunSoft, t.peachSoft, t.grapeSoft][i % 6];
          return (
            <Pressable
              key={label}
              onPress={() => setCuisine((cur) => (c.name === undefined || cur === c.name ? undefined : c.name))}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={c.count ? `${label}, ${c.count} restaurants` : label}
              style={styles.tab}>
              <View style={[styles.tabDisc, { backgroundColor: bg }]}>
                <Text style={{ fontSize: 30 }} accessible={false}>{c.name ? cuisineEmoji(c.name) : '🍽️'}</Text>
              </View>
              <Text variant="label" color={active ? t.text : t.textMuted} style={{ fontWeight: active ? '800' : '600' }} numberOfLines={1}>{label}</Text>
              <View style={[styles.tabBar, { backgroundColor: active ? t.brand : 'transparent' }]} />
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

  const offersRail = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={300 + spacing.md} decelerationRate="fast" contentContainerStyle={[styles.inset, { gap: spacing.md }]}>
      {offers.length
        ? offers.map((c, i) => (
            <OfferCard key={c.id} title={offerTitle(c)} subtitle={offerSubtitle(c)} emoji={['🎉', '🍕', '🍔', '🥗'][i % 4]} gradient={OFFER_GRADIENTS[i % OFFER_GRADIENTS.length]} cta={`Use ${c.code}`} />
          ))
        : [
            <OfferCard key="fast" title="Hot & fast" subtitle="Kitchens that deliver in record time near you" emoji="⚡" gradient="offer" cta="Fastest first" onPress={() => setSort('delivery_time')} />,
            <OfferCard key="top" title="Crowd favourites" subtitle="The best-rated places in your area" emoji="⭐" gradient="dusk" cta="Top rated" onPress={() => setSort('rating')} />,
            <OfferCard key="budget" title="Easy on the wallet" subtitle="Great food that doesn’t cost much" emoji="💸" gradient="fresh" cta="Budget picks" onPress={() => setSort('cost_low')} />,
          ]}
    </ScrollView>
  );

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
      {feed.data.sections.map(sectionRail)}
      {trending.length ? (
        <View style={{ gap: spacing.md }}>
          <SectionDivider title="Trending near you" />
          <FlatList
            horizontal
            data={trending}
            keyExtractor={(d) => d.itemId}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.inset, { gap: spacing.md }]}
            renderItem={({ item }) => <DishTile dish={item} onPress={() => open(item.restaurant)} />}
          />
        </View>
      ) : null}
      <SectionDivider title={`${list.length} restaurants delivering to you`} />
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
      {body ?? (
        <FlatList
          data={list}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ paddingBottom: 140 }}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <>
              {cuisineTabs}
              {filtering ? filteredHeader : discovery}
            </>
          }
          ListHeaderComponentStyle={{ marginBottom: spacing.lg }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.lg }} />}
          ListEmptyComponent={
            vegMode && !narrowed ? (
              <EmptyState icon="leaf-outline" title="No veg dishes here yet" message="None of the kitchens delivering here have veg dishes available right now." action={{ label: 'Turn off Veg Mode', onPress: () => setVegMode(false) }} />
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
      <CartBar />
      <NamePrompt />
    </View>
  );
}

/** Zomato's stacked "VEG / MODE" label over a small switch. */
function VegModeSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const t = useTheme();
  // the border token is too faint for an "off" track against a white header
  const off = useColorMode() === 'dark' ? '#3A4853' : '#B9C5CD';
  return (
    <Pressable onPress={() => onChange(!value)} accessibilityRole="switch" accessibilityLabel="Veg mode" accessibilityState={{ checked: value }} hitSlop={8} style={styles.veg}>
      <Text style={[styles.vegLabel, { color: value ? t.veg : t.text }]}>{'VEG\nMODE'}</Text>
      <View style={[styles.vegTrack, { backgroundColor: value ? t.veg : off, alignItems: value ? 'flex-end' : 'flex-start' }]}>
        <View style={styles.vegKnob} />
      </View>
    </Pressable>
  );
}

/** Centered, letter-spaced section label between hairlines (Zomato's "— RECOMMENDED FOR YOU —"). */
function SectionDivider({ title }: { title: string }) {
  const t = useTheme();
  return (
    <Row gap={spacing.md} style={styles.inset}>
      <View style={[styles.rule, { backgroundColor: t.border }]} />
      <Text variant="overline" muted accessibilityRole="header" numberOfLines={1} style={{ letterSpacing: 1.6, flexShrink: 1 }}>{title}</Text>
      <View style={[styles.rule, { backgroundColor: t.border }]} />
    </Row>
  );
}

function LoadingFeed({ label }: { label?: string }) {
  return (
    <View style={{ gap: spacing.xl, paddingTop: spacing.lg }}>
      {label ? <Text muted center>{label}</Text> : null}
      <View style={[styles.inset, { flexDirection: 'row', gap: spacing.lg }]}>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} width={60} height={60} radius={30} />
        ))}
      </View>
      {[0, 1].map((i) => (
        <View key={i} style={[styles.inset, { gap: spacing.sm }]}>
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
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.md, zIndex: 1 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.md + 2, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md, height: 50 },
  searchDivider: { width: 1, height: 22 },
  veg: { alignItems: 'center', gap: 4 },
  vegLabel: { fontSize: 10, lineHeight: 11, fontWeight: '900', textAlign: 'center', letterSpacing: 0.4 },
  vegTrack: { width: 34, height: 18, borderRadius: 9, padding: 2, justifyContent: 'center' },
  vegKnob: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 1.5, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  tab: { alignItems: 'center', gap: 6, paddingTop: spacing.xs, minWidth: 64 },
  tabDisc: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  tabBar: { height: 3, alignSelf: 'stretch', borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
});
