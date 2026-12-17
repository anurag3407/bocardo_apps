import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parsePricePaise } from './menu-policy';

it('parses exact paise without floating-point rounding', () => {
  assert.equal(parsePricePaise('2.01'), 201);
  assert.equal(parsePricePaise('18.9'), 1890);
  assert.equal(parsePricePaise(' 10000 '), 1_000_000);
  assert.equal(parsePricePaise('1'), 100);
});

it('rejects incomplete, over-precise, exponential and out-of-range dish prices', () => {
  for (const input of ['1.', '1e2', '10.001', '0.99', '-12', '10000.01', '', '2,35']) {
    assert.equal(parsePricePaise(input), null, input);
  }
});
