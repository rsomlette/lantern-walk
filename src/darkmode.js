// "Pitch Black" mode: the forest goes dark; the staff is your light (with moving shadows) and you can throw
// little suns that light an area for a few seconds. Charges limit the spam. Lanterns start dark and are lit
// by walking up to them or landing a sun next to them, and then stay lit.
import * as THREE from 'three';
import { radialTexture } from './util.js';
import { bus } from './events.js';
import { lockMode } from './desktop.js';

export const SUN = { charges: 3, recharge: 5, cooldown: 0.55, life: 7, fade: 1.6, range: 16, maxActive: 3 };
// Suns are earned: you start Pitch Black with none. Each orb gives you one on the spot, and the staff holds more as you
// go: 1 sun after the 1st orb, 2 after the 4th, 3 after the 7th. Empty slots recharge (SUN.recharge s each).
const capacityFor = (orbs) => (orbs >= 7 ? 3 : orbs >= 4 ? 2 : orbs >= 1 ? 1 : 0);
const SUN_COLOR = new THREE.Color('#ffe2b0'), WARM = new THREE.Color('#ffc978');

export function createModes(ctx) {
  const { scene, camera, dom, player, world, lights, points, lanterns, pools, poolInfo, sky, water, fx, glowUniforms, post, ui } = ctx;
  const P = new THREE.Vector3(), Q = new THREE.Vector3();

  // ---- snapshot of the dusk look, to restore it ----
  const domeU = sky.userData.dome.material.uniforms;
  const dusk = {
    fog: scene.fog.color.clone(), fogD: scene.fog.density, zen: domeU.zen.value.clone(), mid: domeU.mid.value.clone(), hor: domeU.hor.value.clone(),
    hemi: lights.hemi.intensity, hemiSky: lights.hemi.color.clone(), hemiGround: lights.hemi.groundColor.clone(), moon: lights.moon.intensity,
    rim: lights.rim.intensity, rimColor: lights.rim.color.clone(), staff: [player.staffLight.intensity, player.staffLight.distance], env: water.material.envMapIntensity ?? 1,
    vignette: post.vignette.darkness, bloom: post.bloom.intensity,
  };

  // ---- staff spotlight: the only shadow caster in the dark (the moon's shadow is switched off) ----
  const spot = new THREE.SpotLight(WARM, 0, 20, 1.12, 0.85, 1.6); spot.name = 'staffSpot';
  spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.bias = -0.0008; spot.shadow.normalBias = 0.04; spot.shadow.radius = 4;
  spot.shadow.camera.near = 0.3; spot.shadow.camera.far = 22;

  // ---- the suns: a fixed pool, so the light count never changes during play (no shader recompiles) ----
  const halo = radialTexture(128, 2.2), coreGeo = new THREE.IcosahedronGeometry(0.17, 3);
  const suns = Array.from({ length: SUN.maxActive }, (_, i) => {
    const light = new THREE.PointLight(SUN_COLOR, 0, 12, 1.8); light.visible = false;
    const core = new THREE.Mesh(coreGeo, new THREE.MeshStandardMaterial({ color: SUN_COLOR, emissive: SUN_COLOR, emissiveIntensity: 12, roughness: 0.3 }));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color: WARM, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.85 })); glow.scale.setScalar(2.2);
    const g = new THREE.Group(); g.add(core, glow, light); g.visible = false;
    return { g, light, core, glow, state: 'idle', t: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), dur: 1, arc: 1, pool: poolInfo.sunOffset + i, trail: 0, k: 0 };
  });

  // dark-only objects live in the scene only in dark mode, so dusk is exactly the original (same lights, one shadow caster)
  const darkOnly = [spot, spot.target, ...suns.map((s) => s.g)];
  points.lights.filter((s) => s.lantern).forEach((s, j) => { s.li = j; });
  let mode = 'dusk', charges = 0, cap = 0, rechargeT = 0, cooldown = 0, denyT = 0;
  bus.on('orb', ({ n }) => {
    const before = cap; cap = capacityFor(n); charges = Math.min(cap, charges + 1); if (charges >= cap) rechargeT = 0;
    if (mode === 'dark' && cap > before) ui.toast(before === 0 ? 'the orb\'s light stays in your staff: click to throw a little sun' : 'your staff can hold ' + cap + ' suns now');
  });

  function setMode(m) {
    mode = m; const dark = m === 'dark';
    // sky, fog, ambient
    scene.fog.color.set(dark ? '#000000' : dusk.fog); scene.fog.density = dark ? 0.05 : dusk.fogD;
    domeU.zen.value.set(dark ? '#020309' : dusk.zen); domeU.mid.value.set(dark ? '#020207' : dusk.mid); domeU.hor.value.set(dark ? '#030308' : dusk.hor);
    sky.userData.stars.material.uniforms.uDim.value = dark ? 0.35 : 1;
    lights.hemi.intensity = dark ? 0.05 : dusk.hemi; lights.hemi.color.set(dark ? '#2a3050' : dusk.hemiSky); lights.hemi.groundColor.set(dark ? '#05070a' : dusk.hemiGround);
    lights.moon.castShadow = !dark; lights.moon.intensity = dark ? 0 : dusk.moon;
    if (dark) { scene.remove(lights.moon); scene.add(...darkOnly); } else { scene.add(lights.moon); scene.remove(...darkOnly); }
    lights.rim.color.set(dark ? '#ffbe7a' : dusk.rimColor); lights.rim.intensity = dark ? 2.2 : dusk.rim;   // the staff's glow on her back
    water.material.envMapIntensity = dark ? 0.06 : dusk.env;
    // staff becomes the main light
    player.staffLight.intensity = dark ? 5 : dusk.staff[0]; player.staffLight.distance = dark ? 7 : dusk.staff[1];
    spot.intensity = dark ? 26 : 0;
    for (const s of suns) { if (s.state !== 'idle') bus.emit('sunOut', { id: suns.indexOf(s) * 1000 + s.id, x: s.to.x, y: s.to.y, z: s.to.z }); s.state = 'idle'; s.g.visible = false; s.light.intensity = 0; pools.userData.setStrength(s.pool, 0); }
    // bioluminescence stays, but faint; lanterns start dark (lit by the player)
    glowUniforms.uDim.value = dark ? 0.18 : 1; fx.mist.userData.gain = dark ? 0.2 : 1;
    scene.getObjectByName('wind')?.userData.setDim(dark ? 0.3 : 1);
    for (const s of points.lights) {
      if (s.lantern) { s.lit = !dark; s.gain = dark ? 0 : 1; s.lantern.glass.emissiveIntensity = dark ? 0 : 6; s.lantern.sprite.material.opacity = dark ? 0 : 0.55; }
      else s.gain = dark ? 0.22 : 1;
    }
    poolInfo.glow.forEach((i) => pools.userData.setStrength(i, poolInfo.base[i] * (dark ? 0.28 : 1)));
    poolInfo.lantern.forEach((i) => pools.userData.setStrength(i, dark ? 0 : poolInfo.base[i]));
    post.vignette.darkness = dark ? 0.7 : dusk.vignette; post.bloom.intensity = dark ? 1.6 : dusk.bloom;
    cooldown = 0;   // charges and capacity carry over: they come from the orbs
    ui.setMode(m); ui.setCharges(charges, 0, cap);
    bus.emit('mode', { mode: m });
  }

  // ---- throwing ----
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function groundHit(clientX, clientY, out) {
    const r = dom.getBoundingClientRect(); ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera); const o = ray.ray.origin, d = ray.ray.direction;
    for (let t = 0.5; t < 60; t += 0.25) { P.copy(d).multiplyScalar(t).add(o); if (P.y <= world.groundAt(P.x, P.z)) return out.copy(P); }
    return out.copy(d).setY(0).normalize().multiplyScalar(SUN.range).add(player.root.position);   // aimed at the sky: throw far ahead
  }
  function throwAt(x, z) {
    if (mode !== 'dark' || player.locked) return false;
    if (charges < 1 || cooldown > 0) { denyT = 0.35; ui.deny(); player.staffTip(P); bus.emit('deny', { x: P.x, y: P.y, z: P.z }); return false; }
    const s = suns.find((q) => q.state === 'idle') || suns.reduce((a, b) => (a.t > b.t ? a : b));   // all busy: recycle the oldest
    const pp = player.root.position; let dx = x - pp.x, dz = z - pp.z; const d = Math.hypot(dx, dz);
    if (d > SUN.range) { dx *= SUN.range / d; dz *= SUN.range / d; }
    if (!player.cast()) return false;
    if (s.state !== 'idle') bus.emit('sunOut', { id: suns.indexOf(s) * 1000 + s.id, x: s.to.x, y: s.to.y, z: s.to.z });   // recycled
    player.faceTo(pp.x + dx, pp.z + dz);
    charges--; cooldown = SUN.cooldown; if (charges < cap && rechargeT <= 0) rechargeT = SUN.recharge;
    const tx = pp.x + dx, tz = pp.z + dz;
    s.to.set(tx, world.groundAt(tx, tz) + 0.75, tz); s.dist = Math.hypot(dx, dz);
    s.id = (s.id || 0) + 1; s.sputtered = false; player.staffTip(P); bus.emit('cast', { x: P.x, y: P.y, z: P.z, charges, dist: s.dist });
    s.state = 'wind'; s.t = 0; s.dur = 0.35 + s.dist / 20; s.arc = 1.0 + s.dist * 0.1; s.g.visible = false; s.light.intensity = 0;
    return true;
  }
  // a short, still click/tap on the canvas throws at that spot (a drag orbits the camera; a second finger cancels it)
  let down = null; const held = new Set();   // pointers currently down on the canvas
  dom.addEventListener('pointerdown', (e) => { held.add(e.pointerId); down = held.size === 1 && e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  const lift = (e) => held.delete(e.pointerId);
  dom.addEventListener('lostpointercapture', lift);
  window.addEventListener('pointercancel', (e) => { lift(e); down = null; });
  window.addEventListener('blur', () => { held.clear(); down = null; });
  window.addEventListener('pointerup', (e) => {
    lift(e);
    if (!down || e.button !== 0) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null;
    if (lockMode && e.pointerType === 'mouse') return;   // desktop with mouse look: clicks throw at the aim ring instead
    if (moved < 6 && dt < 350 && mode === 'dark') { groundHit(e.clientX, e.clientY, Q); throwAt(Q.x, Q.z); }
  });
  // mouse look: a click throws at the ring on the ground (where the camera aims)
  const AIM = new THREE.Vector3();
  dom.addEventListener('pointerdown', (e) => { if (document.pointerLockElement === dom && e.button === 0 && mode === 'dark') { player.aim(AIM); throwAt(AIM.x, AIM.z); } });
  const ring = new THREE.Group(); ring.renderOrder = 5;
  { const mat = (o) => new THREE.MeshBasicMaterial({ color: '#ffd98a', transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide });
    const outer = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.8, 48), mat(1)), dot = new THREE.Mesh(new THREE.CircleGeometry(0.09, 16), mat(1));
    for (const m of [outer, dot]) { m.rotation.x = -Math.PI / 2; ring.add(m); } ring.userData.mats = [outer.material, dot.material]; }
  ring.visible = false; darkOnly.push(ring);
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || mode !== 'dark') return;
    throwAhead();
  });
  function throwAtAim() { player.aim(AIM); return throwAt(AIM.x, AIM.z); }
  function throwAhead() { const pp = player.root.position, f = player.root.rotation.y; return throwAt(pp.x + Math.sin(f) * 9, pp.z + Math.cos(f) * 9); }

  // ---- per frame ----
  function update(t, dt) {
    if (mode !== 'dark') return;
    const pp = player.root.position;
    // aim ring: only with mouse look; bright when a sun is ready, faint when not
    ring.visible = (document.pointerLockElement === dom || player.padActive) && !player.locked;   // mouse look or a controller
    if (ring.visible) { player.aim(AIM); ring.position.set(AIM.x, AIM.y + 0.06, AIM.z);
      const ready = charges >= 1 && cooldown <= 0, o = ready ? 0.55 + 0.15 * Math.sin(t * 4) : 0.12; ring.userData.mats.forEach((m, i) => (m.opacity = i ? o * 1.3 : o)); }
    // recharge + cooldown
    cooldown = Math.max(0, cooldown - dt);
    if (charges < cap) { if (rechargeT <= 0) rechargeT = SUN.recharge; rechargeT -= dt; if (rechargeT <= 0) { charges++; rechargeT = charges < cap ? SUN.recharge : 0; } }
    ui.setCharges(charges, charges < cap ? 1 - rechargeT / SUN.recharge : 0, cap);
    // staff light breathes, flares briefly when casting / when a throw is denied
    denyT = Math.max(0, denyT - dt);
    player.staffLight.intensity = 5 * (0.93 + 0.07 * Math.sin(t * 7.3) * Math.sin(t * 2.9)) * (1 - denyT * 1.5);
    player.staffTip(P); spot.position.copy(P).y += 0.25;
    const f = player.root.rotation.y; spot.target.position.set(pp.x + Math.sin(f) * 2.2, pp.y, pp.z + Math.cos(f) * 2.2);
    // suns
    for (const s of suns) {
      if (s.state === 'idle') continue;
      s.t += dt;
      if (s.state === 'wind') {                         // wait for the staff swing, then launch from the tip
        if (s.t > 0.16) { player.staffTip(s.from); s.g.position.copy(s.from); s.g.visible = true; s.state = 'fly'; s.t = 0; s.glow.scale.setScalar(1.2); s.light.intensity = 6;
          bus.emit('sunLaunch', { id: suns.indexOf(s) * 1000 + s.id, x: s.from.x, y: s.from.y, z: s.from.z, tx: s.to.x, ty: s.to.y, tz: s.to.z, dur: s.dur, arc: s.arc }); }
      } else if (s.state === 'fly') {
        const k = Math.min(1, s.t / s.dur);
        s.g.position.lerpVectors(s.from, s.to, k); s.g.position.y += 4 * s.arc * k * (1 - k);
        s.trail -= dt; if (s.trail <= 0) { s.trail = 0.035; fx.sparks.userData.burst(s.g.position, 2, WARM); }
        if (k >= 1) { s.state = 'burn'; s.t = 0; fx.sparks.userData.burst(s.to, 36, SUN_COLOR); bus.emit('sunLand', { id: suns.indexOf(s) * 1000 + s.id, x: s.to.x, y: s.to.y, z: s.to.z, life: SUN.life, fade: SUN.fade }); pools.userData.setPos(s.pool, s.to.x, s.to.z, 5); }
      } else {
        const life = s.t, end = SUN.life + SUN.fade;
        let k = life < 0.3 ? life / 0.3 : life < SUN.life ? 1 : Math.max(0, 1 - (life - SUN.life) / SUN.fade);
        if (life > SUN.life - 1.2 && !s.sputtered) { s.sputtered = true; bus.emit('sunSputter', { id: suns.indexOf(s) * 1000 + s.id, x: s.to.x, y: s.to.y, z: s.to.z }); }
        if (life > SUN.life - 1.2 && life < SUN.life) k *= 0.82 + 0.18 * Math.sin(life * 38) * Math.sin(life * 13);   // sputters before it dies
        s.k = k; s.g.position.set(s.to.x, s.to.y + Math.sin(life * 2.4) * 0.08, s.to.z);
        s.light.intensity = 15 * k; s.core.material.emissiveIntensity = 2 + 10 * k; s.glow.scale.setScalar(1.4 + 1.4 * k); s.glow.material.opacity = 0.85 * k;
        pools.userData.setStrength(s.pool, 0.2 * k);
        if (life >= end) { bus.emit('sunOut', { id: suns.indexOf(s) * 1000 + s.id, x: s.to.x, y: s.to.y, z: s.to.z }); s.state = 'idle'; s.g.visible = false; s.light.intensity = 0; pools.userData.setStrength(s.pool, 0); }
      }
    }
    // lanterns: lit by touch or by a sun landing nearby; then they stay lit
    points.lights.forEach((s) => {
      if (!s.lantern) return;
      const lp = s.lantern.root.position;
      if (!s.lit && (Math.hypot(pp.x - lp.x, pp.z - lp.z) < 1.8 || suns.some((q) => q.state === 'burn' && Math.hypot(q.to.x - lp.x, q.to.z - lp.z) < 3.2))) {
        s.lit = true; s.lantern.cage.getWorldPosition(Q); fx.sparks.userData.burst(Q, 30, new THREE.Color('#ffb35a')); ui.toast('a lantern wakes'); bus.emit('lantern', { x: Q.x, y: Q.y, z: Q.z });
      }
      if (s.lit && s.gain < 1) {
        s.gain = Math.min(1, s.gain + dt / 1.2); s.lantern.glass.emissiveIntensity = 6 * s.gain; s.lantern.sprite.material.opacity = 0.55 * s.gain;
        const pi = poolInfo.lantern[s.li]; if (pi !== undefined) pools.userData.setStrength(pi, poolInfo.base[pi] * s.gain);
      }
    });
  }

  return {
    setMode, update, throwAt, throwAhead, get mode() { return mode; },
    restart() { charges = 0; cap = 0; rechargeT = 0; cooldown = 0; setMode(mode); },   // suns back to none, lanterns dark again
    throwAtAim,
    state: () => ({ mode, charges, capacity: cap, cooldown: +cooldown.toFixed(2), active: suns.filter((s) => s.state !== 'idle').length,
      suns: suns.filter((s) => s.state === 'burn').map((s) => ({ x: +s.to.x.toFixed(1), z: +s.to.z.toFixed(1), k: +s.k.toFixed(2) })),
      lanternsLit: points.lights.filter((s) => s.lantern && s.lit).length }),
  };
}
