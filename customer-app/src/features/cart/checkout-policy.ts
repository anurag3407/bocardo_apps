import type { QuoteDto, QuoteRequestDto } from '../../core/api/generated/model';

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
  maxPerOrder?: number;
}

export interface PendingCheckoutOrder {
  orderId: string;
  shortCode: string;
  quoteId: string;
  fingerprint?: string;
  basket?: string;
  createdAt: number;
}

interface Basket {
  restaurantId: string | null;
  lines: CartLine[];
  couponCode: string | null;
  tipPaise: number;
}

export const lineKey = (line: Pick<CartLine, 'menuItemId' | 'variantId' | 'addonIds'>) =>
  [line.menuItemId, line.variantId ?? '-', [...line.addonIds].sort().join(',')].join('|');

export function canIncrease(lines: CartLine[], line: Omit<CartLine, 'key' | 'quantity'>, amount = 1) {
  if (!Number.isInteger(amount) || amount <= 0 || line.addonIds.length > 20) return false;
  const key = lineKey(line);
  const same = lines.find((l) => l.key === key);
  if (!same && lines.length >= 50) return false;
  const total = lines.reduce((n, l) => n + (l.menuItemId === line.menuItemId ? l.quantity : 0), 0);
  return total + amount <= (line.maxPerOrder ?? 50) && (same?.quantity ?? 0) + amount <= 50;
}

export function buildQuoteRequest(cart: Basket, addressId: string | null): QuoteRequestDto | null {
  if (!cart.restaurantId || !addressId || !cart.lines.length) return null;
  return {
    restaurantId: cart.restaurantId, addressId, couponCode: cart.couponCode ?? undefined, tipPaise: cart.tipPaise,
    items: cart.lines.map((line) => ({
      menuItemId: line.menuItemId,
      variantId: line.variantId,
      addonIds: line.addonIds,
      quantity: line.quantity,
      expectedUnitPricePaise: line.unitPricePaise,
    })),
  };
}

// No customer note, phone, address text or payment tokens in persisted cart metadata.
export const basketKey = (cart: Basket) => JSON.stringify(buildQuoteRequest(cart, 'basket'));

/** Only the digest is retained. A reissued quote ID alone must not invalidate a cancelled session. */
export function paymentIdentity(quote: QuoteDto, request: QuoteRequestDto, note: string) {
  return JSON.stringify([request, quote.deliveryAddress, quote.lines, quote.pricing, note.trim()]);
}

export function canResume(
  pending: PendingCheckoutOrder,
  fingerprint: string,
  method: 'cod' | 'online',
  now = Date.now(),
) {
  const age = now - pending.createdAt;
  return method === 'online' && pending.fingerprint === fingerprint && age >= 0 && age < 10 * 60_000;
}

export function canClearAfterPayment(cart: Basket, pending: PendingCheckoutOrder, orderId: string, placed: boolean) {
  return placed && pending.orderId === orderId && pending.basket === basketKey(cart);
}

export const isPlaced = (status: string) => ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'].includes(status);

export function quoteMatches(request: QuoteRequestDto | null, settled: QuoteRequestDto | null): boolean {
  return !!request && !!settled && JSON.stringify(request) === JSON.stringify(settled);
}
