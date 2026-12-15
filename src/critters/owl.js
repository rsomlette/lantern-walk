// An owl on a branch near the path: turns its head to follow you (owls can look almost straight behind them), blinks,
// hoots now and then. Throw a sun at it or stand right underneath and it flies to its other branch.
import * as THREE from 'three';
import { bus } from '../events.js';
import { pathDist } from '../terrain.js';
import { mat, blob, cone, group, eyes, shineFor, angleTo, turn } from './kit.js';

const FEATHER = mat('#7a6048'), FEATHER_DARK = mat('#4e3b2c'), FACE = mat('#d8c7a8'), BEAK = mat('#3b3127'), BARK = mat('#4a3426', 0.95);
const PERCH_Y = 2.5;

function model() {
  const body = blob(0.13, 0.19, 0.12, FEATHER, 0, 0.2, 0), chest = blob(0.09, 0.13, 0.05, FACE, 0, 0.18, 0.075);
  const wings = [-1, 1].map((s) => { const w = group(blob(0.05, 0.15, 0.1, FEATHER_DARK, s * 0.04, -0.1, 0)); w.position.set(s * 0.1, 0.3, -0.01); return w; });
  const feet = [-1, 1].map((s) => blob(0.03, 0.015, 0.035, BEAK, s * 0.045, 0.01, 0.04));
  const ey = eyes(0.026, '#ffb030', [[-0.045, 0.01, 0.1], [0.045, 0.01, 0.1]]);
  const discs = [-1, 1].map((s) => blob(0.05, 0.05, 0.015, FACE, s * 0.045, 0.005, 0.09));
  const beak = cone(0.016, 0.04, BEAK, 4); beak.rotation.x = Math.PI * 0.6; beak.position.set(0, -0.025, 0.11);
  const tufts = [-1, 1].map((s) => { const c = cone(0.025, 0.08, FEATHER_DARK, 4); c.position.set(s * 0.07, 0.1, -0.01); c.rotation.z = -s * 0.4; return c; });
  const head = group(blob(0.12, 0.1, 0.11, FEATHER), ...discs, ...ey.meshes, beak, ...tufts); head.position.y = 0.42;
  const tail = blob(0.05, 0.02, 0.08, FEATHER_DARK, 0, 0.06, -0.1); tail.rotation.x = 0.6;
  const root = group(body, chest, ...wings, ...feet, head, tail);
  return { root, head, wings, eyes: ey };
}

export function createOwl({ scene, world }) {
  // two perches: branch stubs on trees beside the path, on the side facing it
  const trees = world.treeSpots.filter((t) => !/Dead|Twisted/.test(t.name) && pathDist(t.x, t.z) > 3.5 && pathDist(t.x, t.z) < 8);
  const perches = [];
  for (const t of trees) {
    if (perches.length === 2) break;
    if (perches.some((p) => Math.hypot(p.tx - t.x, p.tz - t.z) < 18)) continue;
    // point the branch down the slope of path distance (towards the path)
    const e = 0.5, gx = pathDist(t.x + e, t.z) - pathDist(t.x - e, t.z), gz = pathDist(t.x, t.z + e) - pathDist(t.x, t.z - e), a = Math.atan2(-gx, -gz);
    const y = world.groundAt(t.x, t.z) + PERCH_Y, len = t.r + 0.75;
    const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, len, 5), BARK);
    branch.rotation.set(Math.PI / 2 - 0.12, a, 0, 'YXZ'); branch.position.set(t.x + Math.sin(a) * len / 2, y, t.z + Math.cos(a) * len / 2);
    scene.add(branch);
    perches.push({ tx: t.x, tz: t.z, x: t.x + Math.sin(a) * (len - 0.2), y: y + 0.07, z: t.z + Math.cos(a) * (len - 0.2), facing: a });
  }
  if (!perches.length) return { update() {}, debug: () => null };

  const o = { ...model(), at: 0, state: 'perch', hootIn: 6 + Math.random() * 8, blinkIn: 2, blink: 0, flight: null, cooldown: 0, headYaw: 0 };
  const P = perches[0]; o.root.position.set(P.x, P.y, P.z); o.root.rotation.y = P.facing; o.root.scale.setScalar(1.2); scene.add(o.root);
  const v = new THREE.Vector3();

  function flyTo(i) {
    const from = o.root.position.clone(), to = perches[i];
    o.state = 'fly'; o.flight = { from, to: new THREE.Vector3(to.x, to.y, to.z), t: 0, dur: Math.max(2, from.distanceTo(new THREE.Vector3(to.x, to.y, to.z)) / 6), i };
    bus.emit('flap', { x: from.x, y: from.y, z: from.z });
  }

  function update(t, dt, ctx) {
    const pp = ctx.player.root.position, p = o.root.position, dist = Math.hypot(pp.x - p.x, pp.z - p.z);
    o.cooldown -= dt;
    if (o.state === 'fly') {   // a swooping glide between branches, wings beating
      const f = o.flight; f.t += dt; const k = Math.min(1, f.t / f.dur), s = k * k * (3 - 2 * k);
      p.lerpVectors(f.from, f.to, s); p.y += Math.sin(k * Math.PI) * 1.6 - Math.sin(k * Math.PI * 2) * 0.4;
      o.root.rotation.y = turn(o.root.rotation.y, Math.atan2(f.to.x - f.from.x, f.to.z - f.from.z), 6, dt);
      const flap = Math.sin(t * 16) * 1.1; o.wings.forEach((w, i) => { w.rotation.z = (i ? -1 : 1) * (1.3 + flap); });
      o.head.rotation.y = 0;
      if (k >= 1) { o.state = 'perch'; o.at = f.i; o.cooldown = 8; o.wings.forEach((w) => (w.rotation.z = 0)); }
      return;
    }
    // perched: the head follows her (up to ~130° each way), sometimes a curious tilt
    const want = angleTo(o.root.rotation.y, Math.atan2(pp.x - p.x, pp.z - p.z)), clamp = THREE.MathUtils.clamp(want, -2.3, 2.3);
    o.headYaw += ((dist < 30 ? clamp : 0) - o.headYaw) * Math.min(1, dt * 3);
    o.head.rotation.y = o.headYaw; o.head.rotation.z = Math.sin(t * 0.7) > 0.85 ? 0.35 : 0;
    // blink
    if ((o.blinkIn -= dt) <= 0) { o.blink = 0.15; o.blinkIn = 2.5 + Math.random() * 5; }
    o.blink = Math.max(0, o.blink - dt); o.eyes.meshes.forEach((e) => (e.scale.y = o.blink > 0 ? 0.15 : 1));
    // hoot
    if ((o.hootIn -= dt) <= 0) { o.hootIn = (ctx.dark ? 9 : 14) + Math.random() * 12; if (dist < 40 && !ctx.day) bus.emit('hoot', { x: p.x, y: p.y + 0.4, z: p.z }); o.head.position.z = 0.03; }
    o.head.position.z *= 1 - Math.min(1, dt * 2);
    // startled: she's right below, or a sun lands next to it
    if (o.cooldown <= 0 && perches.length > 1) {
      const sunNear = ctx.dark && ctx.suns().some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 4.5);
      if (sunNear || dist < 2.2) flyTo((o.at + 1) % perches.length);
    }
    const hy = o.root.rotation.y + o.headYaw; v.set(p.x, p.y + 0.5, p.z);
    o.eyes.set(o.blink > 0 ? 0 : shineFor(ctx.dark, v, Math.sin(hy), Math.cos(hy), pp));
  }
  const at = o.root.position;
  return { update, perches, debug: () => ({ state: o.state, perch: o.at, x: +at.x.toFixed(2), y: +at.y.toFixed(2), z: +at.z.toFixed(2), headYaw: +o.headYaw.toFixed(2) }) };
}
