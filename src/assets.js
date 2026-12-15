// Loading the glTF models and turning placements into InstancedMeshes (one per mesh part).
import * as THREE from 'three';
import { wind, GUST_GLSL } from './wind.js';
export { wind };
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
export const models = {};

// Download progress by bytes: every file the loaders finish (models, buffers, textures) adds its size from the
// build-time list in vite.config.js; the big mage file also reports bytes while it streams in.
const SIZES = __ASSET_SIZES__;
const expected = new Set(Object.keys(SIZES).filter((k) => k.startsWith('nature/')));   // + the hero being loaded
const finished = new Set(); let streaming = 0;
const keyOf = (url) => { const m = /models\/(.+?)(\?|$)/.exec(url); return m ? decodeURIComponent(m[1]) : null; };
THREE.DefaultLoadingManager.onProgress = (url) => { const k = keyOf(url); if (k && SIZES[k]) finished.add(k); };
/** 0..1 share of all model/texture bytes downloaded so far */
export function downloadProgress() {
  let b = streaming, total = 0; for (const k of expected) { total += SIZES[k] || 0; if (finished.has(k)) b += SIZES[k] || 0; }
  return total ? Math.min(1, b / total) : 1;
}

// Many models share one texture file (the bark is used by 10 trees). With three's cache on, each image is fetched and
// decoded once; shareTextures() then makes those models use one Texture object, so it is uploaded to the GPU once.
const shared = new Map();   // image -> [Texture]
const TEX_SLOTS = ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap'];
function shareTextures(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) for (const k of TEX_SLOTS) {
      const t = m[k]; if (!t?.image) continue;
      const list = shared.get(t.image) ?? []; shared.set(t.image, list);
      const same = list.find((u) => u.wrapS === t.wrapS && u.wrapT === t.wrapT && u.colorSpace === t.colorSpace && u.flipY === t.flipY && u.channel === t.channel);
      if (same) { if (same !== t) { m[k] = same; t.dispose(); } } else list.push(t);
    }
  });
}

export async function loadModels(names, onProgress) {
  let done = 0; THREE.Cache.enabled = true;
  await Promise.all(names.map(async (n) => {
    const g = await loader.loadAsync(`${import.meta.env.BASE_URL}models/nature/${n}.gltf`);
    shareTextures(g.scene); models[n] = g.scene; onProgress?.(++done / names.length);
  }));
  THREE.Cache.clear(); THREE.Cache.enabled = false;   // don't keep the raw files around after loading
}
// playable characters, built by tools/make-heroes.cjs
export const HEROES = ['Mage', 'Witch'];
export function loadHero(name) {
  const key = `kaykit/${name}.glb`; expected.add(key);
  return loader.loadAsync(`${import.meta.env.BASE_URL}models/${key}`, (e) => { if (!finished.has(key)) streaming = e.loaded; })
    .then((g) => { streaming = 0; return g; });
}

// geometry + material of every mesh part of a model, baked into the model's root space
export function parts(name) {
  const root = models[name]; root.updateMatrixWorld(true); const out = [];
  root.traverse((o) => { if (o.isMesh) { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); out.push({ geometry: g, material: o.material }); } });
  return out;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
export function matrixFrom(x, y, z, rotY, scale, tiltX = 0, tiltZ = 0) {
  _e.set(tiltX, rotY, tiltZ); _q.setFromEuler(_e); _s.setScalar(scale); _p.set(x, y, z);
  return _m.compose(_p, _q, _s).clone();
}

// placements: [{ name, matrix }]; returns a Group of InstancedMeshes
export function instanced(placements, { castShadow = false, receiveShadow = true, materialFor = null } = {}) {
  const group = new THREE.Group(); const byName = new Map();
  for (const p of placements) { if (!byName.has(p.name)) byName.set(p.name, []); byName.get(p.name).push(p.matrix); }
  for (const [name, mats] of byName) {
    for (const part of parts(name)) {
      const mesh = new THREE.InstancedMesh(part.geometry, materialFor ? materialFor(part.material, name) : part.material, mats.length);
      mats.forEach((m, i) => mesh.setMatrixAt(i, m)); mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = castShadow; mesh.receiveShadow = receiveShadow; mesh.name = name; mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }
  return group;
}

// gentle wind sway for foliage (vertex shader, amplitude grows with height above the base)
// Plants sway in the wind: a gentle idle sway everywhere, plus the shared gusts (wind.js), which lean them downwind and
// lighten them a little (the pale undersides catching the light). `minY`: height below which nothing moves.
// `push`: how far (m per m of height) the plant bends away when the mage walks through it.
export function addSway(material, amount = 0.06, minY = 0.5, sheen = 0.2, push = 0) {
  if (material.userData.sway) return material;
  const m = material.clone(); m.userData.sway = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = wind.uniforms.uTime; sh.uniforms.uPlayer = wind.uniforms.uPlayer; sh.uniforms.uTrail = wind.uniforms.uTrail;
    sh.vertexShader = 'uniform float uTime;\nuniform vec3 uPlayer, uTrail;\nvarying float vGust;\n' + GUST_GLSL + '\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 wp = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; mat3 toLocal = inverse(mat3(instanceMatrix));
      #else
        vec3 wp = vec3(0.0); mat3 toLocal = mat3(1.0);
      #endif
      float hgt = max(0.0, position.y - ${minY.toFixed(2)});
      float ph = wp.x * 0.31 + wp.z * 0.23, gst = gustAt(wp.xz, uTime), sway = 0.45 + 1.3 * gst;
      transformed.x += sin(uTime * 1.3 + ph) * ${amount.toFixed(3)} * hgt * sway;
      transformed.z += cos(uTime * 1.1 + ph * 1.3) * ${(amount * 0.7).toFixed(3)} * hgt * sway;
      transformed += toLocal * vec3(WIND_DIR.x, 0.0, WIND_DIR.y) * gst * ${(amount * 2.2).toFixed(3)} * hgt;
      vGust = gst * min(1.0, hgt * 2.0);
      ${push > 0 ? `#ifdef USE_INSTANCING
        // each clump leans away from her as a whole (from its root, curving more towards the tips), and stays bent
        // along the path she just took (uTrail lags behind her), springing back as the trail catches up
        vec2 ab = uPlayer.xz - uTrail.xz, ap = wp.xz - uTrail.xz;
        vec2 cp = uTrail.xz + ab * clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0), dp = wp.xz - cp;
        float dd = length(dp); vec2 dir = dd > 0.02 ? dp / dd : vec2(0.0, 1.0);
        float lean = ${push.toFixed(2)} * smoothstep(1.0, 0.25, dd) * step(abs(wp.y - uPlayer.y), 1.6) * hgt * hgt;
        transformed += toLocal * vec3(dir.x * lean, -lean * lean / max(2.0 * hgt, 0.05), dir.y * lean);
      #endif` : ''}`);
    sh.fragmentShader = 'varying float vGust;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb *= 1.0 + ${sheen.toFixed(2)} * vGust;`);
  };
  m.customProgramCacheKey = () => `sway:${amount}:${minY}:${sheen}:${push}`;   // the settings are baked into the shader text
  return m;
}
