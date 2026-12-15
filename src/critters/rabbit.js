// Rabbits: nibble in the grass near the path, sit up and freeze when you come close, thump a warning, then bound
// away in long hops. Calm again a little later, they hop back towards where they like to graze.
import { bus } from '../events.js';
import { pathDist } from '../terrain.js';
import { mat, blob, group, eyes, shineFor, turn, open, freeHeading } from './kit.js';

const FUR = mat('#9a8670'), FUR_DARK = mat('#6f5e4c'), WHITE = mat('#eee6da'), PINK = mat('#d99a9a');

function model() {
  const body = blob(0.13, 0.12, 0.17, FUR, 0, 0.14, 0);
  const haunch = [-1, 1].map((s) => blob(0.07, 0.08, 0.09, FUR, s * 0.075, 0.11, -0.06));
  const feet = [-1, 1].map((s) => blob(0.03, 0.022, 0.08, FUR_DARK, s * 0.075, 0.022, -0.02));
  const paws = [-1, 1].map((s) => blob(0.022, 0.05, 0.022, FUR_DARK, s * 0.05, 0.05, 0.12));
  const tail = blob(0.05, 0.05, 0.045, WHITE, 0, 0.17, -0.17);
  const ears = [-1, 1].map((s) => { const e = group(blob(0.026, 0.11, 0.012, FUR, 0, 0.1, 0), blob(0.016, 0.08, 0.006, PINK, 0, 0.1, 0.008)); e.position.set(s * 0.035, 0.05, -0.02); e.rotation.z = -s * 0.12; return e; });
  const ey = eyes(0.017, '#ff6040', [[-0.05, 0.02, 0.05], [0.05, 0.02, 0.05]]);
  const head = group(blob(0.075, 0.07, 0.09, FUR), blob(0.016, 0.012, 0.01, PINK, 0, -0.005, 0.088), ...ears, ...ey.meshes);
  head.position.set(0, 0.22, 0.14);
  const bodyG = group(body, ...haunch, ...feet, ...paws, tail, head);
  const root = group(bodyG); root.scale.setScalar(1.25);
  return { root, bodyG, head, ears, tail, eyes: ey };
}

export function createRabbits({ scene, world, R, count = 6 }) {
  const list = [];
  for (let n = 0; n < 4000 && list.length < count; n++) {
    const x = (R() * 2 - 1) * 34, z = (R() * 2 - 1) * 34, d = pathDist(x, z);
    if (d < 2.4 || d > 9 || !open(world, x, z, 0.4) || world.foliageAt(x, z) < 0.15 || list.some((r) => Math.hypot(r.home[0] - x, r.home[1] - z) < 9)) continue;
    const m = model(); m.root.position.set(x, world.groundAt(x, z), z); scene.add(m.root);
    list.push({ ...m, home: [x, z], heading: R() * 6.28, state: 'graze', t: 1 + R() * 4, hop: null, hops: 0, phase: R() * 10 });
  }

  function startHop(r, heading, len, height, dur) {
    const p = r.root.position, h = freeHeading(world, p.x, p.z, heading, len, 0.2);
    if (h === null) return false;
    r.heading = h; r.hop = { x0: p.x, z0: p.z, x1: p.x + Math.sin(h) * len, z1: p.z + Math.cos(h) * len, y0: p.y, h: height, dur, t: 0 }; return true;
  }

  function update(t, dt, ctx) {
    const pp = ctx.player.root.position, spd = ctx.player.speed;
    for (const r of list) {
      const p = r.root.position, dist = Math.hypot(pp.x - p.x, pp.z - p.z);
      r.root.visible = dist < 55; if (!r.root.visible) continue;
      const scare = spd > 3.4 ? 8 : spd > 0.3 ? 4.2 : 2.6, away = Math.atan2(p.x - pp.x, p.z - pp.z);
      if (r.state !== 'flee' && r.state !== 'alert' && dist < scare * 1.6 && spd > 0.3) { r.state = 'alert'; r.t = dist < scare ? 0.15 : 0.5 + Math.random() * 0.6; }
      r.t -= dt;

      if (r.hop) {   // in the air: a parabola, body pitched along the arc, hind feet stretched
        const h = r.hop; h.t += dt; const k = Math.min(1, h.t / h.dur);
        p.x = h.x0 + (h.x1 - h.x0) * k; p.z = h.z0 + (h.z1 - h.z0) * k;
        const g = world.groundAt(p.x, p.z); p.y = g + 4 * h.h * k * (1 - k);
        r.bodyG.rotation.x = (0.5 - k) * -0.6; r.bodyG.scale.set(1, 1 - 0.12 * Math.sin(k * Math.PI), 1 + 0.15 * Math.sin(k * Math.PI));
        if (k >= 1) { r.hop = null; r.bodyG.rotation.x = 0; r.bodyG.scale.set(1, 1, 1); p.y = g; }
      } else p.y += (world.groundAt(p.x, p.z) - p.y) * Math.min(1, dt * 10);

      let headPitch = 0, earBack = 0.15;
      if (r.state === 'graze') {   // nose down, nibbling
        headPitch = 0.55 + Math.sin(t * 13 + r.phase) * 0.06; earBack = 0.45;
        if (r.t <= 0) { r.state = Math.random() < 0.6 ? 'look' : 'wander'; r.t = 1 + Math.random() * 2.5; r.hops = 1 + Math.floor(Math.random() * 3); }
      } else if (r.state === 'look') {   // sits up, ears twitch
        headPitch = -0.1; earBack = 0.05 + (Math.sin(t * 7 + r.phase) > 0.92 ? 0.3 : 0);
        if (r.t <= 0) { r.state = 'graze'; r.t = 3 + Math.random() * 6; }
      } else if (r.state === 'wander') {
        headPitch = 0.1;
        if (!r.hop && r.t <= 0) {
          const homeD = Math.hypot(r.home[0] - p.x, r.home[1] - p.z), want = homeD > 6 ? Math.atan2(r.home[0] - p.x, r.home[1] - p.z) : r.heading + (Math.random() - 0.5) * 1.6;
          if (r.hops-- > 0 && startHop(r, want, 0.45, 0.12, 0.3)) r.t = 0.25 + Math.random() * 0.5; else { r.state = 'graze'; r.t = 3 + Math.random() * 5; }
        }
      } else if (r.state === 'alert') {   // freeze, look at her; a warning thump, then run
        headPitch = -0.2; earBack = 0;
        r.heading = turn(r.heading, away + Math.PI, 3, dt);
        if (r.t <= 0) {
          if (dist < scare) { r.state = 'flee'; r.hops = 6 + Math.floor(Math.random() * 4); r.t = 0; bus.emit('thump', { x: p.x, y: p.y, z: p.z }); }
          else { r.state = 'look'; r.t = 1.5 + Math.random() * 2; }
        }
      } else if (r.state === 'flee') {   // long fast bounds, away from her
        headPitch = -0.1; earBack = 0.6;
        if (!r.hop) {
          if (r.hops-- > 0 && dist < 16 && startHop(r, away + (Math.random() - 0.5) * 0.6, 1.25, 0.32, 0.27)) {}
          else { r.state = 'look'; r.t = 2 + Math.random() * 2; }
        }
      }
      r.root.rotation.y = turn(r.root.rotation.y, r.heading, 10, dt);
      r.head.rotation.x += (headPitch - r.head.rotation.x) * Math.min(1, dt * 8);
      r.ears.forEach((e) => { e.rotation.x += (-earBack - e.rotation.x) * Math.min(1, dt * 10); });
      r.tail.position.y = 0.17 + Math.sin(t * 9 + r.phase) * 0.006;
      const ex = Math.sin(r.root.rotation.y), ez = Math.cos(r.root.rotation.y);
      r.eyes.set(shineFor(ctx.dark, p, ex, ez, pp));
    }
  }
  return { list, update, debug: () => list.map((r) => ({ state: r.state, x: +r.root.position.x.toFixed(2), z: +r.root.position.z.toFixed(2) })) };
}
