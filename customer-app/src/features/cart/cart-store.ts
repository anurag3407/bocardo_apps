import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { PaymentSession } from '@/core/payments/checkout';
import { jsonStorage } from '@/core/storage/kv';
import { track } from '@/core/telemetry';

export interface CartLine {
  /** Same item + options merge into one line. */
  key: string;
  menuItemId: string;
  name: string;
  isVeg: boolean;
  variantId: string | null;
  variantName: string | null;
  addonIds: string[];
  addonNames: string[];
  unitPricePaise: number;
  quantity: number;
}

export interface PendingCheckoutOrder {
  orderId: string;
  shortCode: string;
  quoteId: string;
  customerNote: string;
  paymentSession: PaymentSession;
  createdAt: number;
}

interface CartState {
  restaurantId: string | null;
  restaurantName: string | null;
  lines: CartLine[];
  couponCode: string | null;
  tipPaise: number;
  /** Tracks an unpaid PAYMENT_PENDING order so cancelled checkouts can retry or be superseded atomically. */
  pendingOrder: PendingCheckoutOrder | null;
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
  clear: () => void;
}

const lineKey = (l: Pick<CartLine, 'menuItemId' | 'variantId' | 'addonIds'>) => [l.menuItemId, l.variantId ?? '-', [...l.addonIds].sort().join(',')].join('|');

const empty = { restaurantId: null, restaurantName: null, lines: [], couponCode: null, tipPaise: 0, pendingOrder: null };

/** Client-side cart, persisted across restarts. Prices here are display-only; the API re-prices. */
export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      ...empty,
      add: (restaurant, line, quantity = 1) => {
        const state = get();
        if (state.restaurantId && state.restaurantId !== restaurant.id && state.lines.length) return false;
        const key = lineKey(line);
        const existing = state.lines.find((l) => l.key === key);
        set({
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          lines: existing
            ? state.lines.map((l) => (l.key === key ? { ...l, quantity: l.quantity + quantity, unitPricePaise: line.unitPricePaise } : l))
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
        if (line && quantity !== line.quantity) {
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
      clear: () => set({ ...empty }),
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
                typeof l.unitPricePaise === 'number' &&
                typeof l.quantity === 'number' &&
                Array.isArray(l.addonIds) &&
                Array.isArray(l.addonNames),
            )
          : [];
        const pending =
          p.pendingOrder &&
          typeof p.pendingOrder.orderId === 'string' &&
          typeof p.pendingOrder.paymentSession?.providerOrderId === 'string'
            ? p.pendingOrder
            : null;
        return { ...current, ...p, lines, pendingOrder: pending };
      },
    },
  ),
);

export const cartCount = (lines: CartLine[]) => lines.reduce((n, l) => n + l.quantity, 0);
export const cartSubtotal = (lines: CartLine[]) => lines.reduce((n, l) => n + l.quantity * l.unitPricePaise, 0);
export const quantityOf = (lines: CartLine[], menuItemId: string) => lines.filter((l) => l.menuItemId === menuItemId).reduce((n, l) => n + l.quantity, 0);
