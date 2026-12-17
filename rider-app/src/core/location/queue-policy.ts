/** Legacy unowned GPS queues must never be replayed from a shared device. */
export function restoreQueue<T extends { recordedAt: string }>(raw: string | null, userId: string, since: number): T[] {
  if (!raw || !userId || !Number.isFinite(since)) return [];
  try {
    const record = JSON.parse(raw);
    if (record?.owner !== userId || !Array.isArray(record.points)) return [];
    return record.points.filter((point: T) => point && Date.parse(point.recordedAt) >= since).slice(-300);
  } catch {
    return [];
  }
}

/** Remove only submitted objects, not new pings that arrived while a full buffer was in flight. */
export function afterUpload<T>(buffer: T[], submitted: T[]) {
  const accepted = new Set(submitted);
  return buffer.filter((point) => !accepted.has(point));
}
