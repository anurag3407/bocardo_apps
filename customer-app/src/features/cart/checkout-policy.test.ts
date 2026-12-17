import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { QuoteDto } from '../../core/api/generated/model';
import {
  basketKey, buildQuoteRequest, canClearAfterPayment, canIncrease, canResume,
  isPlaced, lineKey, paymentIdentity, quoteMatches, type CartLine,
} from './checkout-policy';

const line: CartLine = {
  key: 'dish|-|', name: 'Test dish', menuItemId: 'dish', unitPricePaise: 9600,
  addonIds: [], addonNames: [], variantId: null, variantName: null,
  isVeg: true, quantity: 2, maxPerOrder: 3,
};
const basket = { restaurantId: 'kitchen', lines: [line], couponCode: null, tipPaise: 0 };
const request = buildQuoteRequest(basket, 'home')!;
const pending = { orderId: 'A', quoteId: 'quote', shortCode: '123', createdAt: 1000, fingerprint: 'key', basket: basketKey(basket) };

describe('customer checkout', () => {
  it('does not request a quote without an address or items', () => {
    assert.equal(buildQuoteRequest(basket, null), null);
    assert.equal(buildQuoteRequest({ ...basket, lines: [] }, 'home'), null);
    assert.equal(quoteMatches(null, null), false);
  });

  it('hides a stale quote immediately after every price- or address-affecting edit', () => {
    assert.equal(quoteMatches(request, { ...request }), true);
    for (const changed of [
      { ...request, addressId: 'work' },
      { ...request, restaurantId: 'other' },
      { ...request, couponCode: 'TEST' },
      { ...request, tipPaise: 2000 },
      { ...request, items: [{ ...request.items[0], quantity: 3 }] },
      { ...request, items: [{ ...request.items[0], variantId: 'large' }] },
      { ...request, items: [{ ...request.items[0], addonIds: ['extra'] }] },
    ]) assert.equal(quoteMatches(changed, request), false);
  });

  it('keeps the same retry identity after a quote refresh but not a price, address or note change', () => {
    const q = { quoteId: '1', deliveryAddress: { line1: 'A' }, lines: [], pricing: { totalPaise: 19200 } } as unknown as QuoteDto;
    const first = paymentIdentity(q, request, 'ring bell');
    assert.equal(paymentIdentity({ ...q, quoteId: '2' }, request, ' ring bell '), first);
    assert.notEqual(paymentIdentity({ ...q, deliveryAddress: { ...q.deliveryAddress, line1: 'B' } }, request, 'ring bell'), first);
    assert.notEqual(paymentIdentity({ ...q, pricing: { ...q.pricing, totalPaise: 20000 } }, request, 'ring bell'), first);
    assert.notEqual(paymentIdentity(q, request, ''), first);
  });

  it('resumes only matching, recent online sessions with a stored fingerprint', () => {
    assert.equal(canResume(pending, 'key', 'online', 2000), true);
    assert.equal(canResume(pending, 'changed', 'online', 2000), false);
    assert.equal(canResume(pending, 'key', 'cod', 2000), false);
    assert.equal(canResume(pending, 'key', 'online', 601000), false);
    assert.equal(canResume(pending, 'key', 'online', 0), false);
    assert.equal(canResume({ ...pending, fingerprint: undefined }, 'key', 'online', 2000), false);
  });

  it('never reports pending/failed payment as placed or clears a newer cart', () => {
    assert.equal(isPlaced('PAYMENT_PENDING'), false);
    assert.equal(isPlaced('PAYMENT_FAILED'), false);
    assert.equal(isPlaced('ACCEPTED'), true);
    assert.equal(canClearAfterPayment(basket, pending, 'A', true), true);
    assert.equal(canClearAfterPayment(basket, pending, 'A', false), false);
    assert.equal(canClearAfterPayment(basket, pending, 'B', true), false);
    assert.equal(canClearAfterPayment({ ...basket, tipPaise: 2000 }, pending, 'A', true), false);
    assert.equal(canClearAfterPayment({ ...basket, lines: [{ ...line, quantity: 3 }] }, pending, 'A', true), false);
  });

  it('merges equivalent add-ons but respects dish limits across variants', () => {
    assert.equal(lineKey({ ...line, addonIds: ['a', 'b'] }), lineKey({ ...line, addonIds: ['b', 'a'] }));
    assert.equal(canIncrease([line], line), true);
    assert.equal(canIncrease([line], { ...line, variantId: 'large' }, 2), false);
    assert.equal(canIncrease([line], line, -1), false);
    assert.equal(canIncrease([line], { ...line, addonIds: Array(21).fill('extra') }), false);
  });

  it('enforces the API limits of 50 lines and 50 units of one selection', () => {
    const full = Array.from({ length: 50 }, (_, i) => ({ ...line, key: 'k' + i, menuItemId: 'item' + i }));
    assert.equal(canIncrease(full, line), false);
    const big = { ...line, maxPerOrder: 100, quantity: 50 };
    assert.equal(canIncrease([big], big), false);
  });
});
