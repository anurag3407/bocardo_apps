import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { DB, type Db } from '../../infra/database/database';
import { CatalogCache } from './catalog.cache';
import type { HomeFeedDto } from './catalog.dto';
import { CatalogService } from './catalog.service';
import { PopularityService } from './popularity.service';
import {
  buildTaste,
  diversify,
  EMPTY_TASTE,
  scoreRestaurant,
  type UserTaste,
} from './recommendation-scoring';

type Card = HomeFeedDto['restaurants'][number];

const TASTE_TTL_S = 30 * 60;
const TASTE_WINDOW_DAYS = 120;
const ROW = 10;
const NEW_DAYS = 30;

/**
 * The customer home feed: personalised, explainable rows built from data we already hold
 * (order history, ratings, area popularity). No external ML service and no per-request
 * heavy queries: the candidate set, area popularity and the user's taste are all cached.
 */
@Injectable()
export class HomeFeedService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly catalog: CatalogService,
    private readonly popularity: PopularityService,
    private readonly cache: CatalogCache,
  ) {}

  async feed(lat: number, lng: number, userId?: string, vegMode = false): Promise<HomeFeedDto> {
    const all = await this.catalog.deliverableCards(lat, lng);
    // Veg Mode (Zomato-style): any kitchen with veg dishes stays; its non-veg dishes are hidden in-app
    const found = all && vegMode ? onlyServingVeg(all) : all;
    if (!found || !found.cards.length) {
      return {
        serviceable: !!found,
        personalized: false,
        sections: [],
        trendingDishes: [],
        cuisines: [],
        restaurants: [],
      };
    }
    const { rows, cards } = found;
    const [pop, taste] = await Promise.all([
      this.popularity.forPoint(
        lat,
        lng,
        rows.map((r) => r.id),
      ),
      userId ? this.taste(userId) : Promise.resolve(EMPTY_TASTE),
    ]);
    const personalized = Object.keys(taste.restaurants).length > 0;
    const liveSince = new Map(rows.map((r) => [r.id, r.live_since]));
    const now = Date.now();
    const ageDays = (id: string) => {
      const since = liveSince.get(id);
      return since ? (now - new Date(since).getTime()) / 86_400_000 : null;
    };
    const maxOrders = Math.max(0, ...Object.values(pop.restaurantOrders));
    const orders = (id: string) => pop.restaurantOrders[id] ?? 0;

    const score = new Map(
      cards.map((c) => [
        c.id,
        scoreRestaurant({ ...c, recentOrders: orders(c.id), ageDays: ageDays(c.id) }, maxOrders, taste),
      ]),
    );
    const ranked = diversify([...cards].sort((a, b) => score.get(b.id)! - score.get(a.id)!));
    const open = ranked.filter((c) => c.isOpen);

    const sections: HomeFeedDto['sections'] = [];
    const push = (
      key: HomeFeedDto['sections'][number]['key'],
      title: string,
      subtitle: string | null,
      list: Card[],
      min = 2,
    ) => {
      if (list.length >= min) sections.push({ key, title, subtitle, restaurants: list.slice(0, ROW) });
    };

    const again = open
      .filter((c) => taste.restaurants[c.id])
      .sort((a, b) => taste.restaurants[b.id] - taste.restaurants[a.id]);
    push('order_again', 'Order again', 'Your favourites, ready when you are', again, 1);

    const againIds = new Set(again.slice(0, ROW).map((c) => c.id));
    const forYou = open.filter((c) => !againIds.has(c.id));
    push(
      'for_you',
      personalized ? 'Recommended for you' : 'Top picks near you',
      personalized ? 'Based on what you love to order' : 'Loved by people around you',
      forYou,
    );

    push(
      'popular',
      'Popular near you',
      'Most ordered in your area this fortnight',
      open.filter((c) => orders(c.id) > 0).sort((a, b) => orders(b.id) - orders(a.id)),
      3,
    );
    push(
      'fastest',
      'Delivered fast',
      'Arriving in 30 minutes or less',
      open.filter((c) => c.etaMinutes <= 30).sort((a, b) => a.etaMinutes - b.etaMinutes),
      3,
    );
    push(
      'top_rated',
      'Top rated',
      'Rated 4.2+ by customers',
      open
        .filter((c) => c.ratingCount >= 10 && c.ratingAvg >= 4.2)
        .sort((a, b) => b.ratingAvg - a.ratingAvg),
      3,
    );
    push(
      'new',
      'New on Bocardo',
      'Fresh kitchens, just joined',
      open.filter((c) => (ageDays(c.id) ?? Infinity) <= NEW_DAYS),
      2,
    );

    const cuisineCounts = new Map<string, number>();
    for (const c of cards)
      for (const x of c.cuisines) cuisineCounts.set(x, (cuisineCounts.get(x) ?? 0) + 1);
    const cuisines = [...cuisineCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      // the user's favourite cuisines first, then the most common
      .sort(
        (a, b) =>
          (taste.cuisines[b.name.toLowerCase()] ?? 0) - (taste.cuisines[a.name.toLowerCase()] ?? 0) ||
          b.count - a.count,
      );

    return {
      serviceable: true,
      personalized,
      sections,
      trendingDishes: await this.trendingDishes(pop.dishes, cards, vegMode),
      cuisines,
      restaurants: ranked,
    };
  }

  /** Area best-sellers that are orderable right now; falls back to marked bestsellers on day one. */
  private async trendingDishes(
    popular: { itemId: string; orders: number }[],
    cards: Card[],
    vegOnly: boolean,
  ) {
    const openCards = new Map(cards.filter((c) => c.isOpen).map((c) => [c.id, c]));
    if (!openCards.size) return [];
    const counts = new Map(popular.map((d) => [d.itemId, d.orders]));

    let query = this.db
      .selectFrom('menu_items')
      .select(['id', 'name', 'price_paise', 'is_veg', 'image_url', 'restaurant_id', 'is_bestseller'])
      .where('restaurant_id', 'in', [...openCards.keys()])
      .where('is_active', '=', true)
      .where('in_stock', '=', true);
    if (vegOnly) query = query.where('is_veg', '=', true);
    const rows = await query
      .where((eb) =>
        popular.length
          ? eb.or([eb('id', 'in', popular.map((d) => d.itemId)), eb('is_bestseller', '=', true)])
          : eb('is_bestseller', '=', true),
      )
      .orderBy(sql`image_url is null`)
      .limit(60)
      .execute();

    const perRestaurant = new Map<string, number>();
    return rows
      .map((d) => ({ d, n: counts.get(d.id) ?? 0 }))
      .sort((a, b) => b.n - a.n || Number(!!b.d.image_url) - Number(!!a.d.image_url))
      // at most two dishes per kitchen so the row stays varied
      .filter(({ d }) => {
        const seen = perRestaurant.get(d.restaurant_id) ?? 0;
        perRestaurant.set(d.restaurant_id, seen + 1);
        return seen < 2;
      })
      .slice(0, 12)
      .map(({ d, n }) => ({
        itemId: d.id,
        name: d.name,
        pricePaise: d.price_paise,
        isVeg: d.is_veg,
        imageUrl: d.image_url,
        orderCount: n,
        restaurant: openCards.get(d.restaurant_id)!,
      }));
  }

  /** Cuisine and veg preferences from the user's recent orders, cached per user. */
  private taste(userId: string): Promise<UserTaste> {
    return this.cache.getOrLoad(`reco:taste:${userId}`, TASTE_TTL_S, async () => {
      const since = new Date(Date.now() - TASTE_WINDOW_DAYS * 86_400_000);
      const [orders, items] = await Promise.all([
        this.db
          .selectFrom('orders as o')
          .innerJoin('restaurants as r', 'r.id', 'o.restaurant_id')
          .select(['o.restaurant_id', 'r.cuisines'])
          .where('o.customer_id', '=', userId)
          .where('o.status', '=', 'DELIVERED')
          .where('o.created_at', '>=', since)
          .orderBy('o.created_at', 'desc')
          .limit(60)
          .execute(),
        this.db
          .selectFrom('order_items as i')
          .innerJoin('orders as o', 'o.id', 'i.order_id')
          .select(['i.is_veg', 'i.quantity'])
          .where('o.customer_id', '=', userId)
          .where('o.status', '=', 'DELIVERED')
          .where('o.created_at', '>=', since)
          .limit(300)
          .execute(),
      ]);
      return buildTaste(
        orders.map((o) => ({ restaurantId: o.restaurant_id, cuisines: o.cuisines })),
        items.map((i) => ({ isVeg: i.is_veg, quantity: i.quantity })),
      );
    });
  }
}

/** Keeps the restaurants (and their candidate rows) that have at least one orderable veg dish. */
function onlyServingVeg<R extends { id: string }, C extends { id: string; vegDishCount: number }>(found: {
  rows: R[];
  cards: C[];
}) {
  const keep = new Set(found.cards.filter((c) => c.vegDishCount > 0).map((c) => c.id));
  return { rows: found.rows.filter((r) => keep.has(r.id)), cards: found.cards.filter((c) => keep.has(c.id)) };
}
