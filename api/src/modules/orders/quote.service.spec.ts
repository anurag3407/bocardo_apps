jest.mock('kysely', () => ({
  sql: () => ({}),
}));

import { COD_LIMIT_PAISE } from './quote.service';

describe('QuoteService COD limit alignment', () => {
  it('caps COD eligibility at ₹2,000 to match rider default cash_limit_paise', () => {
    expect(COD_LIMIT_PAISE).toBe(200_000);
  });
});
