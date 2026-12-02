import {
  affinityScore,
  bayesianRating,
  buildTaste,
  diversify,
  EMPTY_TASTE,
  popularityScore,
  scoreRestaurant,
  speedScore,
  type RankInput,
} from './recommendation-scoring';

const base: RankInput = {
  id: 'r',
  cuisines: ['Biryani'],
  ratingAvg: 4.2,
  ratingCount: 100,
  etaMinutes: 30,
  isOpen: true,
  isVegOnly: false,
  recentOrders: 10,
};

describe('recommendation scoring', () => {
  it('shrinks thin ratings towards the prior', () => {
    expect(bayesianRating(5, 2)).toBeLessThan(bayesianRating(4.6, 900));
    expect(bayesianRating(0, 0)).toBeCloseTo(3.9);
  });

  it('scores popularity on a log scale and handles an empty market', () => {
    expect(popularityScore(0, 0)).toBe(0);
    expect(popularityScore(100, 100)).toBe(1);
    expect(popularityScore(10, 100)).toBeGreaterThan(0.4);
  });

  it('prefers faster delivery', () => {
    expect(speedScore(15)).toBe(1);
    expect(speedScore(60)).toBe(0);
    expect(speedScore(25)).toBeGreaterThan(speedScore(40));
  });

  it('sinks closed restaurants below every open one', () => {
    const closed = scoreRestaurant({ ...base, isOpen: false, ratingAvg: 5, ratingCount: 999 }, 10, EMPTY_TASTE);
    const open = scoreRestaurant({ ...base, ratingAvg: 3, ratingCount: 5, etaMinutes: 59 }, 10, EMPTY_TASTE);
    expect(open).toBeGreaterThan(closed);
  });

  it('personalises by cuisine affinity', () => {
    const taste = buildTaste(
      [
        { restaurantId: 'a', cuisines: ['Pizza'] },
        { restaurantId: 'a', cuisines: ['Pizza'] },
        { restaurantId: 'b', cuisines: ['Chinese'] },
      ],
      [{ isVeg: false, quantity: 3 }],
    );
    expect(taste.cuisines.pizza).toBe(1);
    expect(taste.cuisines.chinese).toBe(0.5);
    expect(taste.restaurants.a).toBe(2);
    const pizza = scoreRestaurant({ ...base, id: 'p', cuisines: ['Pizza'] }, 10, taste);
    const biryani = scoreRestaurant({ ...base, id: 'b2', cuisines: ['Biryani'] }, 10, taste);
    expect(pizza).toBeGreaterThan(biryani);
  });

  it('nudges mostly-veg eaters to pure-veg kitchens', () => {
    const taste = buildTaste([], [{ isVeg: true, quantity: 9 }, { isVeg: false, quantity: 1 }]);
    expect(affinityScore({ cuisines: ['Thali'], isVegOnly: true }, taste)).toBeGreaterThan(
      affinityScore({ cuisines: ['Thali'], isVegOnly: false }, taste),
    );
  });

  it('breaks up long runs of the same cuisine', () => {
    const r = (id: string, c: string) => ({ id, cuisines: [c] });
    const out = diversify([r('1', 'pizza'), r('2', 'pizza'), r('3', 'pizza'), r('4', 'thai')]);
    expect(out.map((x) => x.id)).toEqual(['1', '2', '4', '3']);
  });
});
