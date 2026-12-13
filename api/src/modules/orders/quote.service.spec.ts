jest.mock('kysely', () => ({
  sql: () => ({}),
}));

import { COD_LIMIT_PAISE } from './quote.service';

describe('QuoteService COD limit alignment', () => {
  it('caps COD eligibility at ₹700 (70,000 paise)', () => {
    expect(COD_LIMIT_PAISE).toBe(70_000);
  });
});
