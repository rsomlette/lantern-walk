// Dusk Forest — entry: renderer, loading, world assembly, main loop, debug hook (window.__game).
import * as THREE from 'three';
import { loadModels, loadHero, downloadProgress, wind } from './assets.js';
import { initialHero, setupHeroes } from './heroes.js';
import { buildTerrain, buildWater, pathCurve, initTerrain } from './terrain.js';
import { classic } from './map/classic.js';
import { generateMap, randomSeed } from './map/generate.js';
import { placeWorld } from './map/place.js';
import { setupForestUI } from './forest.js';
import { createScore } from './score.js';
import { createWeather, WEATHERS } from './weather.js';
import { createClimate } from './climate.js';
import { setupTogether, seedFromFriend, explain } from './net/together.js';
import { buildWorld, glowUniforms } from './world.js';
import { FOG, buildSky, skyEnvMap, buildLights, buildLanterns, buildPointLights, buildPools, lightTime } from './lighting.js';
import { buildFireflies, buildMist, buildSparks, buildDust } from './fx.js';
import { buildOrbs } from './orbs.js';
import { createPlayer } from './player.js';
import { buildPost } from './post.js';
import { createUI } from './ui.js';
import { createModes } from './darkmode.js';
import { bus } from './events.js';
import { createAudio } from './audio/engine.js';
import * as ambience from './audio/ambience.js';
import * as music from './audio/music.js';
import * as sfx from './audio/sfx.js';
import { nearestStream, streamAt, streamLength } from './terrain.js';
import { isTouch, setupTouch } from './touch.js';
import { setupDesktop } from './desktop.js';
import { setupGamepad } from './gamepad.js';
import { createInteractions } from './interactions.js';
import { createCritters } from './critters/index.js';
import { gustAt } from './wind.js';
import { buildWindMotes } from './windmotes.js';

const MODELS = [
  ...[1, 2, 3, 4, 5].flatMap((i) => [`CommonTree_${i}`, `Pine_${i}`, `TwistedTree_${i}`, `DeadTree_${i}`]),
  'Bush_Common', 'Bush_Common_Flowers', 'Fern_1', 'Plant_1', 'Plant_1_Big', 'Plant_7', 'Plant_7_Big', 'Clover_1', 'Clover_2',
  'Grass_Common_Short', 'Grass_Common_Tall', 'Grass_Wispy_Short', 'Grass_Wispy_Tall', 'Flower_3_Group', 'Flower_3_Single', 'Flower_4_Group', 'Flower_4_Single',
  'Mushroom_Common', 'Mushroom_Laetiporus', 'Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3',
  'RockPath_Round_Small_1', 'RockPath_Round_Small_2', 'RockPath_Round_Small_3', 'RockPath_Round_Thin', 'RockPath_Round_Wide', 'RockPath_Square_Small_1', 'RockPath_Square_Small_2',
  'Pebble_Round_1', 'Pebble_Round_2', 'Pebble_Round_3', 'Pebble_Square_1', 'Pebble_Square_3', 'Pebble_Square_5',
];

const ui = createUI();
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch() ? 1 : 1.5));   // phones: render at CSS resolution renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

// ---- the GPU context: give it back before leaving (Safari on phones/tablets can run out when a reload starts before
// the old page's GPU memory is freed, and then kills the new page's context), and say so plainly if it is ever lost ----
let leaving = false;
export function releaseGPU() { if (leaving) return; leaving = true; try { renderer.dispose(); renderer.forceContextLoss(); } catch (e) { /* already gone */ } }
addEventListener('pagehide', releaseGPU);
window.__releaseGPU = releaseGPU;
function gpuTrouble(text) {
  const box = document.getElementById('gpu-lost') || Object.assign(document.createElement('div'), { id: 'gpu-lost' });
  box.innerHTML = `<div>${text}</div><button>Reload</button>`; box.querySelector('button').onclick = () => location.reload();
  document.body.append(box);
}
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); if (leaving) return;
  gpuTrouble('The browser reset the graphics (it can happen when a phone or tablet runs low on memory).');
});
renderer.domElement.addEventListener('webglcontextrestored', () => { if (!leaving) location.reload(); });

const scene = new THREE.Scene(); scene.fog = FOG;
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 900);

async function start() {
  // loading bar: downloads fill 0–85 %, then each build step gets its share and lets the screen redraw before it runs
  // one frame, or 200 ms if the browser gives none (a window that is hidden or behind another gets no frames at all:
  // loading must not wait for it to come to the front)
  const frame = () => new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 0)); setTimeout(r, 200); });
  let downloading = true; const watch = () => { if (!downloading) return; ui.progress(0.85 * downloadProgress()); requestAnimationFrame(watch); }; watch();
  const hero = initialHero();
  // an invite link (?room=… without a seed): find the friend while the models download, and walk their forest
  const q00 = new URLSearchParams(location.search), friendSeed = q00.get('room') && !q00.get('seed') ? seedFromFriend(q00.get('room'), {
    onSlow: (alone) => document.getElementById('load-choice') || ui.loadingChoice('still looking for your friend (their game needs to be open) · keep waiting, or', 'walk alone', () => alone(randomSeed())),
    onError: (e) => ui.loadingChoice(explain(e) + ' ·', 'walk alone', () => location.assign(location.pathname)),
  }) : null;
  const [, mageGltf] = await Promise.all([loadModels(MODELS), loadHero(hero)]);
  if (friendSeed) {
    downloading = false; ui.progress(0.85, 'finding your friend…');
    const s = await friendSeed; q00.set('seed', s); history.replaceState(null, '', `${location.pathname}?${q00}`); ui.loadingChoice(null);
  }
  downloading = false; ui.progress(0.86, 'growing the forest'); await frame();
  // the forest: ?seed=… (any text) or a fresh random one each visit; ?seed=classic is the hand-made wood
  const q0 = new URLSearchParams(location.search), dense = matchMedia('(pointer: coarse)').matches ? 1800 : 5200;
  let seed = q0.get('seed'), map;
  if (!seed) { seed = randomSeed(); q0.set('seed', seed); history.replaceState(null, '', `${location.pathname}?${q0}`); }
  if (/^(classic|old)$/i.test(seed)) { initTerrain(classic); map = { layout: classic, placement: placeWorld({ dense }) }; }
  else { map = generateMap(seed, { dense }); if (map.failed) { console.warn(`seed ${seed}: no playable draft, using the old wood`, map.report.errors); initTerrain(classic); map = { layout: classic, placement: placeWorld({ dense }) }; } }
  const layout = map.layout;
  const world = buildWorld(map.placement);
  ui.progress(0.91, 'lighting the lanterns'); await frame();
  scene.add(buildTerrain(world.darkSpots), world.group);
  const sky = buildSky([layout.clearing[0] - layout.start[0], layout.clearing[1] - layout.start[1]]); scene.add(sky);
  scene.add(buildWater(skyEnvMap(renderer)));
  const water = scene.getObjectByName('stream');
  const lights = buildLights(scene);
  if (isTouch()) { lights.moon.shadow.mapSize.set(1024, 1024); lights.moon.shadow.radius = 2; }
  const lanterns = buildLanterns(world.lanternSpots); scene.add(lanterns);
  const points = buildPointLights(scene, lanterns, world.glowGroups);

  const poolDefs = [
    ...world.glowGroups.map((g) => ({ x: g.x, z: g.z, r: g.ring ? 2.2 : 2.8, color: g.color, phase: g.phase, period: g.period, strength: 0.32 })),
    ...world.lanternSpots.map((v) => ({ x: v.x, z: v.y, r: 2.8, color: new THREE.Color('#ffb35a'), phase: 0, period: 5, strength: 0.4 })),
  ];
  const orbOffset = poolDefs.length;
  world.orbSpots.forEach((v) => poolDefs.push({ x: v.x, z: v.y, r: 1.7, color: new THREE.Color('#8cc0ff'), phase: 0, period: 2, strength: 0.42 }));
  const sunOffset = poolDefs.length;   // 3 pools reserved for thrown suns (dark mode)
  for (let i = 0; i < 3; i++) poolDefs.push({ x: 0, z: -200, r: 6.5, color: new THREE.Color('#ffe2a8'), phase: 0, period: 1000, strength: 0 });
  const G = world.glowGroups.length, L = world.lanternSpots.length;
  const poolInfo = { glow: [...Array(G).keys()], lantern: [...Array(L).keys()].map((i) => G + i), base: poolDefs.map((d) => d.strength), sunOffset };
  const pools = buildPools(poolDefs); scene.add(pools);

  const fx = { fireflies: buildFireflies(150), mist: buildMist(25), sparks: buildSparks(300), dust: buildDust(24) };
  scene.add(fx.fireflies, fx.mist, fx.sparks, fx.dust);
  const windMotes = buildWindMotes(isTouch() ? { motes: 450, leaves: 40 } : {}); scene.add(windMotes);

  const player = createPlayer(mageGltf, world, camera, renderer.domElement, fx);
  scene.add(player.root);
  const p0 = pathCurve.getPointAt(0.03), heading = Math.atan2(p0.x - layout.start[0], p0.z - layout.start[1]);   // face down the path
  player.reset(...layout.start, heading);
  const orbs = buildOrbs(world.orbSpots, world, pools, orbOffset); scene.add(orbs.group);
  const post = buildPost(renderer, scene, camera, { dof: !isTouch() }), { composer } = post;
  const refreshEnv = () => { const old = water.material.envMap; water.material.envMap = skyEnvMap(renderer, sky); if (old !== water.material.envMap) old?.dispose?.(); };   // reflections follow the sky
  const modes = createModes({ refreshEnv, scene, camera, dom: renderer.domElement, player, world, lights, points, lanterns, pools, poolInfo, sky, water, fx, glowUniforms, post, ui });
  // the day turns and the weather changes on their own (climate.js); ?mode= / ?time= and ?weather= pin them (tests, ?debug)
  const seedName = layout === classic ? 'classic' : seed, params = new URLSearchParams(location.search);
  const weather = createWeather({ scene, camera, water, terrain: scene.getObjectByName('terrain').parent, seed: seedName, initial: layout.weather, touch: isTouch() });
  const climate = createClimate({ seed: seedName, modes, weather, ui, refreshEnv });
  modes.setMode = (m) => climate.pin(m);   // a chosen time pins the clock
  Object.defineProperty(modes, 'pinned', { get: () => climate.pinned });
  const pinTime = params.get('mode') || params.get('time'), pinW = params.get('weather');
  if (WEATHERS.includes(pinW)) climate.pinWeather(pinW);
  if (['dawn', 'day', 'dusk', 'dark', 'night'].includes(pinTime)) climate.pin(pinTime); else climate.reset();

  let desktop = { paused: false, start() {} };
  // ---- sound: one AudioContext, unlocked by the first click/key; M mutes ----
  const audio = createAudio({ ctx: new (window.AudioContext || window.webkitAudioContext)(), bus });
  for (const mod of [ambience, music, sfx]) { try { mod.install(audio); } catch (e) { console.warn('audio module failed to install', e); } }
  bus.emit('world', { clearing: { x: layout.clearing[0], z: layout.clearing[1] }, start: { x: layout.start[0], z: layout.start[1] } });   // where things are, for the sound
  const unlock = () => { if (!desktop.paused) audio.unlock(); }; addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);   // not while paused: the pause menu keeps it quiet
  addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat) { audio.setMuted(!audio.muted); ui.toast(audio.muted ? 'sound off' : 'sound on'); } });
  const interactions = createInteractions({ world, player, fx });
  const critters = createCritters({ scene, world, player, camera, modes, fx, points, touch: isTouch() });
  let peek = null;
  const fwd = new THREE.Vector3(), tick = { player: {}, cam: {}, stream: {} };

  let flareT = -1, score = null, together = null;
  orbs.onCollect = (n, o, friend = false) => {
    ui.setCount(n); bus.emit('orb', { n, total: orbs.orbs.length, x: o.position.x, y: o.position.y, z: o.position.z, friend });
    if (n === orbs.orbs.length) bus.emit('finale', { x: player.root.position.x, y: player.root.position.y, z: player.root.position.z });
    if (n === orbs.orbs.length) { player.cheer(); flareT = 0; ui.finale();
      world.glowGroups.filter((g) => g.ring).forEach((g, i) => setTimeout(() => fx.sparks.userData.burst(new THREE.Vector3(g.x, player.root.position.y + 1.2, g.z), 24, g.color), i * 90)); }
  };

  const resize = () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
    const h = innerHeight * renderer.getPixelRatio(); fx.fireflies.userData.resize(h, camera.fov); windMotes.userData.resize(h, camera.fov); critters?.resize(h, camera.fov); fx.sparks.material.uniforms.uPx.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  };
  addEventListener('resize', resize); resize();

  const clock = new THREE.Clock(); let t = 0;
  renderer.setAnimationLoop(() => {
    if (desktop.paused) { clock.getDelta(); return; }   // paused: nothing moves; the canvas keeps the last frame
    const dt = Math.min(clock.getDelta(), 0.05); t += dt;
    wind.uniforms.uTime.value = t; glowUniforms.uTime.value = t; lightTime.value = t;
    player.update(dt); modes.update(t, dt); climate.update(dt); interactions.update(t, dt); critters.update(t, dt);
    if (post.dof) post.dof.target.set(player.root.position.x, player.root.position.y + 1.0, player.root.position.z);
    camera.getWorldDirection(fwd); audio.setListener(camera.position.x, camera.position.y, camera.position.z, fwd.x, fwd.y, fwd.z);
    { const pp = player.root.position, ns = nearestStream(pp.x, pp.z);
      Object.assign(tick.player, { x: pp.x, y: pp.y, z: pp.z, speed: player.speed, grounded: player.grounded }); Object.assign(tick.cam, { x: camera.position.x, y: camera.position.y, z: camera.position.z });
      Object.assign(tick.stream, { x: ns.x, z: ns.z, dist: ns.dist, tx: ns.tx, tz: ns.tz }); tick.gust = gustAt(pp.x, pp.z, t); tick.rain = weather.rain; tick.t = t; tick.dt = dt; tick.mode = modes.mode; tick.collected = orbs.collected; bus.emit('tick', tick); }
    orbs.update(t, dt, player, fx.sparks);
    lights.update(player.root.position, camera);
    score?.update(dt); together?.update(dt);
    if (flareT >= 0) { flareT += dt; const k = flareT < 0.4 ? flareT / 0.4 : flareT < 3 ? 1 : Math.max(0, 1 - (flareT - 3) / 1.2); glowUniforms.uBoostRing.value = 1 + k; points.flare = 1 + k; if (flareT > 4.2) flareT = -1; }
    points.update(t); lanterns.userData.update(t); water.userData.update(t);
    fx.mist.userData.update(t, camera); fx.sparks.userData.update(dt); fx.dust.userData.update(dt); windMotes.userData.update(t, dt, player.root.position);
    sky.position.copy(camera.position);
    if (peek) { camera.position.copy(peek.from); camera.lookAt(peek.to); }   // test-only camera (screenshots)
    composer.render(dt);
  });

  window.__game = { tickGust: () => tick.gust ?? null, critters: () => critters.debug(), spawnFox: (x, z, h) => critters.spawnFox(x, z, h), setView: (y, p) => player.setView(y, p), peek: (f, t) => { peek = f ? { from: new THREE.Vector3(...f), to: new THREE.Vector3(...t) } : null; },
    renderer, scene, camera, composer, player: player.root, get mixer() { return player.mixer; }, hero: () => heroes.current, chooseHero: (n) => heroes.choose(n), orbs: orbs.orbs,
    collected: () => orbs.collected, teleport: (x, z) => player.teleport(x, z), world, stepFrom: player.stepFrom,
    layout, mapReport: map.report || null, stars: () => score.stars, weather, climate,
    streamLine: () => { const out = []; for (let s = 0; s <= streamLength(); s += 2) { const p = streamAt(s); out.push([+p.x.toFixed(2), +p.z.toFixed(2)]); } return out; },   // for the grader
    pathPoints: pathCurve.getSpacedPoints(40).map((v) => [v.x, v.z]),
    info: { trees: world.treeCount, glowingMushrooms: world.glowCount }, ready: true,
    audio, get mode() { return modes.mode; }, get time() { return modes.time; }, setMode: (m) => modes.setMode(m), sun: () => modes.state(), throwLight: (x, z) => modes.throwAt(x, z),
  };
  setupTouch({ player, modes });
  desktop = setupDesktop({ dom: renderer.domElement, player, modes, audio, ui });
  // restart: everything back to the start of the walk, same mode and character, no reload
  desktop.onRestart = (fromFriend = false) => {
    orbs.reset(); ui.reset(orbs.orbs.length); modes.restart(); player.reset(...layout.start, heading);
    if (!together?.active) climate.reset();   // walking together, the sky stays shared
    if (!fromFriend) together?.restarted();
    flareT = -1; score.reset(); glowUniforms.uBoostRing.value = 1; points.flare = 1;
    bus.emit('restart', {});
  };
  setupGamepad({ player, modes, desktop, ui, unlock, audio });
  const heroes = setupHeroes({ player, ui, hero, gltf: mageGltf });
  score = createScore({ layout, player, orbs, modes, ui, desktop }); ui.setLamps(0, world.lanternSpots.length);
  together = setupTogether({ seed: seedName, scene, renderer, camera, world, player, heroes, orbs, modes, climate, ui, fx, desktop });
  window.__game.together = () => together.debug();
  setupForestUI({ layout, seed: seedName, hero: () => heroes.current, climate, debug: params.has('debug'), onGo: (s) => together.newForest(s) });
  ui.progress(0.96, 'waking the fireflies'); await frame();
  const slowGPU = !renderer.extensions.has('KHR_parallel_shader_compile');   // e.g. Brave: shaders compile one by one
  if (slowGPU) ui.progress(0.97, 'lighting the night (this browser takes a little longer)');
  // compile shaders now, not as a freeze on the first frame, for both the day lights and the night ones (the night
  // switches the moon off and the staff's spotlight on: other lights, other shader variants)
  const was = [modes.mode, modes.time]; modes.setGameplay(was[0] === 'dark' ? 'dusk' : 'dark', was[0] === 'dark' ? 'dusk' : 'night');
  await renderer.compileAsync(scene, camera).catch(() => {});
  modes.setGameplay(...was);
  await renderer.compileAsync(scene, camera).catch(() => {});
  await frame(); await frame();                                  // the first real frames (post-processing compiles here)
  ui.ready(); sessionStorage.removeItem('lw-retried');
  // ?mode=dawn|day|dusk|dark (or night) skips the title menu and pins the time of day (used by the automated tests)
  const q = new URLSearchParams(location.search).get('mode') || new URLSearchParams(location.search).get('time');
  if (['dawn', 'day', 'dusk', 'dark', 'night'].includes(q)) { desktop.start(); score.reset(); climate.begin(); }
  else { player.locked = true; ui.waitForStart().then(() => { player.locked = false; desktop.start(); score.reset(); if (!together?.active) climate.reset(); climate.begin(); }); }   // together: keep the shared sky
}
start().catch((e) => {
  console.error(e);
  const lost = renderer.getContext()?.isContextLost?.() || /WebGLShader|WebGLProgram|context/i.test(e.message);
  if (lost && !sessionStorage.getItem('lw-retried')) { sessionStorage.setItem('lw-retried', '1'); releaseGPU(); setTimeout(() => location.reload(), 800); return; }   // one quiet retry
  document.getElementById('loading').textContent = lost ? '' : 'failed to load: ' + e.message;
  if (lost) gpuTrouble('The browser could not start the 3D graphics. Closing other tabs usually helps.');
});
