export function isStaleReading(
  updatedAt: number | undefined,
  now: number | undefined,
  refreshInterval = 10,
): updatedAt is number {
  if (now === undefined || updatedAt === undefined) return false;
  return now - updatedAt > Math.max(60_000, refreshInterval * 3000);
}
