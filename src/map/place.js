// Where everything in the forest goes, from the map (layout) alone: trees, undergrowth, rocks, logs, mushrooms, lanterns,
// stepping stones, orb spots, colliders, and the walk/ground lookups. Pure: no meshes, no models, no DOM, so the same
// map gives the same forest anywhere (a tab, a Node tool, later a multiplayer host). world.js turns this into meshes.
// Call after initTerrain(layout). The random call order is part of the map format: change it and every seed changes.
import * as THREE from 'three';
import { heightAt, pathDist, distToStream, pathCurve, streamAt, crossing, WATER_Y, HALF, layout } from '../terrain.js';
import { rng, matrixFrom } from '../util.js';

// footprint and height of the rock models (measured from the GLBs), so rocks are solid without loading them
export const ROCK_SIZE = { Rock_Medium_1: { half: 1.5535712242126465, height: 1.988665223121643 }, Rock_Medium_2: { half: 1.3819580078125, height: 1.8481333255767822 },
  Rock_Medium_3: { half: 1.7240487039089203, height: 2.000638246536255 } };
// giant trees: canopy [height, radius] per kind (the camera stays under them)
const LEAF = { 1: [2.4, 6.3], 2: [4.5, 5.0], 3: [1.9, 5.7], 4: [2.1, 5.4], 5: [5.1, 4.7] };
export const GRASS = ['Grass_Common_Short', 'Grass_Common_Tall', 'Grass_Wispy_Short', 'Grass_Wispy_Tall'];

export const pathAt = (u, side = 0) => { const p = pathCurve.getPointAt(u), t = pathCurve.getTangentAt(u); return new THREE.Vector2(p.x - t.z * side, p.z + t.x * side); };

/** dense: how many extra grass blades (fewer on phones). */
export function placeWorld({ dense = 5200 } = {}) {
  const S = layout.spots, D = layout.decor, CLEARING = new THREE.Vector2(...layout.clearing);
  const R = rng(D.seed);
  const colliders = [], darkSpots = [], taken = [], solids = [];   // solids: flat tops you can stand on (rocks)
  const free = (x, z, r) => taken.every(([a, b, c]) => (a - x) ** 2 + (b - z) ** 2 > (r + c) ** 2);
  const reserve = (x, z, r) => taken.push([x, z, r]);
  const P = (name, x, z, s, opts = {}) => ({ name, matrix: matrixFrom(x, heightAt(x, z) + (opts.dy || 0), z, opts.rot ?? R() * Math.PI * 2, s, opts.tx || 0, opts.tz || 0) });
  const pick = (a) => a[Math.floor(R() * a.length)];

  // ---- reserved spots: start, clearing, lanterns, orbs ----
  reserve(layout.start[0], layout.start[1], 4); reserve(CLEARING.x, CLEARING.y, 9.5);
  if (layout.generator) {   // generated maps: keep the spot behind the spawn clear, where the camera starts
    const q = pathCurve.getPointAt(0.03), dx = layout.start[0] - q.x, dz = layout.start[1] - q.z, l = Math.hypot(dx, dz) || 1;
    reserve(layout.start[0] + dx / l * 5.5, layout.start[1] + dz / l * 5.5, 3.5);
  }
  const lanternSpots = S.lanterns.map(([u, s]) => pathAt(u, s));
  lanternSpots.push(new THREE.Vector2(CLEARING.x + S.clearingLantern[0], CLEARING.y + S.clearingLantern[1]));
  lanternSpots.forEach((v) => reserve(v.x, v.y, 1.6));
  const crossU = crossing.u;
  const cross = pathAt(crossU), tang = pathCurve.getTangentAt(crossU);
  const orbSpots = S.orbs.map((u) => pathAt(u));
  for (const [a, off] of S.bankOrbs) { const p = streamAt(crossing.s + a); orbSpots.push(new THREE.Vector2(p.x - p.tz * off, p.z + p.tx * off)); }   // up/down the stream, off the water
  for (const [dx, dz] of S.clearingOrbs) orbSpots.push(new THREE.Vector2(CLEARING.x + dx, CLEARING.y + dz));
  orbSpots.forEach((v) => reserve(v.x, v.y, 2.2));

  // ---- stepping stones across the stream, along the path direction ----
  const stones = [], stoneP = [];
  const stoneNames = ['RockPath_Round_Wide', 'RockPath_Round_Small_1', 'RockPath_Square_Small_2', 'RockPath_Round_Small_3', 'RockPath_Round_Wide', 'RockPath_Round_Small_2'];
  for (let k = -2.5; k <= 2.51; k += 1.0) {
    const x = cross.x + tang.x * k + (R() - 0.5) * 0.25, z = cross.y + tang.z * k + (R() - 0.5) * 0.25;
    stones.push(new THREE.Vector2(x, z));
    stoneP.push({ name: stoneNames[stones.length % stoneNames.length], matrix: matrixFrom(x, WATER_Y + 0.06, z, R() * 6.28, 0.85) });
  }
  const onStone = (x, z) => stones.some((s) => (s.x - x) ** 2 + (s.y - z) ** 2 < 0.62);

  // ---- trees ----
  const trees = [], treeSpots = [], canopies = [];   // treeSpots {x, z, r, s, name}: trunks (the owl perches on them)
  const addTree = (name, x, z, s, r) => { trees.push(P(name, x, z, s)); colliders.push({ x, z, r }); treeSpots.push({ x, z, r, s, name }); darkSpots.push([x, z, 2.6 * s + 0.6]); reserve(x, z, 1.6); };
  const giant = (k, x, z, s) => { addTree(`TwistedTree_${k}`, x, z, s, 1.3 * s); canopies.push({ x, z, r: LEAF[k][1] * s, y0: heightAt(x, z) + LEAF[k][0] * s }); };
  giant(5, CLEARING.x, CLEARING.y, 0.9);
  for (const [x, z, k] of S.giants) giant(k, x, z, 0.9 + R() * 0.25);
  const kinds = ['CommonTree_1', 'CommonTree_2', 'CommonTree_3', 'CommonTree_4', 'CommonTree_5', 'Pine_1', 'Pine_2', 'Pine_3', 'Pine_4', 'Pine_5'];
  let dead = 0;
  for (let n = 0; n < 9000 && trees.length < 175; n++) {
    const x = (R() * 2 - 1) * (HALF - 1.5), z = (R() * 2 - 1) * (HALF - 1.5), pd = pathDist(x, z), edge = Math.max(Math.abs(x), Math.abs(z));
    if (pd < 4.2 || distToStream(x, z) < 3.0) continue;
    if (R() > 0.3 + 0.7 * Math.min(1, (pd - 4) / 14 + (edge > 30 ? 0.6 : 0))) continue;
    const spacing = edge > 30 ? 2.6 : 3.3; if (!free(x, z, spacing)) continue;
    const s = 0.8 + R() * 0.6;
    if (dead < 7 && R() < 0.06) { dead++; addTree(`DeadTree_${1 + Math.floor(R() * 5)}`, x, z, s * 0.8, 0.55); continue; }
    addTree(pick(kinds), x, z, s, 0.42 * s);
  }

  // ---- undergrowth ----
  const scatter = (count, names, sMin, sMax, ok, opts = {}) => {
    const out = []; for (let n = 0; n < count * 40 && out.length < count; n++) {
      const x = (R() * 2 - 1) * (HALF - 1), z = (R() * 2 - 1) * (HALF - 1);
      if (!ok(x, z)) continue; if (opts.noTaken && !free(x, z, 0.2)) continue;
      out.push(P(pick(names), x, z, sMin + R() * (sMax - sMin), opts));
    } return out;
  };
  const dry = (x, z) => distToStream(x, z) > 2.6;
  const bushes = scatter(95, ['Bush_Common', 'Bush_Common_Flowers'], 0.6, 1.2, (x, z) => pathDist(x, z) > 2.6 && dry(x, z) && Math.hypot(x - CLEARING.x, z - CLEARING.y) > 6, { noTaken: true });
  const plants = scatter(70, ['Fern_1'], 0.13, 0.22, (x, z) => pathDist(x, z) > 2.2 && dry(x, z)).concat(
    scatter(50, ['Plant_1', 'Plant_1_Big', 'Plant_7', 'Plant_7_Big', 'Clover_1', 'Clover_2'], 0.45, 0.9, (x, z) => pathDist(x, z) > 2.0 && dry(x, z)));
  const grass = scatter(650, GRASS, 0.45, 0.85, (x, z) => { const d = pathDist(x, z); return d > 1.75 && dry(x, z) && (d < 7 || R() < 0.45); });
  const flowers = scatter(190, ['Flower_3_Group', 'Flower_3_Single', 'Flower_4_Group', 'Flower_4_Single'], 0.3, 0.48,
    (x, z) => { const d = pathDist(x, z); return d > 1.9 && dry(x, z) && (d < 6 || R() < 0.3); });
  const pebbles = scatter(110, ['Pebble_Round_1', 'Pebble_Round_2', 'Pebble_Round_3', 'Pebble_Square_1', 'Pebble_Square_3', 'Pebble_Square_5'], 0.7, 1.4,
    (x, z) => { const d = pathDist(x, z); return d > 1.3 && d < 2.3 && dry(x, z); });
  const flags = [];
  for (let u = 0.0; u < 1.0; u += 0.035) {
    if (Math.abs(u - crossU) < 0.06 || R() < 0.35) continue;
    const p = pathAt(u, (R() - 0.5) * 1.2); flags.push(P(pick(['RockPath_Round_Small_1', 'RockPath_Round_Small_2', 'RockPath_Square_Small_1', 'RockPath_Round_Thin']), p.x, p.y, 0.8, { dy: -0.04 }));
  }
  const rocks = scatter(36, ['Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3'], 0.35, 1.1, (x, z) => pathDist(x, z) > 3 && free(x, z, 1.2), { dy: -0.1 });
  rocks.push(P('Rock_Medium_2', CLEARING.x + S.clearingRock[0], CLEARING.y + S.clearingRock[1], 0.55, { dy: -0.1 }));
  // every rock is solid: the circle hugs the rock's footprint, and its top is ground you can jump onto (up to ~1 m)
  const e = new THREE.Vector3(), sc = new THREE.Vector3(), q = new THREE.Quaternion();
  rocks.forEach((r) => {
    r.matrix.decompose(e, q, sc); const size = ROCK_SIZE[r.name];
    const rad = 0.85 * size.half * sc.x, top = e.y + size.height * sc.x * 0.9;   // a little under the peak: rocks are rounded
    colliders.push({ x: e.x, z: e.z, r: rad, top }); solids.push({ x: e.x, z: e.z, r: rad * 0.95, top });
  });

  // ---- fallen logs, with shelf fungus ----
  const fungus = [], logs = [];
  for (const [u, side, len, rad] of S.logs) {
    const c = pathAt(u, side), rot = R() * Math.PI, ax = Math.cos(rot), az = -Math.sin(rot), cy = heightAt(c.x, c.y) + rad * 0.8;
    logs.push({ x: c.x, z: c.y, ax, az, half: len / 2, len, rad, cy, rot });
    for (const k of [-0.33, 0, 0.33]) colliders.push({ x: c.x + ax * len * k, z: c.y + az * len * k, r: rad + 0.25, top: cy + rad });   // low: can be jumped over
    for (const k of [-0.25, 0.2]) { const fx = c.x + ax * len * k, fz = c.y + az * len * k;
      fungus.push({ name: 'Mushroom_Laetiporus', matrix: matrixFrom(fx - az * rad * 0.9, heightAt(fx, fz) + rad * 0.9, fz + ax * rad * 0.9, rot + Math.PI / 2, 0.38) }); }
  }
  trees.slice(1, 14).forEach((t) => { const p = new THREE.Vector3().setFromMatrixPosition(t.matrix); fungus.push(P('Mushroom_Laetiporus', p.x + 0.5, p.z + 0.3, 0.45, { dy: 0.4 })); });

  // ---- mushrooms: plain scatter + glowing groups along the path + the clearing's fairy ring ----
  const mushrooms = scatter(26, ['Mushroom_Common'], 0.8, 1.5, (x, z) => pathDist(x, z) > 2 && dry(x, z));
  const glowGroups = [], glow = { cyan: [], magenta: [], ringC: [], ringM: [] };   // glowGroups: {x, z, cyan, r, phase, period, ring}
  S.glow.forEach(([u, s], gi) => {
    const c = pathAt(u, s), cyan = gi % 2 === 0, n = 4 + Math.floor(R() * 3);
    for (let k = 0; k < n; k++) { const a = R() * 6.28, r = 0.2 + R() * 1.0, x = c.x + Math.cos(a) * r, z = c.y + Math.sin(a) * r;
      (cyan ? glow.cyan : glow.magenta).push(P('Mushroom_Common', x, z, 1.4 + R() * 1.4, { tx: (R() - 0.5) * 0.25, tz: (R() - 0.5) * 0.25 })); }
    glowGroups.push({ x: c.x, z: c.y, cyan, r: 2.4, phase: R() * 6.28, period: 3 + R() * 3 });
  });
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2 + 0.2, x = CLEARING.x + Math.cos(a) * 5, z = CLEARING.y + Math.sin(a) * 5, cyan = k % 2 === 0;
    (cyan ? glow.ringC : glow.ringM).push(P('Mushroom_Common', x, z, 2.8 + R() * 0.5, { rot: -a + Math.PI / 2 }));
    glowGroups.push({ x, z, cyan, r: 2.0, phase: R() * 6.28, period: 3 + R() * 3, ring: true });
  }
  // each glowing mushroom breathes at its own pace: [phase, period] per instance
  const breath = {}; for (const k of ['cyan', 'magenta', 'ringC', 'ringM']) breath[k] = glow[k].map(() => [R() * 6.28, 3 + R() * 3]);

  // ---- colliders: lookups ----
  lanternSpots.forEach((v) => colliders.push({ x: v.x, z: v.y, r: 0.3 }));
  const blocked = (x, z, rad) => {
    for (const c of colliders) { const dx = x - c.x, dz = z - c.z, rr = c.r + rad; if (dx * dx + dz * dz < rr * rr) return c; }
    return null;
  };
  const inWater = (x, z) => distToStream(x, z) < 1.75 && !onStone(x, z);
  const groundAt = (x, z) => {
    let g = onStone(x, z) && distToStream(x, z) < 2.3 ? Math.max(heightAt(x, z), WATER_Y + 0.17) : heightAt(x, z);
    for (const s of solids) if ((x - s.x) ** 2 + (z - s.z) ** 2 < s.r * s.r) g = Math.max(g, s.top);   // standing on a rock
    for (const l of logs) {   // the top of a fallen log is ground you can land on and walk along
      const dx = x - l.x, dz = z - l.z, along = dx * l.ax + dz * l.az, lat = dz * l.ax - dx * l.az;
      if (Math.abs(along) <= l.half && Math.abs(lat) < l.rad * 0.9) g = Math.max(g, l.cy + Math.sqrt(l.rad * l.rad - lat * lat));
    }
    return g;
  };

  // a second, denser layer of grass from its own random stream (so it doesn't reshuffle the rest of the forest);
  // thick along the path edges and in the clearing, thinning out into the trees
  const G = rng(D.grass);
  for (let n = 0; n < dense * 30 && grass.length < 650 + dense; n++) {
    const x = (G() * 2 - 1) * (HALF - 1), z = (G() * 2 - 1) * (HALF - 1), d = pathDist(x, z), r = G(), s = 0.3 + G() * 0.4;
    if (d < 1.7 || !dry(x, z) || r > (d < 5 ? 1 : d < 10 ? 0.55 : 0.22) || blocked(x, z, 0.35) || glowGroups.some((g) => (g.x - x) ** 2 + (g.z - z) ** 2 < g.r * g.r)) continue;
    grass.push({ name: GRASS[r < 0.35 ? 0 : r < 0.7 ? 2 : r < 0.85 ? 1 : 3], matrix: matrixFrom(x, heightAt(x, z), z, G() * 6.28, s, 0, 0) });   // mostly short: a lawn, not a hedge
  }
  // foliage density (0..1) for the rustle when she walks through plants: a 1 m grid of weighted stems
  const fol = new Map(), cell = (x, z) => Math.floor(x) * 4096 + Math.floor(z);
  const addFol = (list, wgt) => { const v = new THREE.Vector3(); for (const it of list) { v.setFromMatrixPosition(it.matrix); const k = cell(v.x, v.z); fol.set(k, (fol.get(k) || 0) + wgt); } };
  addFol(grass, 0.35); addFol(flowers, 0.3); addFol(plants, 0.6); addFol(bushes, 1.5);
  const foliageAt = (x, z) => { let s = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) s += (fol.get(cell(x + i * 0.6, z + j * 0.6)) || 0) * (i || j ? 0.5 : 1); return Math.min(1, s / 2.2); };

  return {
    clearing: CLEARING, crossU, lanternSpots, orbSpots, stones, colliders, solids, logs, canopies, darkSpots, treeSpots, glowGroups,
    lists: { stones: stoneP, trees, bushes, plants, flowers, pebbles, flags, rocks, fungus, mushrooms, glow, breath, grass },
    blocked, inWater, onStone, groundAt, foliageAt,
  };
}
