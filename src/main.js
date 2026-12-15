// Dusk Forest — entry: renderer, loading, world assembly, main loop, debug hook (window.__game).
import * as THREE from 'three';
import { loadModels, loadHero, downloadProgress, wind } from './assets.js';
import { initialHero, setupHeroes } from './heroes.js';
import { buildTerrain, buildWater, pathCurve, initTerrain } from './terrain.js';
import { classic } from './map/classic.js';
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

const scene = new THREE.Scene(); scene.fog = FOG;
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 900);

async function start() {
  // loading bar: downloads fill 0–85 %, then each build step gets its share and lets the screen redraw before it runs
  const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  let downloading = true; const watch = () => { if (!downloading) return; ui.progress(0.85 * downloadProgress()); requestAnimationFrame(watch); }; watch();
  const hero = initialHero();
  const [, mageGltf] = await Promise.all([loadModels(MODELS), loadHero(hero)]);
  downloading = false; ui.progress(0.86, 'growing the forest'); await frame();
  const layout = classic; initTerrain(layout);
  const world = buildWorld();
  ui.progress(0.91, 'lighting the lanterns'); await frame();
  scene.add(buildTerrain(world.darkSpots), world.group);
  const sky = buildSky(); scene.add(sky);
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
  scene.add(player.root); player.teleport(...layout.start);
  const orbs = buildOrbs(world.orbSpots, world, pools, orbOffset); scene.add(orbs.group);
  const post = buildPost(renderer, scene, camera, { dof: !isTouch() }), { composer } = post;
  const modes = createModes({ scene, camera, dom: renderer.domElement, player, world, lights, points, lanterns, pools, poolInfo, sky, water, fx, glowUniforms, post, ui });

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

  let flareT = -1, runT = 0, endT = -1;   // runT: time played this run (not while paused); endT: time since the finale
  orbs.onCollect = (n, o) => {
    ui.setCount(n); bus.emit('orb', { n, total: orbs.orbs.length, x: o.position.x, y: o.position.y, z: o.position.z });
    if (n === orbs.orbs.length) bus.emit('finale', { x: player.root.position.x, y: player.root.position.y, z: player.root.position.z });
    if (n === orbs.orbs.length) { player.cheer(); flareT = 0; endT = 0; ui.finale();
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
    player.update(dt); modes.update(t, dt); interactions.update(t, dt); critters.update(t, dt);
    if (post.dof) post.dof.target.set(player.root.position.x, player.root.position.y + 1.0, player.root.position.z);
    camera.getWorldDirection(fwd); audio.setListener(camera.position.x, camera.position.y, camera.position.z, fwd.x, fwd.y, fwd.z);
    { const pp = player.root.position, ns = nearestStream(pp.x, pp.z);
      Object.assign(tick.player, { x: pp.x, y: pp.y, z: pp.z, speed: player.speed, grounded: player.grounded }); Object.assign(tick.cam, { x: camera.position.x, y: camera.position.y, z: camera.position.z });
      Object.assign(tick.stream, { x: ns.x, z: ns.z, dist: ns.dist, tx: ns.tx, tz: ns.tz }); tick.gust = gustAt(pp.x, pp.z, t); tick.t = t; tick.dt = dt; tick.mode = modes.mode; tick.collected = orbs.collected; bus.emit('tick', tick); }
    orbs.update(t, dt, player, fx.sparks);
    lights.update(player.root.position, camera);
    runT += dt;
    if (endT >= 0 && (endT += dt) > 5) {   // a few seconds after the finale: the end card
      endT = -1; ui.hideFinale(); const s = Math.round(runT);
      desktop.end(`all ${orbs.orbs.length} orbs in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    }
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
    layout,
    pathPoints: pathCurve.getSpacedPoints(40).map((v) => [v.x, v.z]),
    info: { trees: world.treeCount, glowingMushrooms: world.glowCount }, ready: true,
    audio, get mode() { return modes.mode; }, setMode: (m) => modes.setMode(m), sun: () => modes.state(), throwLight: (x, z) => modes.throwAt(x, z),
  };
  setupTouch({ player, modes });
  desktop = setupDesktop({ dom: renderer.domElement, player, modes, audio, ui });
  // restart: everything back to the start of the walk, same mode and character, no reload
  desktop.onRestart = () => {
    orbs.reset(); ui.reset(orbs.orbs.length); modes.restart(); player.reset(...layout.start);
    flareT = -1; endT = -1; runT = 0; glowUniforms.uBoostRing.value = 1; points.flare = 1;
    bus.emit('restart', {});
  };
  setupGamepad({ player, modes, desktop, ui, unlock, audio });
  const heroes = setupHeroes({ player, ui, hero, gltf: mageGltf });
  ui.progress(0.96, 'waking the fireflies'); await frame();
  await renderer.compileAsync(scene, camera).catch(() => {});   // compile shaders now, not as a freeze on the first frame
  await frame(); await frame();                                  // the first real frames (post-processing compiles here)
  ui.ready();
  // ?mode=dusk|dark skips the title menu (used by the automated tests)
  const q = new URLSearchParams(location.search).get('mode');
  if (q === 'dusk' || q === 'dark') { modes.setMode(q); desktop.start(); runT = 0; }
  else { player.locked = true; ui.chooseMode().then((m) => { modes.setMode(m); player.locked = false; desktop.start(); runT = 0; }); }
}
start().catch((e) => { console.error(e); document.getElementById('loading').textContent = 'failed to load: ' + e.message; });
