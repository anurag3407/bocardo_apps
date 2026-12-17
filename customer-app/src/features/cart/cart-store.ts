import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { canClearAfterPayment, canIncrease, lineKey, type CartLine, type PendingCheckoutOrder } from './checkout-policy';
import { jsonStorage } from '@/core/storage/kv';
import { track } from '@/core/telemetry';

export type { CartLine, PendingCheckoutOrder } from './checkout-policy';

interface CartState {
  restaurantId: string | null;
  restaurantName: string | null;
  lines: CartLine[];
  couponCode: string | null;
  tipPaise: number;
  /** Tracks an unpaid PAYMENT_PENDING order so cancelled checkouts can retry or be superseded atomically. */
  pendingOrder: PendingCheckoutOrder | null;
  awaitingIds: string[];
  markAwaiting: (id: string) => void;
  unmarkAwaiting: (id: string) => void;
  settlePayment: (id: string, placed: boolean) => void;
  canAdd: (line: Omit<CartLine, 'key' | 'quantity'>) => boolean;
  /** Returns false if the cart holds another restaurant's items (UI asks to replace). */
  add: (restaurant: { id: string; name: string }, line: Omit<CartLine, 'key' | 'quantity'>, quantity?: number) => boolean;
  replaceWith: (restaurant: { id: string; name: string }, line: Omit<CartLine, 'key' | 'quantity'>) => void;
  replaceCart: (
    restaurant: { id: string; name: string },
    items: { line: Omit<CartLine, 'key' | 'quantity'>; quantity: number }[],
  ) => void;
  setQuantity: (key: string, quantity: number) => void;
  removeItems: (menuItemIds: string[]) => void;
  setCoupon: (code: string | null) => void;
  setTip: (paise: number) => void;
  setPendingOrder: (pending: PendingCheckoutOrder | null) => void;
  clearBasket: () => void;
  clear: () => void;
}

const empty = { restaurantId: null, restaurantName: null, lines: [], couponCode: null, tipPaise: 0, pendingOrder: null };

/** Client-side cart, persisted across restarts. Prices here are display-only; the API re-prices. */
export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      ...empty,
      awaitingIds: [],
      markAwaiting: (id) => set((s) => ({ awaitingIds: [...s.awaitingIds.filter((v) => v !== id), id] })),
      unmarkAwaiting: (id) => set((s) => ({ awaitingIds: s.awaitingIds.filter((v) => v !== id) })),
      settlePayment: (id, placed) => {
        const state = get();
        const awaitingIds = state.awaitingIds.filter((v) => v !== id);
        // An older order must not clear items the customer added in the meantime.
        if (state.pendingOrder?.orderId !== id) return set({ awaitingIds });
        const clear = canClearAfterPayment(state, state.pendingOrder, id, placed);
        set({ ...(clear ? empty : { pendingOrder: null }), awaitingIds });
      },
      canAdd: (line) => canIncrease(get().lines, line),
      add: (restaurant, line, quantity = 1) => {
        const state = get();
        if (state.restaurantId && state.restaurantId !== restaurant.id && state.lines.length) return false;
        if (!canIncrease(state.lines, line, quantity)) return false;
        const key = lineKey(line);
        const existing = state.lines.find((l) => l.key === key);
        set({
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          lines: existing
            ? state.lines.map((l) => (l.key === key ? { ...l, ...line, quantity: l.quantity + quantity } : l))
            : [...state.lines, { ...line, key, quantity }],
        });
        track('item_added_to_cart', {
          restaurant_id: restaurant.id,
          restaurant_name: restaurant.name,
          menu_item_id: line.menuItemId,
          item_name: line.name,
          is_veg: line.isVeg,
          variant: line.variantName ?? null,
          addons: line.addonIds.length,
          unit_price: line.unitPricePaise / 100,
          quantity,
          cart_lines: existing ? state.lines.length : state.lines.length + 1,
        });
        return true;
      },
      replaceWith: (restaurant, line) => {
        track('cart_replaced', { from_restaurant_id: get().restaurantId, restaurant_id: restaurant.id, menu_item_id: line.menuItemId });
        set({ ...empty, restaurantId: restaurant.id, restaurantName: restaurant.name, lines: [{ ...line, key: lineKey(line), quantity: 1 }] });
      },
      replaceCart: (restaurant, items) => {
        const merged = new Map<string, CartLine>();
        for (const { line, quantity } of items) {
          if (quantity <= 0) continue;
          const key = lineKey(line);
          const prev = merged.get(key);
          merged.set(key, prev ? { ...prev, quantity: prev.quantity + quantity, unitPricePaise: line.unitPricePaise } : { ...line, key, quantity });
        }
        const lines = [...merged.values()];
        set(lines.length ? { ...empty, restaurantId: restaurant.id, restaurantName: restaurant.name, lines } : { ...empty });
      },
      setQuantity: (key, quantity) => {
        const line = get().lines.find((l) => l.key === key);
        if (!line || !Number.isInteger(quantity) || quantity === line.quantity) return;
        if (quantity > line.quantity && !canIncrease(get().lines, line, quantity - line.quantity)) return;
        if (quantity !== line.quantity) {
          track(quantity < line.quantity ? 'item_removed_from_cart' : 'item_quantity_increased', {
            restaurant_id: get().restaurantId,
            menu_item_id: line.menuItemId,
            item_name: line.name,
            quantity,
          });
        }
        const lines = quantity <= 0 ? get().lines.filter((l) => l.key !== key) : get().lines.map((l) => (l.key === key ? { ...l, quantity } : l));
        set(lines.length ? { lines } : { ...empty });
      },
      removeItems: (ids) => {
        const lines = get().lines.filter((l) => !ids.includes(l.menuItemId));
        set(lines.length ? { lines } : { ...empty });
      },
      setCoupon: (couponCode) => {
        track(couponCode ? 'coupon_applied' : 'coupon_removed', { coupon_code: couponCode ?? get().couponCode });
        set({ couponCode });
      },
      setTip: (tipPaise) => {
        track('tip_selected', { tip: tipPaise / 100 });
        set({ tipPaise });
      },
      setPendingOrder: (pendingOrder) => set({ pendingOrder }),
      clearBasket: () => set({ ...empty }),
      clear: () => set({ ...empty, awaitingIds: [] }),
    }),
    {
      name: 'bocardo-cart',
      storage: createJSONStorage(() => jsonStorage),
      version: 1,
      // Old builds persisted lines without addonNames; a partial line must not
      // crash checkout after an app update.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<CartState>;
        const lines = Array.isArray(p.lines)
          ? p.lines.filter(
              (l) =>
                l &&
                typeof l.key === 'string' &&
                typeof l.menuItemId === 'string' &&
                typeof l.name === 'string' &&
                Number.isSafeInteger(l.unitPricePaise) && l.unitPricePaise >= 0 &&
                Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= 50 &&
                Array.isArray(l.addonIds) && l.addonIds.every((v) => typeof v === 'string') &&
                Array.isArray(l.addonNames) && l.addonNames.every((v) => typeof v === 'string'),
            )
          : [];
        const prev = p.pendingOrder;
        const pendingOrder = prev && typeof prev.orderId === 'string' && typeof prev.shortCode === 'string'
          && typeof prev.quoteId === 'string' && Number.isFinite(prev.createdAt)
          ? { orderId: prev.orderId, shortCode: prev.shortCode, quoteId: prev.quoteId, createdAt: prev.createdAt,
              fingerprint: prev.fingerprint, basket: prev.basket }
          : null;
        const awaitingIds = Array.isArray(p.awaitingIds) ? p.awaitingIds.filter((id) => typeof id === 'string') : [];
        if (!lines.length || typeof p.restaurantId !== 'string') return { ...current, awaitingIds };
        return {
          ...current, lines, pendingOrder, awaitingIds,
          restaurantId: p.restaurantId, restaurantName: typeof p.restaurantName === 'string' ? p.restaurantName : null,
          couponCode: typeof p.couponCode === 'string' ? p.couponCode : null,
          tipPaise: typeof p.tipPaise === 'number' && Number.isInteger(p.tipPaise) && p.tipPaise >= 0 && p.tipPaise <= 50_000 ? p.tipPaise : 0,
        };
      },
    },
  ),
);

export const cartCount = (lines: CartLine[]) => lines.reduce((n, l) => n + l.quantity, 0);
export const cartSubtotal = (lines: CartLine[]) => lines.reduce((n, l) => n + l.quantity * l.unitPricePaise, 0);
export const quantityOf = (lines: CartLine[], menuItemId: string) => lines.filter((l) => l.menuItemId === menuItemId).reduce((n, l) => n + l.quantity, 0);
