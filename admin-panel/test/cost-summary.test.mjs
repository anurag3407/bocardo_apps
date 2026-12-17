import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costSummary, perDelivery } from '../src/features/analytics/cost-model.ts';

function example() {
  return {
    totals: { delivered: 2, gmvPaise: 10000, platformRevenuePaise: 700 },
    previous: { delivered: 3, platformRevenuePaise: 600 },
    revenue: {
      itemTotalPaise: 8000, packagingFeePaise: 300, deliveryFeePaise: 1500,
      platformFeePaise: 200, taxPaise: 300, tipPaise: 200, discountPaise: 500,
      restaurantEarningsPaise: 7000, riderEarningsPaise: 2000, platformEarningsPaise: 700,
    },
    costs: {
      settledDeliveries: 2, previousSettledDeliveries: 3,
      deliveredRefundPaise: 1500, otherRefundPaise: 8000,
      pendingRefundPaise: 700, failedRefundCount: 1,
    },
  };
}

test('count only completed delivery refunds once; no duplicate discounts, tax, or tips', () => {
  const c = costSummary(example());
  assert.equal(c.gross, 10500);
  assert.equal(c.net, 8500);
  assert.equal(c.partners, 9000);
  assert.equal(c.deliveryPay, 1800);
  assert.equal(c.platform, 700);
  assert.equal(c.previousPlatform, 600);
});

test('a previous API version without costs never displays a made-up zero', () => {
  const c = costSummary({ ...example(), costs: undefined });
  assert.equal(c.net, null);
  assert.equal(c.platform, null);
  assert.equal(c.previousPlatform, null);
  assert.equal(c.partners, null);
});

test('zero refunds and a real zero share are valid amounts', () => {
  const a = example();
  a.costs.deliveredRefundPaise = 0;
  a.revenue.restaurantEarningsPaise = 7700;
  a.totals.platformRevenuePaise = a.revenue.platformEarningsPaise = 0;
  const c = costSummary(a);
  assert.equal(c.platform, 0);
  assert.equal(c.net, 10000);
});

test('an incomplete or unbalanced split cannot claim a platform share', () => {
  const a = example();
  a.costs.settledDeliveries = 1;
  a.costs.previousSettledDeliveries = 2;
  const c = costSummary(a);
  assert.equal(c.platform, null);
  assert.equal(c.previousPlatform, null);
  assert.equal(c.net, 8500);
  a.costs.settledDeliveries = 2;
  a.revenue.restaurantEarningsPaise++;
  assert.equal(costSummary(a).covered, false);
});

test('subsidies keep their sign and unit amounts round symmetrically', () => {
  const a = example();
  a.revenue.riderEarningsPaise = 3001;
  a.revenue.platformEarningsPaise = a.totals.platformRevenuePaise = -301;
  const c = costSummary(a);
  assert.equal(c.platform, -301);
  assert.equal(perDelivery(c.platform, 2), -151);
  assert.equal(perDelivery(null, 3), null);
  assert.equal(perDelivery(100, 0), null);
});

test('do not claim a net amount if reported refunds exceed the original bill', () => {
  const a = example();
  a.costs.deliveredRefundPaise = 10001;
  assert.equal(costSummary(a).net, null);
});
