// sfx: everything the mage does. Footsteps, jump/land, orb chimes, finale, spells (cast, little suns), lanterns.
// Pure Web Audio, all timing from ctx.currentTime. Contract: tools/AUDIO-CONTRACT.md
//
// Graph:  voice nodes -> voice.out -> (player panner | own panner | finale stereo) -> out -> buses.sfx
//                                  \-> send -> verbSend -> audio.reverb
// Short voices are built per event and torn down on the `onended` of their last source.
// Burning suns are tracked by id: one loop per id, killed on sunOut / a new sunLand for that id / any mode change,
// and every loop also schedules its own end (life + fade + safety) so nothing can run forever.

let A, ctx, out, verbSend, playerPan, playerVerb, crackleBuf;
const MAX_VOICES = 24, STEP_LIMIT = 14, BURN = 1.8;   // steps are dropped first when busy
let active = 0;
const suns = new Map();     // id -> burning loop
const flights = new Map();  // id -> flight voice
const C5 = 523.25;
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 24];   // orb n -> semitones above C5 (10th lands on C7, with a chord)

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const semi = (f, s) => f * Math.pow(2, s / 12);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- voices
// dest may be null for positional voices: connect v.out to the voice's own panner afterwards
function voice(dest, { prio = 1, send = 0, sendDest } = {}) {
  if (active >= (prio === 0 ? STEP_LIMIT : MAX_VOICES)) return null;
  active++;
  const v = { nodes: [], srcs: [], end: 0, last: null, dead: false };
  v.out = G(v, 1); if (dest) v.out.connect(dest);
  if (send > 0) { const s = G(v, send); v.out.connect(s); s.connect(sendDest || verbSend); }
  return v;
}
function track(v, n) { v.nodes.push(n); return n; }
function G(v, val = 0) { const g = ctx.createGain(); g.gain.value = val; return track(v, g); }
function F(v, type, f, Q = 0.707) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = Q; return track(v, b); }
function src(v, node, t0, t1, offset) {
  if (offset !== undefined) node.start(t0, offset); else node.start(t0);
  node.stop(t1); v.srcs.push(node); track(v, node);
  if (t1 >= v.end) { v.end = t1; v.last = node; }
  return node;
}
function O(v, type, f, t0, t1) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return src(v, o, t0, t1); }
function N(v, kind, t0, t1, rate = 1) {
  const s = ctx.createBufferSource(); s.buffer = A.noise(kind, 4); s.loop = true; s.playbackRate.value = rate;
  return src(v, s, t0, t1, Math.random() * 3.5);
}
function CR(v, t0, t1, rate = 1) {   // crackle buffer (sparse pops), looped
  const s = ctx.createBufferSource(); s.buffer = crackleBuf; s.loop = true; s.playbackRate.value = rate;
  return src(v, s, t0, t1, Math.random() * (crackleBuf.duration - 0.1));
}
function chain(...n) { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; }
function commit(v) {
  const done = () => { if (v.dead) return; v.dead = true; active--; for (const n of v.nodes) { try { n.disconnect(); } catch { /* already */ } } };
  if (v.last) v.last.onended = done; else done();
  return v;
}
function hold(p, t) { if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t); else { p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); } }
function kill(v, t, tau = 0.04) {   // fade a voice out early and end it
  if (!v || v.dead) return;
  hold(v.out.gain, t); v.out.gain.setTargetAtTime(0, t, tau);
  const end = t + tau * 7;
  for (const s of v.srcs) { try { s.stop(end); } catch { /* ended */ } }
}
// percussive envelope: 0 -> peak in `a` s, then exponential decay with time-constant `tau`
function perc(p, t, a, peak, tau) { p.setValueAtTime(0, t); p.linearRampToValueAtTime(peak, t + a); p.setTargetAtTime(0, t + a, tau); }
// several micro-spikes on one gain param (leaf crunch)
function spikes(p, t, count, span, peak, tau = 0.006) {
  const times = Array.from({ length: Math.max(1, count) }, () => t + Math.random() * span).sort((a, b) => a - b);
  p.setValueAtTime(0, t);
  for (const ti of times) { p.setTargetAtTime(0, ti - 0.004, 0.0015); p.linearRampToValueAtTime(peak * rnd(0.4, 1), ti + 0.002); p.setTargetAtTime(0, ti + 0.002, tau * rnd(0.6, 1.6)); }
}
// FM bell (celesta-ish): bright attack that mellows into a sine tail
function bell(v, dest, f, t, { amp = 0.1, tau = 0.8, ratio = 4, index = 1.6, idxTau = 0.09, end } = {}) {
  end = end ?? t + tau * 6;
  const car = O(v, 'sine', f, t, end), mod = O(v, 'sine', f * ratio, t, end), mg = G(v, 0), g = G(v, 0);
  mg.gain.setValueAtTime(f * index, t); mg.gain.setTargetAtTime(f * index * 0.04, t, idxTau);
  chain(mod, mg, car.frequency); chain(car, g, dest);
  perc(g.gain, t, 0.003, amp, tau);
  return { car, mod, mg, g };
}
// one oscillator that jumps between notes as tiny glints: a sparkle with only 2 nodes
function glitter(v, dest, t, dur, count, freqs, amp, { tau = 0.05, skew = 1.6 } = {}) {
  const o = O(v, 'sine', freqs[0], t, t + dur + 0.5), g = G(v, 0); chain(o, g, dest);
  let prev = t - 1;
  for (let i = 0; i < count; i++) {
    let ti = t + dur * Math.pow((i + Math.random() * 0.8) / count, skew);
    if (ti < prev + 0.05) ti = prev + 0.05; if (ti > t + dur) break; prev = ti;
    const a = amp * rnd(0.45, 1) * (1 - 0.6 * (ti - t) / dur);
    g.gain.setTargetAtTime(0, ti - 0.006, 0.0015); o.frequency.setValueAtTime(pick(freqs), ti);
    g.gain.linearRampToValueAtTime(a, ti + 0.003); g.gain.setTargetAtTime(0, ti + 0.003, tau * rnd(0.7, 1.4));
  }
}
function at(v, x, y, z, ref = 4) { return track(v, A.panner(x, y, z, out, { ref, rolloff: 1, max: 80 })); }
function playerAt(d) { A.setPannerPos(playerPan, d.x ?? 0, (d.y ?? 0) + 0.3, d.z ?? 0); return playerPan; }

// procedurally generated crackle: sparse soft pops with irregular gaps, silent at both ends so it loops cleanly
function makeCrackle(seconds = 3) {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds), buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
  let t = 0.01;
  const pop = (t0, amp) => {
    const i0 = Math.floor(t0 * sr), len = Math.floor(sr * rnd(0.0015, 0.01)), c = rnd(0.25, 0.75); let lp = 0;
    for (let k = 0; k < len * 4 && i0 + k < n; k++) { lp += ((Math.random() * 2 - 1) - lp) * c; d[i0 + k] += amp * lp * Math.exp(-k / len); }
  };
  for (;;) {
    t += -Math.log(1 - Math.random()) / 10; if (Math.random() < 0.2) t += rnd(0.05, 0.3);
    if (t > seconds - 0.08) break;
    pop(t, 0.2 + 0.8 * Math.random() ** 2);
    if (Math.random() < 0.35) for (let j = 0, m = 1 + Math.floor(Math.random() * 3); j < m; j++) pop(t + rnd(0.004, 0.03), rnd(0.1, 0.4));
  }
  let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(d[i]));
  for (let i = 0; i < n; i++) d[i] /= pk || 1;
  return buf;
}

// ---------------------------------------------------------------- footsteps
function step(d) {
  const run = !!d.run;
  const v = voice(playerAt(d), { prio: 0, send: 1, sendDest: playerVerb }); if (!v) return;
  const t = ctx.currentTime + 0.006 + Math.random() * 0.014;           // timing jitter
  const lvl = 0.62 * (run ? 1.3 : 1) * rnd(0.8, 1.12);
  if (d.surface === 'stone') stoneKnock(v, t, lvl, run, 1); else groundFall(v, t, lvl, run, 1);
  if (d.foliage > 0.08) rustle(v, t, d.foliage, run);
  commit(v);
}
function groundFall(v, t, lvl, run, k) {
  // heel: muffled thump of earth
  const b = N(v, 'brown', t, t + 0.3 * k), lp = F(v, 'lowpass', rnd(170, 250) * (run ? 1.25 : 1) * (0.8 + 0.2 * k), 0.8), g = G(v);
  chain(b, lp, g, v.out); perc(g.gain, t, 0.006, 0.5 * lvl * k, rnd(0.03, 0.045) * (0.7 + 0.3 * k));
  const o = O(v, 'sine', rnd(62, 84), t, t + 0.25 * k), og = G(v);
  o.frequency.setTargetAtTime(o.frequency.value * 0.65, t, 0.05); chain(o, og, v.out); perc(og.gain, t, 0.005, 0.12 * lvl * k, 0.045 * k);
  // toe: a little filtered crunch of leaves
  const tc = t + rnd(0.02, 0.055), p = N(v, 'pink', tc, tc + 0.3 * k), bp = F(v, 'bandpass', rnd(2000, 3400) * (run ? 1.2 : 1), rnd(0.7, 1.1)),
    lp2 = F(v, 'lowpass', run ? 5200 : 4200), cg = G(v);
  chain(p, bp, lp2, cg, v.out);
  spikes(cg.gain, tc, Math.round(rnd(2, 5) * k), 0.05 * k, 0.22 * lvl * (run ? 1.25 : 1) * Math.sqrt(k), run ? 0.006 : 0.008);
}
// walking through grass and plants: a soft swish of leaves brushing the legs, longer and brighter when running
function rustle(v, t, amt, run) {
  const dur = run ? 0.32 : 0.45, t0 = t + rnd(0.0, 0.04);
  const p = N(v, 'pink', t0, t0 + dur + 0.2), bp = F(v, 'bandpass', rnd(2600, 3800), 0.55), hp = F(v, 'highpass', 900), g = G(v);
  bp.frequency.setValueAtTime(bp.frequency.value * 0.7, t0); bp.frequency.linearRampToValueAtTime(bp.frequency.value * (run ? 1.5 : 1.25), t0 + dur);
  chain(p, bp, hp, g, v.out);
  const a = 0.22 * Math.min(1, amt * 1.3) * (run ? 1.3 : 1) * rnd(0.8, 1.1);
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(a, t0 + dur * 0.35); g.gain.setTargetAtTime(0, t0 + dur * 0.45, dur * 0.25);
  // a few dry leaf ticks inside the swish
  const c = N(v, 'white', t0, t0 + dur), cb = F(v, 'bandpass', rnd(4500, 6500), 1.4), cg = G(v);
  chain(c, cb, cg, v.out); spikes(cg.gain, t0 + 0.03, Math.round(rnd(3, 7)), dur * 0.8, a * 0.9, 0.006);
}
function stoneKnock(v, t, lvl, run, k) {
  const w = N(v, 'white', t, t + 0.05), bp = F(v, 'bandpass', rnd(1500, 2300), 2.5), lp = F(v, 'lowpass', 4500), g = G(v);
  chain(w, bp, lp, g, v.out); perc(g.gain, t, 0.002, 0.35 * lvl * k, 0.006);
  const f1 = rnd(480, 640) * (run ? 1.08 : 1);
  for (const [r, a, tau] of [[1, 0.09, 0.05], [2.76, 0.035, 0.03]]) {
    const o = O(v, 'sine', f1 * r, t, t + tau * 7 * k), og = G(v); chain(o, og, v.out); perc(og.gain, t, 0.002, a * lvl * k, tau * (0.8 + 0.4 * k));
  }
  const b = N(v, 'brown', t, t + 0.2 * k), blp = F(v, 'lowpass', 260), bg = G(v);
  chain(b, blp, bg, v.out); perc(bg.gain, t, 0.004, 0.3 * lvl * k, 0.025 * k);
}

// ---------------------------------------------------------------- jump / land
function jump(d) {
  const v = voice(playerAt(d), { send: 0.6, sendDest: playerVerb }); if (!v) return;
  const t = ctx.currentTime + 0.005;
  // air whoosh rising
  const p = N(v, 'pink', t, t + 0.6), bp = F(v, 'bandpass', 500, 1.1), g = G(v);
  bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(rnd(1900, 2300), t + 0.14); bp.frequency.exponentialRampToValueAtTime(1100, t + 0.4);
  chain(p, bp, g, v.out); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.4, t + 0.06); g.gain.setTargetAtTime(0, t + 0.08, 0.07);
  // cloth flutter
  const c = N(v, 'pink', t, t + 0.5), clp = F(v, 'lowpass', 1600), fl = G(v, 0.5), lfo = O(v, 'sine', rnd(20, 26), t, t + 0.5), lg = G(v, 0.5), cg = G(v);
  chain(lfo, lg, fl.gain); chain(c, clp, fl, cg, v.out); cg.gain.setValueAtTime(0, t); cg.gain.linearRampToValueAtTime(0.2, t + 0.03); cg.gain.setTargetAtTime(0, t + 0.04, 0.06);
  commit(v);
}
function land(d) {
  const k = clamp((d.impact ?? 6) / 6, 0.35, 1.8);
  const v = voice(playerAt(d), { send: 1, sendDest: playerVerb }); if (!v) return;
  const t = ctx.currentTime + 0.004, lvl = (d.surface === 'stone' ? 0.95 : 0.75) * Math.pow(k, 0.4), kk = 1 + 0.4 * k;   // bigger + longer, gently
  if (d.surface === 'stone') stoneKnock(v, t, lvl, false, kk);
  else groundFall(v, t, lvl, false, kk);
  // cloth settle
  const c = N(v, 'pink', t, t + 0.5), clp = F(v, 'lowpass', 1300), cg = G(v);
  chain(c, clp, cg, v.out); cg.gain.setValueAtTime(0, t + 0.02); cg.gain.linearRampToValueAtTime(0.07 * k, t + 0.06); cg.gain.setTargetAtTime(0, t + 0.06, 0.07);
  commit(v);
}

// ---------------------------------------------------------------- orbs + finale
function orb(d) {
  const n = clamp(Math.round(d.n ?? 1), 1, 10), last = n >= (d.total ?? 10);
  const v = voice(null, { send: last ? 0.55 : 0.45 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 5));
  const t = ctx.currentTime + 0.01, f = semi(C5, PENTA[n - 1]), amp = last ? 0.13 : 0.2;
  bell(v, v.out, f, t, { amp, tau: 0.7, ratio: 4, index: 1.4 });
  bell(v, v.out, f * 2, t + 0.012, { amp: amp * 0.3, tau: 0.35, ratio: 3.5, index: 0.8 });          // shimmer partial
  const sh = O(v, 'sine', f * 3.01, t, t + 2), shg = G(v), trem = O(v, 'sine', 7, t, t + 2), tg = G(v, 0.018);
  chain(trem, tg, shg.gain); chain(sh, shg, v.out); shg.gain.setValueAtTime(0, t); shg.gain.linearRampToValueAtTime(0.025, t + 0.05); shg.gain.setTargetAtTime(0, t + 0.05, 0.35);
  const sp = [0, 4, 7, 12, 16, 19].map((s) => semi(f, s + 12)).filter((x) => x < 5200);
  glitter(v, v.out, t + 0.08, 0.7, 7, sp.length ? sp : [f * 2], 0.045, { tau: 0.05 });
  if (last) {   // the 10th: a full chord strummed under the top note
    [-24, -17, -12, -8, -5].forEach((s, i) => bell(v, v.out, semi(f, s), t + 0.02 + i * 0.03, { amp: 0.1, tau: 1.1, ratio: 4, index: 1.1 }));
  }
  commit(v);
}
function finale() {
  const v = voice(out, { send: 0.75 }); if (!v) return;
  const t = ctx.currentTime + 0.45;                    // let the 10th orb ring first
  const L = track(v, ctx.createStereoPanner()), R = track(v, ctx.createStereoPanner()), M = G(v, 1);
  L.pan.value = -0.55; R.pan.value = 0.55; L.connect(v.out); R.connect(v.out); M.connect(v.out);
  // warm swell underneath (C, G, C, E)
  const lp = F(v, 'lowpass', 300, 0.5), pg = G(v); chain(lp, pg, M);
  lp.frequency.setValueAtTime(300, t); lp.frequency.exponentialRampToValueAtTime(1800, t + 1.9); lp.frequency.exponentialRampToValueAtTime(500, t + 5.5);
  pg.gain.setValueAtTime(0, t); pg.gain.linearRampToValueAtTime(0.045, t + 1.9); pg.gain.setTargetAtTime(0, t + 2.1, 1.1);
  [[130.81, 'triangle'], [196, 'triangle'], [261.63, 'sine'], [329.63, 'sine'], [131.5, 'sine']].forEach(([f, ty]) => O(v, ty, f, t, t + 7.5).connect(lp));
  // rising arpeggio on a bank of 5 round-robin FM bells, then a bell cluster on all five
  const bank = [L, R, M, L, R].map((dest) => { const b = bell(v, dest, C5, t, { amp: 0, tau: 0.5, end: t + 9 }); b.g.gain.cancelScheduledValues(t); b.g.gain.setValueAtTime(0, t); return b; });
  const hit = (b, f, ti, amp, tau, idx = 1.4) => {
    b.g.gain.setTargetAtTime(0, ti - 0.008, 0.002); b.car.frequency.setValueAtTime(f, ti); b.mod.frequency.setValueAtTime(f * 4, ti);
    b.mg.gain.setValueAtTime(f * idx, ti); b.mg.gain.setTargetAtTime(f * idx * 0.04, ti, 0.1);
    b.g.gain.linearRampToValueAtTime(amp, ti + 0.004); b.g.gain.setTargetAtTime(0, ti + 0.004, tau);
  };
  const arp = [0, 4, 7, 9, 12, 16, 19, 21, 24, 28, 31];
  let ta = t + 0.1;
  arp.forEach((s, i) => { hit(bank[i % 5], semi(C5 / 2, s + 12), ta, 0.05 + 0.025 * (i / arp.length), 0.45); ta += 0.19 - 0.008 * i; });
  const tc = ta + 0.12;
  [[0, 0.05], [7, 0.045], [12, 0.05], [16, 0.045], [26, 0.03]].forEach(([s, a], i) => hit(bank[i], semi(C5, s), tc + i * 0.025, a, 1.5, 1.2));
  // long shimmering tail: airy noise with a slow tremolo, and glitter that thins out
  const air = N(v, 'pink', tc, tc + 4.5), hp = F(v, 'highpass', 4500), alp = F(v, 'lowpass', 9000), ag = G(v), tr = O(v, 'sine', 5.5, tc, tc + 4.5), trg = G(v, 0.004), ae = G(v, 0);
  chain(tr, trg, ag.gain); ag.gain.value = 0.006; chain(air, hp, alp, ag, ae, M);
  ae.gain.setValueAtTime(0, tc); ae.gain.linearRampToValueAtTime(1, tc + 0.4); ae.gain.setTargetAtTime(0, tc + 0.8, 0.9);
  const sp = [0, 2, 4, 7, 9].flatMap((s) => [semi(C5 * 2, s), semi(C5 * 4, s)]);
  glitter(v, L, tc + 0.05, 3.6, 22, sp, 0.035, { tau: 0.08, skew: 1.8 });
  glitter(v, R, tc + 0.12, 3.6, 22, sp, 0.035, { tau: 0.08, skew: 1.8 });
  commit(v);
}

// ---------------------------------------------------------------- spells
function cast(d) {
  const v = voice(playerAt(d), { send: 0.5 }); if (!v) return;
  const t = ctx.currentTime + 0.005;
  // staff swing: short airy whoosh
  const p = N(v, 'pink', t, t + 0.6), bp = F(v, 'bandpass', 400, 1.4), g = G(v);
  bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(2400, t + 0.12); bp.frequency.exponentialRampToValueAtTime(900, t + 0.32);
  chain(p, bp, g, v.out); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.32, t + 0.07); g.gain.setTargetAtTime(0, t + 0.09, 0.07);
  // charge: a small rising tone with a little FM sheen; ends higher when more charges remain
  const top = semi(C5, [0, 4, 7, 9][clamp(d.charges ?? 2, 0, 3)]);
  const o = O(v, 'sine', top / 2, t, t + 0.9), m = O(v, 'sine', top, t, t + 0.9), mg = G(v, top * 0.5), og = G(v);
  o.frequency.setValueAtTime(top / 2, t); o.frequency.exponentialRampToValueAtTime(top, t + 0.18);
  m.frequency.setValueAtTime(top, t); m.frequency.exponentialRampToValueAtTime(top * 2, t + 0.18);
  mg.gain.setTargetAtTime(top * 0.05, t + 0.05, 0.08);
  chain(m, mg, o.frequency); chain(o, og, v.out);
  og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(0.07, t + 0.16); og.gain.setTargetAtTime(0, t + 0.18, 0.09);
  glitter(v, v.out, t + 0.12, 0.2, 3, [top * 2, top * 3, top * 4].filter((x) => x < 5000), 0.025, { tau: 0.04, skew: 1 });
  commit(v);
}
function sunLaunch(d) {
  const old = flights.get(d.id); if (old) kill(old, ctx.currentTime);
  const v = voice(null, { send: 0.35 }); if (!v) return;
  const t = ctx.currentTime + 0.005, dur = clamp(d.dur ?? 0.8, 0.15, 3), arc = d.arc ?? 1.5;
  const pan = at(v, d.x, d.y, d.z, 4); v.out.connect(pan);
  const pos = (k) => [d.x + (d.tx - d.x) * k, d.y + (d.ty - d.y) * k + 4 * arc * k * (1 - k), d.z + (d.tz - d.z) * k];
  if (pan.positionX) {   // the sound travels with the sun along its parabola
    const M = 32, cx = new Float32Array(M), cy = new Float32Array(M), cz = new Float32Array(M);
    for (let i = 0; i < M; i++) [cx[i], cy[i], cz[i]] = pos(i / (M - 1));
    pan.positionX.setValueCurveAtTime(cx, t, dur); pan.positionY.setValueCurveAtTime(cy, t, dur); pan.positionZ.setValueCurveAtTime(cz, t, dur);
  } else pan.setPosition(...pos(1));
  const e = t + dur;
  // warm whoosh, brightest at the top of the arc
  const p = N(v, 'pink', t, e + 0.4), bp = F(v, 'bandpass', 700, 1.3), g = G(v);
  bp.frequency.setValueAtTime(700, t); bp.frequency.exponentialRampToValueAtTime(1700, t + dur * 0.45); bp.frequency.exponentialRampToValueAtTime(800, e);
  chain(p, bp, g, v.out); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.28, t + 0.07); g.gain.setValueAtTime(0.28, e - 0.12); g.gain.linearRampToValueAtTime(0.12, e); g.gain.setTargetAtTime(0, e, 0.06);
  // warm tone whose pitch follows the height (up a fourth, then back down)
  const tri = O(v, 'triangle', 330, t, e + 0.4), lp = F(v, 'lowpass', 1400), tg = G(v);
  tri.frequency.setValueAtTime(330, t); tri.frequency.exponentialRampToValueAtTime(440, t + dur * 0.5); tri.frequency.exponentialRampToValueAtTime(311, e);
  chain(tri, lp, tg, v.out); tg.gain.setValueAtTime(0, t); tg.gain.linearRampToValueAtTime(0.05, t + 0.1); tg.gain.setValueAtTime(0.05, e - 0.1); tg.gain.setTargetAtTime(0, e - 0.1, 0.06);
  // sparkles trailing behind it
  glitter(v, v.out, t + 0.03, dur, Math.max(4, Math.round(dur * 10)), [2093, 2349, 2637, 3136, 3520, 4186], 0.03, { tau: 0.04, skew: 1 });
  commit(v); flights.set(d.id, v);
  v.last.addEventListener('ended', () => { if (flights.get(d.id) === v) flights.delete(d.id); });
}
function sunLand(d) {
  const now = ctx.currentTime;
  const fl = flights.get(d.id); if (fl) { kill(fl, now, 0.03); flights.delete(d.id); }
  bloom(d, now + 0.005);
  startBurn(d, now + 0.005);
}
function bloom(d, t) {
  const v = voice(null, { send: 0.6 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y + 0.3, d.z, 4));
  // low round thump
  const o = O(v, 'sine', 110, t, t + 0.9), og = G(v);
  o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.25); chain(o, og, v.out); perc(og.gain, t, 0.008, 0.28, 0.11);
  // soft air bloom
  const b = N(v, 'pink', t, t + 1.2), lp = F(v, 'lowpass', 200, 0.6), bg = G(v);
  lp.frequency.setValueAtTime(200, t); lp.frequency.exponentialRampToValueAtTime(1000, t + 0.06); lp.frequency.exponentialRampToValueAtTime(260, t + 0.6);
  chain(b, lp, bg, v.out); bg.gain.setValueAtTime(0, t); bg.gain.linearRampToValueAtTime(0.25, t + 0.035); bg.gain.setTargetAtTime(0, t + 0.04, 0.14);
  // bright shimmer: a C-major spread rippling in
  [1046.5, 1568, 2093, 2637].forEach((f, i) => {
    const s = O(v, 'sine', f * rnd(0.998, 1.002), t, t + 3), sg = G(v); chain(s, sg, v.out); perc(sg.gain, t + 0.015 + i * 0.03, 0.01, 0.03 - i * 0.004, 0.55);
  });
  glitter(v, v.out, t + 0.05, 0.9, 7, [2637, 3136, 3520, 4186], 0.025, { tau: 0.05 });
  commit(v);
}

// burning loop: a cozy little fire made of light (crackle + soft roar + a faint fifth hum), one per sun id
function startBurn(d, t) {
  stopBurn(d.id, t, 0.05);
  if (suns.size >= 4) { const [oid] = suns.keys(); stopBurn(oid, t, 0.1); }   // never more than the game's 3 (+1 spare)
  const life = d.life ?? 7, fade = d.fade ?? 1.6;
  const s = { id: d.id, nodes: [], srcs: [], end: 0, last: null, dead: false };
  const pan = track(s, A.panner(d.x, d.y + 0.3, d.z, out, { ref: 4, rolloff: 1, max: 80 }));
  const g = G(s, 0), flick = G(s, 1), send = G(s, 0.25);
  chain(flick, g, pan); g.connect(send); send.connect(verbSend);
  const end = t + life + fade + 1.5;
  // crackle
  const c = CR(s, t, end, rnd(0.85, 1.15)), hp = F(s, 'highpass', 900), lp = F(s, 'lowpass', 4800), cg = G(s, 0.06);
  chain(c, hp, lp, cg, flick);
  // soft roar, breathing slowly
  const r = N(s, 'pink', t, end), rlp = F(s, 'lowpass', 420, 0.5), rg = G(s, 0.1), lfo = O(s, 'sine', rnd(0.25, 0.4), t, end), lg = G(s, 0.04);
  chain(lfo, lg, rg.gain); chain(r, rlp, rg, flick);
  // a faint warm hum of light (C4 + G4 beating gently)
  const h1 = O(s, 'sine', 261.6, t, end), h2 = O(s, 'sine', 392.4 + rnd(-0.6, 0.6), t, end), hg = G(s, 0.009);
  h1.connect(hg); h2.connect(hg); hg.connect(flick);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(BURN, t + 0.6);
  g.gain.setValueAtTime(BURN, t + life); g.gain.linearRampToValueAtTime(BURN * 0.3, t + life + fade);   // dims with the light
  g.gain.linearRampToValueAtTime(0, t + life + fade + 1.2);                                    // safety: ends even if sunOut never arrives
  s.g = g; s.flick = flick;
  s.last.onended = () => cleanupBurn(s);
  suns.set(d.id, s);
}
function cleanupBurn(s) {
  if (s.dead) return; s.dead = true;
  for (const n of s.nodes) { try { n.disconnect(); } catch { /* */ } }
  if (suns.get(s.id) === s) suns.delete(s.id);
}
function stopBurn(id, t, tau = 0.12) {
  const s = suns.get(id); if (!s || s.dead) return;
  suns.delete(id);
  hold(s.g.gain, t); s.g.gain.setTargetAtTime(0, t, tau);
  for (const n of s.srcs) { try { n.stop(t + tau * 7); } catch { /* */ } }
}
function sunSputter(d) {
  const t = ctx.currentTime + 0.005, dur = 1.2, s = suns.get(d.id);
  // irregular flicker of the burning loop itself
  if (s && !s.dead) {
    const p = s.flick.gain; hold(p, t); let ti = t;
    while (ti < t + dur) { ti += rnd(0.04, 0.16); p.linearRampToValueAtTime(Math.random() < 0.5 ? rnd(0.15, 0.5) : rnd(1.1, 1.6), ti); }
    p.linearRampToValueAtTime(1, ti + 0.1);
  }
  const v = voice(null, { send: 0.3 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y + 0.3, d.z, 4));
  const c = CR(v, t, t + dur + 0.3, rnd(1.5, 1.8)), bp = F(v, 'bandpass', 2300, 0.7), lp = F(v, 'lowpass', 4500),
    b = N(v, 'brown', t, t + dur + 0.3), blp = F(v, 'lowpass', 380), bg = G(v, 1.4), gate = G(v, 0);
  chain(c, bp, lp, gate); chain(b, blp, bg, gate); gate.connect(v.out);
  // gate: bursts of random length/level with random gaps (no clicks: short ramps)
  let ti = t; gate.gain.setValueAtTime(0, t);
  while (ti < t + dur) {
    const on = rnd(0.03, 0.14), lvl = rnd(0.15, 0.45) * (1 - 0.5 * (ti - t) / dur);
    gate.gain.linearRampToValueAtTime(lvl, ti + 0.008); gate.gain.setValueAtTime(lvl, ti + on); gate.gain.linearRampToValueAtTime(0, ti + on + 0.012);
    ti += on + 0.012 + rnd(0.02, 0.15);
  }
  commit(v);
}
function sunOut(d) {
  const t = ctx.currentTime + 0.005;
  const fl = flights.get(d.id); if (fl) { kill(fl, t, 0.03); flights.delete(d.id); }
  stopBurn(d.id, t, 0.1);
  const v = voice(null, { send: 0.45 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y + 0.3, d.z, 4));
  // fizzle: crackle and a soft hiss falling in pitch
  const c = CR(v, t, t + 0.9, 1.3), bp = F(v, 'bandpass', 3000, 0.8), cg = G(v);
  bp.frequency.setValueAtTime(3000, t); bp.frequency.exponentialRampToValueAtTime(1100, t + 0.6);
  chain(c, bp, cg, v.out); perc(cg.gain, t, 0.02, 0.3, 0.2);
  const w = N(v, 'pink', t, t + 0.9), hb = F(v, 'bandpass', 3800, 2.5), hg = G(v);
  hb.frequency.setValueAtTime(3800, t); hb.frequency.exponentialRampToValueAtTime(900, t + 0.5); chain(w, hb, hg, v.out); perc(hg.gain, t, 0.015, 0.24, 0.12);
  // sigh: a breath of air and a gently falling tone
  const s = N(v, 'pink', t, t + 1.6), slp = F(v, 'lowpass', 1400, 0.6), sg = G(v);
  slp.frequency.setValueAtTime(1400, t); slp.frequency.exponentialRampToValueAtTime(240, t + 1.0);
  chain(s, slp, sg, v.out); sg.gain.setValueAtTime(0, t); sg.gain.linearRampToValueAtTime(0.4, t + 0.2); sg.gain.setTargetAtTime(0, t + 0.25, 0.22);
  const o = O(v, 'sine', 523, t, t + 1.6), og = G(v);
  o.frequency.setValueAtTime(523, t); o.frequency.exponentialRampToValueAtTime(262, t + 0.9); chain(o, og, v.out);
  og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(0.08, t + 0.12); og.gain.setTargetAtTime(0, t + 0.2, 0.22);
  commit(v);
}
function deny(d) {
  const v = voice(playerAt(d), { send: 0.15 }); if (!v) return;
  const t = ctx.currentTime + 0.005;
  // two dull puffs of air: the staff is empty
  [[0, 0.15], [0.1, 0.085]].forEach(([dt, a]) => {
    const p = N(v, 'pink', t + dt, t + dt + 0.4), lp = F(v, 'lowpass', 750 - dt * 2000, 0.6), g = G(v); chain(p, lp, g, v.out); perc(g.gain, t + dt, 0.01, a, 0.05);
  });
  const o = O(v, 'triangle', 196, t, t + 0.5), lp = F(v, 'lowpass', 480), g = G(v);
  o.frequency.setValueAtTime(196, t); o.frequency.exponentialRampToValueAtTime(123, t + 0.16); chain(o, lp, g, v.out); perc(g.gain, t, 0.01, 0.06, 0.07);
  commit(v);
}

// ---------------------------------------------------------------- lantern
function lantern(d) {
  const v = voice(null, { send: 0.45 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 4));
  const t = ctx.currentTime + 0.005;
  // whoomp: a rush of air as the flame catches
  const p = N(v, 'pink', t, t + 1.0), lp = F(v, 'lowpass', 150, 0.8), g = G(v);
  lp.frequency.setValueAtTime(150, t); lp.frequency.exponentialRampToValueAtTime(1100, t + 0.1); lp.frequency.exponentialRampToValueAtTime(380, t + 0.5);
  chain(p, lp, g, v.out); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.55, t + 0.06); g.gain.setTargetAtTime(0, t + 0.08, 0.14);
  const o = O(v, 'sine', 70, t, t + 0.8), og = G(v); o.frequency.setValueAtTime(65, t); o.frequency.exponentialRampToValueAtTime(100, t + 0.1);
  chain(o, og, v.out); og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(0.16, t + 0.05); og.gain.setTargetAtTime(0, t + 0.07, 0.1);
  // glassy ting
  const tt = t + 0.1;
  [[1568, 0.06, 0.5], [1568 * 2.32, 0.02, 0.3], [1568 * 4.25, 0.005, 0.15]].forEach(([f, a, tau]) => {
    const s = O(v, 'sine', f, tt, tt + tau * 7), sg = G(v); chain(s, sg, v.out); perc(sg.gain, tt, 0.002, a, tau);
  });
  // a brief crackle settling
  const c = CR(v, t + 0.14, t + 1.3, rnd(1.0, 1.25)), cb = F(v, 'bandpass', 2400, 0.6), cg = G(v);
  chain(c, cb, cg, v.out); cg.gain.setValueAtTime(0, t + 0.14); cg.gain.linearRampToValueAtTime(0.12, t + 0.22); cg.gain.setTargetAtTime(0, t + 0.3, 0.22);
  commit(v);
}

// spores: a soft airy puff and a few tiny high twinkles from C major pentatonic, as glowing spores float up
function spores(d) {
  const v = voice(null, { send: 0.5, prio: 0 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 3));
  const t = ctx.currentTime + 0.005;
  const p = N(v, 'pink', t, t + 0.9), bp = F(v, 'bandpass', 1800, 0.7), g = G(v);
  bp.frequency.setValueAtTime(900, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 0.35);
  chain(p, bp, g, v.out); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.09, t + 0.05); g.gain.setTargetAtTime(0, t + 0.1, 0.18);
  [0, 4, 7, 9, 12].sort(() => Math.random() - 0.5).slice(0, 3).forEach((st, i) => {
    const tt = t + 0.08 + i * rnd(0.07, 0.13), f = 2093 * Math.pow(2, st / 12), o = O(v, 'sine', f, tt, tt + 0.9), og = G(v);
    chain(o, og, v.out); perc(og.gain, tt, 0.003, 0.025, 0.22);
  });
  commit(v);
}

// ---------------------------------------------------------------- critters
// rabbit warning thump: a soft low knock on the ground
function thump(d) {
  const v = voice(null, { send: 0.4, prio: 0 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 3)); const t = ctx.currentTime + 0.005;
  const o = O(v, 'sine', 95, t, t + 0.3), og = G(v); o.frequency.exponentialRampToValueAtTime(55, t + 0.12); chain(o, og, v.out); perc(og.gain, t, 0.004, 0.32, 0.05);
  const b = N(v, 'brown', t, t + 0.2), lp = F(v, 'lowpass', 300), bg = G(v); chain(b, lp, bg, v.out); perc(bg.gain, t, 0.003, 0.35, 0.03);
  commit(v);
}
// frog "rib-bit": two buzzy syllables, a pulse train through two formants; each frog has its own pitch
function croak(d) {
  const v = voice(null, { send: 0.45, prio: 0 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 3)); const t0 = ctx.currentTime + 0.01, k = d.pitch || 1;
  [[0, 0.085, 1], [0.15, 0.11, 0.92]].forEach(([dt, len, bend]) => {
    const t = t0 + dt, o = O(v, 'sawtooth', 26 * k, t, t + len + 0.05); o.frequency.setValueAtTime(30 * k, t); o.frequency.linearRampToValueAtTime(24 * k * bend, t + len);
    const f1 = F(v, 'bandpass', 620 * k, 4), f2 = F(v, 'bandpass', 1500 * k, 5), g = G(v), g2 = G(v);
    o.connect(f1); o.connect(f2); f1.connect(g); f2.connect(g2); g2.gain.value = 0.6; g2.connect(g); g.connect(v.out);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 0.012); g.gain.setValueAtTime(0.5, t + len - 0.02); g.gain.linearRampToValueAtTime(0, t + len);
  });
  commit(v);
}
// a frog diving in: one rising bubble "plip" over a little splash
function plop(d) {
  const v = voice(null, { send: 0.5, prio: 0 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 3)); const t = ctx.currentTime + 0.005;
  const o = O(v, 'sine', 380, t, t + 0.2), og = G(v); o.frequency.exponentialRampToValueAtTime(1300, t + 0.05); chain(o, og, v.out); perc(og.gain, t, 0.002, 0.22, 0.035);
  const n = N(v, 'white', t, t + 0.3), hp = F(v, 'bandpass', 2600, 0.8), ng = G(v); chain(n, hp, ng, v.out); perc(ng.gain, t + 0.01, 0.004, 0.08, 0.06);
  commit(v);
}
// owl: "hoo … hoo-hoo … hooooo", soft breathy tones that the forest echoes
function hoot(d) {
  const v = voice(null, { send: 0.9, prio: 1 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 6)); const t0 = ctx.currentTime + 0.01, f0 = rnd(360, 400);
  [[0, 0.3, 1], [0.62, 0.14, 1.02], [0.82, 0.14, 1.02], [1.2, 0.75, 0.97]].forEach(([dt, len, ff]) => {
    const t = t0 + dt, f = f0 * ff, o = O(v, 'sine', f, t, t + len + 0.2), o2 = O(v, 'sine', f * 2, t, t + len + 0.2), g = G(v), g2 = G(v);
    o.frequency.setValueAtTime(f * 0.94, t); o.frequency.linearRampToValueAtTime(f, t + 0.06); o.frequency.linearRampToValueAtTime(f * 0.93, t + len);
    o2.frequency.setValueAtTime(f * 1.88, t); o2.frequency.linearRampToValueAtTime(f * 2, t + 0.06); o2.frequency.linearRampToValueAtTime(f * 1.86, t + len);
    chain(o, g, v.out); chain(o2, g2, v.out);
    for (const [gg, a] of [[g, 0.16], [g2, 0.025]]) { gg.gain.setValueAtTime(0, t); gg.gain.linearRampToValueAtTime(a, t + 0.05); gg.gain.setValueAtTime(a, t + len - 0.06); gg.gain.linearRampToValueAtTime(0, t + len + 0.05); }
    const b = N(v, 'pink', t, t + len + 0.1), bp = F(v, 'bandpass', f, 3), bg = G(v); chain(b, bp, bg, v.out);
    bg.gain.setValueAtTime(0, t); bg.gain.linearRampToValueAtTime(0.05, t + 0.05); bg.gain.linearRampToValueAtTime(0, t + len);
  });
  commit(v);
}
// owl taking off: a few soft whumps of wings
function flap(d) {
  const v = voice(null, { send: 0.4, prio: 0 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 4)); const t0 = ctx.currentTime + 0.01;
  for (let i = 0; i < 5; i++) { const t = t0 + i * 0.16, n = N(v, 'pink', t, t + 0.15), lp = F(v, 'lowpass', 700), g = G(v); chain(n, lp, g, v.out); perc(g.gain, t, 0.02, 0.18 * (1 - i * 0.15), 0.05); }
  commit(v);
}
// fox: a short raspy yip (sometimes two)
function yip(d) {
  const v = voice(null, { send: 0.7, prio: 1 }); if (!v) return;
  v.out.connect(at(v, d.x, d.y, d.z, 6)); const t0 = ctx.currentTime + 0.01, n = Math.random() < 0.5 ? 1 : 2;
  for (let i = 0; i < n; i++) {
    const t = t0 + i * 0.32, f = rnd(620, 720), o = O(v, 'sawtooth', f, t, t + 0.22), bp = F(v, 'bandpass', 1400, 1.5), g = G(v);
    o.frequency.setValueAtTime(f * 0.8, t); o.frequency.linearRampToValueAtTime(f, t + 0.03); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.18);
    chain(o, bp, g, v.out); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.14, t + 0.015); g.gain.setTargetAtTime(0, t + 0.08, 0.05);
    const h = N(v, 'white', t, t + 0.15), hb = F(v, 'bandpass', 3000, 1), hg = G(v); chain(h, hb, hg, v.out); perc(hg.gain, t, 0.01, 0.04, 0.05);
  }
  commit(v);
}

// ---------------------------------------------------------------- install
export function install(audio) {
  A = audio; ctx = audio.ctx;
  out = ctx.createGain(); out.gain.value = 1; out.connect(audio.buses.sfx);
  verbSend = ctx.createGain(); verbSend.gain.value = 1; verbSend.connect(audio.reverb);
  playerVerb = ctx.createGain(); playerVerb.gain.value = 0.1; playerVerb.connect(verbSend);   // player sounds: a bit more space in the dark
  playerPan = audio.panner(0, 0, 0, out, { ref: 5, rolloff: 1, max: 80 });
  crackleBuf = makeCrackle(3);
  const on = (ev, fn) => audio.on(ev, (d) => { if (d) fn(d); });
  on('step', step); on('jump', jump); on('land', land);
  on('orb', orb); on('finale', finale);
  on('cast', cast); on('sunLaunch', sunLaunch); on('sunLand', sunLand); on('sunSputter', sunSputter); on('sunOut', sunOut); on('deny', deny);
  on('lantern', lantern);
  on('spores', spores);
  on('thump', thump); on('croak', croak); on('plop', plop); on('hoot', hoot); on('flap', flap); on('yip', yip);
  on('mode', (d) => {
    const t = ctx.currentTime;
    playerVerb.gain.setTargetAtTime(d.mode === 'dark' ? 0.2 : 0.1, t, 0.5);
    // the game resets every sun on a mode change without sending sunOut: silence them here
    for (const id of [...suns.keys()]) stopBurn(id, t, 0.3);
    for (const [id, v] of flights) { kill(v, t, 0.1); flights.delete(id); }
  });
}

// ---------------------------------------------------------------- demo scenario (54 s)
export function demo() {
  const tl = [];
  // player path: z = 20 at t = 0; walk 0.5–4.5 s (1.8 m/s), pause, run 5–9 s (4.2 m/s) over the stream stones (|z| < 2),
  // stand at z = −4 for the jumps, orbs and spells, then walk on in the dark at the end. Camera 6 m behind, 3 m up.
  const pz = (t) => t < 0.5 ? 20 : t < 4.5 ? 20 - 1.8 * (t - 0.5) : t < 5 ? 12.8 : t < 9 ? 12.8 - 4.2 * (t - 5) : t < 49 ? -4 : t < 52 ? -4 - 1.8 * (t - 49) : -9.4;
  const speed = (t) => (t >= 0.5 && t < 4.5) || (t >= 49 && t < 52) ? 1.8 : t >= 5 && t < 9 ? 4.2 : 0;
  for (let t = 0.6; t < 4.5; t += 1 / 3) tl.push([t, 'step', { run: false, speed: 1.8, surface: 'ground', x: 0, y: 0, z: pz(t) }]);
  for (let t = 5.1; t < 9; t += 1 / 3.8) { const z = pz(t); tl.push([t, 'step', { run: true, speed: 4.2, surface: Math.abs(z) < 2 ? 'stone' : 'ground', x: 0, y: 0, z }]); }
  tl.push([10.5, 'jump', { x: 0, y: 0, z: -4 }], [11.05, 'land', { impact: 6, surface: 'ground', x: 0, y: 0, z: -4 }]);
  tl.push([12.5, 'jump', { x: 0, y: 0, z: -4 }], [13.1, 'land', { impact: 7.5, surface: 'stone', x: 0, y: 0, z: -4 }]);
  const orbAt = [15, 16.6, 18.2, 20.5];
  tl.push([15, 'orb', { n: 1, total: 10, x: 0.4, y: 1, z: -4.6 }], [16.6, 'orb', { n: 2, total: 10, x: -0.5, y: 1, z: -4.5 }], [18.2, 'orb', { n: 3, total: 10, x: 0.3, y: 1, z: -4.7 }]);
  tl.push([20.5, 'orb', { n: 10, total: 10, x: 0, y: 1, z: -4.6 }], [20.5, 'finale', { x: 0, y: 0, z: -4 }]);
  tl.push([28, 'mode', { mode: 'dark' }]);
  const tip = { x: 0.4, y: 1.6, z: -4.3 };
  const throwSun = (t, id, tx, tz, charges) => {
    const dist = Math.hypot(tx - tip.x, tz - tip.z), dur = 0.35 + dist / 20, arc = 1 + dist * 0.1, tl0 = t + 0.16 + dur;
    tl.push([t, 'cast', { ...tip, charges, dist }], [t + 0.16, 'sunLaunch', { id, ...tip, tx, ty: 0.5, tz, dur, arc }],
      [tl0, 'sunLand', { id, x: tx, y: 0.5, z: tz, life: 7, fade: 1.6 }], [tl0 + 5.8, 'sunSputter', { id, x: tx, y: 0.5, z: tz }], [tl0 + 8.6, 'sunOut', { id, x: tx, y: 0.5, z: tz }]);
  };
  throwSun(29.5, 1, -6, -14, 2);      // sun A, front-left
  throwSun(33, 1001, 5, -11, 1);      // sun B, front-right
  tl.push([45.5, 'deny', tip], [47.5, 'lantern', { x: 2.5, y: 1.7, z: -7 }]);
  for (let t = 49.2; t < 52; t += 1 / 3) tl.push([t, 'step', { run: false, speed: 1.8, surface: 'ground', x: 0, y: 0, z: pz(t) }]);
  tl.sort((a, b) => a[0] - b[0]);
  const sz = 0.45 * Math.sin(1.3);   // stream centre line at x = 0
  return {
    duration: 54, timeline: tl,
    tick: (t) => {
      const z = pz(t), air = (t > 10.5 && t < 11.05) || (t > 12.5 && t < 13.1);
      return { t, dt: 0.05, mode: t >= 28 ? 'dark' : 'dusk', collected: t < 15 ? 0 : t < 20.5 ? orbAt.filter((x) => x <= t).length : 10,
        player: { x: 0, y: air ? 0.8 : 0, z, speed: speed(t), grounded: !air }, cam: { x: 0, y: 3, z: z + 6 }, camFwd: [0, -0.35, -1],
        stream: { x: 0, z: sz, dist: Math.abs(z - sz) } };
    },
  };
}
