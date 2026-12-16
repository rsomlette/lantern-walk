// The friend you walk with: their character (mage or witch), driven by the poses they send ~12 times a second.
// Shown about 150 ms in the past and interpolated between poses, so the motion is smooth whatever the network does.
// Their staff glows (a sprite always, a real light only at night: one extra light, compiled before it is shown).
import * as THREE from 'three';
import { loadHero } from '../assets.js';
import { radialTexture } from '../util.js';

// animations a pose can name (by index, to keep poses small)
export const ANIMS = ['Idle', 'Walking_A', 'Running_A', 'Walking_Backwards', 'Running_Strafe_Left', 'Running_Strafe_Right', 'Jump_Start', 'Jump_Idle', 'Jump_Land', 'PickUp', 'Cheer', 'Spellcast_Shoot'];
let DELAY = 0.15;

export function createFriend({ scene, renderer, camera, world }) {
  const root = new THREE.Group(); root.name = 'friend'; root.visible = false; scene.add(root);
  const light = new THREE.PointLight('#ffcf7a', 0, 7, 2); light.name = 'friendStaff';
  const tip = new THREE.Group(); const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(64, 2.5), color: '#ffcf7a', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 }));
  glow.scale.setScalar(0.6); tip.add(glow);
  let model = null, mixer = null, actions = {}, current = null, hero = null, loading = null, lit = false;
  const buf = [];   // [{ at, x, y, z, f, a, s }] in arrival order
  let clock = 0;

  async function dress(name) {
    if (name === hero || loading) return; hero = name;
    loading = loadHero(name).then((g) => {
      if (model) { mixer.stopAllAction(); root.remove(model); }
      model = g.scene; root.add(model);
      const box = new THREE.Box3().setFromObject(model), s = 1.8 / (box.max.y - box.min.y); model.scale.setScalar(s); model.position.y = -box.min.y * s;
      for (const n of ['1H_Wand', 'Spellbook', 'Spellbook_open']) { const o = model.getObjectByName(n); if (o) o.visible = false; }
      model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.isSkinnedMesh) o.frustumCulled = false; } });
      const staff = model.getObjectByName('2H_Staff');
      if (staff) {   // the same tip the player's staff uses: far end of its long axis
        const bb = new THREE.Box3(); staff.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); bb.union(o.geometry.boundingBox); } });
        const size = bb.getSize(new THREE.Vector3()), ax = size.x > size.y ? (size.x > size.z ? 'x' : 'z') : (size.y > size.z ? 'y' : 'z');
        const p = bb.getCenter(new THREE.Vector3()); p[ax] = bb.max[ax] * 0.97; tip.position.copy(p); tip.scale.setScalar(1 / s); staff.add(tip);
      } else { tip.position.set(0, 1.7, 0); tip.scale.setScalar(1); root.add(tip); }
      mixer = new THREE.AnimationMixer(model); actions = {};
      for (const c of g.animations) actions[c.name] = mixer.clipAction(c);
      for (const n of ['Jump_Start', 'Jump_Land', 'PickUp', 'Spellcast_Shoot']) { const a = actions[n]; if (a) { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; } }
      current = actions.Idle; current?.play();
    }).catch((e) => console.warn('friend: could not load', name, e)).finally(() => { loading = null; });
    return loading;
  }
  const fadeTo = (name, d = 0.2) => { const a = actions[name]; if (!a || a === current) return; a.reset().setEffectiveWeight(1).fadeIn(d).play(); current?.fadeOut(d); current = a; };

  const api = {
    root, get hero() { return hero; }, get here() { return root.visible; },
    dress,
    /** a pose from the network: [x, y, z, facing, anim index, anim speed] */
    pose(p) { buf.push({ at: clock, x: p[0], y: p[1], z: p[2], f: p[3], a: p[4], s: p[5] }); if (buf.length > 30) buf.shift(); if (model) root.visible = true; },
    /** the staff tip in world space (suns they throw fly from here) */
    staffTip(out) { return tip.getWorldPosition(out); },
    /** where a gem they took flies to */
    chest(out) { return out.copy(root.position).setY(root.position.y + 1.0); },
    /** turn the staff light on for the night; the first time, compile the shaders for one more light before showing it */
    async setNight(on, intensity = 5) {
      if (on && !lit) { lit = true; tip.add(light); await renderer.compileAsync(scene, camera).catch(() => {}); }
      light.intensity = on ? intensity : 0;
    },
    gone() { root.visible = false; buf.length = 0; },
    /** how far behind to show them (further when the messages come through the relays, so it stays smooth) */
    setDelay(s) { DELAY = s; },
    update(dt) {
      clock += dt; if (!model) return;
      if (buf.length && clock - buf[buf.length - 1].at > 4) root.visible = false;   // no news for 4 s: they've likely left
      const t = clock - DELAY; let a = buf[0], b = buf[0];
      for (let i = 0; i < buf.length - 1; i++) if (buf[i + 1].at >= t) { a = buf[i]; b = buf[i + 1]; break; } else { a = b = buf[i + 1]; }
      if (a) {
        const k = b === a ? 1 : THREE.MathUtils.clamp((t - a.at) / (b.at - a.at), 0, 1);
        root.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
        let df = b.f - a.f; df = Math.atan2(Math.sin(df), Math.cos(df)); root.rotation.y = a.f + df * k;
        const name = ANIMS[b.a] || 'Idle'; fadeTo(name, name.startsWith('Jump') ? 0.08 : 0.2); if (current && b.s) current.timeScale = b.s;
      }
      mixer.update(dt);
    },
  };
  return api;
}
