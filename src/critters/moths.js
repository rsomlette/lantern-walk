// Moths: little pale flutterers that circle the lit lanterns. In Pitch Black they find your staff light and any sun
// you throw; around an unlit lantern they hide in the dark.
import * as THREE from 'three';
import { FOG } from '../lighting.js';

const PER_LAMP = 5, STAFF_MAX = 6, SUN_MAX = 8;

export function createMoths({ scene, points, count }) {
  const lamps = points.lights.filter((s) => s.lantern).map((s) => ({ s, pos: s.lantern.sprite.getWorldPosition(new THREE.Vector3()) }));
  const n = count ?? lamps.length * PER_LAMP;
  const pos = new Float32Array(n * 3), vis = new Float32Array(n), seed = new Float32Array(n);
  const moths = Array.from({ length: n }, (_, i) => {
    const home = lamps[i % lamps.length]; seed[i] = Math.random() * 100;
    const p = home.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5), (Math.random() - 0.5) * 2));
    return { home, p, v: new THREE.Vector3(), target: null, a: Math.random() * 6.28, r: 0.35 + Math.random() * 0.6, spin: (Math.random() < 0.5 ? -1 : 1) * (2 + Math.random() * 3), vis: 0 };
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aVis', new THREE.BufferAttribute(vis, 1)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 }, uPx: { value: 400 }, uFog: { value: FOG.density } },
    vertexShader: `attribute float aVis, aSeed; uniform float uTime, uPx, uFog; varying float vA, vFlap;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); float fd = uFog * -mv.z;
        vFlap = abs(sin(uTime * 38.0 + aSeed)); vA = aVis * exp(-fd * fd);
        gl_PointSize = clamp(uPx * 0.035 / -mv.z, 1.5, 9.0); gl_Position = projectionMatrix * mv; }`,
    // two wings that open and close (the flutter), pale and warm from the light they circle
    fragmentShader: `varying float vA, vFlap;
      void main() { vec2 q = gl_PointCoord - 0.5; q.x /= max(vFlap, 0.15);
        float w = smoothstep(0.5, 0.25, length(vec2(abs(q.x) - 0.18, q.y * 1.4)));
        if (w < 0.02) discard; gl_FragColor = vec4(vec3(1.5, 1.35, 1.1), w * vA); }`,
  }));
  pts.frustumCulled = false; pts.name = 'moths'; scene.add(pts);

  const tmp = new THREE.Vector3(), staff = new THREE.Vector3();
  let assignT = 0;
  function update(t, dt, ctx) {
    pts.material.uniforms.uTime.value = t; pts.visible = !ctx.day;   // moths are night things
    // every half second, send moths to the nearest light: lit lanterns, and in Pitch Black the staff and the suns
    if ((assignT -= dt) <= 0) {
      assignT = 0.5;
      const lights = lamps.filter((l) => l.s.lit).map((l) => ({ pos: l.pos, cap: 99, n: 0 }));
      if (ctx.dark) {
        ctx.player.staffTip(staff); lights.push({ pos: staff, cap: STAFF_MAX, n: 0 });
        for (const s of ctx.suns()) lights.push({ pos: new THREE.Vector3(s.x, ctx.world.groundAt(s.x, s.z) + 1.3, s.z), cap: SUN_MAX, n: 0 });
      }
      for (const m of moths) {
        let best = null, bd = 18;
        for (const L of lights) { const d = L.pos.distanceTo(m.p); if (L.n < L.cap && d < bd) { bd = d; best = L; } }
        if (best) best.n++; m.target = best?.pos ?? null;
      }
    }
    for (let i = 0; i < n; i++) {
      const m = moths[i];
      m.a += m.spin * dt;
      // erratic circling: a wobbling orbit point around the light, chased with a springy velocity
      const c = m.target ?? m.home.pos, r = m.r * (1 + 0.4 * Math.sin(t * 3.1 + seed[i]));
      tmp.set(c.x + Math.cos(m.a) * r, c.y + Math.sin(t * 2.3 + seed[i]) * 0.3 + (m.target ? 0 : -0.5), c.z + Math.sin(m.a) * r);
      m.v.addScaledVector(tmp.sub(m.p), dt * 9).multiplyScalar(1 - Math.min(0.9, dt * 3.5));
      m.v.x += (Math.random() - 0.5) * dt * 6; m.v.y += (Math.random() - 0.5) * dt * 6; m.v.z += (Math.random() - 0.5) * dt * 6;
      m.p.addScaledVector(m.v, dt);
      m.vis += ((m.target ? 1 : 0) - m.vis) * Math.min(1, dt * 2);
      pos[i * 3] = m.p.x; pos[i * 3 + 1] = m.p.y; pos[i * 3 + 2] = m.p.z; vis[i] = m.vis;
    }
    g.attributes.position.needsUpdate = true; g.attributes.aVis.needsUpdate = true;
  }
  return { update, resize(h, fov) { pts.material.uniforms.uPx.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)); },
    debug: () => ({ moths: n, lit: moths.filter((m) => m.target).length }) };
}
