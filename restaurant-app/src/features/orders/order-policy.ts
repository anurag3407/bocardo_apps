import type { PartnerOrder } from '../../core/api/generated/model/partnerOrder';
import type { PartnerRestaurantMemberRole } from '../../core/api/generated/model/partnerRestaurantMemberRole';
import type { RejectOrderDto } from '../../core/api/generated/model/rejectOrderDto';

export type KitchenAction =
  | { kind: 'accept'; prepMinutes: number }
  | { kind: 'reject'; reason: RejectOrderDto['reason'] }
  | { kind: 'ready' }
  | { kind: 'extend'; extraMinutes: number }
  | { kind: 'cancel'; reason: string };

type KitchenOrder = Pick<PartnerOrder, 'status' | 'prepMinutes'>;

export function kitchenOptions(order: KitchenOrder, role: PartnerRestaurantMemberRole, typicalMinutes: number) {
  const accepting = order.status === 'PLACED';
  const preparing = order.status === 'ACCEPTED';
  const ready = order.status === 'READY';
  const prep = order.prepMinutes ?? typicalMinutes;
  const remaining = 120 - (order.prepMinutes ?? 0);
  return {
    accepting,
    preparing,
    ready,
    prepMinutes: Number.isFinite(prep) ? Math.max(5, Math.min(120, Math.round(prep))) : 20,
    extension: preparing && remaining >= 5 ? Math.min(10, remaining) : 0,
    canCancel: (role === 'owner' || role === 'manager') && (preparing || ready),
    canCall: accepting || preparing || ready,
  };
}

/** One intent per visible prep duration; a retry after a lost response cannot extend twice.
 *  The server scopes the key by actor, path (including order id) and request body. */
export function intentKey(order: Pick<PartnerOrder, 'id' | 'prepMinutes'>, action: KitchenAction) {
  const suffix = action.kind === 'extend' ? (order.prepMinutes ?? 0) + '-' + action.extraMinutes
    : action.kind === 'accept' ? String(action.prepMinutes)
    : action.kind === 'reject' ? action.reason
    : action.kind === 'cancel' ? action.reason.replace(/[^a-z0-9]/gi, '-').slice(0, 40)
    : 'once';
  return 'kitchen-' + order.id + '-' + action.kind + '-' + suffix;
}

/** The API orders active tickets oldest first. Every page matters, especially the newest one. */
export async function collectActiveOrders<T extends { id: string }>(
  page: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const orders = new Map<string, T>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const { items, nextCursor } = await page(cursor);
    for (const order of items) orders.set(order.id, order);
    if (!nextCursor) break;
    if (cursors.has(nextCursor)) throw new Error('Could not load all orders. Please refresh the board.');
    cursors.add(nextCursor);
    cursor = nextCursor;
  } while (cursor);
  return [...orders.values()];
}
