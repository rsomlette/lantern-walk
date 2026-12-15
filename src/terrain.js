// Terrain height field, the winding path, the stream (sunken bed + water ribbon).
import * as THREE from 'three';
import { fbm, smooth, rippleNormalTexture } from './util.js';

export const SIZE = 80, HALF = SIZE / 2;
export const WATER_Y = -0.38;
const PATH_PTS = [[0, 32], [0, 30], [7, 22], [-6, 14], [4, 5], [-2, -3], [-10, -11], [2, -19], [-3, -24], [0, -28], [0, -30]];
export const pathCurve = new THREE.CatmullRomCurve3(PATH_PTS.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
const SEG = pathCurve.getSpacedPoints(300).map((v) => [v.x, v.z]);

export const streamZ = (x) => 1.2 * Math.sin(x * 0.11) + 0.45 * Math.sin(x * 0.31 + 1.3);

export function distToPath(x, z) {
  let best = 1e9;
  for (let i = 0; i < SEG.length - 1; i++) {
    const [ax, az] = SEG[i], [bx, bz] = SEG[i + 1], vx = bx - ax, vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
    const dx = x - ax - vx * t, dz = z - az - vz * t, d = dx * dx + dz * dz; if (d < best) best = d;
  }
  return Math.sqrt(best);
}
export const distToStream = (x, z) => Math.abs(z - streamZ(x));

// ---- height grid (bilinear lookups at runtime) ----
const N = 241, CELL = SIZE / (N - 1);
const H = new Float32Array(N * N), PD = new Float32Array(N * N);
function rawHeight(x, z, dPath) {
  const base = fbm(x * 0.045, z * 0.045) * 0.8 + fbm(x * 0.15 + 9, z * 0.15) * 0.12;
  let h = base * 0.25 + (base - base * 0.25) * smooth(1.7, 4.8, dPath);   // flatten along the path
  const edge = Math.max(Math.abs(x), Math.abs(z)); h += smooth(28, 40, edge) * 1.4;  // world rises at the rim
  const ds = distToStream(x, z);
  h = h + (-0.72 - h) * (1 - smooth(1.4, 3.3, ds));                         // sunken stream bed
  return h;
}
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -HALF + i * CELL, z = -HALF + j * CELL, d = distToPath(x, z);
  PD[j * N + i] = d; H[j * N + i] = rawHeight(x, z, d);
}
function bilinear(A, x, z) {
  const fx = Math.min(N - 1.001, Math.max(0, (x + HALF) / CELL)), fz = Math.min(N - 1.001, Math.max(0, (z + HALF) / CELL));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * N + i;
  return (A[k] * (1 - u) + A[k + 1] * u) * (1 - v) + (A[k + N] * (1 - u) + A[k + N + 1] * u) * v;
}
export const heightAt = (x, z) => bilinear(H, x, z);
export const HEIGHT_GRID = { data: H, n: N, cell: CELL };
export const pathDist = (x, z) => bilinear(PD, x, z);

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

// ---- the stream: a water ribbon following streamZ ----
export function buildWater(envMap) {
  const segs = 160, w = 4.6, pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const x = -HALF - 2 + (SIZE + 4) * i / segs, zc = streamZ(x);
    for (const s of [-1, 1]) { pos.push(x, WATER_Y, zc + s * w / 2); uv.push(x / 5, s > 0 ? 1 : 0); }
    if (i < segs) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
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
