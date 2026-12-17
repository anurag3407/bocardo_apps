import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyticsPayload, screenName, usageProperties } from './usage';
import { safeEvent } from './safe-event';

describe('telemetry boundary', () => {
  it('uses file routes and rejects IDs, query text and unknown deep links', () => {
    assert.equal(screenName(['(tabs)', 'search']), '/search');
    assert.equal(screenName(['order', '[id]']), '/order/[id]');
    assert.equal(screenName(['order', 'private-fixture']), '/other');
    assert.equal(screenName(['login?token=private-fixture']), '/other');
  });
  it('keeps counts and checkout outcomes, never typed text, payment details or precise totals', () => {
    assert.deepEqual(usageProperties({
      query: 'private-fixture', order_id: 'private-fixture', label: 'private-fixture',
      no_results: false, items: 2, price: 12, order_total: 345, coupon_code: 'private-fixture',
      payment_method: 'online', reason: 'network_uncertain', tip: 200, quantity: 123456,
    }), { no_results: false, items: 2, payment_method: 'online', reason: 'network_uncertain' });
    assert.deepEqual(analyticsPayload({
      $screen_name: '/order/private-fixture', $current_url: 'https://example.invalid?token=private-fixture',
      $app_version: '1.2.3', $set: { email: 'private-fixture' },
    }, 'customer'), { $screen_name: '/other', $app_version: '1.2.3', app: 'customer' });
  });
  it('keeps release and stage, but not a previous account, gateway message or request', () => {
    const id = '9e5ec140-4177-4b85-a934-c2b239cee011';
    const input = {
      release: 'customer@1.0.0', user: { id, email: 'private-fixture' },
      request: { url: 'https://example.invalid/private-fixture' }, tags: { stage: 'razorpay_checkout' },
      exception: { values: [{ type: 'TypeError', value: 'private-fixture' }] },
    };
    const event = safeEvent(input);
    assert.equal(event.release, 'customer@1.0.0');
    assert.equal(event.user, undefined);
    assert.equal(event.exception.values[0].value, 'Payment SDK failure');
    assert.ok(!JSON.stringify(event).includes('private-fixture'));
    assert.deepEqual(safeEvent(input, id).user, { id });
    assert.equal(safeEvent(input, 'someone-else').user, undefined);
  });
});
