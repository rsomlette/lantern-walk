// Weather on top of the time of day: clear, mist or rain, each with its own wind. Every forest's seed picks one
// (layout.weather); the pause menu and ?weather= change it. Applied after the time of day's look (on every `mode`
// event), so any time × any weather works. Rain: GPU-only streaks in a box that follows the camera, slanted by the
// gust where each drop falls; wet ground; a rougher stream; a rain bed in the soundscape (the `weather` event).
import * as THREE from 'three';
import { bus } from './events.js';
import { wind, GUST_GLSL, WIND_DIR } from './wind.js';

export const WEATHERS = ['clear', 'mist', 'rain'];
export const WEATHER_LABEL = { clear: '☀️ Clear', mist: '🌫️ Mist', rain: '🌧️ Rain' };
const LOOK = {   // multipliers / mixes applied over the time of day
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

export function createWeather({ scene, camera, modes, lights, sky, fx, water, terrain, initial = 'clear', touch = false }) {
  const rain = buildRain(touch ? 2500 : 6000); scene.add(rain);
  const ground = terrain.getObjectByName('terrain')?.material, dry = ground ? { rough: ground.roughness, color: ground.color.clone() } : null;
  const nm = water.material.normalScale.clone();
  const domeU = sky.userData.dome.material.uniforms;
  let kind = WEATHERS.includes(initial) ? initial : 'clear', amount = 0, t = 0;

  function apply() {   // after the time of day has set its look
    const L = LOOK[kind], night = modes.mode === 'dark';
    scene.fog.density *= L.fog;
    if (!night) { scene.fog.color.lerp(GREY, L.grey); for (const k of ['zen', 'mid', 'hor']) domeU[k].value.lerp(GREY, L.grey * (k === 'zen' ? 0.6 : 1)); }
    lights.moon.intensity *= L.light; lights.hemi.intensity *= 0.6 + 0.4 * L.light;
    fx.mist.userData.gain = (fx.mist.userData.gain ?? 1) * L.mist;
    wind.uniforms.uWind.value = L.wind;
    if (ground) { ground.roughness = L.rain ? 0.55 : dry.rough; ground.color.copy(dry.color).multiplyScalar(L.rain ? 0.78 : 1); }
    water.material.normalScale.copy(nm).multiplyScalar(L.rain ? 1.9 : 1);
    rain.visible = L.rain > 0;
    bus.emit('weather', { kind, rain: L.rain, wind: L.wind, mist: kind === 'mist' ? 1 : 0 });
  }
  bus.on('mode', () => apply());   // the time of day just reset the look: lay the weather over it again

  return {
    get kind() { return kind; }, get rain() { return rain.visible ? amount : 0; },
    set(k) { if (!WEATHERS.includes(k)) return; kind = k; modes.setMode(modes.time === 'night' ? 'dark' : modes.time); },   // re-applies via the mode event
    update(dt) {
      t += dt;
      // showers come and go: the rain swells and eases over a couple of minutes
      const target = LOOK[kind].rain * (0.55 + 0.45 * Math.sin(t * 0.05) * Math.sin(t * 0.017 + 1));
      amount += (target - amount) * Math.min(1, dt * 0.5);
      rain.material.uniforms.uAmount.value = amount; rain.material.uniforms.uCam.value.copy(camera.position);
    },
  };
}
