// Ambience: a living night forest. Wind + leaf rustle, a cricket/katydid chorus, the babbling stream, sparse night
// animals (owl, frogs, evening birds), the Pitch Black atmosphere (low drone, far creaks), the finale "wake-up" and a
// faint shimmer near the glowing mushrooms. Pure Web Audio, no files. Contract: tools/AUDIO-CONTRACT.md.
//
// Design: a handful of long-running layers driven by control-rate automation (every 0.1 s, setTargetAtTime), plus
// gate/frequency automation on always-running nodes for the many tiny events (leaf grains, chirps, bubbles), so the
// frequent sounds create no nodes at all. Only the rare animal calls build short voices (≤ 8 at once) that stop and
// disconnect themselves. All timing comes from ctx.currentTime and `tick` (0.3 s look-ahead), so it renders the same
// on an OfflineAudioContext.

const LA = 0.3;            // scheduling look-ahead (s)
const CTL = 0.1;           // control-rate step (s)
const MAX_VOICES = 8;      // short event voices (animals) alive at once
let CLEARING = { x: 0, z: -33.5 };   // replaced by the map's clearing (the 'world' event)
const classicStreamZ = (x) => 1.2 * Math.sin(x * 0.11) + 0.45 * Math.sin(x * 0.31 + 1.3);   // only for demo() renders

// levels (linear gains into the ambience bus, which is 0.7; `bed` and the insect voice amps are scaled by `insects`)
const LV = { wind: 0.3, air: 0.25, drone: 0.12, hollow: 0.05, leaf: 0.22, insects: 10, bed: 0.008, stream: 0.5, bubble: 0.04,
  hum: 0.02, owl: 0.075, frog: 0.6, bird: 0.15, creak: 0.6 };

function rng(seed) {   // mulberry32: reproducible renders
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const wander = (t, s) => 0.5 * Math.sin(t * 0.131 + s * 1.7) + 0.3 * Math.sin(t * 0.297 + s * 4.1) + 0.2 * Math.sin(t * 0.0713 + s * 2.3);
const pulseCurve = (th, p) => { const n = 512, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.pow(Math.max(0, (x - th) / (1 - th)), p); } return c; };

// insect voices: 'chirp' = a few pulses then silence (field / ground crickets), 'trill' = long pulsed trills (tree
// crickets), 'katydid' = raspy band-passed-noise syllables. `dark: true` voices keep singing in Pitch Black.
const INSECTS = [
  { kind: 'chirp', f: 4400, rate: 30, n: [3, 4], per: [0.55, 0.8], th: 0, p: 1.5, amp: 0.05, dark: true },
  { kind: 'chirp', f: 4850, rate: 27, n: [3, 5], per: [0.65, 1.0], th: 0, p: 1.5, amp: 0.045, dark: true },
  { kind: 'chirp', f: 5250, rate: 34, n: [2, 3], per: [0.4, 0.62], th: 0.1, p: 1.5, amp: 0.035 },
  { kind: 'trill', f: 3300, rate: 48, len: [1.5, 5], gap: [0.8, 3.5], th: 0, p: 1.2, amp: 0.028, dark: true },
  { kind: 'trill', f: 3700, rate: 55, len: [2, 6], gap: [1.5, 5], th: 0, p: 1.2, amp: 0.022 },
  { kind: 'katydid', f: 4900, q: 4, rate: 8, n: [2, 3], per: [1.2, 2.0], th: 0.3, p: 1.6, amp: 0.065, tree: true },
  { kind: 'katydid', f: 5600, q: 4, rate: 9.5, n: [2, 4], per: [1.4, 2.4], th: 0.3, p: 1.6, amp: 0.05, tree: true },
  { kind: 'chirp', f: 5900, rate: 40, n: [1, 2], per: [0.25, 1.4], th: 0.2, p: 2, amp: 0.025 },   // irregular ticker
];

export function install(audio) {
  const ctx = audio.ctx, R = rng(0x5eed1e), rr = (a, b) => a + (b - a) * R();
  const t0 = ctx.currentTime;

  // ---- state ----
  let P = { x: 0, y: 0, z: 30, speed: 0 }, C = { x: 0, z: 35 }, S = { x: 0, z: 0, dist: 30 }, started = false;
  let G = null;   // gust strength sent by the game (tick.gust), null in offline renders
  let RAIN = 0;   // rain strength 0..1 (tick.rain)
  let dark = false, daylight = 0, mix = 0, lastCtl = t0, nextCtl = t0, finaleT = -1e9;
  const st = { g: 0, fin: 0, near: 0 };   // control-rate values shared with the per-tick schedulers

  // ---- tiny node helpers ----
  const gain = (v, dest) => { const g = ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; };
  const filt = (type, f, q, dest) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (dest) b.connect(dest); return b; };
  const osc = (type, f, dest) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; if (dest) o.connect(dest); return o; };
  const pan = (p, dest) => { const s = ctx.createStereoPanner(); s.pan.value = p; s.connect(dest); return s; };
  const shaper = (curve) => { const w = ctx.createWaveShaper(); w.curve = curve; return w; };
  const loop = (buf, dest, offset = 0, rate = 1) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
    s.playbackRate.value = rate; s.connect(dest); s.start(t0, offset % buf.duration); return s; };
  // control-rate glide; skips no-op updates so idle layers don't pile up automation events
  const to = (param, v, T, tc = 0.15) => { if (param._v !== undefined && Math.abs(param._v - v) <= Math.abs(v) * 0.003 + 1e-6) return;
    param._v = v; param.setTargetAtTime(v, T, tc); };
  const pos = (p, x, y, z, T, tc) => { if (!p.positionX) return p.setPosition(x, y, z); to(p.positionX, x, T, tc); to(p.positionY, y, T, tc); to(p.positionZ, z, T, tc); };

  const out = gain(1, audio.buses.ambience);
  const send = gain(1, audio.reverb);
  const sendOf = (src, amt) => src.connect(gain(amt, send));
  const pink = audio.noise('pink', 8), white = audio.noise('white', 4), brown = audio.noise('brown', 8);

  // ================= rain =================
  // a hiss of drops on leaves (pink noise, band-limited, wide) + a softer low patter; both follow the shower (tick.rain)
  const rainG = gain(0, out), rainHp = filt('highpass', 700, 0.5), rainLp = filt('lowpass', 7500, 0.5, rainG); rainHp.connect(rainLp);
  loop(pink, rainHp, 3.3, 1.0); loop(pink, pan(0.6, rainHp), 6.1, 0.93);
  const patG = gain(0, out), patBp = filt('bandpass', 380, 0.9, patG); loop(brown, patBp, 2.7);

  // ================= wind =================
  // two decorrelated pink-noise beds panned wide, low-passed; gusts open the filters, lift the level, add an airy band
  // that sweeps across the stereo field, and shake leaves (grains below). Pitch Black adds a low drone + hollow whistle.
  const windBus = gain(1, out); sendOf(windBus, 0.12);
  const wind = [-0.8, 0.8].map((p, i) => {
    const g = gain(0, pan(p, windBus)), lp = filt('lowpass', 500, 0.5, g), hp = filt('highpass', 90, 0.7, lp);
    loop(pink, hp, 0.5 + i * 3.7, i ? 0.93 : 1); return { g, lp };
  });
  const airPan = pan(0, windBus), airG = gain(0, airPan), airBp = filt('bandpass', 1400, 0.8, airG); loop(pink, airBp, 5.1, 1.07);
  const droneG = gain(0, windBus), droneLp = filt('lowpass', 150, 0.8, droneG); loop(brown, droneLp, 1.3);
  const hollowG = gain(0, pan(-0.35, windBus)), hollowBp = filt('bandpass', 230, 14, hollowG); loop(white, hollowBp, 2.2);
  const gusts = []; let nextGust = t0 + rr(2.5, 5);
  const gustAt = (T) => {
    let g = 0, side = 0;
    for (const u of gusts) { const x = T - u.t; if (x < 0 || x > u.len) continue;
      const e = x < u.rise ? smooth(0, u.rise, x) : x < u.rise + u.hold ? 1 : 1 - smooth(u.rise + u.hold, u.len, x);
      g += e * u.amp; side += e * u.amp * u.side * (1 - (2 * x) / u.len); }
    return [Math.min(1.2, g), side];
  };

  // ---- leaves: 5 always-running band-passed noise channels across the stereo field; a "grain" is a 15–90 ms gate ----
  const leafBus = gain(1, out); sendOf(leafBus, 0.2);
  const leaves = [-0.9, -0.45, 0, 0.45, 0.9].map((p, i) => {
    const vca = gain(0, pan(p, leafBus)), bp = filt('bandpass', 3000, 1.1, vca); loop(white, bp, i * 0.73); return { vca, bp, busy: 0 };
  });
  let nextLeaf = t0 + 1;

  // ================= insects =================
  // each voice: carrier (sine, or band-passed noise for katydids) × pulse LFO (sine through a shaper) × gate, placed in
  // the world with an HRTF panner. Chirps/trills are gate automation aligned to the LFO so every pulse is whole.
  const insBus = gain(1), shelf = filt('highshelf', 4200, 0.7), insOut = gain(LV.insects, out);
  shelf.gain.value = 0; insBus.connect(shelf).connect(insOut); sendOf(insOut, 0.3);
  const insects = INSECTS.map((d, i) => {
    let head;
    if (d.q) { head = filt('bandpass', d.f, d.q); loop(white, head, 0.3 + i * 0.37); }
    else { head = osc('sine', d.f * rr(0.985, 1.015)); head.start(t0); }
    const pulse = gain(0), gate = gain(0); head.connect(pulse).connect(gate);
    const rate = d.rate * rr(0.95, 1.05), lfo = osc('sine', rate), lfoT = t0 + 0.05;
    lfo.connect(shaper(pulseCurve(d.th, d.p))).connect(pulse.gain); lfo.start(lfoT);
    const pn = audio.panner(0, -50, 0, insBus, { ref: 4, max: 90, rolloff: 1 }); gate.connect(pn);
    return { d, gate, tune: head.detune, pn, rate, lfoT, x: 0, y: -50, z: 0, state: 'rest', until: t0 + rr(0.3, 3), next: t0, hush: 0, inside: false, trill: null };
  });
  // a far, dense chorus: narrow noise bands with a fast shimmer, wide and wet, under the individual voices
  const bedBus = gain(0); bedBus.connect(insBus); sendOf(bedBus, 0.6);
  [[4050, 37, -0.75], [4600, 43, 0.75]].forEach(([f, r, p], i) => {
    const pg = gain(0.25, pan(p, bedBus)), bp = filt('bandpass', f, 9, pg); loop(white, bp, 1.1 + i * 1.9);
    const lfo = osc('sine', r); lfo.connect(shaper(pulseCurve(-0.3, 1.4))).connect(pg.gain); lfo.start(t0);
  });

  // ================= the stream =================
  // Water is bubbles, not swept noise: each tiny bubble rings as a short sine whose pitch rises as it reaches the surface
  // (small bubbles: high and short, big ones: low and longer). A few hundred of them a second are rendered once into a
  // seamless 8 s loop per source (cheap at run time), clustered so the flow surges a little. Under it a soft, slowly
  // breathing hiss for the spray, and a faint low body. Two sources on the stream line (nearest point ± 4 m), played at
  // slightly different rates so the loops never line up.
  function babble(seed, sec = 8) {
    const sr = ctx.sampleRate, n = Math.floor(sec * sr), d = new Float32Array(n), r = rng(seed);
    let clusters = Math.floor(sec * 38);
    while (clusters--) {
      const c0 = r() * sec, k = 1 + Math.floor(Math.pow(r(), 1.8) * 7);
      for (let j = 0; j < k; j++) {
        const big = r() < 0.08, f0 = big ? 300 + r() * 350 : 750 + Math.pow(r(), 1.3) * 3300;
        const tau = Math.min(0.035, Math.max(0.003, 9 / f0)) * (0.7 + 0.6 * r()), len = Math.floor(tau * 6 * sr);
        const rise = 0.25 + r() * 0.9, amp = (big ? 1.0 : 0.55) * (0.25 + 0.75 * r()) * (j ? 0.75 : 1);
        let i0 = Math.floor((c0 + j * (0.004 + r() * 0.03)) * sr), ph = r() * 6.283;
        for (let t = 0; t < len; t++) {
          const x = t / sr, f = f0 * (1 + rise * x / (tau * 6));
          ph += 6.283 * f / sr;
          d[(i0 + t) % n] += amp * Math.sin(ph) * (1 - Math.exp(-x / 0.0007)) * Math.exp(-x / tau);
        }
      }
    }
    let e = 0; for (let i = 0; i < n; i++) e += d[i] * d[i];
    const rms = Math.sqrt(e / n), k = 3.5 * rms, g = 0.12 / rms;   // soft-limit: no single bubble more than ~11 dB above the flow
    for (let i = 0; i < n; i++) d[i] = Math.tanh(d[i] / k) * k * g;
    const b = ctx.createBuffer(1, n, sr); b.copyToChannel(d, 0); return b;
  }
  const babbleBuf = babble(0x51ee);
  const streamBus = gain(1, out); sendOf(streamBus, 0.09);
  const rumble = filt('lowpass', 220, 0.7); loop(brown, rumble, 4.4);
  const sch = [0, 1].map((i) => {
    const mix = gain(0), pn = audio.panner(0, -50, 0, streamBus, { ref: 3, max: 60, rolloff: 1.2 }); mix.connect(pn);
    const bub = gain(1, mix), hp = filt('highpass', 240, 0.6, bub), soft = filt('lowpass', 5200, 0.5, hp);
    loop(babbleBuf, soft, i * 3.7, i ? 1.06 : 0.95);   // one shared loop, different offset and speed per source
    const hissG = gain(0.05, mix), hiss = filt('bandpass', 2600, 0.55, hissG);
    const src = ctx.createBufferSource(); src.buffer = white; src.loop = true; src.connect(hiss); src.start(t0, 0.9 + i * 1.6);
    rumble.connect(gain(0.01, mix));
    return { mix, pn, bub, hissG, hiss, s: i };
  });
  const bubbles = [0, 1, 2, 3].map((i) => { const g = gain(0, sch[i % 2].mix), o = osc('sine', 800, g); o.start(t0); return { g, o, busy: 0 }; });
  let nextBubble = t0 + 0.5;

  // ================= glowing-mushroom shimmer (clearing) =================
  const humG = gain(0), humPn = audio.panner(CLEARING.x, -50, CLEARING.z, out, { ref: 3, max: 40, rolloff: 1 }); humG.connect(humPn);
  const humTrem = gain(0.8, humG), humLp = filt('lowpass', 2400, 0.7, humTrem);
  [[523.25, 0.5], [523.9, 0.5], [784.4, 0.28], [1569, 0.06]].forEach(([f, a]) => { const o = osc('sine', f, gain(a, humLp)); o.start(t0); });
  { const l = osc('sine', 0.37); l.connect(gain(0.2, humTrem.gain)); l.start(t0); }
  sendOf(humG, 0.5);

  // ================= night animals (short voices) =================
  const animBus = gain(1, out), animSend = gain(1, send);
  let voices = 0;
  const voice = (nodes, srcs, end) => {
    voices++; srcs.forEach((s) => s.stop(end));
    srcs[0].onended = () => { voices--; nodes.forEach((n) => n.disconnect()); };
  };
  const around = (dmin, dmax, h0, h1) => { const a = rr(0, Math.PI * 2), d = rr(dmin, dmax);
    return [P.x + Math.cos(a) * d, (P.y || 0) + rr(h0, h1), P.z + Math.sin(a) * d]; };

  function owl(T, far) {   // two-tone hoot: "hoo … hoooo" (sometimes a soft lead-in), breathy onset
    const [x, y, z] = around(far ? 45 : 28, far ? 60 : 40, 6, 12);
    const pn = audio.panner(x, y, z, animBus, { ref: 14, max: 200, rolloff: 1 });
    const lp = filt('lowpass', far ? 600 : 1100, 0.7, pn), g = gain(0, lp), wet = gain(far ? 1 : 0.7, animSend); g.connect(wet);
    const o = osc('sine', 400, g), br = ctx.createBufferSource(), bg = gain(0, lp), bbp = filt('bandpass', 900, 1.5, bg);
    br.buffer = white; br.connect(bbp);
    const f = (far ? 345 : 395) * rr(0.97, 1.03), sl = far ? 1.3 : 1, A = LV.owl * (far ? 0.75 : 1);
    const notes = []; let s = T;
    if (R() < 0.35) { notes.push([s, 0.16 * sl, f * 0.95, 0.45]); s += 0.32 * sl; }
    notes.push([s, 0.3 * sl, f, 1]); s += 0.55 * sl;
    notes.push([s, 0.75 * sl, f * 0.86, 0.9]); const end = s + 0.75 * sl;
    for (const [s0, dur, fq, a] of notes) {
      o.frequency.setValueAtTime(fq * 0.9, s0); o.frequency.exponentialRampToValueAtTime(fq, s0 + 0.07); o.frequency.linearRampToValueAtTime(fq * 0.97, s0 + dur);
      g.gain.setValueAtTime(0, s0); g.gain.linearRampToValueAtTime(A * a, s0 + 0.06); g.gain.linearRampToValueAtTime(A * a * 0.8, s0 + dur - 0.1); g.gain.linearRampToValueAtTime(0, s0 + dur);
      bg.gain.setValueAtTime(0, s0); bg.gain.linearRampToValueAtTime(A * a * 0.07, s0 + 0.03); bg.gain.linearRampToValueAtTime(0, s0 + 0.2);
    }
    o.start(T); br.start(T, rr(0, 3));
    voice([o, br, g, bg, bbp, lp, pn, wet], [o, br], end + 0.05);
  }

  function bird(T) {   // a last evening song from the treetops: thrush-like held note + flourish, or a robin-ish carol
    const [x, y, z] = around(16, 28, 6, 11);
    const pn = audio.panner(x, y, z, animBus, { ref: 10, max: 120, rolloff: 1 });
    const g = gain(0, pn), wet = gain(0.6, animSend); g.connect(wet);
    const o = osc('sine', 2500, g), fm = osc('sine', rr(30, 45)), fmG = gain(0, o.frequency); fm.connect(fmG);
    const notes = []; let s = T;   // [start, dur, f0, f1, amp, fmDepth]
    if (R() < 0.5) {
      const f0 = rr(2100, 2600); notes.push([s, 0.42, f0, f0 * 0.98, 1, 0]); s += 0.5;
      const n = 5 + Math.floor(R() * 4), base = rr(3000, 3600);
      for (let k = 0; k < n; k++) { const fa = base * rr(0.85, 1.25); notes.push([s, 0.07, fa, fa * rr(0.8, 1.2), 0.6 - k * 0.04, rr(0, 120)]); s += rr(0.075, 0.1); }
    } else {
      const n = 3 + Math.floor(R() * 2);
      for (let k = 0; k < n; k++) { const fa = rr(2300, 2900); notes.push([s, 0.13, fa, fa * 1.18, 0.9, 60]); notes.push([s + 0.14, 0.12, fa * 1.12, fa * 0.92, 0.8, 60]); s += rr(0.42, 0.55); }
    }
    for (const [s0, dur, f0, f1, a, dep] of notes) {
      o.frequency.setValueAtTime(f0, s0); o.frequency.linearRampToValueAtTime(f1, s0 + dur);
      fmG.gain.setValueAtTime(dep, s0);
      g.gain.setValueAtTime(0, s0); g.gain.linearRampToValueAtTime(LV.bird * a, s0 + 0.012); g.gain.linearRampToValueAtTime(LV.bird * a * 0.7, s0 + dur - 0.015); g.gain.linearRampToValueAtTime(0, s0 + dur);
    }
    o.start(T); fm.start(T);
    voice([o, fm, fmG, g, wet, pn], [o, fm], s + 0.3);
  }

  const frogs = [{ kind: 'croak', f: 95, form: [430, 950], set: false }, { kind: 'ribbit', f: 52, form: [1100, 2200], set: false }];
  function frog(fr, T) {   // pulse-train (sawtooth) through two formants: a low "rrronk" or a two-part "krr-ek"
    const pn = audio.panner(fr.x, (P.y || 0) - 0.3, fr.z, animBus, { ref: 3, max: 60, rolloff: 1.1 });
    const g = gain(0, pn), wet = gain(0.25, animSend); g.connect(wet);
    const b1 = filt('bandpass', fr.form[0], 6, g), b2g = gain(0.5, g), b2 = filt('bandpass', fr.form[1], 5, b2g);
    const o = osc('sawtooth', fr.f * fr.pitch); o.connect(b1); o.connect(b2);
    const A = LV.frog * fr.amp; let s = T;
    const reps = fr.kind === 'croak' ? 1 + Math.floor(R() * 3) : 1 + Math.floor(R() * 2);
    for (let k = 0; k < reps; k++) {
      const syl = fr.kind === 'croak' ? [[0, 0.22, 1]] : [[0, 0.08, 0.8], [0.13, 0.1, 1]];
      for (const [off, dur, a] of syl) { const s0 = s + off, f = fr.f * fr.pitch * (fr.kind === 'croak' ? 1 : 1 + off);
        o.frequency.setValueAtTime(f * 0.9, s0); o.frequency.linearRampToValueAtTime(f * 1.05, s0 + dur * 0.4); o.frequency.linearRampToValueAtTime(f * 0.92, s0 + dur);
        g.gain.setValueAtTime(0, s0); g.gain.linearRampToValueAtTime(A * a, s0 + 0.02); g.gain.linearRampToValueAtTime(A * a * 0.6, s0 + dur - 0.02); g.gain.linearRampToValueAtTime(0, s0 + dur); }
      s += fr.kind === 'croak' ? rr(0.4, 0.55) : rr(0.45, 0.7);
    }
    o.start(T); voice([o, b1, b2, b2g, g, wet, pn], [o], s);
  }

  function creak(T) {   // a far branch creak: stick-slip pulse train (wandering 18–60 Hz) through wooden resonances
    const [x, y, z] = around(22, 34, 3, 8);
    const pn = audio.panner(x, y, z, animBus, { ref: 10, max: 120, rolloff: 1 });
    const lp = filt('lowpass', 1800, 0.7, pn), g = gain(0, lp), wet = gain(1, animSend); g.connect(wet);
    const b1 = filt('bandpass', rr(480, 720), 7, g), b2g = gain(0.6, g), b2 = filt('bandpass', rr(1250, 1650), 6, b2g);
    const o = osc('sawtooth', 25); o.connect(b1); o.connect(b2);
    const len = rr(0.9, 1.7); let s = T; o.frequency.setValueAtTime(rr(16, 22), T);
    while (s < T + len) { s += rr(0.12, 0.3); o.frequency.linearRampToValueAtTime(rr(20, 62), Math.min(s, T + len)); }
    g.gain.setValueAtTime(0, T); g.gain.linearRampToValueAtTime(LV.creak, T + 0.18); g.gain.linearRampToValueAtTime(LV.creak * 0.6, T + len * 0.6);
    g.gain.linearRampToValueAtTime(LV.creak * 0.9, T + len - 0.2); g.gain.linearRampToValueAtTime(0, T + len);
    o.start(T); voice([o, b1, b2, b2g, g, lp, wet, pn], [o], T + len + 0.05);
  }

  // ================= events =================
  let birds = [], nextOwl = t0 + rr(11, 15), nextFrog = t0 + rr(2, 5), nextCreak = 0;
  const planBirds = (T) => { birds = [T + rr(4, 10), T + rr(14, 24), T + rr(34, 52)]; };   // "last calls" in the first minute
  planBirds(t0);
  const setMode = (m) => {
    const T = ctx.currentTime, d = m === 'dark';
    if (d && !dark) nextCreak = T + rr(5, 10);
    if (!d) planBirds(T); else birds = [];
    dark = d;
  };
  audio.on('mode', (e) => { if (!e) return; daylight = e.time === 'day' ? 1 : e.time === 'dawn' ? 0.6 : 0; setMode(e.mode); });   // dawn/day: birds, fewer insects
  audio.on('world', (w) => { if (w?.clearing) CLEARING = w.clearing; });
  audio.on('finale', () => {
    const T = ctx.currentTime; finaleT = T;
    insects.forEach((v, i) => {   // a wave of voices waking up across ~2 s
      v.hush = 0; if (v.trill) return; v.state = 'sing'; v.until = T + rr(9, 13); v.next = T + 0.1 + i * 0.22 + rr(0, 0.2);
    });
  });

  function place(v) {   // put an insect somewhere around the player (6–20 m)
    const a = rr(0, Math.PI * 2), d = rr(6, 20);
    v.x = P.x + Math.cos(a) * d; v.z = P.z + Math.sin(a) * d; v.y = (P.y || 0) + (v.d.tree ? rr(2, 5) : rr(0, 0.4));
    audio.setPannerPos(v.pn, v.x, v.y, v.z);
  }

  function control(T) {
    const dt = Math.min(0.5, T - lastCtl); lastCtl = T;
    mix = clamp(mix + ((dark ? 1 : -1) * dt) / 2, 0, 1);                 // ~2 s crossfade dusk <-> Pitch Black
    const fx = T - finaleT, fin = fx < 0 || fx > 10 ? 0 : smooth(0, 2, fx) * (1 - smooth(6, 10, fx));

    // wind
    if (T >= nextGust) { const amp = rr(0.4, 1) * (1 - 0.4 * mix), rise = rr(1.5, 3.5), hold = rr(0.3, 2), fall = rr(2.5, 5.5);
      gusts.push({ t: T, rise, hold, len: rise + hold + fall, amp, side: rr(-1, 1) }); nextGust = T + rr(5, 13) * (1 + 0.5 * mix); }
    while (gusts.length && T - gusts[0].t > gusts[0].len) gusts.shift();
    let [g, side] = gustAt(T);
    if (G !== null) { g = G * (1 - 0.4 * mix); side = 0.7 * wander(T * 0.3, 12); }   // the game's visible gusts (wind.js) when it sends them
    const base = 0.55 + 0.2 * wander(T, 1), w = base * (1 - 0.3 * mix) + 0.75 * g;
    wind.forEach((c, i) => {
      const sgn = i ? 1 : -1, lean = 1 + 0.35 * sgn * side + 0.12 * wander(T * 1.9, 3 + i);
      to(c.g.gain, LV.wind * (0.45 + 0.55 * w) * lean * (1 - 0.25 * mix), T, 0.25);
      to(c.lp.frequency, (260 + 650 * w + 90 * wander(T * 2.3, 5 + i)) * (1 - 0.4 * mix), T, 0.25);
    });
    to(airG.gain, LV.air * Math.pow(g, 1.4) * (1 - 0.6 * mix), T, 0.2);
    to(airBp.frequency, 900 + 1300 * Math.min(1, g), T, 0.2); to(airPan.pan, clamp(side * 0.8, -0.85, 0.85), T, 0.3);
    to(droneG.gain, LV.drone * mix * (0.7 + 0.3 * wander(T * 0.6, 7)) * (1 + 0.4 * g), T, 0.3);
    to(droneLp.frequency, 120 + 60 * g + 25 * wander(T, 8), T, 0.3);
    to(hollowG.gain, LV.hollow * mix * Math.max(0, 0.4 + 0.6 * wander(T * 0.9, 9)), T, 0.4);
    to(hollowBp.frequency, 225 + 25 * wander(T * 0.7, 10), T, 0.5);
    st.g = g;

    // insects: mode density, finale swell + brightness, far chorus
    to(insOut.gain, LV.insects * (1 - 0.2 * mix) * (1 - 0.8 * daylight) * (1 + 0.4 * fin), T, 0.3);
    to(shelf.gain, 3 * fin, T, 0.3);
    to(bedBus.gain, LV.bed * (1 - 0.5 * mix) * (0.75 + 0.25 * wander(T * 0.8, 11)) * (1 + 2 * fin), T, 0.4);
    insects.forEach((v) => to(v.tune, 110 * fin, T, 0.3));
    st.fin = fin;

    // stream: two gurgle sources on the stream line around the nearest point, distance-shaped on top of the panner
    const near = 1 / (1 + Math.pow(Math.max(0, S.dist - 3) / 6, 2)), sy = (P.y || 0) - 0.4;
    const tx = S.tx ?? 1, tz = S.tz ?? 0;   // along the water
    sch.forEach((c, i) => {
      const k = i ? 4 : -4;
      pos(c.pn, S.x + tx * k, sy, S.z + tz * k, T, 0.15);
      to(c.mix.gain, LV.stream * near * (0.8 + 0.2 * wander(T * 0.4, 20 + i)), T, 0.3);          // slow surges only
      to(c.bub.gain, 0.85 + 0.25 * wander(T * 0.9, 40 + i), T, 0.3);
      to(c.hissG.gain, 0.05 * (0.7 + 0.3 * wander(T * 0.25, 50 + i)), T, 0.4);
      to(c.hiss.frequency, 2600 * (1 + 0.15 * wander(T * 0.2, 60 + i)), T, 0.4);
    });
    st.near = near;

    // rain
    to(rainG.gain, 0.16 * RAIN * (0.85 + 0.15 * wander(T * 0.6, 70)), T, 0.6); to(patG.gain, 0.12 * RAIN, T, 0.8);

    // mushroom shimmer
    const dm = Math.hypot(P.x - CLEARING.x, P.z - CLEARING.z), hum = smooth(9, 3, dm);
    to(humG.gain, LV.hum * hum * (1 - 0.4 * mix) * (1 + fin), T, 0.4);
    if (hum > 0) pos(humPn, CLEARING.x, (P.y || 0) + 0.4, CLEARING.z, T, 0.5);

    // animals (scheduled within the look-ahead)
    const A = T + LA;
    if (daylight > 0 && !dark && !birds.length) birds = [T + rr(3, 9) / daylight];   // by day the birds keep singing
    if (birds.length && birds[0] < A) { const b = birds.shift(); if (!dark && voices < MAX_VOICES && b > T - 1) bird(Math.max(b, T + 0.02)); }
    if (nextOwl < A) { if (voices < MAX_VOICES && daylight < 1) owl(Math.max(nextOwl, T + 0.02), mix > 0.5); nextOwl = Math.max(nextOwl, T) + (dark ? rr(30, 48) : rr(18, 32)); }
    if (dark && nextCreak && nextCreak < A) { if (voices < MAX_VOICES) creak(Math.max(nextCreak, T + 0.02)); nextCreak = Math.max(nextCreak, T) + rr(11, 24); }
    if (nextFrog < A) {
      if (S.dist < 25 && voices < MAX_VOICES - 1) {
        for (const fr of frogs) if (!fr.set || Math.hypot(fr.x - S.x, fr.z - S.z) > 16) {
          fr.set = true; const a = rr(-7, 7), o = (R() < 0.5 ? -1 : 1) * rr(0.8, 2), tx = S.tx ?? 1, tz = S.tz ?? 0; fr.x = S.x + tx * a - tz * o; fr.z = S.z + tz * a + tx * o; fr.pitch = rr(0.92, 1.08); fr.amp = rr(0.7, 1); }
        const a = R() < 0.6 ? 0 : 1, Tf = Math.max(nextFrog, T + 0.02);
        frog(frogs[a], Tf); if (R() < 0.4) frog(frogs[1 - a], Tf + rr(0.7, 1.4));   // the other one answers
      }
      nextFrog = Math.max(nextFrog, T) + rr(5, 12) * (dark ? 1.3 : 1);
    }
  }

  function leavesTick(now) {
    const g = st.g, rate = (1.2 + 26 * Math.pow(Math.min(1, g), 1.5)) * (1 - 0.45 * mix);
    while (nextLeaf < now + LA) {
      const T = Math.max(nextLeaf, now + 0.01), ch = leaves.find((c) => c.busy < T);
      if (ch) {
        const dur = rr(0.015, 0.09), a = LV.leaf * rr(0.25, 1) * (0.35 + 0.65 * Math.min(1, g)), att = rr(0.004, 0.015);
        ch.bp.frequency.setValueAtTime(rr(1800, 5200), T);
        ch.vca.gain.setValueAtTime(0, T); ch.vca.gain.linearRampToValueAtTime(a, T + att); ch.vca.gain.setTargetAtTime(0, T + att, dur / 3);
        ch.busy = T + dur * 1.6;
      }
      nextLeaf = T + -Math.log(1 - R() * 0.999) / rate;
    }
  }

  function bubblesTick(now) {
    if (st.near < 0.02) { nextBubble = Math.max(nextBubble, now); return; }
    const rate = 1.5 + 2 * (0.5 + 0.5 * wander(now * 0.7, 30));
    while (nextBubble < now + LA) {
      const T = Math.max(nextBubble, now + 0.01), b = bubbles.find((c) => c.busy < T);
      if (b) {
        const f0 = rr(300, 900), dur = rr(0.03, 0.07), a = LV.bubble * rr(0.3, 1);   // the odd closer, bigger "blup"
        b.o.frequency.setValueAtTime(f0, T); b.o.frequency.exponentialRampToValueAtTime(f0 * rr(1.4, 2.2), T + dur);
        b.g.gain.setValueAtTime(0, T); b.g.gain.linearRampToValueAtTime(a, T + 0.003); b.g.gain.setTargetAtTime(0, T + 0.003, dur / 3.5);
        b.busy = T + dur * 1.5;
      }
      nextBubble = T + (R() < 0.3 ? rr(0.02, 0.06) : -Math.log(1 - R() * 0.999) / rate);   // bubbles come in little clusters
    }
  }

  function insectsTick(now) {
    const fin = st.fin, rq = fin > 0.05 ? 3 : (P.speed || 0) > 0.6 ? 7.5 : 4.5;
    for (const v of insects) {
      const d = v.d, dist = Math.min(Math.hypot(v.x - P.x, v.z - P.z), Math.hypot(v.x - C.x, v.z - C.z));
      // crickets near the mage fall silent (wider radius while she moves) and resume a few seconds after
      if (dist < rq) { if (!v.inside) { v.inside = true; v.hushLen = rr(3, 8); } v.hush = now + v.hushLen; } else v.inside = false;
      const startled = now < v.hush, offMode = dark && !d.dark && fin < 0.05, quiet = startled || offMode;
      const dc = Math.hypot(v.x - C.x, v.y - (C.y ?? 3), v.z - C.z), prox = clamp(dc / 9, 0.3, 1);   // tame voices right by the camera
      const amp = d.amp * prox * rr(0.75, 1) * (1 - 0.1 * mix) * (1 + 0.2 * fin);
      if (v.trill && (quiet || v.trill.end < now + LA)) {   // release a running trill: on time, quickly when startled, slowly on a mode change
        const r = Math.max(quiet ? now + 0.02 : v.trill.end, v.trill.atk);
        v.gate.gain.setValueAtTime(v.trill.a, r); v.gate.gain.linearRampToValueAtTime(0, r + (startled ? 0.08 : offMode ? 1.5 : 0.3));
        v.next = r + 1.5 + rr(...d.gap) * (dark ? 1.6 : 1); v.trill = null;
      }
      if (v.trill) continue;
      while (v.next < now + LA) {
        let T = Math.max(v.next, now + 0.02);
        if (T >= v.until) {   // bout boundary: sing for a while, then rest; relocate when left far behind
          if (v.state === 'sing') { v.state = 'rest'; v.until = T + rr(2, 8) * (dark ? 1.4 : 1); v.next = v.until; }
          else { v.state = 'sing'; v.until = T + rr(5, 18); v.next = T; if (v.y < -40 || Math.hypot(v.x - P.x, v.z - P.z) > 26) place(v); }
          continue;
        }
        const per = (d.kind === 'trill' ? 0.5 : rr(...d.per)) * (dark ? 1.3 : 1) * (1 - 0.15 * fin) * rr(0.9, 1.1);
        if (v.state === 'rest' || quiet || R() < 0.07) { v.next = T + per; continue; }
        T = v.lfoT + Math.ceil((T - v.lfoT) * v.rate) / v.rate;   // start on a pulse boundary
        if (d.kind === 'trill') {
          const len = rr(...d.len), atk = T + 0.35;
          v.gate.gain.setValueAtTime(0, T); v.gate.gain.linearRampToValueAtTime(amp, atk);
          v.trill = { end: T + len, atk, a: amp }; v.next = T + len; break;
        }
        const n = d.n[0] + Math.floor(R() * (d.n[1] - d.n[0] + 1)), dur = n / v.rate;
        v.gate.gain.setValueAtTime(0, T); v.gate.gain.linearRampToValueAtTime(amp, T + 0.004);
        v.gate.gain.setValueAtTime(amp, T + dur - 0.006); v.gate.gain.linearRampToValueAtTime(0, T + dur);
        v.next = T + Math.max(per, dur + 0.05);
      }
    }
  }

  audio.on('tick', (e) => {
    if (!e) return;
    const now = ctx.currentTime;
    if (e.player) P = e.player;
    if (e.cam) C = e.cam;
    if (e.stream) S = e.stream;
    G = typeof e.gust === 'number' ? e.gust : null; RAIN = typeof e.rain === 'number' ? e.rain : 0;
    if ((e.mode === 'dark') !== dark && (e.mode === 'dark' || e.mode === 'dusk')) setMode(e.mode);
    if (!started) { started = true; insects.forEach(place); }
    if (now >= nextCtl) { control(now); nextCtl = now + CTL - 1e-4; }
    leavesTick(now); bubblesTick(now); insectsTick(now);
  });
}

// ---- demo: walk from the spawn (0, 30) down to the stream, stand on the bank, Pitch Black at 28 s, finale at 45 s ----
export function demo() {
  const keys = [[0, 0, 30], [5, 0, 30], [10, 5, 22], [15.5, -3, 14], [21, 2, 4], [23, 2.2, 2.7], [33, 2.2, 2.7], [37, -4.5, 2.2], [60, -4.5, 2.2]];
  const at = (t) => { for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const [ta, xa, za] = keys[i - 1], [tb, xb, zb] = keys[i], k = (t - ta) / (tb - ta);
    return [xa + (xb - xa) * k, za + (zb - za) * k]; } return keys[keys.length - 1].slice(1); };
  let dir = [0, -1];
  return {
    duration: 56,
    timeline: [[0.05, 'mode', { mode: 'dusk' }], [28, 'mode', { mode: 'dark' }], [45, 'finale', { x: -4.5, y: 0, z: 2.2 }]],
    tick(t) {
      const [x, z] = at(t), [x0, z0] = at(Math.max(0, t - 0.25)), speed = Math.hypot(x - x0, z - z0) / 0.25;
      if (speed > 0.3) { const l = Math.hypot(x - x0, z - z0), nd = [(x - x0) / l, (z - z0) / l]; dir = [dir[0] + (nd[0] - dir[0]) * 0.1, dir[1] + (nd[1] - dir[1]) * 0.1];
        const m = Math.hypot(...dir); dir = [dir[0] / m, dir[1] / m]; }
      let bx = x, bd = 1e9; for (let sx = x - 12; sx <= x + 12; sx += 0.5) { const d = Math.hypot(sx - x, classicStreamZ(sx) - z); if (d < bd) { bd = d; bx = sx; } }
      const fl = Math.hypot(dir[0], 0.45, dir[1]);
      return { t, dt: 0.05, mode: t < 28 ? 'dusk' : 'dark', collected: t < 45 ? 9 : 10,
        player: { x, y: 0, z, speed, grounded: true }, cam: { x: x - dir[0] * 5, y: 3, z: z - dir[1] * 5 },
        camFwd: [dir[0] / fl, -0.45 / fl, dir[1] / fl], stream: { x: bx, z: classicStreamZ(bx), dist: bd } };
    },
  };
}
