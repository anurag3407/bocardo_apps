/** Accept rupees with at most two decimals. Never silently round a menu price. */
export function parsePricePaise(input: string): number | null {
  const match = /^(\d{1,5})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return amount >= 100 && amount <= 1_000_000 ? amount : null;
}
