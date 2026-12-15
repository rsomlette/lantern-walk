// Loading the glTF models and turning placements into InstancedMeshes (one per mesh part).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
export const models = {};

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
export const loadMage = () => loader.loadAsync(`${import.meta.env.BASE_URL}models/kaykit/Mage.glb`);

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
export const wind = { uniforms: { uTime: { value: 0 } } };
export function addSway(material, amount = 0.06, minY = 0.5) {
  if (material.userData.sway) return material;
  const m = material.clone(); m.userData.sway = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = wind.uniforms.uTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 wp = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #else
        vec3 wp = vec3(0.0);
      #endif
      float hgt = max(0.0, position.y - ${minY.toFixed(2)});
      float ph = wp.x * 0.31 + wp.z * 0.23;
      transformed.x += sin(uTime * 1.3 + ph) * ${amount.toFixed(3)} * hgt;
      transformed.z += cos(uTime * 1.1 + ph * 1.3) * ${(amount * 0.7).toFixed(3)} * hgt;`);
  };
  m.customProgramCacheKey = () => 'sway' + amount + minY;
  return m;
}
