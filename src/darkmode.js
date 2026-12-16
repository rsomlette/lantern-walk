// "Pitch Black" mode: the forest goes dark; the staff is your light (with moving shadows) and you can throw
// little suns that light an area for a few seconds. Charges limit the spam. Lanterns start dark and are lit
// by walking up to them or landing a sun next to them, and then stay lit.
import * as THREE from 'three';
import { radialTexture } from './util.js';
import { bus } from './events.js';
import { lockMode } from './desktop.js';
import { PRESETS, timeOf } from './timeofday.js';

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
    vignette: post.vignette.darkness, bloom: post.bloom.intensity, moonColor: lights.moon.color.clone(), dir: lights.defaultDir,
    glowDim: 1, glowLight: 1, pool: 1, mist: 1, stars: 1, fireflies: true, motes: 1,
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
  const lanternLights = () => points.lights.filter((s) => s.lantern);
  lanternLights().forEach((s, j) => { s.li = j; });
  const darkenLamps = () => lanternLights().forEach((s) => {   // every lamp starts dark: lighting them all is one of the three stars
    s.lit = false; s.gain = 0; s.lantern.glass.emissiveIntensity = 0; s.lantern.sprite.material.opacity = 0;
    const pi = poolInfo.lantern[s.li]; if (pi !== undefined) pools.userData.setStrength(pi, 0);
  });
  darkenLamps();
  let mode = 'dusk', time = 'dusk', charges = 0, cap = 0, rechargeT = 0, cooldown = 0, denyT = 0;
  bus.on('orb', ({ n, friend }) => {
    if (friend) return;   // a gem your friend took fills their staff, not yours
    const before = cap; cap = capacityFor(n); charges = Math.min(cap, charges + 1); if (charges >= cap) rechargeT = 0;
    if (mode === 'dark' && cap > before) ui.toast(before === 0 ? 'the gem\'s light stays in your staff: click to throw a little sun' : 'your staff can hold ' + cap + ' suns now');
  });

  // ---- the look: blended every frame by climate.js (time of day × weather); nothing here switches anything on or off ----
  const C = (v) => (v?.isColor ? v.clone() : new THREE.Color(v));
  const norm = (p) => ({ ...p, fog: C(p.fog), zen: C(p.zen), mid: C(p.mid), hor: C(p.hor), hemiSky: C(p.hemiSky), hemiGround: C(p.hemiGround),
    moonColor: C(p.moonColor), rimColor: C(p.rimColor), dir: [...p.dir], staff: [...p.staff], fireflies: p.fireflies ? 1 : 0 });
  const looks = { dawn: norm(PRESETS.dawn), day: norm(PRESETS.day), dusk: norm(dusk), night: norm(PRESETS.night) };
  const GREY = new THREE.Color('#5d6470'), clamp01 = (v) => Math.max(0, Math.min(1, v));
  /** blend two looks (k from a to b) into out */
  function lerpLook(a, b, k, out = {}) {
    for (const key in a) {
      const x = a[key], y = b[key];
      if (x?.isColor) (out[key] ??= new THREE.Color()).copy(x).lerp(y, k);
      else if (Array.isArray(x)) out[key] = x.map((v, i) => v + (y[i] - v) * k);
      else if (typeof x === 'number') out[key] = x + (y - x) * k;
    }
    return out;
  }
  /** L: a blended look; night: how much of it is night (0..1); W: the weather's mix (weather.js) */
  function applyLook(L, night, W) {
    const lit = 1 - night;   // clouds grey the sky only while there is daylight to grey
    // at night thick weather would swallow the glowing mushrooms (the only light besides the staff): the fog thickens
    // far less, and mist makes the glow a little stronger instead, as if it lit up the haze
    const fogMul = 1 + (W.fog - 1) * (1 - 0.7 * night), haze = 1 + 0.6 * Math.max(0, W.fog - 1) * night;
    scene.fog.color.copy(L.fog).lerp(GREY, W.grey * lit); scene.fog.density = L.fogD * fogMul;
    domeU.zen.value.copy(L.zen).lerp(GREY, W.grey * 0.6 * lit); domeU.mid.value.copy(L.mid).lerp(GREY, W.grey * lit); domeU.hor.value.copy(L.hor).lerp(GREY, W.grey * lit);
    sky.userData.stars.material.uniforms.uDim.value = L.stars * (1 - W.grey);
    lights.hemi.intensity = L.hemi * (0.6 + 0.4 * W.light); lights.hemi.color.copy(L.hemiSky); lights.hemi.groundColor.copy(L.hemiGround);
    lights.moon.intensity = L.moon * W.light * clamp01(1 - 2 * night); lights.moon.color.copy(L.moonColor); lights.setDir(L.dir);
    lights.rim.color.copy(L.rimColor); lights.rim.intensity = L.rim;   // the staff's glow on her back
    water.material.envMapIntensity = L.env; fx.fireflies.visible = L.fireflies > 0.5;
    player.staffLight.intensity = L.staff[0]; player.staffLight.distance = L.staff[1];
    spot.intensity = 26 * clamp01(2 * night - 1);   // the staff's shadow-casting light comes up as the night deepens
    glowUniforms.uDim.value = L.glowDim * haze; fx.mist.userData.gain = L.mist * W.mist;
    scene.getObjectByName('wind')?.userData.setDim(L.motes);
    for (const s of points.lights) if (!s.lantern) s.gain = L.glowLight * haze;
    poolInfo.glow.forEach((i) => pools.userData.setStrength(i, poolInfo.base[i] * L.pool * haze));
    post.vignette.darkness = L.vignette; post.bloom.intensity = L.bloom;
  }
  /** the gameplay side, switched only when it changes: night = the staff's spotlight and the suns */
  function setGameplay(m, t) {
    if (m !== mode) {
      mode = m; const dark = mode === 'dark';
      lights.moon.castShadow = !dark;
      if (dark) { scene.remove(lights.moon); scene.add(...darkOnly); }
      else {
        scene.add(lights.moon); scene.remove(...darkOnly);
        for (const s of suns) { if (s.state !== 'idle') bus.emit('sunOut', { id: suns.indexOf(s) * 1000 + s.id, x: s.to.x, y: s.to.y, z: s.to.z }); s.state = 'idle'; s.g.visible = false; s.light.intensity = 0; pools.userData.setStrength(s.pool, 0); }
      }
      cooldown = 0;   // charges and capacity carry over: they come from the gems
      ui.setMode(mode); ui.setCharges(charges, 0, cap);
    }
    time = t;
    bus.emit('mode', { mode, time });
  }
  // the old switch, for tests and the debug buttons (main.js routes it through climate.js, which pins the time)
  function setMode(m) { const [t, md] = timeOf(m); const L = looks[t]; applyLook(L, t === 'night' ? 1 : 0, { fog: 1, grey: 0, light: 1, mist: 1 }); setGameplay(md, t); }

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
    s.state = 'wind'; s.t = 0; s.dur = 0.35 + s.dist / 20; s.arc = 1.0 + s.dist * 0.1; s.g.visible = false; s.light.intensity = 0; s.tip = null;
    api.onThrow?.(tx, tz);
    return true;
  }
  /** a sun thrown by a friend (walk together): same flight, from their staff (tip(out) gives its position), no charges */
  function friendSun(x, z, tip, from) {
    if (mode !== 'dark') return;
    const s = suns.find((q) => q.state === 'idle') || suns.reduce((a, b) => (a.t > b.t ? a : b));
    if (s.state !== 'idle') bus.emit('sunOut', { id: suns.indexOf(s) * 1000 + s.id, x: s.to.x, y: s.to.y, z: s.to.z });
    s.to.set(x, world.groundAt(x, z) + 0.75, z); s.dist = Math.hypot(x - from.x, z - from.z); s.id = (s.id || 0) + 1; s.sputtered = false; s.tip = tip;
    s.state = 'wind'; s.t = 0; s.dur = 0.35 + s.dist / 20; s.arc = 1.0 + s.dist * 0.1; s.g.visible = false; s.light.intensity = 0;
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
  function lightLamp(s, who = '') {
    s.lit = true; s.lantern.cage.getWorldPosition(Q); fx.sparks.userData.burst(Q, 30, new THREE.Color('#ffb35a')); const n = lanternLights().filter((q) => q.lit).length; ui.toast(n === lanternLights().length ? 'every lamp is lit ★' : `${who || 'a lamp wakes'} · ${n} / ${lanternLights().length}`); ui.setLamps(n, lanternLights().length); bus.emit('lantern', { x: Q.x, y: Q.y, z: Q.z });
  }
  // lamp posts: lit by walking up to them, or (at night) by a sun landing nearby; then they stay lit
  function updateLanterns(pp, dt) {
    points.lights.forEach((s) => {
      if (!s.lantern) return;
      const lp = s.lantern.root.position;
      if (!s.lit && (Math.hypot(pp.x - lp.x, pp.z - lp.z) < 2.1 || suns.some((q) => q.state === 'burn' && Math.hypot(q.to.x - lp.x, q.to.z - lp.z) < 3.2))) { lightLamp(s); api.onLamp?.(s.li); }
      if (s.lit && s.gain < 1) {
        s.gain = Math.min(1, s.gain + dt / 1.2); s.lantern.glass.emissiveIntensity = 6 * s.gain; s.lantern.sprite.material.opacity = 0.55 * s.gain;
        const pi = poolInfo.lantern[s.li]; if (pi !== undefined) pools.userData.setStrength(pi, poolInfo.base[pi] * s.gain);
      }
    });
  }
  function update(t, dt) {
    const pp = player.root.position;
    updateLanterns(pp, dt);
    if (mode !== 'dark') return;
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
        if (s.t > 0.16) { if (s.tip) s.tip(s.from); else player.staffTip(s.from); s.g.position.copy(s.from); s.g.visible = true; s.state = 'fly'; s.t = 0; s.glow.scale.setScalar(1.2); s.light.intensity = 6;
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

  }

  const api = {
    setMode, applyLook, setGameplay, lerpLook, looks, update, throwAt, throwAhead, friendSun,
    /** a lamp lit by a friend (walk together) */
    friendLamp(i) { const s = lanternLights().find((q) => q.li === i); if (s && !s.lit) lightLamp(s, 'your friend lit a lamp'); },
    get litLamps() { return lanternLights().filter((q) => q.lit).map((q) => q.li); },
    onLamp: null, onThrow: null, get mode() { return mode; }, get time() { return time; },
    restart() { charges = 0; cap = 0; rechargeT = 0; cooldown = 0; darkenLamps(); ui.setLamps(0, lanternLights().length); },   // suns back to none, lamps dark again
    get lamps() { const l = lanternLights(); return { lit: l.filter((s) => s.lit).length, total: l.length }; },
    throwAtAim,
    state: () => ({ mode, charges, capacity: cap, cooldown: +cooldown.toFixed(2), active: suns.filter((s) => s.state !== 'idle').length,
      suns: suns.filter((s) => s.state === 'burn').map((s) => ({ x: +s.to.x.toFixed(1), z: +s.to.z.toFixed(1), k: +s.k.toFixed(2) })),
      lanternsLit: points.lights.filter((s) => s.lantern && s.lit).length }),
  };
  return api;
}
