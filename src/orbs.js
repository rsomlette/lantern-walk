// Ten moon-blue orbs (a faceted crystal in a wire shell): bob, spin, halo + orbiting sparkles + a light pool; collected
// within 1.2 m. Blue on purpose: the suns you throw in Pitch Black are gold, and players mixed the two up.
import * as THREE from 'three';
import { radialTexture } from './util.js';

const MOON = new THREE.Color('#a9d4ff'), MOON_SPARK = new THREE.Color('#cfe6ff');
export function buildOrbs(spots, world, pools, poolOffset, poolStrength = 0.42) {
  const group = new THREE.Group(); group.name = 'orbs'; const halo = radialTexture(128, 2.0);
  const coreGeo = new THREE.OctahedronGeometry(0.2, 0).scale(1, 1.45, 1), coreMat = new THREE.MeshStandardMaterial({ color: MOON, emissive: MOON, emissiveIntensity: 7, roughness: 0.15, flatShading: true });
  const shellMat = new THREE.MeshBasicMaterial({ color: '#8fc4ff', transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, wireframe: true });
  const sparkGeo = new THREE.BufferGeometry(); const sp = new Float32Array(7 * 3);
  for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; sp.set([Math.cos(a) * 0.48, Math.sin(a * 3) * 0.14, Math.sin(a) * 0.48], i * 3); }
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const sparkMat = new THREE.PointsMaterial({ color: MOON_SPARK.clone().multiplyScalar(3), size: 0.07, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const orbs = spots.map((v, i) => {
    const o = new THREE.Group(); o.name = 'orb' + i; const y = world.groundAt(v.x, v.y) + 1; o.position.set(v.x, y, v.y);
    const core = new THREE.Mesh(coreGeo, coreMat), shell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), shellMat);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color: '#7fb4ff', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.7 })); glow.scale.setScalar(1.6);
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    o.add(core, shell, glow, sparks); group.add(o);
    o.userData = { base: y, phase: i * 0.9, core, shell, sparks, state: 'idle', t: 0, pool: poolOffset + i };
    return o;
  });
  let count = 0; const target = new THREE.Vector3();
  return {
    group, orbs, get collected() { return count; }, onCollect: null,
    reset() {   // all orbs back in place (restart)
      count = 0;
      for (const o of orbs) { const u = o.userData; u.state = 'idle'; u.t = 0; u.to = null; o.visible = true; o.scale.setScalar(1); o.position.y = u.base; pools.userData.setStrength(u.pool, poolStrength); }
    },
    /** a gem a friend took (walk together): it flies to them; target(out) gives where they are */
    friendTake(i, target, sparksFx) {
      const o = orbs[i]; if (!o || o.userData.state !== 'idle') return false;
      const u = o.userData; u.state = 'collect'; u.t = 0; u.from = o.position.clone(); u.to = target; count++;
      sparksFx.userData.burst(o.position, 30, MOON); pools.userData.setStrength(u.pool, 0); this.onCollect?.(count, o, true);
      return true;
    },
    get taken() { return orbs.map((o, i) => (o.userData.state !== 'idle' ? i : -1)).filter((i) => i >= 0); },
    onTake: null,
    update(t, dt, player, sparksFx) {
      for (const o of orbs) {
        const u = o.userData; if (u.state === 'gone') continue;
        if (u.state === 'idle') {
          o.position.y = u.base + Math.sin(t * Math.PI + u.phase) * 0.15; u.core.rotation.y = t * 1.2; u.shell.rotation.set(t * 0.4, -t * 0.7, 0); u.sparks.rotation.y = -t * 1.6;
          const p = player.root.position;
          if (Math.hypot(p.x - o.position.x, p.z - o.position.z) < 1.2 && Math.abs(p.y + 0.9 - o.position.y) < 1.6) {
            u.state = 'collect'; u.t = 0; u.from = o.position.clone(); count++; player.pickUp(); sparksFx.userData.burst(o.position, 30, MOON);
            pools.userData.setStrength(u.pool, 0); this.onCollect?.(count, o); this.onTake?.(orbs.indexOf(o));
          }
        } else if (u.state === 'collect') {
          u.t += dt; const k = Math.min(1, u.t / 0.45); if (u.to) u.to(target); else target.copy(player.root.position).y += 1.0;
          o.position.lerpVectors(u.from, target, k * k); o.scale.setScalar(1 - k * 0.95);
          if (k >= 1) { u.state = 'gone'; o.visible = false; }
        }
      }
    },
  };
}
