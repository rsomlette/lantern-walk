// Fireflies (GPU-animated blinking points), drifting mist sprites, pooled spark bursts and footstep dust.
import * as THREE from 'three';
import { heightAt, pathCurve, streamAt, crossing } from './terrain.js';
import { CLEARING } from './world.js';
import { FOG, lightTime } from './lighting.js';
import { rng, mistTexture, radialTexture } from './util.js';

const FOG_GLSL = 'float fd = uFog * -mv.z; vFog = exp(-fd * fd);';

export function buildFireflies(count = 150) {
  const R = rng(21), pos = new Float32Array(count * 3), col = new Float32Array(count * 3), a = new Float32Array(count * 4), b = new Float32Array(count * 4);
  const tints = ['#fff4a0', '#b8ff9a', '#9af0ff'].map((c) => new THREE.Color(c));
  for (let i = 0; i < count; i++) {
    let x, z; const k = R();
    if (k < 0.27) { const p = streamAt(crossing.s + (R() - 0.5) * 26), o = (R() - 0.5) * 7; x = p.x - p.tz * o; z = p.z + p.tx * o; }   // stream
    else if (k < 0.5) { const r = 2 + R() * 9, t = R() * 6.28; x = CLEARING.x + Math.cos(t) * r; z = CLEARING.y + 3 + Math.sin(t) * r * 0.8; }  // clearing
    else { const p = pathCurve.getPointAt(R()); x = p.x + (R() - 0.5) * 14; z = p.z + (R() - 0.5) * 8; }  // along the path
    pos.set([x, heightAt(x, z) + 0.5 + R() * 2.5, z], i * 3);
    const c = tints[Math.floor(R() * 3)]; col.set([c.r, c.g, c.b], i * 3);
    a.set([R() * 6.28, R() * 6.28, R() * 6.28, 0.25 + R() * 0.35], i * 4);                       // wander phases + speed
    b.set([1 + R() * 2, 1 + R() * 3, R() * 20, 0.8 + R() * 0.6], i * 4);                        // glow, rest, offset, size
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aA', new THREE.BufferAttribute(a, 4)); g.setAttribute('aB', new THREE.BufferAttribute(b, 4));
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { uTime: lightTime, uFog: { value: FOG.density }, uPx: { value: 400 }, uStaff: { value: new THREE.Vector3(0, -99, 0) }, uGather: { value: 0 } },
    vertexShader: `attribute vec3 aColor; attribute vec4 aA, aB; uniform float uTime, uFog, uPx, uGather; uniform vec3 uStaff; varying vec3 vCol; varying float vA, vFog;
      void main(){ float s = uTime * aA.w;
        vec3 p = position + vec3(sin(s + aA.x) * 1.6 + sin(s * 2.3 + aA.y) * 0.6, sin(s * 1.7 + aA.z) * 0.45, cos(s * 0.9 + aA.y) * 1.6 + sin(s * 1.9 + aA.x) * 0.5);
        float T = 0.5 + aB.x + 1.0 + aB.y, k = mod(uTime + aB.z, T);
        vA = k < 0.5 ? k / 0.5 : k < 0.5 + aB.x ? 1.0 : k < 1.5 + aB.x ? 1.0 - (k - 0.5 - aB.x) : 0.0;
        // gather: fireflies within ~14 m circle the staff tip (interactions.js ramps uGather when she stands still)
        float near = uGather * smoothstep(14.0, 6.0, distance(position.xz, uStaff.xz));
        float r = 0.5 + fract(aB.z * 0.37) * 1.0, s2 = uTime * (0.5 + aA.w);
        p = mix(p, uStaff + vec3(cos(s2 + aA.x) * r, sin(s2 * 1.3 + aA.z) * 0.45 + 0.2, sin(s2 + aA.x) * r), near);
        vA = max(vA, near * 0.85);
        vCol = aColor * 3.2; vec4 mv = modelViewMatrix * vec4(p, 1.0); ${FOG_GLSL}
        gl_PointSize = clamp(uPx * 0.06 * aB.w / -mv.z, 1.5, 14.0) * (0.6 + 0.4 * vA); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vCol; varying float vA, vFog;
      void main(){ float d = length(gl_PointCoord - 0.5); float core = smoothstep(0.5, 0.0, d); core *= core;
        gl_FragColor = vec4(vCol * vFog, core * vA); }`,
  }));
  pts.name = 'fireflies'; pts.frustumCulled = false;
  pts.userData.resize = (h, fov) => { pts.material.uniforms.uPx.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)); };
  return pts;
}

export function buildMist(count = 25) {
  const R = rng(31), g = new THREE.Group(); g.name = 'mist'; const tex = [mistTexture(256, 3), mistTexture(256, 8)];
  const items = [];
  for (let i = 0; i < count; i++) {
    const p = pathCurve.getPointAt((i + R() * 0.6) / count), x = p.x + (R() - 0.5) * 16, z = p.z + (R() - 0.5) * 10;
    const m = new THREE.SpriteMaterial({ map: tex[i % 2], color: '#8a7ab8', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: true });
    const s = new THREE.Sprite(m); const w = 9 + R() * 6; s.scale.set(w, w * 0.32, 1); s.center.set(0.5, 0.35);
    const it = { s, x, z, y: 0.3 + R() * 1.7, op: 0.06 + R() * 0.06, period: 20 + R() * 20, phase: R() * 6.28 };
    g.add(s); items.push(it);
  }
  const cam = new THREE.Vector3();
  g.userData.update = (t, camera) => {
    camera.getWorldPosition(cam);
    for (const it of items) {
      const x = it.x + Math.sin(t * 0.05 + it.phase) * 3 + Math.sin(t * 0.013 + it.phase * 3) * 4, z = it.z + Math.cos(t * 0.04 + it.phase) * 2.5;
      it.s.position.set(x, heightAt(x, z) + it.y, z);
      const fade = 0.5 + 0.5 * Math.sin(t * 6.2831 / it.period + it.phase), near = THREE.MathUtils.smoothstep(it.s.position.distanceTo(cam), 2.5, 7);
      it.s.material.opacity = it.op * (0.25 + 0.75 * fade) * near * (g.userData.gain ?? 1);
    }
  };
  return g;
}

// pooled additive sparks (CPU-simulated, one draw call)
export function buildSparks(max = 300) {
  const pos = new Float32Array(max * 3), life = new Float32Array(max), vel = new Float32Array(max * 3), col = new Float32Array(max * 3);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aLife', new THREE.BufferAttribute(life, 1));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uPx: { value: 400 } },
    vertexShader: 'attribute float aLife; attribute vec3 aColor; uniform float uPx; varying float vL; varying vec3 vC; void main(){ vL = aLife; vC = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aLife > 0.0 ? clamp(uPx * 0.07 * (0.4 + aLife) / -mv.z, 1.0, 18.0) : 0.0; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'varying float vL; varying vec3 vC; void main(){ if (vL <= 0.0) discard; float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vC * 4.0, smoothstep(0.5, 0.0, d) * min(1.0, vL * 1.6)); }',
  }));
  const grav = new Float32Array(max);
  pts.frustumCulled = false; pts.name = 'sparks'; let next = 0; const R = rng(41), gold = new THREE.Color('#ffd36a');
  pts.userData.burst = (p, n = 30, color = gold, { rise = false } = {}) => {   // rise: slow floating spores instead of falling sparks
    for (let k = 0; k < n; k++) {
      const i = next; next = (next + 1) % max; const th = R() * 6.28, ph = Math.acos(2 * R() - 1), sp = rise ? 0.3 + R() * 0.9 : 1.5 + R() * 3;
      pos.set([p.x, p.y, p.z], i * 3); vel.set([Math.sin(ph) * Math.cos(th) * sp, Math.abs(Math.cos(ph)) * sp + 1, Math.sin(ph) * Math.sin(th) * sp], i * 3);
      life[i] = rise ? 2.2 + R() * 1.8 : 0.7 + R() * 0.6; grav[i] = rise ? -0.35 : 5; col.set([color.r, color.g, color.b], i * 3);
    }
    g.attributes.aColor.needsUpdate = true;
  };
  pts.userData.update = (dt) => {
    let any = false;
    for (let i = 0; i < max; i++) {
      if (life[i] <= 0) continue; any = true; life[i] -= dt;
      vel[i * 3 + 1] -= grav[i] * dt; for (let k = 0; k < 3; k++) { vel[i * 3 + k] *= 1 - 1.8 * dt; pos[i * 3 + k] += vel[i * 3 + k] * dt; }
    }
    if (any) { g.attributes.position.needsUpdate = true; g.attributes.aLife.needsUpdate = true; }
  };
  return pts;
}

// footstep dust: a small pool of soft sprites
export function buildDust(max = 24) {
  const tex = radialTexture(64, 1.6), g = new THREE.Group(), items = []; let next = 0;
  for (let i = 0; i < max; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: '#a08c74', transparent: true, depthWrite: false, opacity: 0 }));
    s.visible = false; g.add(s); items.push({ s, life: 0 });
  }
  g.userData.puff = (x, y, z) => { const it = items[next]; next = (next + 1) % max; it.life = 0.7; it.s.position.set(x + (Math.random() - 0.5) * 0.2, y + 0.12, z + (Math.random() - 0.5) * 0.2); it.s.visible = true; };
  g.userData.update = (dt) => {
    for (const it of items) {
      if (it.life <= 0) continue; it.life -= dt; const k = 1 - it.life / 0.7;
      it.s.scale.setScalar(0.25 + k * 0.6); it.s.position.y += dt * 0.35; it.s.material.opacity = 0.32 * (1 - k); if (it.life <= 0) it.s.visible = false;
    }
  };
  return g;
}
