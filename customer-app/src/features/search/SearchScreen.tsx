import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useCatalogSearch } from '@/core/api/generated/catalog/catalog';
import { usePreferences } from '@/core/preferences/preferences-store';
import { CartBar } from '@/features/cart/CartBar';
import { RestaurantCard } from '@/features/home/RestaurantCard';
import { useDeliveryLocation } from '@/features/location/delivery-location-store';
import { formatPaise } from '@/lib/format';
import { Art, Card, Divider, EmptyState, ErrorState, foodArt, Icon, Input, Loading, Screen, spacing, Text, useTheme, VegMark } from '@/ui';
import { track } from '@/core/telemetry';

const SUGGESTIONS = ['Biryani', 'Pizza', 'Burger', 'Dosa', 'Chinese', 'Rolls', 'Thali', 'Desserts'];

export function SearchScreen() {
  const t = useTheme();
  const location = useDeliveryLocation((s) => s.location);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const search = useCatalogSearch({ q, lat: location?.lat ?? 0, lng: location?.lng ?? 0 }, { query: { enabled: q.length >= 2 && !!location } });
  const vegMode = usePreferences((s) => s.vegMode);
  // Veg Mode: kitchens that serve veg, and only their veg dishes
  // `!== 0` rather than `> 0`: an API older than vegDishCount leaves it undefined, so keep the kitchen
  const restaurants = (search.data?.restaurants ?? []).filter((r) => !vegMode || r.vegDishCount !== 0);
  const dishes = (search.data?.dishes ?? []).filter((d) => !vegMode || d.isVeg);

  // one event per settled query (after the 300 ms debounce and the response)
  useEffect(() => {
    if (q.length < 2 || !search.data) return;
    track('search_performed', {
      query_length: q.length,
      restaurants: restaurants.length,
      dishes: dishes.length,
      no_results: restaurants.length + dishes.length === 0,
      veg_mode: vegMode,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.data]);

  return (
    <Screen>
      <Input
        maxLength={60}
        icon="search"
        placeholder="Search for biryani, pizza, a restaurant…"
        accessibilityLabel="Search restaurants and dishes"
        value={text}
        onChangeText={setText}
        autoFocus
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      {!location ? (
        <EmptyState icon="location-outline" title="Where should we look?" message="Choose an address to see kitchens near you." action={{ label: 'Choose location', onPress: () => router.push('/addresses?pick=1') }} />
      ) : text.trim().length < 2 ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.md }}>
          <Text variant="heading">Try a cuisine</Text>
          <View style={styles.wrap}>
            {SUGGESTIONS.map((s) => (
              <Pressable key={s} onPress={() => setText(s)} accessibilityRole="button" accessibilityLabel={'Search for ' + s} style={({ pressed }) => [styles.suggestion, { backgroundColor: pressed ? t.sky : t.surface }]}>
                <Art name={foodArt(s)} size={38} />
                <Text variant="label" style={{ flexShrink: 1 }}>{s}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      ) : q !== text.trim() || search.isLoading ? (
        <Loading label="Looking nearby…" />
      ) : search.error ? (
        <ErrorState error={search.error} onRetry={() => search.refetch()} />
      ) : !restaurants.length && !dishes.length ? (
        <EmptyState icon="search-outline" title="No results" message={`Nothing nearby matches "${q}"${vegMode ? ' in Veg Mode' : ''}. Try a different dish or cuisine.`} />
      ) : (
        <ScrollView contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.lg }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {restaurants.length ? <Text variant="overline" muted>Restaurants</Text> : null}
          {restaurants.map((r) => <RestaurantCard key={r.id} compact restaurant={r} onPress={() => router.push(`/restaurant/${r.id}`)} />)}
          {dishes.length ? <Text variant="overline" muted style={{ marginTop: spacing.sm }}>Dishes</Text> : null}
          {dishes.length ? (
            <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
              {dishes.map((d, i) => (
                <View key={d.itemId}>
                  {i > 0 ? <Divider /> : null}
                  <Pressable onPress={() => router.push({ pathname: '/restaurant/[id]', params: { id: d.restaurant.id, dish: d.itemId } })} accessibilityRole="button" style={({ pressed }) => [styles.dish, pressed && { opacity: 0.6 }]}>
                    <VegMark veg={d.isVeg} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="subheading">{d.name}</Text>
                      <Text variant="caption" muted numberOfLines={1}>{d.restaurant.name} · {d.restaurant.etaMinutes} min</Text>
                    </View>
                    <Text variant="subheading">{formatPaise(d.pricePaise)}</Text>
                    <Icon name="chevron-forward" size={16} color={t.textSubtle} />
                  </Pressable>
                </View>
              ))}
            </Card>
          ) : null}
        </ScrollView>
      )}
      <CartBar inTabs />
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  suggestion: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 18, padding: spacing.sm, width: '48%' },
  dish: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
});
