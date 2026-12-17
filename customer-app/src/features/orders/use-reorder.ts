import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';
import { errorMessage } from '@/core/api/api-error';
import { catalogDetail, getCatalogDetailQueryKey } from '@/core/api/generated/catalog/catalog';
import { getOrdersDetailQueryKey, ordersDetail } from '@/core/api/generated/orders/orders';
import type { Addon, CustomerOrder, MenuItem, OrderLine, RestaurantDetailDto, Variant } from '@/core/api/generated/model';
import { usePreferences } from '@/core/preferences/preferences-store';
import { canIncrease, lineKey } from '@/features/cart/checkout-policy';
import { track } from '@/core/telemetry';
import { useCart, type CartLine } from '@/features/cart/cart-store';
import { useDeliveryLocation } from '@/features/location/delivery-location-store';

type ReorderCartEntry = { line: Omit<CartLine, 'key' | 'quantity'>; quantity: number };

const CLOSED_REASONS: Record<string, string> = {
  OUTSIDE_HOURS: 'is closed right now.',
  BUSY: 'is too busy for new orders right now.',
  PAUSED: 'is temporarily paused.',
  INACTIVE: 'is no longer available.',
};

function resolveLine(
  line: OrderLine,
  byId: Map<string, MenuItem>,
  byName: Map<string, MenuItem>,
): ReorderCartEntry | null {
  const item = (line.menuItemId ? byId.get(line.menuItemId) : undefined) ?? byName.get(line.name.trim().toLowerCase());
  if (!item || !item.isActive || !item.inStock || (line.variantName && !item.variants.length)) return null;

  let variant: Variant | null = null;
  if (item.variants.length) {
    if (line.variantName) {
      const wanted = line.variantName.trim().toLowerCase();
      variant = item.variants.find((v) => v.name.trim().toLowerCase() === wanted) ?? null;
      if (!variant || !variant.inStock) return null;
    } else {
      variant = item.variants.find((v) => v.isDefault && v.inStock) ?? item.variants.find((v) => v.inStock) ?? null;
      if (!variant) return null;
    }
  }

  const allAddons = item.addonGroups.flatMap((g) => g.addons);
  const addonById = new Map(allAddons.map((a) => [a.id, a]));
  const addonByName = new Map(allAddons.map((a) => [a.name.trim().toLowerCase(), a]));
  const matchedAddons: Addon[] = [];
  for (const prev of line.addons) {
    const found = addonById.get(prev.id) ?? addonByName.get(prev.name.trim().toLowerCase());
    if (!found || !found.inStock) return null;
    matchedAddons.push(found);
  }

  const chosenIds = new Set(matchedAddons.map((a) => a.id));
  const groupInvalid = item.addonGroups.some((g) => {
    const count = g.addons.filter((a) => chosenIds.has(a.id)).length;
    return count < g.minSelect || count > g.maxSelect;
  });
  if (groupInvalid) return null;

  const quantity = line.quantity;
  if (quantity <= 0) return null;

  const unitPricePaise = (variant?.pricePaise ?? item.pricePaise) + matchedAddons.reduce((sum, a) => sum + a.pricePaise, 0);
  return {
    line: {
      menuItemId: item.id,
      name: item.name,
      maxPerOrder: item.maxPerOrder,
      isVeg: item.isVeg && matchedAddons.every((a) => a.isVeg),
      variantId: variant?.id ?? null,
      variantName: variant?.name ?? null,
      addonIds: matchedAddons.map((a) => a.id),
      addonNames: matchedAddons.map((a) => a.name),
      unitPricePaise,
    },
    quantity,
  };
}

function confirmReplaceCart(currentRestaurant: string | null, nextRestaurant: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Replace cart?',
      `Your cart has items from ${currentRestaurant ?? 'another restaurant'}. Replace them with items from ${nextRestaurant}?`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Replace', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** Rebuilds the cart from a past order against live restaurant menu availability and prices. */
export function useReorder() {
  const qc = useQueryClient();
  const location = useDeliveryLocation((s) => s.location);
  const pending = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const runReorder = async (input: { orderId: string; order?: CustomerOrder }) => {
    if (pending.current) return;
    pending.current = true;
    setBusyId(input.orderId);
    try {
      const order =
        input.order ??
        (await qc.fetchQuery<CustomerOrder>({
          queryKey: getOrdersDetailQueryKey(input.orderId),
          queryFn: () => ordersDetail(input.orderId),
          staleTime: 5 * 60_000,
        }));
      if (!order) return;

      const locParams = location ? { lat: location.lat, lng: location.lng } : undefined;
      const restaurant = await qc.fetchQuery<RestaurantDetailDto>({
        queryKey: getCatalogDetailQueryKey(order.restaurant.id, locParams),
        queryFn: () => catalogDetail(order.restaurant.id, locParams),
        staleTime: 60_000,
      });

      if (!restaurant.isOpen) {
        const reason = restaurant.closedReason ? CLOSED_REASONS[restaurant.closedReason] : 'is closed right now.';
        Alert.alert('Restaurant unavailable', `${restaurant.name} ${reason}`, [
          { text: 'View menu', onPress: () => router.push(`/restaurant/${restaurant.id}`) },
          { text: 'OK', style: 'cancel' },
        ]);
        return;
      }
      if (restaurant.deliversToLocation === false) {
        Alert.alert('Outside delivery area', `${restaurant.name} does not deliver to your current location.`);
        return;
      }

      const menuItems = restaurant.menu.flatMap((c) => c.items);
      const byId = new Map(menuItems.map((i) => [i.id, i]));
      const byName = new Map(menuItems.map((i) => [i.name.trim().toLowerCase(), i]));

      const matched: ReorderCartEntry[] = [];
      const skipped: string[] = [];
      const quantities: CartLine[] = [];
      const vegMode = usePreferences.getState().vegMode;
      for (const line of order.items) {
        const entry = resolveLine(line, byId, byName);
        if (!entry || (vegMode && !entry.line.isVeg) || !canIncrease(quantities, entry.line, entry.quantity)) {
          skipped.push(line.name);
          continue;
        }
        matched.push(entry);
        const key = lineKey(entry.line);
        const previous = quantities.find((l) => l.key === key);
        if (previous) previous.quantity += entry.quantity;
        else quantities.push({ ...entry.line, key, quantity: entry.quantity });
      }

      if (!matched.length) {
        Alert.alert(
          'Items unavailable',
          `None of the items from order #${order.shortCode} are currently available at ${restaurant.name}.`,
          [
            { text: 'View menu', onPress: () => router.push(`/restaurant/${restaurant.id}`) },
            { text: 'OK', style: 'cancel' },
          ],
        );
        return;
      }

      const cart = useCart.getState();
      if (cart.lines.length > 0) {
        const confirmed = await confirmReplaceCart(cart.restaurantName, restaurant.name);
        if (!confirmed) return;
      }

      cart.replaceCart({ id: restaurant.id, name: restaurant.name }, matched);
      track('order_reordered', {
        order_id: order.id,
        restaurant_id: restaurant.id,
        item_count: matched.length,
        skipped_count: skipped.length,
      });

      if (skipped.length) {
        Alert.alert(
          'Some items unavailable',
          `Added ${matched.length} item(s) to cart. Currently unavailable: ${skipped.join(', ')}.`,
          [
            { text: 'View menu', onPress: () => router.push(`/restaurant/${restaurant.id}`) },
            { text: 'Go to cart', onPress: () => router.push('/cart') },
          ],
        );
        return;
      }

      router.push('/cart');
    } catch (err) {
      Alert.alert('Could not reorder', errorMessage(err));
    } finally {
      pending.current = false;
      setBusyId(null);
    }
  };

  return {
    reorderingId: busyId,
    reorderById: (orderId: string) => runReorder({ orderId }),
    reorderOrder: (order: CustomerOrder) => runReorder({ orderId: order.id, order }),
  };
}
