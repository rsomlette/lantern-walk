// Frogs on the stream banks and stepping stones: a croaking chorus (one frog sets the others off) that hushes when
// you come near; get too close and they leap into the water with a plop, coming back once you've gone.
import { bus } from '../events.js';
import { streamAt, streamLength, nearestStream, distToStream, WATER_Y } from '../terrain.js';
import { mat, blob, group, eyes, shineFor, turn, open } from './kit.js';
import * as THREE from 'three';

const SKIN = mat('#5f7a3c', 0.6), SKIN_DARK = mat('#3f5428', 0.6), BELLY = mat('#c9c27a', 0.7), SAC = mat('#e4d9a2', 0.5);
const SPLASH = new THREE.Color('#bfe4ff');

function model() {
  const body = blob(0.07, 0.042, 0.08, SKIN, 0, 0.045, 0);
  const spots = [blob(0.02, 0.008, 0.02, SKIN_DARK, 0.025, 0.083, -0.01), blob(0.016, 0.008, 0.016, SKIN_DARK, -0.03, 0.08, 0.02)];
  const legs = [-1, 1].flatMap((s) => [blob(0.03, 0.022, 0.055, SKIN, s * 0.06, 0.022, -0.035), blob(0.014, 0.03, 0.014, SKIN, s * 0.045, 0.025, 0.05)]);
  const bumps = [-1, 1].map((s) => blob(0.022, 0.022, 0.022, SKIN, s * 0.035, 0.08, 0.045));
  const ey = eyes(0.014, '#ffd060', [[-0.038, 0.09, 0.055], [0.038, 0.09, 0.055]]);
  const sac = blob(0.032, 0.026, 0.026, SAC, 0, 0.025, 0.07); sac.scale.setScalar(0.3);
  const belly = blob(0.055, 0.02, 0.06, BELLY, 0, 0.02, 0.01);
  const bodyG = group(body, belly, ...spots, ...legs, ...bumps, ...ey.meshes, sac);
  const root = group(bodyG); root.scale.setScalar(1.5);
  return { root, bodyG, sac, eyes: ey };
}

export function createFrogs({ scene, world, R, fx, count = 8 }) {
  const spots = [];
  world.stones.forEach((s, i) => { if (i % 2 === 0) spots.push([s.x + 0.15, s.y + 0.1]); });
  for (let n = 0; n < 3000 && spots.length < count; n++) {
    const p = streamAt(R() * streamLength()), side = R() < 0.5 ? -1 : 1, o = side * (1.85 + R() * 0.4), x = p.x - p.tz * o, z = p.z + p.tx * o;
    if (Math.max(Math.abs(x), Math.abs(z)) > 34) continue;
    if (!open(world, x, z, 0.2) || distToStream(x, z) < 1.8 || spots.some(([a, b]) => Math.hypot(a - x, b - z) < 2.5)) continue;
    spots.push([x, z]);
  }
  const list = spots.slice(0, count).map(([x, z], i) => {
    const m = model(); m.root.position.set(x, world.groundAt(x, z), z);
    const w = nearestStream(x, z); m.root.rotation.y = Math.atan2(w.x - x, w.z - z) + (R() - 0.5) * 1.2; scene.add(m.root);   // roughly facing the water
    return { ...m, home: [x, z], state: 'sit', croakIn: 1 + R() * 6, croakT: 0, hush: 0, gone: 0, jump: null, pitch: 0.85 + R() * 0.35, phase: R() * 6, heading: m.root.rotation.y };
  });

  function croak(f, t) {
    const p = f.root.position; f.croakT = 0.42; f.last = t; bus.emit('croak', { x: p.x, y: p.y, z: p.z, pitch: f.pitch });
    // the chorus: nearby frogs answer, but each only if it hasn't just croaked (so it ebbs instead of running forever)
    for (const o of list) if (o !== f && o.state === 'sit' && t - (o.last ?? -99) > 4 && Math.random() < 0.6 && Math.hypot(o.root.position.x - p.x, o.root.position.z - p.z) < 14) o.croakIn = Math.min(o.croakIn, 0.35 + Math.random() * 1.3);
  }

  function update(t, dt, ctx) {
    const pp = ctx.player.root.position, spd = ctx.player.speed;
    for (const f of list) {
      const p = f.root.position, dist = Math.hypot(pp.x - p.x, pp.z - p.z);
      if (f.state === 'gone') {   // under water; come back when she's far away
        f.gone -= dt; if (f.gone <= 0 && dist > 12) { f.state = 'sit'; f.root.visible = true; p.set(f.home[0], world.groundAt(f.home[0], f.home[1]), f.home[1]); f.croakIn = 2 + Math.random() * 4; }
        continue;
      }
      f.root.visible = dist < 55; if (!f.root.visible) continue;
      if (f.state === 'jump') {
        const j = f.jump; j.t += dt; const k = Math.min(1, j.t / 0.5);
        p.set(j.x0 + (j.x1 - j.x0) * k, j.y0 + (WATER_Y - j.y0) * k + 1.6 * k * (1 - k) * 0.5, j.z0 + (j.z1 - j.z0) * k);
        f.bodyG.rotation.x = -0.6 + k * 1.2;
        if (k >= 1) { f.state = 'gone'; f.root.visible = false; f.gone = 15 + Math.random() * 12; f.bodyG.rotation.x = 0;
          bus.emit('plop', { x: p.x, y: WATER_Y, z: p.z }); fx.sparks.userData.burst(new THREE.Vector3(p.x, WATER_Y + 0.05, p.z), 14, SPLASH); }
        continue;
      }
      // hush when she's near; leap into the water when she's very close
      if (dist < (spd > 3.4 ? 7 : 8)) f.hush = 6;
      if (dist < (spd > 3.4 ? 3.6 : 2.3)) {
        const w = nearestStream(p.x, p.z), wx = (w.x - p.x) / (w.dist || 1), wz = (w.z - p.z) / (w.dist || 1), len = Math.max(0.8, Math.min(1.6, w.dist + 0.3));
        const away = Math.sign((p.x - pp.x) * w.tx + (p.z - pp.z) * w.tz) * 0.3;   // into the water, a little away from her (along the stream)
        const jx = wx * len + w.tx * away, jz = wz * len + w.tz * away;
        f.state = 'jump'; f.jump = { x0: p.x, y0: p.y, z0: p.z, x1: p.x + jx, z1: p.z + jz, t: 0 }; f.heading = Math.atan2(jx, jz); f.root.rotation.y = f.heading;
        continue;
      }
      f.hush = Math.max(0, f.hush - dt); f.croakIn -= dt;
      if (f.croakIn <= 0) { if (f.hush <= 0) croak(f, t); f.croakIn = (ctx.dark ? 2.5 : 3.5) + Math.random() * 6; }
      // throat sac swells twice ("rib-bit"); the body breathes
      f.croakT = Math.max(0, f.croakT - dt); const c = f.croakT > 0 ? Math.max(0, Math.sin((0.42 - f.croakT) / 0.42 * Math.PI * 2.2)) : 0;
      f.sac.scale.setScalar(0.3 + 0.9 * c); f.bodyG.scale.y = 1 + 0.03 * Math.sin(t * 2.2 + f.phase) + 0.05 * c;
      if (Math.sin(t * 0.21 + f.phase * 3) > 0.995) f.heading += (Math.random() - 0.5) * 0.8;   // now and then a little turn
      f.root.rotation.y = turn(f.root.rotation.y, f.heading, 4, dt);
      f.eyes.set(shineFor(ctx.dark, p, Math.sin(f.root.rotation.y), Math.cos(f.root.rotation.y), pp));
    }
  }
  return { list, update, debug: () => list.map((f) => ({ state: f.state, x: +f.root.position.x.toFixed(2), z: +f.root.position.z.toFixed(2) })) };
}
