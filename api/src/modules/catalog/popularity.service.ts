import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { encodeGeohash } from '../../common/utils/geo';
import { DB, type Db } from '../../infra/database/database';
import { CatalogCache } from './catalog.cache';

export interface PopularityStats {
  /** restaurant id → delivered orders in the window */
  restaurantOrders: Record<string, number>;
  /** best-selling dishes in the area, most ordered first */
  dishes: { itemId: string; orders: number }[];
}

const WINDOW_DAYS = 14;
/** Popularity moves slowly; one query per ~5 km area every 15 minutes is plenty. */
const TTL_S = 15 * 60;

/**
 * Area-level popularity from delivered orders. Keyed by a geohash-5 cell (~5 km) rather than per
 * request, so a whole neighbourhood shares one cached aggregate.
 */
@Injectable()
export class PopularityService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cache: CatalogCache,
  ) {}

  forPoint(lat: number, lng: number, restaurantIds: string[]): Promise<PopularityStats> {
    if (!restaurantIds.length) return Promise.resolve({ restaurantOrders: {}, dishes: [] });
    const cell = encodeGeohash({ lat, lng }, 5);
    // the candidate set differs slightly across a cell; the union is cheap and the misses harmless
    return this.cache.getOrLoad(`reco:pop:${cell}`, TTL_S, () => this.load(restaurantIds));
  }

  private async load(ids: string[]): Promise<PopularityStats> {
    const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000);
    const [byRestaurant, dishes] = await Promise.all([
      this.db
        .selectFrom('orders')
        .select(['restaurant_id', sql<number>`count(*)`.as('n')])
        .where('restaurant_id', 'in', ids)
        .where('status', '=', 'DELIVERED')
        .where('delivered_at', '>=', since)
        .groupBy('restaurant_id')
        .execute(),
      this.db
        .selectFrom('order_items as i')
        .innerJoin('orders as o', 'o.id', 'i.order_id')
        .select(['i.menu_item_id', sql<number>`count(distinct o.id)`.as('n')])
        .where('o.restaurant_id', 'in', ids)
        .where('o.status', '=', 'DELIVERED')
        .where('o.delivered_at', '>=', since)
        .where('i.menu_item_id', 'is not', null)
        .groupBy('i.menu_item_id')
        .orderBy(sql`count(distinct o.id)`, 'desc')
        .limit(40)
        .execute(),
    ]);
    return {
      restaurantOrders: Object.fromEntries(byRestaurant.map((r) => [r.restaurant_id, Number(r.n)])),
      dishes: dishes.map((d) => ({ itemId: d.menu_item_id!, orders: Number(d.n) })),
    };
  }
}
