const views = new Set([
  '/', '/admins', '/analytics', '/analytics/customers', '/analytics/operations', '/analytics/partners',
  '/approvals', '/audit', '/analytics/costs', '/coupons', '/data', '/health', '/live', '/orders', '/payouts',
  '/product', '/restaurants', '/riders', '/settings', '/tickets', '/users', '/zones',
  '/privacy', '/terms', '/delete-account', '/login',
]);

export function consolePath(raw: unknown) {
  if (typeof raw !== 'string') return '/other';
  const path = raw.split(/[?#]/, 1)[0];
  if (/^\/orders\/[^/]+$/.test(path)) return '/orders/[id]';
  return views.has(path) ? path : '/other';
}

/** Neither disabling replay nor masking autocapture removes the SDK's deep-link and referrer fields. */
export function consoleProperties(input: Record<string, unknown>) {
  const safe: Record<string, string | boolean> = {
    app: 'admin',
    $pathname: consolePath(input.$pathname),
    $geoip_disable: true,
  };
  for (const key of [
    'token', 'distinct_id', '$device_id', '$session_id', '$window_id', '$user_id', '$anon_distinct_id',
    '$lib', '$lib_version', '$os', '$browser', '$is_identified', '$process_person_profile',
  ]) {
    const value = input[key];
    if (typeof value === 'boolean' || (typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value))) safe[key] = value;
  }
  return safe;
}
