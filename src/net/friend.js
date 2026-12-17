// The friend you walk with: their character (mage or witch), driven by the poses they send 10-12 times a second.
// Snapshot interpolation (@geckos.io/snapshot-interpolation): they are drawn a little in the past (two send intervals)
// and smoothly between the two poses around that moment, so the motion stays smooth whatever the network does.
// Their staff glows (a sprite always, a real light only at night: one extra light, compiled before it is shown).
import * as THREE from 'three';
import { loadHero } from '../assets.js';
import { radialTexture } from '../util.js';
import { SnapshotInterpolation } from '@geckos.io/snapshot-interpolation';

// animations a pose can name (by index, to keep poses small)
export const ANIMS = ['Idle', 'Walking_A', 'Running_A', 'Walking_Backwards', 'Running_Strafe_Left', 'Running_Strafe_Right', 'Jump_Start', 'Jump_Idle', 'Jump_Land', 'PickUp', 'Cheer', 'Spellcast_Shoot'];
/** a pose snapshot to send: where we are, which way we face (radians), which animation at which speed */
export const poseSnapshot = (x, y, z, f, a, s) => SnapshotInterpolation.CreateSnapshot([{ id: 'me', x, y, z, f, a, s }]);

export function createFriend({ scene, renderer, camera, world }) {
  const root = new THREE.Group(); root.name = 'friend'; root.visible = false; scene.add(root);
  const light = new THREE.PointLight('#ffcf7a', 0, 7, 2); light.name = 'friendStaff';
  const tip = new THREE.Group(); const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(64, 2.5), color: '#ffcf7a', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 }));
  glow.scale.setScalar(0.6); tip.add(glow);
  let model = null, mixer = null, actions = {}, current = null, hero = null, loading = null, lit = false;
  // Clock sync: the offset between their clock and ours (latency included) is the quickest delivery over the last 5 s,
  // the usual way to keep slow, wobbly deliveries (and the switch from relays to direct) from adding delay. The library
  // only measures the first pose, or re-syncs on every 50 ms wobble (small hitches through the relays).
  let si = null, buffer = 170, last = null, lastAt = 0, lastSent = 0, samples = [];
  const fresh = () => { si = new SnapshotInterpolation(null, { autoCorrectTimeOffset: false }); si.interpolationBuffer.set(buffer); samples = []; };
  fresh();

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
    /** for debugging: the measured clock offset (their clock to ours, latency included) and the buffer, in ms */
    get timing() { return { offset: Math.round(si.timeOffset), buffer, latest: last ? Math.round(Date.now() - lastSent) : null, drawn: si.serverTime ? Math.round(Date.now() - si.serverTime) : null, interp: si.vault.size }; },
    dress,
    /** a pose snapshot from the network (poseSnapshot; an older game sends [x, y, z, facing, anim, speed]) */
    pose(p) {
      if (Array.isArray(p)) p = poseSnapshot(...p);
      if (!p?.state?.[0]) return;
      const now = Date.now(); samples.push([now, now - p.time]); while (samples[0][0] < now - 5000) samples.shift();
      si.snapshot.add(p); si._timeOffset = Math.min(...samples.map((s) => s[1]));   // (the library has no setter for it)
      last = p.state[0]; lastAt = performance.now(); lastSent = p.time; if (model) root.visible = true;
    },
    /** the staff tip in world space (suns they throw fly from here) */
    staffTip(out) { return tip.getWorldPosition(out); },
    /** where a gem they took flies to */
    chest(out) { return out.copy(root.position).setY(root.position.y + 1.0); },
    /** turn the staff light on for the night; the first time, compile the shaders for one more light before showing it */
    async setNight(on, intensity = 5) {
      if (on && !lit) { lit = true; tip.add(light); await renderer.compileAsync(scene, camera).catch(() => {}); }
      light.intensity = on ? intensity : 0;
    },
    gone() { root.visible = false; last = null; fresh(); },
    /** how far in the past to draw them, in ms (two send intervals); also starts a fresh clock sync (a new connection) */
    setBuffer(ms) { buffer = ms; fresh(); },
    update(dt) {
      if (!model) return;
      if (last && performance.now() - lastAt > 4000) root.visible = false;   // no news for 4 s: they've likely left
      const s = si.calcInterpolation('x y z f(rad)')?.state[0] ?? last;   // nothing to draw between yet: the latest pose
      if (s) {
        root.position.set(s.x, s.y, s.z); root.rotation.y = s.f;
        const name = ANIMS[s.a] || 'Idle'; fadeTo(name, name.startsWith('Jump') ? 0.08 : 0.2); if (current && s.s) current.timeScale = s.s;
      }
      mixer.update(dt);
    },
  };
  return api;
}
