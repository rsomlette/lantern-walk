// Weather: spells of clear, mist or rain (each with its own wind) that come and go on their own, 1½–4 minutes each,
// blending over ~35 s. The forest's seed decides the whole sequence (it starts with layout.weather), so it is the same
// for everyone in that forest: a function of seed and time played. ?weather= (or the debug buttons) pins one.
// mix(t) gives the blend that climate.js lays over the time of day; update() drives the rain itself: GPU-only streaks
// in a box that follows the camera, slanted by the gust where each drop falls; wet ground; a rougher stream.
import * as THREE from 'three';
import { bus } from './events.js';
import { wind, GUST_GLSL, WIND_DIR } from './wind.js';
import { rng } from './util.js';
import { seedHash } from './map/generate.js';

export const WEATHERS = ['clear', 'mist', 'rain'];
export const WEATHER_LABEL = { clear: '☀️ Clear', mist: '🌫️ Mist', rain: '🌧️ Rain' };
export const WEATHER_WORDS = { clear: 'the sky is clear', mist: 'mist hangs between the trees', rain: 'a soft rain is falling' };
export const LOOK = {   // multipliers / mixes applied over the time of day
  clear: { fog: 1, grey: 0, light: 1, mist: 1, wind: 1, rain: 0 },
  mist: { fog: 1.9, grey: 0.25, light: 0.7, mist: 2.6, wind: 0.6, rain: 0 },
  rain: { fog: 1.35, grey: 0.45, light: 0.55, mist: 1.3, wind: 1.7, rain: 1 },
};
const GREY = new THREE.Color('#5d6470');

function buildRain(count) {
  const BOX = [34, 22, 34], seed = new Float32Array(count * 2 * 3), end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) { const s = [Math.random(), Math.random(), Math.random()]; seed.set(s, i * 6); seed.set(s, i * 6 + 3); end[i * 2 + 1] = 1; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 6), 3)); geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3)); geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: wind.uniforms.uTime, uWind: wind.uniforms.uWind, uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(...BOX) },
      uAmount: { value: 0 }, uColor: { value: new THREE.Color('#b9c6d8') } },
    vertexShader: `attribute vec3 aSeed; attribute float aEnd; uniform vec3 uCam, uBox; uniform float uAmount, uTime; varying float vA;
      ${GUST_GLSL}
      #include <fog_pars_vertex>
      void main() {
        float fall = 11.0 + aSeed.x * 3.0;
        vec3 p = aSeed * uBox; p.y -= uTime * fall;
        vec3 o = uCam - uBox * 0.5; p = o + mod(p - o, uBox);             // wrap around the camera
        float g = gustAt(p.xz, uTime); vec2 slant = vec2(${WIND_DIR[0].toFixed(3)}, ${WIND_DIR[1].toFixed(3)}) * (0.8 + 4.5 * g);
        vec3 vel = vec3(slant.x, -fall, slant.y);
        p -= vel * 0.045 * aEnd;                                             // the streak's tail
        vA = (aSeed.z < uAmount ? 1.0 : 0.0) * (0.55 - 0.35 * aEnd);
        vec4 mvPosition = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform vec3 uColor; varying float vA;
      #include <fog_pars_fragment>
      void main() { if (vA <= 0.0) discard; gl_FragColor = vec4(uColor, vA * 0.85);
        #include <fog_fragment>
      }`,
  });
  const lines = new THREE.LineSegments(geo, mat); lines.frustumCulled = false; lines.name = 'rain'; lines.visible = false;
  return lines;
}

/** the forest's weather spells: [{ kind, at }] from its seed, starting with `first`; about two hours' worth */
function spells(seed, first) {
  const R = rng((seedHash(seed) ^ 0x3ea7e4) >>> 0), out = [{ kind: first, at: 0 }]; let at = 0, kind = first;
  while (at < 7200) {
    at += 100 + R() * 130;
    const r = R(); kind = kind === 'clear' ? (r < 0.3 ? 'clear' : r < 0.65 ? 'mist' : 'rain') : (r < 0.7 ? 'clear' : r < 0.85 ? 'mist' : 'rain');
    out.push({ kind, at });
  }
  return out;
}
const BLEND = 35;

export function createWeather({ scene, camera, water, terrain, seed, initial = 'clear', touch = false }) {
  const rain = buildRain(touch ? 2500 : 6000); scene.add(rain);
  const ground = terrain.getObjectByName('terrain')?.material, dry = ground ? { rough: ground.roughness, color: ground.color.clone() } : null;
  const nm = water.material.normalScale.clone();
  const plan = spells(seed, WEATHERS.includes(initial) ? initial : 'clear');
  let pinned = null, amount = 0, last = null;
  const at = (t) => { let i = 0; while (i < plan.length - 1 && plan[i + 1].at <= t) i++; return i; };
  const mixOf = (a, b, k) => { const o = {}; for (const key in LOOK.clear) o[key] = LOOK[a][key] + (LOOK[b][key] - LOOK[a][key]) * k; return o; };
  return {
    /** the weather that rules at play time t (the one blending in counts once it is halfway) */
    kindAt(t) { if (pinned) return pinned; const i = at(t), k = i ? (t - plan[i].at) / BLEND : 1; return k < 0.5 ? plan[i - 1].kind : plan[i].kind; },
    /** the blend of weather looks at play time t */
    mix(t) {
      if (pinned) return mixOf(pinned, pinned, 0);
      const i = at(t), k = i ? Math.min(1, (t - plan[i].at) / BLEND) : 1, s = k * k * (3 - 2 * k);
      return mixOf(i ? plan[i - 1].kind : plan[0].kind, plan[i].kind, s);
    },
    pin(kind) { pinned = WEATHERS.includes(kind) ? kind : null; },
    get pinned() { return pinned; }, get rain() { return rain.visible ? amount : 0; },
    /** W: this frame's mix; t: play time (showers swell and ease within a rainy spell) */
    update(dt, t, W) {
      const target = W.rain * (0.55 + 0.45 * Math.sin(t * 0.05) * Math.sin(t * 0.017 + 1));
      amount += (target - amount) * Math.min(1, dt * 0.5);
      rain.visible = amount > 0.01; rain.material.uniforms.uAmount.value = amount; rain.material.uniforms.uCam.value.copy(camera.position);
      wind.uniforms.uWind.value = W.wind;
      if (ground) { ground.roughness = dry.rough + (0.55 - dry.rough) * W.rain; ground.color.copy(dry.color).multiplyScalar(1 - 0.22 * W.rain); }
      water.material.normalScale.copy(nm).multiplyScalar(1 + 0.9 * W.rain);
      const kind = this.kindAt(t); if (kind !== last) { last = kind; bus.emit('weather', { kind }); }
    },
  };
}
