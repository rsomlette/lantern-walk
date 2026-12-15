// Visible wind: dust motes and a few tumbling leaves carried around the mage. They idle in calm air and race
// downwind, brighter, when a gust (wind.js) passes over them, so you can watch each gust roll through.
import * as THREE from 'three';
import { gustAt, WIND_DIR } from './wind.js';
import { heightAt } from './terrain.js';
import { FOG } from './lighting.js';
import { rng } from './util.js';

const BOX = 20;   // particles live in a 40 m square around the mage and wrap around its edges

function makeLayer({ count, seed, leaf }) {
  const R = rng(seed), pos = new Float32Array(count * 3), info = new Float32Array(count * 4), glow = new Float32Array(count);
  const hgt = new Float32Array(count), base = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = (R() * 2 - 1) * BOX, z = (R() * 2 - 1) * BOX;
    hgt[i] = leaf ? 0.3 + R() * 3.5 : 0.15 + R() * 2.6; base[i] = heightAt(x, z);
    pos.set([x, base[i] + hgt[i], z], i * 3);
    info.set([R() * 6.28, 0.6 + R() * 0.8, R(), R() * 6.28], i * 4);   // phase, speed factor, tint, spin
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, blending: leaf ? THREE.NormalBlending : THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG.density }, uPx: { value: 400 }, uDim: { value: 1 } },
    vertexShader: `attribute vec4 aInfo; attribute float aGlow; uniform float uTime, uFog, uPx; varying float vA, vFog, vTint, vSpin;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); float fd = uFog * -mv.z; vFog = exp(-fd * fd);
        vA = aGlow; vTint = aInfo.z; vSpin = aInfo.w + uTime * (1.5 + 3.0 * aGlow) * (aInfo.y - 0.3);
        gl_PointSize = clamp(uPx * ${leaf ? '0.13' : '0.028'} * (0.7 + 0.6 * aInfo.y) / -mv.z, 1.2, ${leaf ? '26.0' : '7.0'});
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: leaf
      ? `varying float vA, vFog, vTint, vSpin; uniform float uDim;
        void main() { vec2 q = gl_PointCoord - 0.5; float c = cos(vSpin), s = sin(vSpin); q = mat2(c, -s, s, c) * q;
          float flip = abs(cos(vSpin * 0.7)); q.x /= max(flip, 0.25);                       // tumbling: the leaf turns edge-on
          float d = length(vec2(q.x * 2.2, q.y)); if (d > 0.42) discard;
          vec3 col = mix(vec3(0.55, 0.42, 0.16), vec3(0.62, 0.24, 0.12), vTint) * (0.55 + 0.45 * flip);
          gl_FragColor = vec4(col * uDim * vFog + vec3(0.03, 0.035, 0.06) * (1.0 - vFog), smoothstep(0.42, 0.34, d) * 0.9 * min(1.0, 0.35 + vA)); }`
      : `varying float vA, vFog, vTint; uniform float uDim;
        void main() { float d = length(gl_PointCoord - 0.5); float c = smoothstep(0.5, 0.0, d);
          vec3 col = mix(vec3(1.0, 0.9, 0.72), vec3(0.85, 0.95, 1.0), vTint);
          gl_FragColor = vec4(col * vFog * uDim, c * c * (0.12 + 0.75 * vA)); }`,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 2;
  pts.userData = { pos, info, glow, hgt, base, count, leaf };
  return pts;
}

export function buildWindMotes({ motes = 900, leaves = 70 } = {}) {
  const group = new THREE.Group(); group.name = 'wind';
  const layers = [makeLayer({ count: motes, seed: 41, leaf: false }), makeLayer({ count: leaves, seed: 43, leaf: true })];
  group.add(...layers);
  const [wx, wz] = WIND_DIR, sideX = -wz, sideZ = wx;
  group.userData = {
    update(t, dt, center) {
      dt = Math.min(dt, 0.05);
      for (const L of layers) {
        const { pos, info, glow, hgt, base, count, leaf } = L.userData; L.material.uniforms.uTime.value = t;
        for (let i = 0; i < count; i++) {
          const j = i * 3; let x = pos[j], z = pos[j + 2];
          const gs = gustAt(x, z, t), sp = info[i * 4 + 1], ph = info[i * 4];
          const speed = (leaf ? 0.15 + 6.5 * gs * gs : 0.25 + 7.5 * gs * gs) * sp, wob = Math.sin(t * 1.3 * sp + ph);
          x += (wx * speed + sideX * wob * 0.35) * dt; z += (wz * speed + sideZ * wob * 0.35) * dt;
          glow[i] += (gs - glow[i]) * Math.min(1, dt * 3);
          // wrap around the box that follows the mage, picking up the ground height where it re-enters
          let wrapped = false;
          if (x - center.x > BOX) { x -= 2 * BOX; wrapped = true; } else if (x - center.x < -BOX) { x += 2 * BOX; wrapped = true; }
          if (z - center.z > BOX) { z -= 2 * BOX; wrapped = true; } else if (z - center.z < -BOX) { z += 2 * BOX; wrapped = true; }
          if (wrapped || (i + Math.floor(t * 60)) % 30 === 0) base[i] = heightAt(x, z);
          const lift = leaf ? Math.sin(t * 0.9 * sp + ph) * 0.5 + gs * 1.2 - 0.3 : Math.sin(t * 0.7 * sp + ph * 2) * 0.35 + gs * 0.6;
          pos[j] = x; pos[j + 1] = Math.max(base[i] + 0.08, base[i] + hgt[i] + lift); pos[j + 2] = z;
        }
        L.geometry.attributes.position.needsUpdate = true; L.geometry.attributes.aGlow.needsUpdate = true;
      }
    },
    resize(h, fov) { for (const L of layers) L.material.uniforms.uPx.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)); },
    setDim(k) { for (const L of layers) L.material.uniforms.uDim.value = k; },
  };
  return group;
}
