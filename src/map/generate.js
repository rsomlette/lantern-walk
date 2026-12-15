// Free-form forests from a seed (any text or number, like a Minecraft seed). A seed always gives the same forest: the
// draft is made from the seed, placed (map/place.js) and checked (map/validate.js); if a draft fails, the next variant
// of the same seed is tried. Pure: runs in a tab or in Node (tools/mapgen). For multiplayer, the host should send the
// finished layout object (a few KB) rather than the seed, so every player builds from identical numbers even if two
// JS engines round a sin() differently.
import { initTerrain, crossing, pathDist, distToStream, nearestStream, streamAt, pathCurve } from '../terrain.js';
import { placeWorld, pathAt } from './place.js';
import { validate } from './validate.js';
import { rng } from '../util.js';

export const GENERATOR = 1;   // bump when a change makes old seeds give different forests

export function seedHash(seed) {   // FNV-1a over the seed's text
  let h = 0x811c9dc5; for (const ch of String(seed)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193); } return h >>> 0;
}
export const randomSeed = () => String(100000 + Math.floor(Math.random() * 900000));

const ADJ = ['Mossy', 'Hushed', 'Silver', 'Hollow', 'Fern', 'Willow', 'Amber', 'Misty', 'Bramble', 'Lantern', 'Owl', 'Thistle', 'Quiet', 'Starlit', 'Dewy', 'Old'];
const NOUN = ['Hollow', 'Glade', 'Dell', 'Wood', 'Thicket', 'Vale', 'Copse', 'Brook', 'Grove', 'Weald', 'Dingle', 'Bottom'];

// the forest's weather, from its own random stream (so it never shifts the layout): clear 50 %, mist 25 %, rain 25 %
const weatherFor = (seed) => { const w = rng((seedHash(seed) ^ 0x5eedfeed) >>> 0)(); return w < 0.5 ? 'clear' : w < 0.75 ? 'mist' : 'rain'; };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const norm = ([x, z]) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
const rim = (a, m) => { const c = Math.cos(a), s = Math.sin(a), k = m / Math.max(Math.abs(c), Math.abs(s)); return [c * k, s * k]; };   // on a square of half-size m

/** The map, without the spots that need the terrain (crossing etc.). */
function draft(seed, attempt) {
  const R = rng((seedHash(seed) ^ Math.imul(attempt + 1, 0x9e3779b1)) >>> 0), rr = (a, b) => a + (b - a) * R();
  const a = R() * Math.PI * 2;
  const start = rim(a, rr(27, 30)), clearing = rim(a + Math.PI + rr(-0.7, 0.7), rr(29, 32));
  const d = norm([start[0] - clearing[0], start[1] - clearing[1]]), n = [-d[1], d[0]];
  // the stream: across the walk somewhere in the middle, tilted, meandering; long enough to leave the map both ways
  const k = rr(0.4, 0.6), m = [clearing[0] + (start[0] - clearing[0]) * k + n[0] * rr(-6, 6), clearing[1] + (start[1] - clearing[1]) * k + n[1] * rr(-6, 6)];
  const tilt = rr(-0.55, 0.55), sd = [n[0] * Math.cos(tilt) - n[1] * Math.sin(tilt), n[0] * Math.sin(tilt) + n[1] * Math.cos(tilt)], sn = [-sd[1], sd[0]];
  const waves = [[rr(1, 3), rr(0.06, 0.12), R() * 6.28], [rr(0.3, 0.9), rr(0.22, 0.38), R() * 6.28]];
  const off = (s) => waves.reduce((t, [A, f, p]) => t + A * Math.sin(s * f + p), 0) - waves.reduce((t, [A, , p]) => t + A * Math.sin(p), 0);
  const stream = []; for (let s = -75; s <= 75; s += 1) { const x = m[0] + sd[0] * s + sn[0] * off(s), z = m[1] + sd[1] * s + sn[1] * off(s); if (Math.max(Math.abs(x), Math.abs(z)) < 48) stream.push([+x.toFixed(3), +z.toFixed(3)]); }
  // the crossing: a little up or down the stream from the middle; handles either side make the path cross squarely
  const cs = rr(-7, 7), c = [m[0] + sd[0] * cs + sn[0] * off(cs), m[1] + sd[1] * cs + sn[1] * off(cs)];
  const h = 0.5, tn = norm([sd[0] + sn[0] * (off(cs + h) - off(cs - h)) / (2 * h), sd[1] + sn[1] * (off(cs + h) - off(cs - h)) / (2 * h)]);
  let wn = [-tn[1], tn[0]]; if ((start[0] - c[0]) * wn[0] + (start[1] - c[1]) * wn[1] < 0) wn = [-wn[0], -wn[1]];   // towards the start
  const hA = [c[0] + wn[0] * 3.4, c[1] + wn[1] * 3.4], hB = [c[0] - wn[0] * 3.4, c[1] - wn[1] * 3.4];
  // the path: swings left and right on the way down to the stream and on to the clearing
  const amp = rr(5, 10.5);
  const swing = (p, q, count) => { const out = [], v = norm([q[0] - p[0], q[1] - p[1]]), w = [-v[1], v[0]]; let sg = R() < 0.5 ? -1 : 1;
    for (let i = 1; i <= count; i++) { const t = i / (count + 1), lat = sg * rr(amp * 0.45, amp);
      out.push([clamp(p[0] + (q[0] - p[0]) * t + w[0] * lat, -31, 31), clamp(p[1] + (q[1] - p[1]) * t + w[1] * lat, -31, 31)]); sg = R() < 0.8 ? -sg : sg; }
    return out; };
  const arr0 = norm([hB[0] - clearing[0], hB[1] - clearing[1]]), turn = rr(-0.5, 0.5), arr = [arr0[0] * Math.cos(turn) - arr0[1] * Math.sin(turn), arr0[0] * Math.sin(turn) + arr0[1] * Math.cos(turn)];
  const end1 = [clearing[0] + arr[0] * 5.5, clearing[1] + arr[1] * 5.5], end2 = [clearing[0] + arr[0] * 3.5, clearing[1] + arr[1] * 3.5];
  const s1 = swing(start, hA, R() < 0.5 ? 2 : 3), s2 = swing(hB, end1, R() < 0.5 ? 2 : 3);
  const out0 = norm([start[0] - (s1[0] || hA)[0], start[1] - (s1[0] || hA)[1]]), stub = [start[0] + out0[0] * 2, start[1] + out0[1] * 2];
  const r3 = (p) => [+p[0].toFixed(3), +p[1].toFixed(3)];
  const layout = {
    format: 1, generator: GENERATOR, id: `seed-${seed}`, seed: String(seed), attempt,
    name: `${ADJ[Math.floor(R() * ADJ.length)]} ${NOUN[Math.floor(R() * NOUN.length)]}`,
    start: r3(start), clearing: r3(clearing), path: [stub, start, ...s1, hA, hB, ...s2, end1, end2].map(r3),
    stream: { points: stream }, terrain: { noise: [+rr(-200, 200).toFixed(2), +rr(-200, 200).toFixed(2)] },
    decor: { seed: 1 + Math.floor(R() * 1e6), grass: 1 + Math.floor(R() * 1e6) },
    weather: weatherFor(seed),
  };
  return { layout, R, rr, arr };
}

/** Fill in the spots that depend on the built terrain (run after initTerrain). */
function fillSpots(L, R, rr, arr) {
  const cu = crossing.u, alt = (i) => (i % 2 ? -1 : 1);   // alternate sides
  const dry = (u, side, minW = 3.2) => { const p = pathAt(u, side); return distToStream(p.x, p.y) > minW && Math.max(Math.abs(p.x), Math.abs(p.y)) < 34; };
  const away = (u, gap) => (Math.abs(u - cu) < gap ? cu + Math.sign(u - cu || 1) * gap : u);
  const nA = [arr[1], -arr[0]], local = (lat, along) => [+(nA[0] * lat + arr[0] * along).toFixed(3), +(nA[1] * lat + arr[1] * along).toFixed(3)];
  const flip = R() < 0.5 ? 1 : -1;
  // lanterns: five along the path (one lights the crossing) + one at the clearing
  const lu = [0.1, 0.27, 0.47, 0.63, 0.8].map((u) => u + rr(-0.03, 0.03)); let near = 0; lu.forEach((u, i) => { if (Math.abs(u - cu) < Math.abs(lu[near] - cu)) near = i; });
  lu[near] = cu - 0.04;
  const lanterns = lu.map((u, i) => [+u.toFixed(4), flip * alt(i) * +rr(2.1, 2.4).toFixed(2)]);
  const side = R() < 0.5 ? 1 : -1;
  // orbs: six along the path (not on the stones), one on each bank, two in the clearing
  const orbs = []; for (let i = 0; i < 6; i++) orbs.push(+away(0.07 + i * 0.15 + rr(-0.02, 0.02), 0.07).toFixed(4));
  const bs = R() < 0.5 ? 1 : -1, bankOrbs = [[+rr(5, 8).toFixed(2), 2.9 * bs], [-rr(5, 8).toFixed(2), -2.9 * bs]];
  const clearingOrbs = [local(-rr(3.8, 4.8), rr(0.8, 3.2)), local(rr(3.8, 4.8), rr(0.8, 3.2))];
  { // keep path orbs ≥ 4.5 m from every other orb (else you collect two at once): nudge along the path
    const fixed = bankOrbs.map(([s, o]) => { const p = streamAt(crossing.s + s); return [p.x - p.tz * o, p.z + p.tx * o]; })
      .concat(clearingOrbs.map(([dx, dz]) => [L.clearing[0] + dx, L.clearing[1] + dz]));
    const at = (u) => { const p = pathAt(u); return [p.x, p.y]; }, far = (p, list) => list.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= 4.5);
    for (let i = 0; i < orbs.length; i++) for (let t = 0; t < 8; t++) {
      if (far(at(orbs[i]), [...fixed, ...orbs.filter((_, j) => j !== i).map(at)]) && Math.abs(orbs[i] - cu) >= 0.07) break;
      orbs[i] = +clamp(orbs[i] + (t % 2 ? -1 : 1) * 0.025 * (t + 1), 0.04, 0.95).toFixed(4);
    }
  }
  // six giant trees towards the rim, apart from each other and from everything that matters
  const giants = [], [sx, sz] = L.start, [cx, cz] = L.clearing;
  for (let n = 0; n < 600 && giants.length < 6; n++) {
    const p = rim(R() * Math.PI * 2, rr(25, 34)), x = p[0] + rr(-2, 2), z = p[1] + rr(-2, 2);
    if (pathDist(x, z) < 7 || distToStream(x, z) < 5 || Math.hypot(x - cx, z - cz) < 13 || Math.hypot(x - sx, z - sz) < 9 || giants.some(([a, b]) => Math.hypot(a - x, b - z) < 14)) continue;
    giants.push([+x.toFixed(2), +z.toFixed(2), [1, 2, 4, 5][Math.floor(R() * 4)]]);
  }
  // fallen logs beside the path (never on it or in the water)
  const logs = [];
  for (let i = 0; i < 7; i++) for (let t = 0; t < 20; t++) {
    const u = 0.08 + ((i * 0.13 + t * 0.07) % 0.84) + rr(-0.02, 0.02), s = alt(i) * rr(5, 7.5), p = pathAt(u, s);
    if (Math.abs(u - cu) < 0.08 || distToStream(p.x, p.y) < 4.5 || pathDist(p.x, p.y) < 4 || Math.max(Math.abs(p.x), Math.abs(p.y)) > 33) continue;
    logs.push([+u.toFixed(4), +s.toFixed(2), +rr(3.4, 5).toFixed(2), +rr(0.34, 0.48).toFixed(2)]); break;
  }
  // ten glowing mushroom groups along the path, alternating sides, kept off the banks
  const glow = [];
  for (let i = 0; i < 10; i++) { let u = 0.04 + i * 0.1 + rr(-0.015, 0.015); const s = alt(i) * rr(2.6, 3.2); if (!dry(u, s)) u = away(u, 0.09); if (!dry(u, s)) u = cu + (u - cu) * 1.6; glow.push([+clamp(u, 0.02, 0.97).toFixed(4), +s.toFixed(2)]); }
  L.crossU = cu;   // exact: rebuilding from the saved layout must find the same crossing
  L.spots = { lanterns, clearingLantern: local(side * rr(2.6, 3.4), 4.9), orbs, bankOrbs, clearingOrbs, giants, logs, glow, clearingRock: local(-side * rr(2.5, 3.5), rr(5, 6.5)) };
}

/** A playable forest for this seed: { layout, placement, report }. Leaves the terrain set up for it. */
export function generateMap(seed, { dense = 5200, tries = 16, onAttempt = null } = {}) {
  let last = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    const { layout, R, rr, arr } = draft(seed, attempt);
    initTerrain(layout); fillSpots(layout, R, rr, arr);   // spots don't change the terrain; the crossing is now stored in the layout
    const placement = placeWorld({ dense }), report = validate(placement);
    last = { layout, placement, report, attempt }; onAttempt?.(last);
    if (report.ok) return last;
  }
  return { ...last, failed: true };
}
