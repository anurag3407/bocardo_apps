/**
 * Pure ranking maths for the home feed. No I/O, so it is cheap, deterministic and unit tested.
 *
 * score = 0.30·quality + 0.20·popularity + 0.20·speed + 0.25·affinity + 0.05·freshness
 * then: closed restaurants sink, and a diversity pass stops one cuisine filling the top rows.
 */

export interface RankInput {
  id: string;
  cuisines: string[];
  ratingAvg: number;
  ratingCount: number;
  etaMinutes: number;
  isOpen: boolean;
  isVegOnly: boolean;
  /** Delivered orders in the popularity window (14 days). */
  recentOrders: number;
  /** Days since the restaurant went live; null when unknown. */
  ageDays?: number | null;
}

export interface UserTaste {
  /** cuisine (lower-case) → share of the user's recent orders, 0..1 */
  cuisines: Record<string, number>;
  /** share of the user's ordered items that were veg, 0..1 */
  vegShare: number;
  /** restaurant id → times ordered */
  restaurants: Record<string, number>;
}

export const EMPTY_TASTE: UserTaste = { cuisines: {}, vegShare: 0, restaurants: {} };

const WEIGHTS = { quality: 0.3, popularity: 0.2, speed: 0.2, affinity: 0.25, freshness: 0.05 };
/** Bayesian prior: a new place is assumed to be a 3.9 until ~20 ratings say otherwise. */
const PRIOR_MEAN = 3.9;
const PRIOR_WEIGHT = 20;

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Rating shrunk towards the prior, so 5.0 from 2 ratings doesn't beat 4.6 from 900. */
export function bayesianRating(avg: number, count: number): number {
  return (PRIOR_MEAN * PRIOR_WEIGHT + avg * count) / (PRIOR_WEIGHT + count);
}

export function qualityScore(avg: number, count: number): number {
  return clamp01((bayesianRating(avg, count) - 3) / 2);
}

export function popularityScore(orders: number, maxOrders: number): number {
  if (maxOrders <= 0) return 0;
  return clamp01(Math.log1p(orders) / Math.log1p(maxOrders));
}

/** 15 min or less is perfect, 60 min or more is worthless. */
export function speedScore(etaMinutes: number): number {
  return clamp01((60 - etaMinutes) / 45);
}

export function affinityScore(r: Pick<RankInput, 'cuisines' | 'isVegOnly'>, taste: UserTaste) {
  const cuisine = r.cuisines.reduce(
    (best, c) => Math.max(best, taste.cuisines[c.toLowerCase()] ?? 0),
    0,
  );
  // mostly-veg eaters get a nudge towards pure-veg kitchens
  const veg = taste.vegShare >= 0.8 && r.isVegOnly ? 0.25 : 0;
  return clamp01(cuisine + veg);
}

/** Gives brand-new restaurants a little exposure for their first month. */
export function freshnessScore(ageDays: number | null | undefined): number {
  if (ageDays == null) return 0;
  return clamp01((30 - ageDays) / 30);
}

export function scoreRestaurant(r: RankInput, maxOrders: number, taste: UserTaste): number {
  const s =
    WEIGHTS.quality * qualityScore(r.ratingAvg, r.ratingCount) +
    WEIGHTS.popularity * popularityScore(r.recentOrders, maxOrders) +
    WEIGHTS.speed * speedScore(r.etaMinutes) +
    WEIGHTS.affinity * affinityScore(r, taste) +
    WEIGHTS.freshness * freshnessScore(r.ageDays);
  return r.isOpen ? s : s - 1;
}

/**
 * Re-orders a ranked list so no cuisine appears more than `maxRun` times in a row while
 * something else is still available. Keeps the best-first order otherwise.
 */
export function diversify<T extends { cuisines: string[] }>(ranked: T[], maxRun = 2): T[] {
  const pool = [...ranked];
  const out: T[] = [];
  while (pool.length) {
    const recent = out.slice(-maxRun).map((r) => primary(r));
    const blocked = recent.length === maxRun && recent.every((c) => c === recent[0]);
    const idx = blocked ? pool.findIndex((r) => primary(r) !== recent[0]) : 0;
    out.push(pool.splice(idx === -1 ? 0 : idx, 1)[0]);
  }
  return out;
}

const primary = (r: { cuisines: string[] }) => r.cuisines[0]?.toLowerCase() ?? '';

/** Builds the taste profile from (cuisines, veg flag) of the user's recent order lines. */
export function buildTaste(
  orders: { restaurantId: string; cuisines: string[] }[],
  items: { isVeg: boolean; quantity: number }[],
): UserTaste {
  const cuisines: Record<string, number> = {};
  const restaurants: Record<string, number> = {};
  for (const o of orders) {
    restaurants[o.restaurantId] = (restaurants[o.restaurantId] ?? 0) + 1;
    for (const c of o.cuisines) cuisines[c.toLowerCase()] = (cuisines[c.toLowerCase()] ?? 0) + 1;
  }
  const top = Math.max(0, ...Object.values(cuisines));
  for (const k of Object.keys(cuisines)) cuisines[k] = top ? cuisines[k] / top : 0;
  const totalQty = items.reduce((s, i) => s + i.quantity, 0);
  const vegQty = items.reduce((s, i) => s + (i.isVeg ? i.quantity : 0), 0);
  return { cuisines, restaurants, vegShare: totalQty ? vegQty / totalQty : 0 };
}
