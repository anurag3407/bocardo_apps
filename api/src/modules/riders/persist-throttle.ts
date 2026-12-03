/** How often a rider's breadcrumb trail is written to Postgres (Redis keeps every position). */
export const PERSIST_EVERY_S = 30;

/** Whether breadcrumbs are due, given when they were last persisted (from the stored location). */
export function shouldPersist(persistedAt: string | undefined) {
  const last = persistedAt ? new Date(persistedAt).getTime() : NaN;
  // missing, corrupt or future-dated marks persist now rather than never
  return !Number.isFinite(last) || Date.now() - last >= PERSIST_EVERY_S * 1000 || last > Date.now();
}
