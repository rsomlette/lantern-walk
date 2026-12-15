// Terrain height field, the winding path, the stream (sunken bed + water ribbon).
import * as THREE from 'three';
import { fbm, smooth, rippleNormalTexture } from './util.js';

export const SIZE = 80, HALF = SIZE / 2;
export const WATER_Y = -0.38;
// The map (see map/classic.js) is set once with initTerrain(layout) before anything is built; nothing runs at import.
export let layout = null, pathCurve = null, HEIGHT_GRID = null;
export let crossing = null;   // where the path crosses the stream: {u, x, z, s}
let SEG = [], NOISE = [0, 0];

// ---- the stream: a centre polyline from edge to edge, resampled every ~0.5 m (SP points, SL arc length at each) ----
let SP = [], SL = [];
function setStream(st) {
  let pts = st.points;
  if (!pts) { pts = []; for (let x = -50; x <= 50.001; x += 0.5) pts.push([x, st.sines.reduce((s, [a, f, p]) => s + a * Math.sin(x * f + p), 0)]); }
  SP = [pts[0]]; SL = [0];
  for (let i = 1; i < pts.length; i++) {   // resample long segments so lookups and the water ribbon stay smooth
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
    for (let k = 1; k <= n; k++) { const p = [ax + (bx - ax) * k / n, az + (bz - az) * k / n], q = SP[SP.length - 1]; SL.push(SL[SL.length - 1] + Math.hypot(p[0] - q[0], p[1] - q[1])); SP.push(p); }
  }
}
export const streamLength = () => SL[SL.length - 1];
/** point on the stream at arc length s (clamped), with the unit tangent (tx, tz); the left bank is at (−tz, tx) */
export function streamAt(s) {
  s = Math.max(0, Math.min(SL[SL.length - 1], s));
  let lo = 0, hi = SL.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (SL[m] <= s) lo = m; else hi = m; }
  const [ax, az] = SP[lo], [bx, bz] = SP[hi], len = SL[hi] - SL[lo] || 1, k = (s - SL[lo]) / len;
  return { x: ax + (bx - ax) * k, z: az + (bz - az) * k, tx: (bx - ax) / len, tz: (bz - az) / len, s };
}
function streamDist(x, z) {   // distance only, no allocations (the terrain grid calls this ~58 000 times)
  let best = 1e18;
  for (let i = 0; i < SP.length - 1; i++) {
    const a = SP[i], b = SP[i + 1], ax = a[0], az = a[1], vx = b[0] - ax, vz = b[1] - az, wx = x - ax, wz = z - az;
    let t = (wx * vx + wz * vz) / (vx * vx + vz * vz || 1); t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = wx - vx * t, dz = wz - vz * t, d = dx * dx + dz * dz; if (d < best) best = d;
  }
  return Math.sqrt(best);
}
/** nearest point on the stream line: {x, z, dist, s, tx, tz} (exact; a few hundred segments) */
export function nearestStream(x, z) {
  let best = 1e18, bi = 0, bt = 0;
  for (let i = 0; i < SP.length - 1; i++) {
    const [ax, az] = SP[i], [bx, bz] = SP[i + 1], vx = bx - ax, vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
    const dx = x - ax - vx * t, dz = z - az - vz * t, d = dx * dx + dz * dz; if (d < best) { best = d; bi = i; bt = t; }
  }
  const p = streamAt(SL[bi] + (SL[bi + 1] - SL[bi]) * bt);
  return { ...p, dist: Math.sqrt(best) };
}

export function distToPath(x, z) {
  let best = 1e9;
  for (let i = 0; i < SEG.length - 1; i++) {
    const [ax, az] = SEG[i], [bx, bz] = SEG[i + 1], vx = bx - ax, vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
    const dx = x - ax - vx * t, dz = z - az - vz * t, d = dx * dx + dz * dz; if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// ---- height grid (bilinear lookups at runtime) ----
const N = 241, CELL = SIZE / (N - 1);
let H = new Float32Array(N * N), PD = new Float32Array(N * N), SD = new Float32Array(N * N);
function rawHeight(x, z, dPath, ds) {
  const [ox, oz] = NOISE;
  const base = fbm(x * 0.045 + ox, z * 0.045 + oz) * 0.8 + fbm(x * 0.15 + 9 + ox, z * 0.15 + oz) * 0.12;
  let h = base * 0.25 + (base - base * 0.25) * smooth(1.7, 4.8, dPath);   // flatten along the path
  const edge = Math.max(Math.abs(x), Math.abs(z)); h += smooth(28, 40, edge) * 1.4;  // world rises at the rim
  h = h + (-0.72 - h) * (1 - smooth(1.4, 3.3, ds));                         // sunken stream bed
  return h;
}
export function initTerrain(L) {
  layout = L; NOISE = L.terrain?.noise || [0, 0];
  pathCurve = new THREE.CatmullRomCurve3(L.path.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
  SEG = pathCurve.getSpacedPoints(300).map((v) => [v.x, v.z]);
  setStream(L.stream);
  H = new Float32Array(N * N); PD = new Float32Array(N * N); SD = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HALF + i * CELL, z = -HALF + j * CELL; PD[j * N + i] = distToPath(x, z); SD[j * N + i] = streamDist(x, z);
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = j * N + i; H[k] = rawHeight(-HALF + i * CELL, -HALF + j * CELL, PD[k], SD[k]); }
  HEIGHT_GRID = { data: H, n: N, cell: CELL };
  // the crossing: the point of the path closest to the water (generated maps cross exactly once)
  let cu = L.crossU ?? 0.05, cd = 1e9;
  if (L.crossU == null) for (let u = 0.05; u < 0.95; u += 0.002) { const p = pathCurve.getPointAt(u), d = distToStream(p.x, p.z); if (d < cd) { cd = d; cu = u; } }
  const cp = pathCurve.getPointAt(cu); crossing = { u: cu, x: cp.x, z: cp.z, s: nearestStream(cp.x, cp.z).s };
}
function bilinear(A, x, z) {
  const fx = Math.min(N - 1.001, Math.max(0, (x + HALF) / CELL)), fz = Math.min(N - 1.001, Math.max(0, (z + HALF) / CELL));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * N + i;
  return (A[k] * (1 - u) + A[k + 1] * u) * (1 - v) + (A[k + N] * (1 - u) + A[k + N + 1] * u) * v;
}
export const heightAt = (x, z) => bilinear(H, x, z);
export const pathDist = (x, z) => bilinear(PD, x, z);
export const distToStream = (x, z) => bilinear(SD, x, z);   // distance to the stream's centre line

// ---- terrain mesh with painted moss / path ----
export function buildTerrain(darkSpots) {
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, 160, 160); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const mossA = new THREE.Color('#3f5f34'), mossB = new THREE.Color('#4b6b3a'), dirt = new THREE.Color('#8a6a4a'), dirtEdge = new THREE.Color('#5d4a36'),
    mud = new THREE.Color('#2b2a22'), c = new THREE.Color(), m = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i); pos.setY(i, heightAt(x, z));
    m.copy(mossA).lerp(mossB, 0.5 + 0.5 * fbm(x * 0.21, z * 0.21));
    m.multiplyScalar(0.85 + 0.25 * fbm(x * 0.9 + 3, z * 0.9));
    let shade = 1; for (const s of darkSpots) { const d = Math.hypot(x - s[0], z - s[1]); if (d < s[2]) shade -= 0.38 * (1 - d / s[2]); }
    m.multiplyScalar(Math.max(0.45, shade));
    const d = pathDist(x, z) + fbm(x * 0.7, z * 0.7) * 0.35;
    c.copy(dirt).lerp(dirtEdge, smooth(0.6, 1.5, d)); c.multiplyScalar(0.9 + 0.15 * fbm(x * 2, z * 2));
    m.lerp(c, 1 - smooth(1.3, 2.1, d));
    m.lerp(mud, 1 - smooth(1.6, 2.8, distToStream(x, z)));
    col[i * 3] = m.r; col[i * 3 + 1] = m.g; col[i * 3 + 2] = m.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  ground.receiveShadow = true; ground.name = 'terrain';
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: '#2c3d26', roughness: 1 }));
  skirt.rotation.x = -Math.PI / 2; skirt.position.y = 0.9; skirt.receiveShadow = true;
  const hole = new THREE.Group(); hole.add(ground);
  // skirt sits outside the 80 m square only (four strips), so it never covers the terrain
  for (const [x, z, w, d] of [[0, -HALF - 150, 600, 300], [0, HALF + 150, 600, 300], [-HALF - 150, 0, 300, SIZE], [HALF + 150, 0, 300, SIZE]]) {
    const s = skirt.clone(); s.geometry = new THREE.PlaneGeometry(w, d); s.position.set(x, 1.0, z); hole.add(s);
  }
  return hole;
}

// ---- the stream: a water ribbon following the stream line ----
export function buildWater(envMap) {
  const w = 4.6, pos = [], uv = [], idx = [];
  for (let i = 0; i < SP.length; i++) {   // a ribbon along the stream line, w wide
    const [x, z] = SP[i], [ax, az] = SP[Math.max(0, i - 1)], [bx, bz] = SP[Math.min(SP.length - 1, i + 1)], l = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / l, nz = (bx - ax) / l;
    for (const s of [-1, 1]) { pos.push(x + nx * s * w / 2, WATER_Y, z + nz * s * w / 2); uv.push(SL[i] / 5, s > 0 ? 1 : 0); }
    if (i < SP.length - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
  const nm = rippleNormalTexture(); nm.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: '#1b2b33', roughness: 0.15, metalness: 0.1, normalMap: nm, normalScale: new THREE.Vector2(0.45, 0.45),
    envMap, envMapIntensity: 1.1 });
  const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true; mesh.name = 'stream';
  mesh.userData.update = (t) => { nm.offset.set(t * 0.09, Math.sin(t * 0.4) * 0.05); };
  return mesh;
}
