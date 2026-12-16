// The player character (mage or witch): model + animation state machine, keyboard movement with colliders, staff light, third-person camera.
import * as THREE from 'three';
import { radialTexture } from './util.js';
import { bus } from './events.js';
import { lockMode } from './desktop.js';

const WALK = 2.2, RUN = 5, GRAV = -17, JUMP_V = 6.3;
const KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', ShiftLeft: 'run', ShiftRight: 'run', Space: 'jump' };

export function createPlayer(gltf, world, camera, dom, fx) {
  const root = new THREE.Group(); root.name = 'mage';
  // one staff light for the life of the game (moved to the new staff when the character changes: no shader recompiles)
  const staffLight = new THREE.PointLight('#ffcf7a', 3, 6, 2); staffLight.name = 'staffLight';
  let model = null, mixer = null, actions = {}, current = null, tipObj = root;

  // put on a character: model, staff-tip light and glow, animations (keeps doing whatever it was doing)
  function dress(gltf) {
    const was = current?.getClip().name;
    if (model) { mixer.stopAllAction(); root.remove(model); }
    model = gltf.scene; root.add(model);
    const box = new THREE.Box3().setFromObject(model); const s = 1.8 / (box.max.y - box.min.y); model.scale.setScalar(s); model.position.y = -box.min.y * s;
    for (const n of ['1H_Wand', 'Spellbook', 'Spellbook_open']) { const o = model.getObjectByName(n); if (o) o.visible = false; }
    model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.isSkinnedMesh) o.frustumCulled = false; } });

    // staff tip: warm light + glow sprite at the far end of the staff's long axis
    const staff = model.getObjectByName('2H_Staff'); tipObj = root;
    if (staff) {
      const bb = new THREE.Box3(); staff.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); bb.union(o.geometry.boundingBox); } });
      const size = bb.getSize(new THREE.Vector3()), ax = size.x > size.y ? (size.x > size.z ? 'x' : 'z') : (size.y > size.z ? 'y' : 'z');
      const tip = bb.getCenter(new THREE.Vector3()); tip[ax] = bb.max[ax] * 0.97;
      const holder = new THREE.Group(); holder.position.copy(tip); staff.add(holder); holder.add(staffLight); tipObj = holder;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(64, 2.5), color: '#ffcf7a', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 }));
      glow.scale.setScalar(0.35 / s); holder.add(glow);
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.05 / s, 12, 8), new THREE.MeshStandardMaterial({ color: '#ffe0a0', emissive: '#ffcf7a', emissiveIntensity: 5 })); holder.add(orb);
    } else root.add(staffLight);

    // ---- animations ----
    mixer = new THREE.AnimationMixer(model); actions = {};
    for (const c of gltf.animations) actions[c.name] = mixer.clipAction(c);
    for (const n of ['Jump_Start', 'Jump_Land', 'PickUp', 'Spellcast_Shoot']) { const a = actions[n]; if (a) { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; } }
    if (actions.Cheer) actions.Cheer.setLoop(THREE.LoopRepeat, 2);
    current = actions[was] ?? actions.Idle; current.play();
  }
  dress(gltf);
  const fadeTo = (name, d = 0.2) => { const a = actions[name]; if (!a || a === current) return; a.reset().setEffectiveWeight(1).fadeIn(d).play(); current.fadeOut(d); current = a; };

  // ---- input ----
  const keys = {};
  window.addEventListener('keydown', (e) => { const k = KEYS[e.code]; if (k) { keys[k] = true; if (k === 'jump') { jumpQueued = true; e.preventDefault(); } } });
  window.addEventListener('keyup', (e) => { const k = KEYS[e.code]; if (k) keys[k] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  let yaw = 0, pitch = 0.4, dist = 6.4, dragging = false, lastDrag = -10, jumpQueued = false;
  // camera: one pointer (mouse or finger) orbits, two fingers pinch-zoom. Deltas from clientX/Y (movementX is missing on iOS).
  const ptrs = new Map(); let pinch0 = 0;
  const spread = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  dom.addEventListener('pointerdown', (e) => { if (lockMode && e.pointerType === 'mouse') return;   // desktop: the mouse looks without clicking (desktop.js)
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); dom.setPointerCapture?.(e.pointerId); dragging = true; if (ptrs.size === 2) pinch0 = spread(); });
  const endPtr = (e) => { ptrs.delete(e.pointerId); dragging = ptrs.size > 0; if (ptrs.size === 2) pinch0 = spread(); };
  dom.addEventListener('pointerup', endPtr); dom.addEventListener('pointercancel', endPtr); dom.addEventListener('lostpointercapture', endPtr);
  dom.addEventListener('contextmenu', (e) => e.preventDefault());   // right-drag orbits too, without the browser menu
  window.addEventListener('blur', () => { ptrs.clear(); dragging = false; });
  dom.addEventListener('pointermove', (e) => {
    const q = ptrs.get(e.pointerId); if (!q) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) { endPtr(e); return; }   // missed the release (e.g. outside the window)
    const dx = e.clientX - q.x, dy = e.clientY - q.y; q.x = e.clientX; q.y = e.clientY;
    if (ptrs.size === 1) { const s = e.pointerType === 'touch' ? 0.008 : 0.006; yaw -= dx * s; pitch = THREE.MathUtils.clamp(pitch + dy * s * 0.7, 0.06, 1.2); lastDrag = clock; }
    else if (ptrs.size === 2) { const d = spread(); if (pinch0 > 0 && d > 0) dist = THREE.MathUtils.clamp(dist * pinch0 / d, 3, 12); pinch0 = d; lastDrag = clock; }
  });
  dom.addEventListener('wheel', (e) => { dist = THREE.MathUtils.clamp(dist * (1 + Math.sign(e.deltaY) * 0.1), 3, 12); }, { passive: true });

  // ---- state ----
  const pos = root.position, vel = new THREE.Vector3(), dir = new THREE.Vector3(), camTarget = new THREE.Vector3(), desired = new THREE.Vector3(), look = new THREE.Vector3();
  let vy = 0, grounded = true, facing = Math.PI, busy = 0, mode = 'ground', clock = 0, dustT = 0, stepD = 0;
  const api = {
    root, staffLight, keys, get busy() { return busy; }, get mixer() { return mixer; }, get actions() { return actions; },
    setBody(g) { dress(g); },   // switch character (Mage / Witch)
    reset(x, z, heading = Math.PI) { api.teleport(x, z); busy = 0; facing = heading; root.rotation.y = facing; yaw = heading + Math.PI; pitch = 0.4; fadeTo('Idle', 0.1); },   // to the start, facing `heading`, camera behind
    teleport(x, z) { pos.set(x, world.groundAt(x, z), z); vel.set(0, 0, 0); vy = 0; grounded = true; snapCam = true; },
    pickUp() { if (actions.PickUp) { fadeTo('PickUp', 0.12); busy = 0.75; } },
    cheer() { if (actions.Cheer) { fadeTo('Cheer', 0.25); busy = 3.2; } },
    locked: false,                                    // true while the title menu is open
    analog: { x: 0, y: 0, on: false },                // touch joystick: x right, y forward, magnitude 0..1
    jump() { jumpQueued = true; },
    lookSens: 0.0024, invertY: false,
    // mouse look (pointer lock): turn and tilt the camera
    setView(y, pt = pitch) { yaw = y; pitch = THREE.MathUtils.clamp(pt, 0.06, 1.2); lastDrag = clock; },   // tests / screenshots
    look(dx, dy) { yaw -= dx * api.lookSens; pitch = THREE.MathUtils.clamp(pitch + dy * api.lookSens * (api.invertY ? -1 : 1), 0.06, 1.2); lastDrag = clock; },
    // where a sun thrown "at the camera's aim" lands: ahead along the view, nearer the more the camera looks down
    aim(out) { const d = THREE.MathUtils.lerp(14, 5, (pitch - 0.06) / 1.14); out.set(pos.x - Math.sin(yaw) * d, 0, pos.z - Math.cos(yaw) * d); out.y = world.groundAt(out.x, out.z); return out; },
    staffTip(out) { if (tipObj === root) return out.copy(pos).setY(pos.y + 1.7); return tipObj.getWorldPosition(out); },
    faceTo(x, z) { facing = Math.atan2(x - pos.x, z - pos.z); root.rotation.y = facing; },
    get grounded() { return grounded; }, get speed() { return Math.hypot(vel.x, vel.z); },
    /** what she is doing, for the friend's screen (walk together): [animation name, its speed], and which way she faces */
    get anim() { return current ? [current.getClip().name, current.timeScale] : ['Idle', 1]; }, get facing() { return facing; },
    cast() { if (busy > 0.3 || !grounded) return false; if (actions.Spellcast_Shoot) { actions.Spellcast_Shoot.timeScale = 1.7; fadeTo('Spellcast_Shoot', 0.08); } busy = 0.42; return true; },
  };
  let snapCam = true;

  function collide(x, z, y = -Infinity) {
    // push out of trunks/rocks/logs; low obstacles (logs, c.top) don't block once your feet are above them
    for (let k = 0; k < 2; k++) for (const c of world.colliders) {
      if (c.top !== undefined && y > c.top - 0.12) continue;
      const dx = x - c.x, dz = z - c.z, rr = c.r + 0.3, d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2); x = c.x + dx / d * rr; z = c.z + dz / d * rr; }
    }
    return [THREE.MathUtils.clamp(x, -37, 37), THREE.MathUtils.clamp(z, -38, 37)];
  }

  // One movement step with sliding: try the step as asked; if water or an obstacle stops it (or leaves under a quarter
  // of it), try it turned 20°, 40° … 100° to either side, shortened by the cosine (at least to 30%), and take the first that gets somewhere.
  // So pushing at the bank glides along it, and walking into a trunk slides round it, instead of walking in place.
  const SLIDE = [0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.57, -1.57, 1.75, -1.75];   // up to 100°: along a bank you're pressed against
  function attempt(x, z, sx, sz, y) {
    let nx = x + sx, nz = z + sz; if (world.inWater(nx, nz)) return null;
    [nx, nz] = collide(nx, nz, y); if (world.inWater(nx, nz)) return null;
    return ((nx - x) * sx + (nz - z) * sz) >= 0.25 * (sx * sx + sz * sz) ? [nx, nz] : null;
  }
  function stepFrom(x, z, sx, sz, y = pos.y) {
    if (sx * sx + sz * sz < 1e-12) return [x, z];
    const r = attempt(x, z, sx, sz, y); if (r) return r;
    for (const a of SLIDE) { const c = Math.cos(a), s = Math.sin(a), k = Math.max(c, 0.3), t = attempt(x, z, (sx * c - sz * s) * k, (sx * s + sz * c) * k, y); if (t) return t; }
    return [x, z];
  }
  api.stepFrom = stepFrom;   // exposed for movement tests

  api.update = (dt) => {
    clock += dt; busy = Math.max(0, busy - dt);
    // movement relative to the camera
    if (api.locked) { for (const k in keys) keys[k] = false; jumpQueued = false; }
    let ix = (keys.r ? 1 : 0) - (keys.l ? 1 : 0), iz = (keys.f ? 1 : 0) - (keys.b ? 1 : 0), stick = 0;
    if (api.analog.on && !api.locked) { stick = Math.hypot(api.analog.x, api.analog.y); if (stick > 0.12) { ix = api.analog.x; iz = api.analog.y; } else stick = 0; }
    dir.set(0, 0, 0);
    if ((ix || iz) && busy <= 0) { const sy = Math.sin(yaw), cy = Math.cos(yaw); dir.set(-sy * iz + cy * ix, 0, -cy * iz - sy * ix).normalize(); }
    // with mouse look (desktop) she faces where the camera looks: A/D sidestep, S backs up. Touch / drag: she turns to run where you push.
    const strafe = lockMode && !stick, moving = dir.lengthSq() > 0;
    let speed = keys.run || stick > 0.85 ? RUN : WALK;
    if (strafe && iz < 0) speed = WALK * 0.7;                       // walking backwards: slower, no running
    else if (strafe && !iz && ix) speed *= keys.run ? 0.85 : 1;     // sidestep
    const k = 1 - Math.exp(-dt * 10);
    vel.x += (dir.x * speed - vel.x) * k; vel.z += (dir.z * speed - vel.z) * k;
    [pos.x, pos.z] = stepFrom(pos.x, pos.z, vel.x * dt, vel.z * dt);
    const hspeed = Math.hypot(vel.x, vel.z);
    if (moving) { const want = strafe ? Math.atan2(-Math.sin(yaw), -Math.cos(yaw)) : Math.atan2(dir.x, dir.z); let d = want - facing; d = Math.atan2(Math.sin(d), Math.cos(d)); facing += d * Math.min(1, dt * 12); }
    root.rotation.y = facing;

    // vertical
    const g = world.groundAt(pos.x, pos.z);
    if (jumpQueued && grounded && busy <= 0) { vy = JUMP_V; grounded = false; mode = 'air'; fadeTo('Jump_Start', 0.1); bus.emit('jump', { x: pos.x, y: pos.y, z: pos.z }); }
    jumpQueued = false;
    if (!grounded) {
      vy += GRAV * dt; pos.y += vy * dt;
      if (vy < 0 && current === actions.Jump_Start && actions.Jump_Start.time > 0.25) fadeTo('Jump_Idle', 0.15);
      if (pos.y <= g && vy < 0) { bus.emit('land', { impact: -vy, x: pos.x, y: g, z: pos.z, surface: world.onStone(pos.x, pos.z) ? 'stone' : 'ground' }); pos.y = g; grounded = true; vy = 0; fadeTo('Jump_Land', 0.08); busy = Math.max(busy, 0.25); mode = 'land'; }
    } else if (g < pos.y - 0.3) { grounded = false; vy = 0; mode = 'air'; fadeTo('Jump_Idle', 0.15); }   // stepped off something (a log)
    else pos.y += (g - pos.y) * Math.min(1, dt * 18);

    // animation state
    if (grounded && busy <= 0) {
      let want = hspeed > 3.4 ? 'Running_A' : hspeed > 0.25 ? 'Walking_A' : 'Idle';
      if (strafe && hspeed > 0.25 && moving) {
        if (iz < 0 && actions.Walking_Backwards) { want = 'Walking_Backwards'; actions.Walking_Backwards.timeScale = THREE.MathUtils.clamp(hspeed / (WALK * 0.7), 0.6, 1.3); }
        else if (!iz && ix) { const n = ix > 0 ? 'Running_Strafe_Right' : 'Running_Strafe_Left'; if (actions[n]) { want = n; actions[n].timeScale = THREE.MathUtils.clamp(hspeed / RUN, 0.55, 1.1); } }
      }
      fadeTo(want, 0.2);
      if (want === 'Walking_A') actions.Walking_A.timeScale = THREE.MathUtils.clamp(hspeed / WALK, 0.6, 1.3);
      if (want === 'Running_A') { actions.Running_A.timeScale = THREE.MathUtils.clamp(hspeed / RUN, 0.7, 1.2);
        dustT -= dt; if (dustT <= 0) { dustT = 0.14; fx.dust.userData.puff(pos.x - Math.sin(facing) * 0.15, pos.y, pos.z - Math.cos(facing) * 0.15); } }
    }
    // footsteps: one event per stride while moving on the ground
    if (grounded && hspeed > 0.4) { const run = hspeed > 3.4; stepD += hspeed * dt; if (stepD >= (run ? 1.3 : 0.72)) { stepD = 0;
      bus.emit('step', { run, speed: hspeed, surface: world.onStone(pos.x, pos.z) ? 'stone' : 'ground', foliage: world.foliageAt(pos.x, pos.z), x: pos.x, y: pos.y, z: pos.z }); } } else stepD = 0.5;
    mixer.update(dt);

    // camera: gentle auto-follow behind her when walking forward, otherwise free orbit
    if (!lockMode && iz > 0.5 && Math.abs(ix) < 0.35 && clock - lastDrag > 1.5 && hspeed > 0.5) { const behind = Math.atan2(-Math.sin(facing), -Math.cos(facing)); let d = behind - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); yaw += d * Math.min(1, dt * 1.1); }
    camTarget.set(pos.x, pos.y + 1.35, pos.z);
    const cp = Math.cos(pitch); desired.set(camTarget.x + Math.sin(yaw) * cp * dist, camTarget.y + Math.sin(pitch) * dist, camTarget.z + Math.cos(yaw) * cp * dist);
    for (const c of world.colliders) { if (c.r < 0.35) continue; const dx = desired.x - c.x, dz = desired.z - c.z, rr = c.r + 0.55, d2 = dx * dx + dz * dz;
      if (d2 < rr * rr) { const d = Math.sqrt(d2) || 1; desired.x = c.x + dx / d * rr; desired.z = c.z + dz / d * rr; } }
    for (const c of world.canopies) { const d = Math.hypot(desired.x - c.x, desired.z - c.z);
      if (d < c.r + 1) desired.y = Math.min(desired.y, c.y0 - 0.7 + Math.max(0, d - c.r) * 2); }
    desired.y = Math.max(desired.y, world.groundAt(desired.x, desired.z) + 0.6);
    if (snapCam) { camera.position.copy(desired); look.copy(camTarget); snapCam = false; }
    else { camera.position.lerp(desired, 1 - Math.exp(-dt * 6)); look.lerp(camTarget, 1 - Math.exp(-dt * 10)); }
    camera.position.y = Math.max(camera.position.y, world.groundAt(camera.position.x, camera.position.z) + 0.5);
    camera.lookAt(look);
  };
  return api;
}
