// Is a placed forest playable? A flood fill over a 0.25 m grid with the player's real movement rules (her clearance
// around colliders, the stream as a wall except on the stepping stones, the world bounds). Logs and rocks count as walls:
// every orb and the clearing must be reachable without jumping. Pure; call after initTerrain + placeWorld.
import { pathCurve, distToStream, nearestStream, crossing, layout, pathDist } from '../terrain.js';

const SIZE = 80, HALF = 40, G = 0.25, GN = SIZE / G, CLEAR = 0.3;   // player radius around colliders (player.js)
const BOUNDS = { x0: -37, x1: 37, z0: -38, z1: 37 };                  // player.js clamps her to this

function walkable(pl, { stones = true } = {}) {
  const ok = new Uint8Array(GN * GN);
  for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) {
    const x = -HALF + (i + 0.5) * G, z = -HALF + (j + 0.5) * G;
    ok[j * GN + i] = x > BOUNDS.x0 && x < BOUNDS.x1 && z > BOUNDS.z0 && z < BOUNDS.z1 && !(distToStream(x, z) < 1.75 && !(stones && pl.onStone(x, z))) ? 1 : 0;
  }
  for (const c of pl.colliders) {
    const r = c.r + CLEAR, i0 = Math.max(0, Math.floor((c.x - r + HALF) / G)), i1 = Math.min(GN - 1, Math.floor((c.x + r + HALF) / G));
    const j0 = Math.max(0, Math.floor((c.z - r + HALF) / G)), j1 = Math.min(GN - 1, Math.floor((c.z + r + HALF) / G));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = -HALF + (i + 0.5) * G, z = -HALF + (j + 0.5) * G; if ((x - c.x) ** 2 + (z - c.z) ** 2 < r * r) ok[j * GN + i] = 0;
    }
  }
  return ok;
}
function flood(ok, [x, z]) {
  const seen = new Uint8Array(GN * GN), q = new Int32Array(GN * GN); let h = 0, t = 0;
  const s = Math.floor((z + HALF) / G) * GN + Math.floor((x + HALF) / G); if (!ok[s]) return seen;
  seen[s] = 1; q[t++] = s;
  while (h < t) {
    const k = q[h++], i = k % GN, j = (k / GN) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue; const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= GN || b >= GN) continue;
      const n = b * GN + a; if (seen[n] || !ok[n] || (di && dj && !(ok[j * GN + a] && ok[b * GN + i]))) continue;   // no corner cutting
      seen[n] = 1; q[t++] = n;
    }
  }
  return seen;
}
const reached = (seen, x, z, r) => {
  for (let dz = -r; dz <= r; dz += G) for (let dx = -r; dx <= r; dx += G) {
    if (dx * dx + dz * dz > r * r) continue; const i = Math.floor((x + dx + HALF) / G), j = Math.floor((z + dz + HALF) / G);
    if (i >= 0 && j >= 0 && i < GN && j < GN && seen[j * GN + i]) return true;
  }
  return false;
};
// which side of the stream a point is on (+1 left of its direction, −1 right)
const side = (x, z) => { const n = nearestStream(x, z); return Math.sign((x - n.x) * -n.tz + (z - n.z) * n.tx) || 1; };

export function validate(pl) {
  const errors = [], warnings = [], ok = walkable(pl), seen = flood(ok, layout.start), [cx, cz] = layout.clearing;
  const inBounds = (x, z, m) => x > BOUNDS.x0 + m && x < BOUNDS.x1 - m && z > BOUNDS.z0 + m && z < BOUNDS.z1 - m;
  if (!reached(seen, ...layout.start, 0.5)) errors.push('start is blocked');
  pl.orbSpots.forEach((o, i) => {
    if (pl.inWater(o.x, o.y)) errors.push(`orb ${i} in the water`);
    if (pl.colliders.some((c) => (c.x - o.x) ** 2 + (c.z - o.y) ** 2 < (c.r + 0.2) ** 2)) errors.push(`orb ${i} inside something`);
    if (!inBounds(o.x, o.y, 2)) errors.push(`orb ${i} at the rim`);
    if (!reached(seen, o.x, o.y, 1.1)) errors.push(`orb ${i} unreachable`);
  });
  for (let a = 0; a < pl.orbSpots.length; a++) for (let b = a + 1; b < pl.orbSpots.length; b++) {
    const d = pl.orbSpots[a].distanceTo(pl.orbSpots[b]); if (d < 1.5) errors.push(`orbs ${a}/${b} ${d.toFixed(1)} m apart`); else if (d < 4.5) warnings.push(`orbs ${a}/${b} only ${d.toFixed(1)} m apart`);
  }
  if (!reached(seen, cx, cz, 4)) errors.push('clearing unreachable');
  if (reached(flood(walkable(pl, { stones: false }), layout.start), cx, cz, 4)) errors.push('the stream does not cut the clearing off (stones pointless)');
  const pts = pathCurve.getSpacedPoints(300).map((v) => [v.x, v.z]);
  const blockedPts = pts.filter(([x, z], k) => k % 3 === 0 && !reached(seen, x, z, 0.6)).length; if (blockedPts) errors.push(`path blocked at ${blockedPts} samples`);
  let flips = 0; for (let k = 1; k < pts.length; k += 1) if (side(...pts[k]) !== side(...pts[k - 1])) flips++;
  if (flips !== 1) errors.push(`path crosses the stream ${flips}×`);
  let pinch = 1e9; for (let a = 0; a < pts.length; a += 3) for (let b = a + 45; b < pts.length; b += 3) pinch = Math.min(pinch, Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]));
  if (pinch < 6) errors.push(`path doubles back (${pinch.toFixed(1)} m between stretches)`);
  if (pts.some(([x, z]) => !inBounds(x, z, 3))) errors.push('path runs along the rim');
  const len = pathCurve.getLength(); if (len < 65 || len > 135) errors.push(`path ${len.toFixed(0)} m long`);
  const tg = pathCurve.getTangentAt(crossing.u), ns = nearestStream(crossing.x, crossing.z);
  const angle = Math.acos(Math.min(1, Math.abs(tg.x * ns.tx + tg.z * ns.tz))) * 180 / Math.PI; if (angle < 35) errors.push(`crossing at ${angle.toFixed(0)}° to the water`);   // the stones run along the path: too glancing and they miss the far bank
  if (ns.dist > 0.6) errors.push('path misses the stream');
  if (!pl.lanternSpots.some((v) => Math.hypot(v.x - crossing.x, v.y - crossing.z) < 6)) errors.push('crossing not lit');
  pl.lanternSpots.forEach((v, i) => { if (distToStream(v.x, v.y) < 1.8) errors.push(`lantern ${i} in the water`); });
  if (distToStream(...layout.start) < 10) errors.push('start too close to the stream');
  if (distToStream(cx, cz) < 12) errors.push('clearing too close to the stream');
  if (pl.glowGroups.filter((g) => !g.ring).length < 8) errors.push('fewer than 8 mushroom groups (lights need them)');
  pl.glowGroups.forEach((g, i) => { if (!g.ring && distToStream(g.x, g.z) < 2.4) warnings.push(`mushrooms ${i} by the water`); });
  pl.logs.forEach((l, i) => {   // the flood fill already rejects logs that block the way; these are about looks
    const ends = [-0.5, 0, 0.5].map((k) => [l.x + l.ax * l.len * k, l.z + l.az * l.len * k]);
    if (ends.some(([x, z]) => distToStream(x, z) < 1.75)) errors.push(`log ${i} in the stream`); else if (ends.some(([x, z]) => distToStream(x, z) < 2.4)) warnings.push(`log ${i} on the bank`);
    if (ends.some(([x, z]) => pathDist(x, z) < 1.0)) errors.push(`log ${i} lies on the path`); else if (ends.some(([x, z]) => pathDist(x, z) < 1.6)) warnings.push(`log ${i} by the path`);
  });
  return { ok: errors.length === 0, errors, warnings, stats: { length: Math.round(len), angle: Math.round(angle), pinch: +pinch.toFixed(1), trees: pl.treeSpots.length } };
}
