// The forest's meshes: turns the placement (map/place.js: where everything goes) into instanced trees, undergrowth, rocks,
// logs, stepping stones and glowing mushrooms. Gameplay lookups (colliders, groundAt, …) come from the placement.
import * as THREE from 'three';
import { instanced, addSway, parts } from './assets.js';
import { placeWorld, ROCK_SIZE } from './map/place.js';

export const CLEARING = new THREE.Vector2();   // set from the map in buildWorld
export const GLOW_CYAN = new THREE.Color('#7ff3ff'), GLOW_MAGENTA = new THREE.Color('#ff7ae6');
export const glowUniforms = { uTime: { value: 0 }, uBoostRing: { value: 1 }, uDim: { value: 1 }, uPlayer: { value: new THREE.Vector3(0, -99, 0) } };

// emissive mushroom material: per-instance breathing (±25 %, 3–6 s, own phase), optional flare boost
function glowMaterial(base, color, intensity, ring) {
  const m = base.clone(); m.emissive = color.clone(); m.emissiveMap = base.map; m.emissiveIntensity = intensity;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = glowUniforms.uTime; sh.uniforms.uBoost = ring ? glowUniforms.uBoostRing : { value: 1 }; sh.uniforms.uDim = glowUniforms.uDim;
    sh.uniforms.uPlayer = glowUniforms.uPlayer;
    sh.vertexShader = 'attribute vec2 aBreath;\nuniform float uTime;\nuniform vec3 uPlayer;\nvarying float vBreath;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vBreath = 1.0 + 0.25 * sin(uTime * 6.2831 / aBreath.y + aBreath.x);
        #ifdef USE_INSTANCING   // squash and spread when the mage walks through, brighter while squashed
          vec3 io = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float sq = smoothstep(1.5, 0.35, distance(io.xz, uPlayer.xz)) * step(abs(io.y - uPlayer.y), 2.0);
          transformed.y *= 1.0 - 0.3 * sq; transformed.xz *= 1.0 + 0.16 * sq; vBreath += 0.6 * sq;
        #endif`);
    sh.fragmentShader = 'uniform float uBoost, uDim;\nvarying float vBreath;\n' +
      sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vBreath * uBoost * uDim;');
  };
  m.customProgramCacheKey = () => 'glow' + (ring ? 1 : 0);
  return m;
}

/** pl: the placement (map/place.js); made here if not given */
export function buildWorld(pl = placeWorld({ dense: matchMedia('(pointer: coarse)').matches ? 1800 : 5200 })) {
  const L = pl.lists;
  CLEARING.copy(pl.clearing);
  for (const g of pl.glowGroups) g.color = g.cyan ? GLOW_CYAN : GLOW_MAGENTA;
  if (import.meta.env.DEV) for (const n in ROCK_SIZE) {   // the baked rock sizes must match the models
    const box = new THREE.Box3(); for (const p of parts(n)) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
    if (Math.abs(box.max.y - ROCK_SIZE[n].height) > 1e-3) console.warn('ROCK_SIZE out of date for', n);
  }
  const group = new THREE.Group(); group.name = 'forest';
  group.add(instanced(L.stones, { castShadow: true }));
  group.add(instanced(L.trees, { castShadow: true, materialFor: (m) => (/Leaves|Leaf/.test(m.name) ? addSway(m, 0.018, 3) : m) }));
  group.add(instanced(L.bushes, { castShadow: true, materialFor: (m) => addSway(m, 0.05, 0.4, 0.2, 0.12) }));
  group.add(instanced(L.plants, { materialFor: (m) => addSway(m, 0.06, 0.2, 0.2, 0.35) }));
  group.add(instanced(L.flowers, { materialFor: (m) => addSway(m, 0.08, 0.2, 0.2, 0.4) }));
  group.add(instanced(L.pebbles));
  group.add(instanced(L.flags));
  group.add(instanced(L.rocks, { castShadow: true }));

  // ---- fallen logs (code-built, bark texture) with shelf fungus ----
  const bark = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}models/nature/Bark_NormalTree.webp`); bark.colorSpace = THREE.SRGBColorSpace; bark.wrapS = bark.wrapT = THREE.RepeatWrapping; bark.repeat.set(2, 2);
  const logMats = [new THREE.MeshStandardMaterial({ map: bark, color: '#9a8a7a', roughness: 0.95 }), new THREE.MeshStandardMaterial({ color: '#b8935f', roughness: 0.9 }), new THREE.MeshStandardMaterial({ color: '#b8935f', roughness: 0.9 })];
  for (const l of pl.logs) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(l.rad, l.rad * 1.08, l.len, 14, 1), logMats);
    log.rotation.set(0, l.rot, Math.PI / 2, 'YXZ'); log.position.set(l.x, l.cy, l.z); log.castShadow = log.receiveShadow = true; group.add(log);
  }
  group.add(instanced(L.fungus, { castShadow: true }));

  // ---- mushrooms: plain scatter + glowing groups (+ the clearing ring) ----
  group.add(instanced(L.mushrooms, { castShadow: true }));
  const base = parts('Mushroom_Common')[0].material;
  for (const [k, col, ring] of [['cyan', GLOW_CYAN, false], ['magenta', GLOW_MAGENTA, false], ['ringC', GLOW_CYAN, true], ['ringM', GLOW_MAGENTA, true]]) {
    const g = instanced(L.glow[k], { castShadow: false, materialFor: () => glowMaterial(base, col, 3.0, ring) });
    g.traverse((o) => { if (o.isInstancedMesh) o.geometry.setAttribute('aBreath', new THREE.InstancedBufferAttribute(new Float32Array(L.breath[k].flat()), 2)); });
    group.add(g);
  }
  const glowCount = L.glow.cyan.length + L.glow.magenta.length + L.glow.ringC.length + L.glow.ringM.length;
  group.add(instanced(L.grass, { materialFor: (m) => addSway(m, 0.09, 0.1, 0.2, 0.75) }));

  return { ...pl, group, glowCount, treeCount: L.trees.length };
}
