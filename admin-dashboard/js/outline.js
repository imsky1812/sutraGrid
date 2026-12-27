// The shape of a zone being drawn. Points are { lat, lng }, joined in order and
// back to the first. Zones are small, so a degree is treated as flat.

const side = (a, b, p) => Math.sign((b.lng - a.lng) * (p.lat - a.lat) - (b.lat - a.lat) * (p.lng - a.lng));
const within = (a, b, p) =>
  Math.min(a.lat, b.lat) <= p.lat && p.lat <= Math.max(a.lat, b.lat) &&
  Math.min(a.lng, b.lng) <= p.lng && p.lng <= Math.max(a.lng, b.lng);

/** Whether two edges cross, or one ends on the other. */
function meet(a, b, c, d) {
  const [abc, abd, cda, cdb] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)];
  if (abc !== abd && cda !== cdb) return true;
  return (abc === 0 && within(a, b, c)) || (abd === 0 && within(a, b, d)) ||
    (cda === 0 && within(c, d, a)) || (cdb === 0 && within(c, d, b));
}

/** A shape that crosses itself has parts that count as outside the zone. */
export function edgesCross(points) {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours share a corner
      if (meet(points[i], points[i + 1], points[j], points[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** Where in the list a new corner goes: into the edge it was placed nearest. */
export function insertAt(points, p) {
  const shrink = Math.cos((p.lat * Math.PI) / 180); // a degree of longitude is shorter
  const flat = (q) => [(q.lng - p.lng) * shrink, q.lat - p.lat]; // p is the origin
  let best = { index: points.length, distance: Infinity };
  points.forEach((point, i) => {
    const [ax, ay] = flat(point);
    const [bx, by] = flat(points[(i + 1) % points.length]);
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const f = length ? Math.min(Math.max(-(ax * (bx - ax) + ay * (by - ay)) / length, 0), 1) : 0;
    const distance = Math.hypot(ax + (bx - ax) * f, ay + (by - ay) * f);
    if (distance < best.distance) best = { index: i + 1, distance };
  });
  return best.index;
}
