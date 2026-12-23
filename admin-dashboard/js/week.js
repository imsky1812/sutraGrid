// The week strip: one row a day, trips placed by the time they were driven.

/**
 * Positions are fractions of the day, 0 at midnight. A trip that crosses
 * midnight appears on both days, cut at the boundary.
 *
 * @returns {{ date: Date, blocks: { from: number, to: number, trip: object }[], marks: number[] }[]}
 *   today first
 */
export function weekStrip(trips, violations, { days = 7, now = Date.now() } = {}) {
  const today = new Date(now);
  return Array.from({ length: days }, (_, back) => {
    // Built from calendar parts, so a day that is not 24 hours long still fits.
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
    const start = date.getTime();
    const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
    const at = (ms) => (ms - start) / (end - start);

    const blocks = trips
      .map((trip) => ({ trip, a: Date.parse(trip.started_at), b: Date.parse(trip.ended_at) }))
      .filter(({ a, b }) => a < end && b > start)
      .map(({ trip, a, b }) => ({ trip, from: Math.max(at(a), 0), to: Math.min(at(b), 1) }))
      .sort((x, y) => x.from - y.from);

    const marks = violations
      .map((v) => Date.parse(v.occurred_at))
      .filter((t) => t >= start && t < end)
      .map(at)
      .sort((x, y) => x - y);

    return { date, blocks, marks };
  });
}
