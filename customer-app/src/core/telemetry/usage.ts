// Keep only aggregate product signals. Never forward user text (queries, address
// labels, coupon names), order identifiers, exact payment values or raw links.
const counts = new Set([
  'restaurants', 'dishes', 'items', 'item_count', 'skipped_count', 'addons', 'quantity', 'cart_lines', 'seconds_left',
]);
const flags = new Set([
  'enabled', 'has_trip', 'has_coupon', 'serviceable', 'is_veg', 'is_bestseller', 'veg_mode', 'no_results', 'from_background',
]);
const options: Record<string, string[]> = {
  payment_method: ['cod', 'online'],
  method: ['phone_otp'],
  action: ['accept', 'reject', 'ready', 'cancel', 'extend'],
  target: ['customer', 'rider', 'restaurant'],
  reason: ['payment_cancelled', 'network_uncertain', 'gateway_error', 'unknown', 'NETWORK_ERROR', 'HTTP_ERROR'],
};

export function usageProperties(input: Record<string, unknown> = {}) {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(input)) {
    if (counts.has(key) && typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 10_000) safe[key] = value;
    if (flags.has(key) && typeof value === 'boolean') safe[key] = value;
    if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, key) && options[key].includes(value)) safe[key] = value;
  }
  return safe;
}

const routes = new Set([
  '/', '/login', '/verify', '/account', '/earnings', '/history', '/menu', '/orders', '/outlet', '/profile',
  '/search', '/addresses', '/addresses/new', '/cart', '/menu/item', '/onboarding', '/order/[id]',
  '/restaurant/[id]', '/settings/icon', '/support/new',
]);

/** useSegments() gives the file route, never an interpolated path or search parameters. */
export function screenName(segments: readonly string[]) {
  const path = '/' + segments.filter((part) => !part.startsWith('(') && part !== 'index').join('/');
  return routes.has(path) ? path : '/other';
}

export function analyticsPayload(properties: Record<string, unknown>, app: string) {
  const safe = usageProperties(properties);
  safe.app = app;
  for (const key of ['$session_id', '$device_id', '$anon_distinct_id', '$app_version', '$lib', '$lib_version', '$os', '$os_name']) {
    const value = properties[key];
    if (typeof value === 'string' && /^[a-z0-9._-]{1,64}$/i.test(value)) safe[key] = value;
  }
  const name = properties.$screen_name;
  if (typeof name === 'string') safe.$screen_name = routes.has(name) ? name : '/other';
  return safe;
}
