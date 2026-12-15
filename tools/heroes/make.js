// Builds the playable characters from the KayKit Adventurers models (CC0):
//   Mage.glb  – the mage, trimmed to the animations the game uses
//   Witch.glb – the rogue (her body, face and hair) wearing the mage's hat and holding his staff, recoloured
// Run with tools/make-heroes.cjs (it serves this page, feeds it the source models and saves the results).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// the animations player.js plays (keep in sync)
export const KEEP = ['Idle', 'Walking_A', 'Running_A', 'Walking_Backwards', 'Running_Strafe_Left', 'Running_Strafe_Right',
  'Jump_Start', 'Jump_Idle', 'Jump_Land', 'PickUp', 'Cheer', 'Spellcast_Shoot'];

const loader = new GLTFLoader();
const load = (url) => loader.loadAsync(url);

// ---- recolouring: the textures are palettes of 8×4 gradient swatches; repaint chosen swatches ----
function recolor(image, swaps) {
  const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
  const g = c.getContext('2d'); g.drawImage(image, 0, 0);
  const sw = c.width / 8, sh = c.height / 4;
  for (const [col, row, top, bottom] of swaps) {   // a vertical gradient like the originals, light at the top
    const x = Math.round(col * sw), y = Math.round(row * sh), grad = g.createLinearGradient(0, y, 0, y + sh);
    grad.addColorStop(0, top); grad.addColorStop(1, bottom); g.fillStyle = grad; g.fillRect(x, y, Math.round(sw), Math.round(sh));
  }
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; return t;
}
const retexture = (root, tex) => root.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.map = tex; } });

export async function build({ witchSwaps = [], hatSwaps = [], hat = { y: 0, z: 0, s: 1 } } = {}) {
  const mage = await load('src/Mage.glb'), rogue = await load('src/Rogue.glb');
  const keep = (anims) => anims.filter((a) => KEEP.includes(a.name));
  for (const n of ['1H_Wand', 'Spellbook', 'Spellbook_open']) mage.scene.getObjectByName(n)?.removeFromParent();   // never shown in the game

  // witch: drop the rogue's weapons, add the hat (on the head bone) and the staff (in the right hand)
  const w = rogue.scene;
  for (const n of ['Knife_Offhand', '1H_Crossbow', '2H_Crossbow', 'Knife', 'Throwable']) w.getObjectByName(n)?.removeFromParent();
  const hatM = mage.scene.getObjectByName('Mage_Hat').clone(), staff = mage.scene.getObjectByName('2H_Staff').clone();
  hatM.position.y += hat.y; hatM.position.z += hat.z; hatM.scale.multiplyScalar(hat.s);
  // recolour her outfit first, then add the hat and staff (which keep the mage's texture; the hat gets its own colours)
  if (witchSwaps.length) retexture(w.getObjectByName('Rig'), recolor(w.getObjectByName('Rogue_Body').material.map.image, witchSwaps));
  if (hatSwaps.length) retexture(hatM, recolor(hatM.material.map.image, hatSwaps));
  w.getObjectByName('head').add(hatM); w.getObjectByName('handslotr').add(staff);   // three strips the dots from node names

  return { mage: { scene: mage.scene, animations: keep(mage.animations) }, witch: { scene: w, animations: keep(rogue.animations) } };
}

export async function exportGlb(model) {
  return new GLTFExporter().parseAsync(model.scene, { binary: true, animations: model.animations, onlyVisible: false });
}

// ---- preview: both characters side by side, in a pose ----
export function preview(models, { clip = 'Idle', t = 0.5, yaw = 0.4 } = {}) {
  const r = new THREE.WebGLRenderer({ antialias: true }); r.setSize(innerWidth, innerHeight); r.outputColorSpace = THREE.SRGBColorSpace; document.body.append(r.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#2a2340');
  scene.add(new THREE.HemisphereLight('#ffffff', '#443355', 2.2)); const d = new THREE.DirectionalLight('#fff4e0', 2.5); d.position.set(2, 4, 5); scene.add(d);
  const cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 50); cam.position.set(0, 1.4, 6.2); cam.lookAt(0, 1.05, 0);
  [models.mage, models.witch].forEach((m, i) => {
    m.scene.position.x = i ? 0.9 : -0.9; m.scene.rotation.y = yaw; scene.add(m.scene);
    const mix = new THREE.AnimationMixer(m.scene), c = m.animations.find((a) => a.name === clip); if (c) { mix.clipAction(c).play(); mix.setTime(t); }
  });
  r.render(scene, cam);
}
window.heroes = { build, exportGlb, preview, KEEP };
window.heroesReady = true;
