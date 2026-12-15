// Small reactions that make the forest feel alive:
//  - glowing mushrooms squash as you walk through a patch (shader, world.js) and puff glowing spores (here)
//  - grass and plants part around her (shader in assets.js addSway; the position is set here)
//  - fireflies nearby drift over and circle the staff when you stand still for a moment
import * as THREE from 'three';
import { bus } from './events.js';
import { glowUniforms } from './world.js';
import { wind } from './wind.js';

const PUFF_COOLDOWN = 6;      // s before the same patch puffs again
const STILL_BEFORE = 1.5;     // s standing still before the fireflies come

export function createInteractions({ world, player, fx }) {
  const lastPuff = new Map(), at = new THREE.Vector3(), tip = new THREE.Vector3();
  const flies = fx.fireflies.material.uniforms;
  let still = 0, gather = 0;

  return {
    update(t, dt) {
      const pp = player.root.position;
      glowUniforms.uPlayer.value.copy(pp); const wp = wind.uniforms.uPlayer.value; wp.x = pp.x; wp.y = pp.y; wp.z = pp.z;
      const tr = wind.uniforms.uTrail.value, k = Math.min(1, dt * 2.5); tr.x += (pp.x - tr.x) * k; tr.y = pp.y; tr.z += (pp.z - tr.z) * k;
      if (Math.hypot(pp.x - tr.x, pp.z - tr.z) > 4) { tr.x = pp.x; tr.z = pp.z; }   // teleports and respawns

      // spores: entering a patch of glowing mushrooms (not the clearing's fairy ring, that one is for the finale)
      for (const g of world.glowGroups) {
        if (g.ring || Math.hypot(pp.x - g.x, pp.z - g.z) > g.r * 0.8) continue;
        if (t - (lastPuff.get(g) ?? -1e9) < PUFF_COOLDOWN) continue;
        lastPuff.set(g, t);
        at.set(pp.x, pp.y + 0.4, pp.z); fx.sparks.userData.burst(at, 44, g.color, { rise: true });
        bus.emit('spores', { x: at.x, y: at.y, z: at.z });
      }

      // fireflies: gather slowly when she stands still, scatter quickly when she moves
      still = player.speed > 0.3 || !player.grounded ? 0 : still + dt;
      const want = still > STILL_BEFORE ? 1 : 0;
      gather += (want - gather) * Math.min(1, dt * (want ? 0.5 : 1.6));
      flies.uGather.value = gather;
      flies.uStaff.value.copy(player.staffTip(tip));
    },
  };
}
