// A fox: a rare sighting. Now and then it appears at the forest edge somewhere ahead of you, stands and watches (head
// following you, tail swaying, maybe a yip), then trots off, or bolts if you come close, and is gone until next time.
// In Pitch Black you may only see its eyes, shining green in your light.
import * as THREE from 'three';
import { bus } from '../events.js';
import { pathDist } from '../terrain.js';
import { mat, blob, cone, group, eyes, shineFor, angleTo, turn, open, freeHeading } from './kit.js';

const ORANGE = mat('#c8622a'), WHITE = mat('#efe6d8'), DARK = mat('#2e211a'), NOSE = mat('#1a1411');

function model() {
  const body = blob(0.13, 0.12, 0.3, ORANGE, 0, 0.4, 0), chest = blob(0.09, 0.1, 0.08, WHITE, 0, 0.36, 0.22);
  const legs = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([sx, sz]) => {
    const upper = blob(0.04, 0.12, 0.05, ORANGE, 0, -0.08, 0), lower = blob(0.024, 0.14, 0.026, DARK, 0, -0.24, 0);
    const leg = group(upper, lower); leg.position.set(sx * 0.07, 0.38, sz * 0.19); return leg;
  });
  const snout = cone(0.05, 0.15, ORANGE, 5); snout.rotation.x = Math.PI / 2; snout.position.set(0, -0.025, 0.13);
  const jaw = blob(0.035, 0.02, 0.06, WHITE, 0, -0.05, 0.1), nose = blob(0.016, 0.014, 0.014, NOSE, 0, -0.022, 0.205);
  const ears = [-1, 1].map((s) => { const e = cone(0.04, 0.11, ORANGE, 4); e.position.set(s * 0.055, 0.1, -0.02); e.rotation.z = -s * 0.25; return e; });
  const tips = [-1, 1].map((s) => { const e = cone(0.018, 0.04, DARK, 4); e.position.set(s * 0.067, 0.15, -0.02); e.rotation.z = -s * 0.25; return e; });
  const ey = eyes(0.02, '#80ff90', [[-0.046, 0.028, 0.088], [0.046, 0.028, 0.088]]);
  const head = group(blob(0.1, 0.085, 0.1, ORANGE), blob(0.07, 0.05, 0.06, WHITE, 0, -0.035, 0.05), snout, jaw, nose, ...ears, ...tips, ...ey.meshes);
  head.position.set(0, 0.58, 0.3);
  const tail = group(blob(0.065, 0.065, 0.2, ORANGE, 0, -0.02, -0.17), blob(0.05, 0.05, 0.07, WHITE, 0, -0.04, -0.36));
  tail.position.set(0, 0.45, -0.28); tail.rotation.x = 0.5;
  const root = group(body, chest, ...legs, head, tail); root.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  return { root, legs, head, tail, eyes: ey };
}

export function createFox({ scene, world }) {
  const f = { ...model(), state: 'away', wait: 18 + Math.random() * 15, t: 0, speed: 0, phase: 0, heading: 0, yipped: false };
  f.root.visible = false; scene.add(f.root);
  const cam = new THREE.Vector3();

  function trySpawn(ctx) {
    const pp = ctx.player.root.position; ctx.camera.getWorldDirection(cam);
    const look = Math.atan2(cam.x, cam.z);
    for (let n = 0; n < 40; n++) {   // somewhere ahead of the camera, off the path, 13–22 m away
      const a = look + (Math.random() - 0.5) * 1.6, d = 13 + Math.random() * 9, x = pp.x + Math.sin(a) * d, z = pp.z + Math.cos(a) * d;
      if (pathDist(x, z) < 3.5 || !open(ctx.world, x, z, 0.6)) continue;
      f.root.position.set(x, world.groundAt(x, z), z); f.heading = Math.atan2(pp.x - x, pp.z - z); f.root.rotation.y = f.heading;
      f.state = 'watch'; f.t = 7 + Math.random() * 8; f.speed = 0; f.root.visible = true; f.yipped = false; return true;
    }
    return false;
  }

  function update(t, dt, ctx) {
    const pp = ctx.player.root.position, p = f.root.position, dist = Math.hypot(pp.x - p.x, pp.z - p.z);
    if (f.state === 'away') { if ((f.wait -= dt) <= 0) { if (!trySpawn(ctx)) f.wait = 3; } return; }
    f.t -= dt;
    let want = 0;
    if (f.state === 'watch') {
      want = 0; f.heading = turn(f.heading, Math.atan2(pp.x - p.x, pp.z - p.z), 2, dt);
      if (!f.yipped && dist < 18 && f.t < 5) { f.yipped = true; if (Math.random() < 0.5) bus.emit('yip', { x: p.x, y: p.y + 0.5, z: p.z }); }
      if (dist < (ctx.player.speed > 3.4 ? 12 : 8)) { f.state = 'bolt'; f.t = 7; }
      else if (f.t <= 0) { f.state = 'leave'; f.t = 9; f.heading += Math.PI * (0.7 + Math.random() * 0.3) * (Math.random() < 0.5 ? -1 : 1); }
    }
    if (f.state === 'leave' || f.state === 'bolt') {
      want = f.state === 'bolt' ? 6.5 : 2.2;
      const away = Math.atan2(p.x - pp.x, p.z - pp.z), aim = f.state === 'bolt' ? away : f.heading + angleTo(f.heading, away) * 0.02;
      const h = freeHeading(world, p.x, p.z, aim, 1.2, 0.4); if (h !== null) f.heading = turn(f.heading, h, 5, dt);
      if (dist > 32 || f.t <= 0) { f.state = 'away'; f.root.visible = false; f.wait = 45 + Math.random() * 45; return; }
    }
    f.speed += (want - f.speed) * Math.min(1, dt * 4);
    if (f.speed > 0.05) { const nx = p.x + Math.sin(f.heading) * f.speed * dt, nz = p.z + Math.cos(f.heading) * f.speed * dt; if (open(world, nx, nz, 0.35)) { p.x = nx; p.z = nz; } }
    p.y += (world.groundAt(p.x, p.z) - p.y) * Math.min(1, dt * 12);
    f.root.rotation.y = turn(f.root.rotation.y, f.heading, 8, dt);
    // legs: a trot (diagonal pairs together), stretching into a gallop when bolting
    f.phase += dt * (f.speed > 3 ? 13 : 8) * Math.min(1, f.speed / 1.2);
    const amp = Math.min(0.75, f.speed * 0.25);
    f.legs.forEach((l, i) => { l.rotation.x = Math.sin(f.phase + (i === 0 || i === 3 ? 0 : Math.PI)) * amp; });
    f.root.children[0].position.y = 0.4 + Math.abs(Math.sin(f.phase)) * 0.03 * Math.min(1, f.speed);
    // head follows her while it watches; ears twitch; the tail sways (streams out when running)
    const look = f.state === 'watch' ? THREE.MathUtils.clamp(angleTo(f.root.rotation.y, Math.atan2(pp.x - p.x, pp.z - p.z)), -1.2, 1.2) : 0;
    f.head.rotation.y += (look - f.head.rotation.y) * Math.min(1, dt * 4);
    f.tail.rotation.y = Math.sin(t * 2.1) * 0.35; f.tail.rotation.x = 0.5 - Math.min(0.45, f.speed * 0.08);
    const hy = f.root.rotation.y + f.head.rotation.y;
    f.eyes.set(shineFor(ctx.dark, p, Math.sin(hy), Math.cos(hy), pp));
  }
  // tests / screenshots: stand it at a given spot, watching
  const placeAt = (x, z, heading) => { f.root.position.set(x, world.groundAt(x, z), z); f.heading = heading; f.root.rotation.y = heading; f.state = 'watch'; f.t = 30; f.speed = 0; f.root.visible = true; f.yipped = true; };
  return { update, placeAt, spawnNow: (ctx) => trySpawn(ctx), debug: () => ({ state: f.state, x: +f.root.position.x.toFixed(2), z: +f.root.position.z.toFixed(2), wait: +f.wait.toFixed(1) }) };
}
