// Dusk lighting: gradient sky + stars, moonlight with a player-following shadow, hemisphere fill, fog,
// lanterns, the ≤12 point-light budget, and ground light pools draped over the terrain.
import * as THREE from 'three';
import { heightAt, HEIGHT_GRID, HALF, layout } from './terrain.js';
import { radialTexture, rng } from './util.js';

export const FOG = new THREE.FogExp2('#2a2448', 0.028);
const SKY = { zenith: new THREE.Color('#1a1440'), mid: new THREE.Color('#4a2a6a'), horizon: new THREE.Color('#e0806a'), fog: FOG.color };
const time = { value: 0 };

/** the sunset glows over the clearing: sunDir = direction from the start towards it */
export function buildSky(sunDir = [0, -1]) {
  const g = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { zen: { value: SKY.zenith }, mid: { value: SKY.mid }, hor: { value: SKY.horizon }, low: { value: SKY.fog }, sunDir: { value: new THREE.Vector2(...sunDir).normalize() } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 zen, mid, hor, low; uniform vec2 sunDir; varying vec3 vDir;
      void main(){ float y = vDir.y; float s = pow(max(0.0, dot(normalize(vDir.xz + 1e-4), sunDir)), 2.0);
        vec3 h = mix(mid * 0.85, hor * 1.15, s * smoothstep(0.32, -0.02, y));
        vec3 c = mix(h, mid, smoothstep(0.02, 0.3, y)); c = mix(c, zen, smoothstep(0.22, 0.75, y));
        c = mix(low, c, smoothstep(-0.06, 0.02, y)); gl_FragColor = vec4(c, 1.0); }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(420, 48, 24), mat); dome.renderOrder = -10; g.add(dome);
  // 500 twinkling stars near the zenith
  const R = rng(11), n = 500, pos = new Float32Array(n * 3), seed = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const y = 0.22 + R() * 0.78, a = R() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    pos.set([Math.cos(a) * r * 400, y * 400, Math.sin(a) * r * 400], i * 3); seed.set([R() * 6.28, 0.6 + R() * 2.4], i * 2);
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 2));
  const stars = new THREE.Points(sg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uDim: { value: 1 } },
    vertexShader: `attribute vec2 aSeed; uniform float uTime; varying float vA;
      void main(){ vA = (0.35 + 0.3 * sin(uTime * aSeed.y + aSeed.x)) * smoothstep(80.0, 300.0, position.y);
        gl_PointSize = 1.4 + aSeed.y * 0.55; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: 'uniform float uDim; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.85, 0.88, 1.0), vA * uDim * smoothstep(0.5, 0.1, d)); }',
  }));
  g.add(stars); g.userData.dome = dome; g.userData.stars = stars; return g;
}

// environment map of the sky only, for the water's reflections
export function skyEnvMap(renderer, sky = null) {   // sky: the live sky, to reflect its current colours
  const s = new THREE.Scene(); s.add(sky ? sky.clone() : buildSky()); const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.02); pm.dispose(); return rt.texture;
}

export function buildLights(scene) {
  const moon = new THREE.DirectionalLight('#9db4ff', 0.6), offset = new THREE.Vector3(-14, 30, 16).normalize().multiplyScalar(45);
  moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048); moon.shadow.radius = 3; moon.shadow.bias = -0.0006; moon.shadow.normalBias = 0.035;
  const sc = moon.shadow.camera; sc.left = sc.bottom = -25; sc.right = sc.top = 25; sc.near = 1; sc.far = 110; sc.updateProjectionMatrix();
  scene.add(moon, moon.target);
  const hemi = new THREE.HemisphereLight('#5a4a9a', '#1d2a1a', 0.45); scene.add(hemi);
  const rim = new THREE.PointLight('#b9a8ff', 3.2, 5, 2); rim.name = 'rim'; scene.add(rim);
  // texel snapping in light space keeps the following shadow from shimmering
  const rot = new THREE.Matrix4().lookAt(offset, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)), inv = rot.clone().invert(), DIR0 = offset.clone();
  const texel = 50 / 2048, c = new THREE.Vector3(), toCam = new THREE.Vector3();
  return {
    moon, hemi, rim, defaultDir: DIR0.toArray(),
    /** where the sun/moon light comes from (any length) */
    setDir([x, y, z]) { offset.set(x, y, z).normalize().multiplyScalar(45); rot.lookAt(offset, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)); inv.copy(rot).invert(); },
    update(player, camera) {
      c.copy(player).applyMatrix4(inv); c.x = Math.round(c.x / texel) * texel; c.y = Math.round(c.y / texel) * texel; c.applyMatrix4(rot);
      moon.target.position.copy(c); moon.position.copy(c).add(offset);
      toCam.subVectors(player, camera.position).setY(0).normalize();
      rim.position.set(player.x + toCam.x * 1.4, player.y + 1.9, player.z + toCam.z * 1.4);
    },
  };
}

// ---- lanterns: post + arm + hanging lantern (emissive glass, glow sprite, point light) ----
const glowTex = radialTexture(128, 2.4);
export function buildLanterns(spots) {
  const g = new THREE.Group(); g.name = 'lanterns'; const R = rng(5);
  const wood = new THREE.MeshStandardMaterial({ color: '#3d2c20', roughness: 0.9 }), metal = new THREE.MeshStandardMaterial({ color: '#2b2522', roughness: 0.5, metalness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: '#ffd9a0', emissive: '#ffb35a', emissiveIntensity: 6, roughness: 0.3 });
  const items = [];
  spots.forEach((v, i) => {
    const y = heightAt(v.x, v.y), root = new THREE.Group(); root.position.set(v.x, y, v.y); root.rotation.y = Math.atan2(-v.x, -v.y) + (R() - 0.5);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.3, 0.14), wood); post.position.y = 1.15;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.08, 0.08), wood); arm.position.set(0.32, 2.2, 0);
    const pivot = new THREE.Group(); pivot.position.set(0.62, 2.16, 0);
    const cage = new THREE.Group(); cage.position.y = -0.42;
    const glassI = glass.clone(), box = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.22), glassI);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.36, 0.03), metal); bar.position.set(x * 0.12, 0, z * 0.12); cage.add(bar); }
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.16, 4), metal); cap.position.y = 0.24; cap.rotation.y = Math.PI / 4;
    const chain = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.2, 0.02), metal); chain.position.y = 0.37;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ffb35a', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55, fog: true }));
    sprite.scale.setScalar(1.5);
    cage.add(box, cap, chain, sprite); pivot.add(cage); root.add(post, arm, pivot);
    [post, arm, cap].forEach((m) => { m.castShadow = true; m.receiveShadow = true; });
    g.add(root); items.push({ root, pivot, cage, glass: glassI, sprite, phase: R() * 6.28 });
  });
  g.userData.items = items;
  g.userData.update = (t) => items.forEach((it) => { it.pivot.rotation.z = Math.sin(t * 1.1 + it.phase) * 0.07; it.pivot.rotation.x = Math.sin(t * 0.8 + it.phase * 2) * 0.04; });
  return g;
}

// point lights: lanterns (warm 8), a few mushroom groups (5), staff tip added by the player (3) + rim = ≤ 12
export function buildPointLights(scene, lanterns, glowGroups) {
  const lights = [], wp = new THREE.Vector3();
  for (const it of lanterns.userData.items) {
    const l = new THREE.PointLight('#ffb35a', 8, 8, 2); it.cage.updateWorldMatrix(true, false); it.cage.getWorldPosition(wp); l.position.copy(wp);
    scene.add(l); lights.push({ l, base: 8, follow: it.cage, lantern: it, flick: Math.random() * 10, gain: 1 });
  }
  const pathGroups = glowGroups.filter((g) => !g.ring);
  for (const g of [pathGroups[1], pathGroups[4], pathGroups[7]]) {
    const l = new THREE.PointLight(g.color, 5, 7, 2); l.position.set(g.x, heightAt(g.x, g.z) + 0.9, g.z); scene.add(l); lights.push({ l, base: 5, group: g, gain: 1 });
  }
  const ring = glowGroups.find((g) => g.ring);
  const lc = new THREE.PointLight('#c79bff', 5, 9, 2); const [cx, cz] = layout.clearing; lc.position.set(cx, heightAt(cx, cz) + 1.6, cz + 3.7); scene.add(lc); lights.push({ l: lc, base: 5, group: ring, clearing: true, gain: 1 });
  return {
    lights, flare: 1,
    update(t) {
      for (const s of lights) {
        if (s.follow) { s.follow.getWorldPosition(s.l.position); s.l.intensity = s.gain * s.base * (0.94 + 0.06 * Math.sin(t * 9 + s.flick) * Math.sin(t * 3.7 + s.flick)); }
        else s.l.intensity = s.gain * s.base * (1 + 0.25 * Math.sin(t * 6.2831 / s.group.period + s.group.phase)) * (s.clearing ? this.flare : 1);
      }
    },
  };
}

// ---- light pools: instanced additive discs, displaced onto the terrain in the vertex shader ----
export function buildPools(defs) {
  const n = defs.length, geo = new THREE.PlaneGeometry(2, 2, 12, 12); geo.rotateX(-Math.PI / 2);
  const col = new Float32Array(n * 3), prm = new Float32Array(n * 4);
  const H = HEIGHT_GRID, tex = new THREE.DataTexture(H.data, H.n, H.n, THREE.RedFormat, THREE.FloatType); tex.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { uTime: time, uH: { value: tex }, uN: { value: H.n }, uCell: { value: H.cell }, uHalf: { value: HALF }, uFog: { value: FOG.density } },
    vertexShader: `attribute vec3 aColor; attribute vec4 aPrm; uniform float uTime, uN, uCell, uHalf, uFog; uniform sampler2D uH;
      varying vec2 vUv; varying vec3 vCol; varying float vFog;
      float hAt(vec2 p){ vec2 f = clamp((p + uHalf) / uCell, vec2(0.0), vec2(uN - 1.001)); ivec2 i = ivec2(floor(f)); vec2 u = fract(f);
        float a = texelFetch(uH, i, 0).r, b = texelFetch(uH, i + ivec2(1, 0), 0).r, c = texelFetch(uH, i + ivec2(0, 1), 0).r, d = texelFetch(uH, i + ivec2(1, 1), 0).r;
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y); }
      void main(){ vUv = uv; vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); wp.y = max(wp.y - 50.0, hAt(wp.xz)) + 0.06;
        float br = 1.0 + 0.25 * sin(uTime * 6.2831 / aPrm.y + aPrm.x); vCol = aColor * aPrm.z * br;
        vec4 mv = viewMatrix * wp; float fd = uFog * -mv.z; vFog = exp(-fd * fd); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vCol; varying float vFog;
      void main(){ float r = length(vUv * 2.0 - 1.0); float a = pow(max(0.0, 1.0 - r), 2.2); gl_FragColor = vec4(vCol * vFog, a); }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, n); mesh.name = 'lightPools'; mesh.frustumCulled = false; mesh.renderOrder = 2;
  const m = new THREE.Matrix4();
  defs.forEach((d, i) => {
    m.makeScale(d.r, 1, d.r).setPosition(d.x, -40, d.z); mesh.setMatrixAt(i, m);   // y sentinel: the shader drapes it onto the ground
    col.set([d.color.r, d.color.g, d.color.b], i * 3); prm.set([d.phase ?? 0, d.period ?? 4, d.strength ?? 0.35, 0], i * 4);
  });
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(col, 3)); geo.setAttribute('aPrm', new THREE.InstancedBufferAttribute(prm, 4));
  mesh.userData.setStrength = (i, s) => { prm[i * 4 + 2] = s; geo.attributes.aPrm.needsUpdate = true; };
  mesh.userData.setPos = (i, x, z, r) => { m.makeScale(r, 1, r).setPosition(x, -40, z); mesh.setMatrixAt(i, m); mesh.instanceMatrix.needsUpdate = true; };
  return mesh;
}

export const lightTime = time;
