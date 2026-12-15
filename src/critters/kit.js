// Shared bits for the critters: flat-shaded low-poly parts, eyes that catch the light, and spot finding.
import * as THREE from 'three';
import { HALF } from '../terrain.js';

const mats = new Map();
/** a flat-shaded material, shared by colour */
export const mat = (color, rough = 0.85) => {
  const k = color + rough; if (!mats.has(k)) mats.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, flatShading: true }));
  return mats.get(k);
};
/** a squashed low-poly sphere */
export function blob(rx, ry, rz, material, x = 0, y = 0, z = 0) {
  const g = new THREE.IcosahedronGeometry(1, 1); g.scale(rx, ry, rz);
  const m = new THREE.Mesh(g, material); m.position.set(x, y, z); return m;
}
export function cone(r, h, material, seg = 5) { return new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), material); }
export const group = (...kids) => { const g = new THREE.Group(); if (kids.length) g.add(...kids); return g; };

/**
 * Eyes: dark and glossy at dusk; in Pitch Black they shine back when the critter faces your light (eyeshine),
 * bright enough to bloom. Returns { meshes, set(k) } with k = 0..1.
 */
export function eyes(radius, shine, positions) {
  const m = new THREE.MeshBasicMaterial({ color: '#0c0a08' }), base = new THREE.Color('#0c0a08'), glow = new THREE.Color(shine).multiplyScalar(4);
  const g = new THREE.IcosahedronGeometry(radius, 1);
  const meshes = positions.map(([x, y, z]) => { const e = new THREE.Mesh(g, m); e.position.set(x, y, z); return e; });
  return { meshes, set(k) { m.color.copy(base).lerp(glow, Math.min(1, Math.max(0, k))); } };
}
/** how much a critter's eyes shine: dark mode, near the mage, and looking her way */
export function shineFor(dark, eyePos, facingX, facingZ, player) {
  if (!dark) return 0;
  const dx = player.x - eyePos.x, dz = player.z - eyePos.z, d = Math.hypot(dx, dz) || 1;
  const near = THREE.MathUtils.smoothstep(18, 3, d), facing = Math.max(0, (dx * facingX + dz * facingZ) / d);
  return near * (0.25 + 0.75 * facing * facing);
}

export const angleTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
export const turn = (cur, want, rate, dt) => cur + angleTo(cur, want) * Math.min(1, rate * dt);
/** somewhere a small critter can stand: inside the map, dry, not inside a tree, rock or log */
export const open = (world, x, z, r = 0.25) => Math.abs(x) < HALF - 2 && Math.abs(z) < HALF - 2 && !world.inWater(x, z) && !world.blocked(x, z, r);
/** the first open direction near `want` (tries ±25°, ±50°, …); null if boxed in */
export function freeHeading(world, x, z, want, dist, r) {
  for (const a of [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8, -1.8, 2.4, -2.4, Math.PI]) {
    const h = want + a, tx = x + Math.sin(h) * dist, tz = z + Math.cos(h) * dist;
    if (open(world, tx, tz, r) && open(world, (x + tx) / 2, (z + tz) / 2, r)) return h;
  }
  return null;
}
