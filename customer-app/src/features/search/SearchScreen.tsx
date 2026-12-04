import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useCatalogSearch } from '@/core/api/generated/catalog/catalog';
import { usePreferences } from '@/core/preferences/preferences-store';
import { CartBar } from '@/features/cart/CartBar';
import { RestaurantCard } from '@/features/home/RestaurantCard';
import { useDeliveryLocation } from '@/features/location/delivery-location-store';
import { formatPaise } from '@/lib/format';
import { Card, Chip, Divider, EmptyState, Icon, Input, Loading, Screen, spacing, Text, useTheme, VegMark } from '@/ui';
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
      query: q.toLowerCase().slice(0, 60),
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
        icon="search"
        placeholder="Search for biryani, pizza, a restaurant…"
        accessibilityLabel="Search restaurants and dishes"
        value={text}
        onChangeText={setText}
        autoFocus
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      {q.length < 2 ? (
        <View style={{ gap: spacing.md }}>
          <Text variant="overline" muted>Popular searches</Text>
          <View style={styles.wrap}>
            {SUGGESTIONS.map((s) => (
              <Chip key={s} label={s} icon="trending-up" active={false} onPress={() => setText(s)} />
            ))}
          </View>
        </View>
      ) : search.isLoading ? (
        <Loading />
      ) : !restaurants.length && !dishes.length ? (
        <EmptyState icon="search-outline" title="No results" message={`Nothing nearby matches "${q}"${vegMode ? ' in Veg Mode' : ''}. Try a different dish or cuisine.`} />
      ) : (
        <ScrollView contentContainerStyle={{ gap: spacing.md, paddingBottom: 140 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {restaurants.length ? <Text variant="overline" muted>Restaurants</Text> : null}
          {restaurants.map((r) => <RestaurantCard key={r.id} compact restaurant={r} onPress={() => router.push(`/restaurant/${r.id}`)} />)}
          {dishes.length ? <Text variant="overline" muted style={{ marginTop: spacing.sm }}>Dishes</Text> : null}
          {dishes.length ? (
            <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
              {dishes.map((d, i) => (
                <View key={d.itemId}>
                  {i > 0 ? <Divider /> : null}
                  <Pressable onPress={() => router.push(`/restaurant/${d.restaurant.id}`)} accessibilityRole="button" style={({ pressed }) => [styles.dish, pressed && { opacity: 0.6 }]}>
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
      <CartBar />
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  dish: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
});
