// Forest placement: trees, undergrowth, rocks, logs, mushrooms (plain + glowing), lanterns, stepping stones, orb spots, colliders.
import * as THREE from 'three';
import { instanced, matrixFrom, addSway, parts } from './assets.js';
import { heightAt, pathDist, distToStream, pathCurve, streamZ, WATER_Y, HALF } from './terrain.js';
import { rng } from './util.js';

export const CLEARING = new THREE.Vector2(0, -33.5);
export const GLOW_CYAN = new THREE.Color('#7ff3ff'), GLOW_MAGENTA = new THREE.Color('#ff7ae6');
export const glowUniforms = { uTime: { value: 0 }, uBoostRing: { value: 1 }, uDim: { value: 1 }, uPlayer: { value: new THREE.Vector3(0, -99, 0) } };

const pathAt = (u, side = 0) => { const p = pathCurve.getPointAt(u), t = pathCurve.getTangentAt(u); return new THREE.Vector2(p.x - t.z * side, p.z + t.x * side); };

// emissive mushroom material: per-instance breathing (±25 %, 3–6 s, own phase), optional flare boost
function glowMaterial(base, color, intensity, ring) {
  const m = base.clone(); m.emissive = color.clone(); m.emissiveMap = base.map; m.emissiveIntensity = intensity;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = glowUniforms.uTime; sh.uniforms.uBoost = ring ? glowUniforms.uBoostRing : { value: 1 }; sh.uniforms.uDim = glowUniforms.uDim;
    sh.uniforms.uPlayer = glowUniforms.uPlayer;
    sh.vertexShader = 'attribute vec2 aBreath;\nuniform float uTime;\nuniform vec3 uPlayer;\nvarying float vBreath;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vBreath = 1.0 + 0.25 * sin(uTime * 6.2831 / aBreath.y + aBreath.x);
        #ifdef USE_INSTANCING   // squash and spread when the mage walks through, brighter while squashed
          vec3 io = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float sq = smoothstep(1.5, 0.35, distance(io.xz, uPlayer.xz)) * step(abs(io.y - uPlayer.y), 2.0);
          transformed.y *= 1.0 - 0.3 * sq; transformed.xz *= 1.0 + 0.16 * sq; vBreath += 0.6 * sq;
        #endif`);
    sh.fragmentShader = 'uniform float uBoost, uDim;\nvarying float vBreath;\n' +
      sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vBreath * uBoost * uDim;');
  };
  m.customProgramCacheKey = () => 'glow' + (ring ? 1 : 0);
  return m;
}

export function buildWorld() {
  const R = rng(7), group = new THREE.Group(); group.name = 'forest';
  const colliders = [], darkSpots = [], taken = [], solids = [];   // solids: flat tops you can stand on (rocks)
  const free = (x, z, r) => taken.every(([a, b, c]) => (a - x) ** 2 + (b - z) ** 2 > (r + c) ** 2);
  const reserve = (x, z, r) => taken.push([x, z, r]);
  const P = (name, x, z, s, opts = {}) => ({ name, matrix: matrixFrom(x, heightAt(x, z) + (opts.dy || 0), z, opts.rot ?? R() * Math.PI * 2, s, opts.tx || 0, opts.tz || 0) });
  const pick = (a) => a[Math.floor(R() * a.length)];

  // ---- reserved spots: start, clearing, lanterns, orbs ----
  reserve(0, 30, 4); reserve(CLEARING.x, CLEARING.y, 9.5);
  const lanternSpots = [[0.1, 2.2], [0.27, -2.2], [0.47, 2.3], [0.63, -2.2], [0.8, 2.2]].map(([u, s]) => pathAt(u, s));
  lanternSpots.push(new THREE.Vector2(3.2, -28.6));
  lanternSpots.forEach((v) => reserve(v.x, v.y, 1.6));
  let crossU = 0, best = 1e9; for (let u = 0.3; u < 0.7; u += 0.002) { const p = pathAt(u); const d = distToStream(p.x, p.y); if (d < best) { best = d; crossU = u; } }
  const cross = pathAt(crossU), tang = pathCurve.getTangentAt(crossU);
  const orbSpots = [0.06, 0.18, 0.31, 0.6, 0.73, 0.86].map((u) => pathAt(u));
  orbSpots.push(new THREE.Vector2(cross.x + 6, streamZ(cross.x + 6) + 2.9), new THREE.Vector2(cross.x - 6.5, streamZ(cross.x - 6.5) - 2.9));
  orbSpots.push(new THREE.Vector2(-4.6, -30.5), new THREE.Vector2(4.4, -32.2));
  orbSpots.forEach((v) => reserve(v.x, v.y, 2.2));

  // ---- stepping stones across the stream, along the path direction ----
  const stones = []; const stoneNames = ['RockPath_Round_Wide', 'RockPath_Round_Small_1', 'RockPath_Square_Small_2', 'RockPath_Round_Small_3', 'RockPath_Round_Wide', 'RockPath_Round_Small_2'];
  const stoneP = [];
  for (let k = -2.5; k <= 2.51; k += 1.0) {
    const x = cross.x + tang.x * k + (R() - 0.5) * 0.25, z = cross.y + tang.z * k + (R() - 0.5) * 0.25;
    stones.push(new THREE.Vector2(x, z));
    stoneP.push({ name: stoneNames[stones.length % stoneNames.length], matrix: matrixFrom(x, WATER_Y + 0.06, z, R() * 6.28, 0.85) });
  }
  group.add(instanced(stoneP, { castShadow: true }));
  const onStone = (x, z) => stones.some((s) => (s.x - x) ** 2 + (s.y - z) ** 2 < 0.62);

  // ---- trees ----
  const trees = [];
  const treeSpots = [];   // {x, z, r, s, name}: where critters (the owl) can find a trunk
  const addTree = (name, x, z, s, r) => { trees.push(P(name, x, z, s)); colliders.push({ x, z, r }); treeSpots.push({ x, z, r, s, name }); darkSpots.push([x, z, 2.6 * s + 0.6]); reserve(x, z, 1.6); };
  // canopies of the giant trees: the camera stays under them (leaf cards look like discs from inside)
  const LEAF = { 1: [2.4, 6.3], 2: [4.5, 5.0], 3: [1.9, 5.7], 4: [2.1, 5.4], 5: [5.1, 4.7] }, canopies = [];
  const giant = (k, x, z, s) => { addTree(`TwistedTree_${k}`, x, z, s, 1.3 * s); canopies.push({ x, z, r: LEAF[k][1] * s, y0: heightAt(x, z) + LEAF[k][0] * s }); };
  giant(5, CLEARING.x, CLEARING.y, 0.9);
  for (const [x, z, k] of [[-31, 18, 1], [30, 4, 2], [-29, -16, 4], [27, -24, 5], [26, 28, 1], [-33, 33, 2]]) giant(k, x, z, 0.9 + R() * 0.25);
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
  const treeGroup = instanced(trees, { castShadow: true, materialFor: (m, n) => (/Leaves|Leaf/.test(m.name) ? addSway(m, 0.018, 3) : m) });
  group.add(treeGroup);

  // ---- undergrowth helpers ----
  const scatter = (count, names, sMin, sMax, ok, opts = {}) => {
    const out = []; for (let n = 0; n < count * 40 && out.length < count; n++) {
      const x = (R() * 2 - 1) * (HALF - 1), z = (R() * 2 - 1) * (HALF - 1);
      if (!ok(x, z)) continue; if (opts.noTaken && !free(x, z, 0.2)) continue;
      out.push(P(pick(names), x, z, sMin + R() * (sMax - sMin), opts));
    } return out;
  };
  const dry = (x, z) => distToStream(x, z) > 2.6;
  const bushes = scatter(95, ['Bush_Common', 'Bush_Common_Flowers'], 0.6, 1.2, (x, z) => pathDist(x, z) > 2.6 && dry(x, z) && Math.hypot(x - CLEARING.x, z - CLEARING.y) > 6, { noTaken: true });
  group.add(instanced(bushes, { castShadow: true, materialFor: (m) => addSway(m, 0.05, 0.4, 0.2, 0.12) }));
  const plants = scatter(70, ['Fern_1'], 0.13, 0.22, (x, z) => pathDist(x, z) > 2.2 && dry(x, z)).concat(
    scatter(50, ['Plant_1', 'Plant_1_Big', 'Plant_7', 'Plant_7_Big', 'Clover_1', 'Clover_2'], 0.45, 0.9, (x, z) => pathDist(x, z) > 2.0 && dry(x, z)));
  group.add(instanced(plants, { materialFor: (m) => addSway(m, 0.06, 0.2, 0.2, 0.35) }));
  const GRASS = ['Grass_Common_Short', 'Grass_Common_Tall', 'Grass_Wispy_Short', 'Grass_Wispy_Tall'];
  const grass = scatter(650, GRASS, 0.45, 0.85, (x, z) => { const d = pathDist(x, z); return d > 1.75 && dry(x, z) && (d < 7 || R() < 0.45); });
  const flowers = scatter(190, ['Flower_3_Group', 'Flower_3_Single', 'Flower_4_Group', 'Flower_4_Single'], 0.3, 0.48,
    (x, z) => { const d = pathDist(x, z); return d > 1.9 && dry(x, z) && (d < 6 || R() < 0.3); });
  group.add(instanced(flowers, { materialFor: (m) => addSway(m, 0.08, 0.2, 0.2, 0.4) }));
  group.add(instanced(scatter(110, ['Pebble_Round_1', 'Pebble_Round_2', 'Pebble_Round_3', 'Pebble_Square_1', 'Pebble_Square_3', 'Pebble_Square_5'], 0.7, 1.4,
    (x, z) => { const d = pathDist(x, z); return d > 1.3 && d < 2.3 && dry(x, z); })));
  const flags = []; for (let u = 0.0; u < 1.0; u += 0.035) { if (Math.abs(u - crossU) < 0.06 || R() < 0.35) continue; const p = pathAt(u, (R() - 0.5) * 1.2); flags.push(P(pick(['RockPath_Round_Small_1', 'RockPath_Round_Small_2', 'RockPath_Square_Small_1', 'RockPath_Round_Thin']), p.x, p.y, 0.8, { dy: -0.04 })); }
  group.add(instanced(flags));
  const rocks = scatter(36, ['Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3'], 0.35, 1.1, (x, z) => pathDist(x, z) > 3 && free(x, z, 1.2), { dy: -0.1 });
  rocks.push(P('Rock_Medium_2', CLEARING.x - 3, CLEARING.y + 5.5, 0.55, { dy: -0.1 }));
  // every rock is solid, sized from its model: the circle hugs the rock's footprint, and its top is ground you can
  // jump onto (anything up to ~1 m; taller rocks act as walls)
  const rockSize = {};
  for (const n of ['Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3']) {
    const box = new THREE.Box3(); for (const p of parts(n)) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
    rockSize[n] = { half: ((box.max.x - box.min.x) + (box.max.z - box.min.z)) / 4, height: box.max.y };
  }
  rocks.forEach((r) => {
    const e = new THREE.Vector3(), s = new THREE.Vector3(); r.matrix.decompose(e, new THREE.Quaternion(), s);
    const size = rockSize[r.name]; if (!size) return;
    const rad = 0.85 * size.half * s.x, top = e.y + size.height * s.x * 0.9;   // a little under the peak: rocks are rounded
    colliders.push({ x: e.x, z: e.z, r: rad, top }); solids.push({ x: e.x, z: e.z, r: rad * 0.95, top });
  });
  group.add(instanced(rocks, { castShadow: true }));

  // ---- fallen logs (code-built, bark texture) with shelf fungus ----
  const bark = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}models/nature/Bark_NormalTree.webp`); bark.colorSpace = THREE.SRGBColorSpace; bark.wrapS = bark.wrapT = THREE.RepeatWrapping; bark.repeat.set(2, 2);
  const logMats = [new THREE.MeshStandardMaterial({ map: bark, color: '#9a8a7a', roughness: 0.95 }), new THREE.MeshStandardMaterial({ color: '#b8935f', roughness: 0.9 }), new THREE.MeshStandardMaterial({ color: '#b8935f', roughness: 0.9 })];
  const fungus = [], logs = [];
  for (const [u, side, len, rad] of [[0.14, -5, 4.5, 0.42], [0.36, 5.5, 3.6, 0.36], [0.52, -6, 5, 0.48], [0.69, 5, 4, 0.4], [0.9, -5.5, 3.4, 0.34], [0.22, 7.5, 4.2, 0.45], [0.78, -7, 3.8, 0.38]]) {
    const c = pathAt(u, side), rot = R() * Math.PI, log = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad * 1.08, len, 14, 1), logMats);
    log.rotation.set(0, rot, Math.PI / 2, 'YXZ'); log.position.set(c.x, heightAt(c.x, c.y) + rad * 0.8, c.y); log.castShadow = log.receiveShadow = true; group.add(log);
    const ax = Math.cos(rot), az = -Math.sin(rot);
    const cy = heightAt(c.x, c.y) + rad * 0.8; logs.push({ x: c.x, z: c.y, ax, az, half: len / 2, rad, cy });
    for (const k of [-0.33, 0, 0.33]) colliders.push({ x: c.x + ax * len * k, z: c.y + az * len * k, r: rad + 0.25, top: cy + rad });   // low: can be jumped over
    for (const k of [-0.25, 0.2]) { const fx = c.x + ax * len * k, fz = c.y + az * len * k;
      fungus.push({ name: 'Mushroom_Laetiporus', matrix: matrixFrom(fx - az * rad * 0.9, heightAt(fx, fz) + rad * 0.9, fz + ax * rad * 0.9, rot + Math.PI / 2, 0.38) }); }
  }
  trees.slice(1, 14).forEach((t) => { const p = new THREE.Vector3().setFromMatrixPosition(t.matrix); fungus.push(P('Mushroom_Laetiporus', p.x + 0.5, p.z + 0.3, 0.45, { dy: 0.4 })); });
  group.add(instanced(fungus, { castShadow: true }));

  // ---- mushrooms: plain scatter + glowing groups (+ the clearing ring) ----
  group.add(instanced(scatter(26, ['Mushroom_Common'], 0.8, 1.5, (x, z) => pathDist(x, z) > 2 && dry(x, z)), { castShadow: true }));
  const glowGroups = [], glow = { cyan: [], magenta: [], ringC: [], ringM: [] };
  const groupSpots = [[0.04, 2.6], [0.15, -2.8], [0.24, 3.0], [0.35, -2.7], [0.42, 3.2], [0.56, -2.9], [0.67, 3.1], [0.75, -3.0], [0.84, 2.8], [0.93, -2.6]];
  groupSpots.forEach(([u, s], gi) => {
    const c = pathAt(u, s), cyan = gi % 2 === 0, n = 4 + Math.floor(R() * 3);
    for (let k = 0; k < n; k++) { const a = R() * 6.28, r = 0.2 + R() * 1.0, x = c.x + Math.cos(a) * r, z = c.y + Math.sin(a) * r;
      (cyan ? glow.cyan : glow.magenta).push(P('Mushroom_Common', x, z, 1.4 + R() * 1.4, { tx: (R() - 0.5) * 0.25, tz: (R() - 0.5) * 0.25 })); }
    glowGroups.push({ x: c.x, z: c.y, color: cyan ? GLOW_CYAN : GLOW_MAGENTA, r: 2.4, phase: R() * 6.28, period: 3 + R() * 3 });
  });
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2 + 0.2, x = CLEARING.x + Math.cos(a) * 5, z = CLEARING.y + Math.sin(a) * 5, cyan = k % 2 === 0;
    (cyan ? glow.ringC : glow.ringM).push(P('Mushroom_Common', x, z, 2.8 + R() * 0.5, { rot: -a + Math.PI / 2 }));
    glowGroups.push({ x, z, color: cyan ? GLOW_CYAN : GLOW_MAGENTA, r: 2.0, phase: R() * 6.28, period: 3 + R() * 3, ring: true });
  }
  const base = parts('Mushroom_Common')[0].material;
  const glowMeshes = [];
  for (const [list, col, ring] of [[glow.cyan, GLOW_CYAN, false], [glow.magenta, GLOW_MAGENTA, false], [glow.ringC, GLOW_CYAN, true], [glow.ringM, GLOW_MAGENTA, true]]) {
    const g = instanced(list, { castShadow: false, materialFor: () => glowMaterial(base, col, 3.0, ring) });
    g.traverse((o) => { if (o.isInstancedMesh) { const a = new Float32Array(o.count * 2); for (let i = 0; i < o.count; i++) { a[i * 2] = R() * 6.28; a[i * 2 + 1] = 3 + R() * 3; }
      o.geometry.setAttribute('aBreath', new THREE.InstancedBufferAttribute(a, 2)); glowMeshes.push(o); } });
    group.add(g);
  }
  const glowCount = glow.cyan.length + glow.magenta.length + glow.ringC.length + glow.ringM.length;

  // ---- colliders: spatial lookup ----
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
  // thick along the path edges and in the clearing, thinning out into the trees. Phones get fewer blades.
  const G = rng(31), dense = matchMedia('(pointer: coarse)').matches ? 1800 : 5200;
  for (let n = 0; n < dense * 30 && grass.length < 650 + dense; n++) {
    const x = (G() * 2 - 1) * (HALF - 1), z = (G() * 2 - 1) * (HALF - 1), d = pathDist(x, z), r = G(), s = 0.3 + G() * 0.4;
    if (d < 1.7 || !dry(x, z) || r > (d < 5 ? 1 : d < 10 ? 0.55 : 0.22) || blocked(x, z, 0.35) || glowGroups.some((g) => (g.x - x) ** 2 + (g.z - z) ** 2 < g.r * g.r)) continue;
    // mostly the short grasses, so it reads as a lawn rather than a hedge and never hides her
    grass.push({ name: GRASS[r < 0.35 ? 0 : r < 0.7 ? 2 : r < 0.85 ? 1 : 3], matrix: matrixFrom(x, heightAt(x, z), z, G() * 6.28, s, 0, 0) });
  }
  group.add(instanced(grass, { materialFor: (m) => addSway(m, 0.09, 0.1, 0.2, 0.75) }));
  // foliage density (0..1) for the rustle when she walks through plants: a 1 m grid of weighted stems
  const fol = new Map(), cell = (x, z) => Math.floor(x) * 4096 + Math.floor(z);
  const addFol = (list, wgt) => { const v = new THREE.Vector3(); for (const it of list) { v.setFromMatrixPosition(it.matrix); const k = cell(v.x, v.z); fol.set(k, (fol.get(k) || 0) + wgt); } };
  addFol(grass, 0.35); addFol(flowers, 0.3); addFol(plants, 0.6); addFol(bushes, 1.5);
  const foliageAt = (x, z) => { let s = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) s += (fol.get(cell(x + i * 0.6, z + j * 0.6)) || 0) * (i || j ? 0.5 : 1); return Math.min(1, s / 2.2); };
  return { group, colliders, canopies, darkSpots, glowGroups, glowCount, lanternSpots, orbSpots, stones, blocked, inWater, onStone, groundAt, foliageAt, treeSpots, treeCount: trees.length, crossU };
}
