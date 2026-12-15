// music — a generative night-walk lullaby. Pure Web Audio, no files. Contract: tools/AUDIO-CONTRACT.md
//
// Structure: an eighth-note step sequencer driven only by `tick` + ctx.currentTime (0.35 s look-ahead).
// 4/4, one chord per bar, a 4-chord cycle. Everything is centred on C so it agrees with the sfx orb chimes
// (C major pentatonic) and the sfx finale swell (C major).
//   dusk   C major, hexatonic melody (no F), 66 bpm   Cmaj9 | Fmaj7#11 | Am7 | G6   (lydian colour from the #11 chord)
//   dark   A aeolian, 60 bpm                         Am7(9) | Dm9/A | Fmaj7 | Em7  (+ soft A drone, lower and sparser lead)
//   finale IV-V-I in C (Fmaj7 - Gsus4 - Cadd9) from either mode, rising arpeggio + pad swell, ritardando to 56 bpm
//   outro  C major pentatonic, 56 bpm, Cadd9 | Fmaj7/C | Am7 | Gsus2 (loops forever; lower and darker after Pitch Black)
// Instruments (all synthesized):
//   pad      2 banks x 4 notes x 2 detuned oscillators (soft custom wave) -> lowpass (LFO) -> L/R; chords crossfade
//            between the banks with equal-power curves. Continuous nodes, automation only.
//   lead     FM celesta/music box (sine carrier, sine modulator, fast-decaying index) -> lowpass -> feedback delay + reverb
//   bass     one continuous sine+triangle voice with an automated envelope, enters from 6 orbs
//   drone    continuous warm voice on the tonic (A in Pitch Black, C in its outro), dark mode only
//   sparkle  tiny high sine runs on C major pentatonic, from 8 orbs
// Melody: motifs (rhythm template + contour) realized on the scale, strong beats snapped to chord tones; bar plan per
// cycle is A, A' (sequence), B, cadence; motifs mutate slightly every other cycle, B renews every 4 cycles.

const LOOK = 0.35;          // look-ahead (s)
const MAX_VOICES = 22;      // per-note voices (lead + sparkles)
const MUSIC_LVL = 0.65;     // output trim into audio.buses.music
const PAD_LVL = 0.053;      // per-bank gain (8 oscillators per bank)

const HEX = [0, 2, 4, 7, 9, 11], AEO = [0, 2, 3, 5, 7, 8, 10], PENT = [0, 2, 4, 7, 9];
const OUTRO_CHORDS = [
  { pad: [48, 55, 62, 64], bass: 36, pcs: [0, 4, 7, 2] },        // Cadd9
  { pad: [48, 53, 57, 64], bass: 36, pcs: [5, 9, 0, 4] },        // Fmaj7/C
  { pad: [45, 52, 60, 67], bass: 45, pcs: [9, 0, 4, 7] },        // Am7
  { pad: [50, 55, 57, 62], bass: 43, pcs: [7, 2, 9] },           // Gsus2
];
const SECTIONS = {
  dusk: { bpm: 66, scale: HEX, tonicPc: 0, center: 74, lo: 67, hi: 84, padCut: 1250, leadCut: 2500, fmI: 0.85, decay: 0.75, ratio: 3,
    chords: [
      { pad: [48, 55, 59, 64], bass: 36, pcs: [0, 4, 7, 11, 2] },  // Cmaj9 (C G B E, D in the melody)
      { pad: [53, 57, 59, 64], bass: 41, pcs: [9, 0, 4, 11] },     // Fmaj7#11
      { pad: [57, 60, 64, 67], bass: 45, pcs: [9, 0, 4, 7] },      // Am7
      { pad: [55, 59, 62, 64], bass: 43, pcs: [7, 11, 2, 4] },     // G6
    ] },
  dark: { bpm: 60, scale: AEO, tonicPc: 9, center: 64, lo: 57, hi: 72, padCut: 620, leadCut: 1600, fmI: 0.5, decay: 1.0, ratio: 2, drone: 33,
    chords: [
      { pad: [45, 52, 55, 60], bass: 45, pcs: [9, 0, 4, 11] },     // Am7 (add9 in the melody)
      { pad: [50, 53, 57, 64], bass: 45, pcs: [2, 5, 9, 0, 4] },   // Dm9/A
      { pad: [53, 57, 60, 64], bass: 41, pcs: [5, 9, 0, 4] },      // Fmaj7
      { pad: [52, 55, 59, 62], bass: 40, pcs: [4, 7, 11, 2] },     // Em7
    ] },
  outroDusk: { bpm: 56, scale: PENT, tonicPc: 0, center: 76, lo: 69, hi: 84, padCut: 1050, leadCut: 2300, fmI: 0.7, decay: 0.95, ratio: 3, chords: OUTRO_CHORDS },
  outroDark: { bpm: 56, scale: PENT, tonicPc: 0, center: 69, lo: 62, hi: 78, padCut: 850, leadCut: 2000, fmI: 0.6, decay: 1.05, ratio: 3, drone: 36, chords: OUTRO_CHORDS },
};
// finale: chord at step 0 and 6 of the first bar, resolution at step 4 of the second (= beat 6); arp = 12 rising eighths
const FIN_CHORDS = [{ pad: [53, 57, 60, 64], bass: 41 }, { pad: [55, 60, 62, 67], bass: 43 }, { pad: OUTRO_CHORDS[0].pad, bass: 36 }];
const FIN_ARP = [57, 60, 65, 69, 72, 77, 59, 62, 67, 71, 74, 79];   // F major up to F5, then G up to G5 (all < 800 Hz)
const FINALE = {
  dusk: { chords: FIN_CHORDS, arp: FIN_ARP, top: [76, 84], fmI: 0.75, decay: 0.9, ratio: 3, cut: 2500 },
  dark: { chords: FIN_CHORDS, arp: FIN_ARP, top: [76, 84], fmI: 0.6, decay: 0.95, ratio: 3, cut: 2100 },
};
const RHY = [   // [position in eighths, duration in eighths] within a bar of 8
  [[0, 3], [3, 1], [4, 4]], [[0, 2], [2, 2], [4, 4]], [[0, 4], [4, 2], [6, 2]], [[0, 1], [1, 1], [2, 2], [4, 4]],
  [[0, 2], [2, 1], [3, 1], [4, 4]], [[0, 3], [3, 1], [4, 2], [6, 2]], [[2, 2], [4, 2], [6, 2]], [[0, 2], [2, 2], [4, 2], [6, 2]],
];
const CAD = [[[0, 6]], [[0, 4], [4, 4]], [[0, 2], [2, 6]], [[2, 2], [4, 4]]];
const SPARK_PCS = [0, 2, 4, 7, 9];

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function install(audio) {
  const ctx = audio.ctx;
  const rand = rng(audio.offline ? 20261215 : (Math.random() * 1e9) | 0);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const g = (v, dest) => { const n = ctx.createGain(); n.gain.value = v; if (dest) n.connect(dest); return n; };

  // ---------- output, sends, lead chain ----------
  const out = g(0, audio.buses.music);
  const verb = g(0.32, audio.reverb);
  const leadIn = g(1);
  const leadLP = ctx.createBiquadFilter(); leadLP.type = 'lowpass'; leadLP.frequency.value = 2500; leadLP.Q.value = 0.4;
  leadIn.connect(leadLP); leadLP.connect(out);
  const leadVerb = g(1.0, verb); leadLP.connect(leadVerb);
  const delay = ctx.createDelay(2); delay.delayTime.value = 0.68;
  const fb = g(0.34), fbLP = ctx.createBiquadFilter(); fbLP.type = 'lowpass'; fbLP.frequency.value = 1700;
  leadLP.connect(delay); delay.connect(fbLP).connect(fb).connect(delay);
  const delayOut = g(0.3, out); fbLP.connect(delayOut); const delayVerb = g(0.6, verb); fbLP.connect(delayVerb);
  const sparkBus = g(1, out); sparkBus.connect(delay); const sparkVerb = g(1.4, verb); sparkBus.connect(sparkVerb);

  // ---------- pad: 2 banks x 4 notes x 2 detuned oscillators ----------
  const H = 20, re = new Float32Array(H), im = new Float32Array(H);
  for (let n = 1; n < H; n++) im[n] = (n % 2 ? 1 : 0.55) / Math.pow(n, 1.7);
  const warm = ctx.createPeriodicWave(re, im);
  const padOut = g(1, out); const padVerb = g(0.55, verb); padOut.connect(padVerb);
  const mkFilter = (pan) => { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1250; f.Q.value = 0.6;
    const p = ctx.createStereoPanner(); p.pan.value = pan; f.connect(p).connect(padOut); return f; };
  const padFL = mkFilter(-0.4), padFR = mkFilter(0.4);
  const banks = [0, 1].map(() => {
    const gl = g(0, padFL), gr = g(0, padFR), oscs = [];
    for (let i = 0; i < 4; i++) for (const [side, det] of [[gl, -7], [gr, 7]]) {
      const o = ctx.createOscillator(); o.setPeriodicWave(warm); o.detune.value = det + (i - 1.5) * 1.3; o.frequency.value = 220;
      o.connect(side); o.start(); oscs.push(o);
    }
    return { gl, gr, oscs, freeAt: 0 };
  });
  const lfo = (hz, depth, ...params) => { const o = ctx.createOscillator(); o.frequency.value = hz; const d = g(depth); o.connect(d); for (const p of params) d.connect(p); o.start(); return o; };
  lfo(0.055, 180, padFL.frequency, padFR.frequency);   // slow filter breathing
  lfo(0.083, 0.1, padOut.gain);                         // gentle swell
  const N = 512, curveIn = new Float32Array(N), curveOut = new Float32Array(N);
  for (let i = 0; i < N; i++) { const x = i / (N - 1); curveIn[i] = Math.sin(x * Math.PI / 2) * PAD_LVL; curveOut[i] = Math.cos(x * Math.PI / 2) * PAD_LVL; }
  let curBank = -1, curPad = null, lastChordT = -10;
  function setChord(pad, T) {
    if (curPad && pad.join() === curPad.join()) return;
    const nb = curBank < 0 ? 0 : 1 - curBank, b = banks[nb];
    T = Math.max(T, b.freeAt + 0.02);
    for (let i = 0; i < 4; i++) { const f = mtof(pad[i]); b.oscs[i * 2].frequency.setValueAtTime(f, T); b.oscs[i * 2 + 1].frequency.setValueAtTime(f, T); }
    const fin = 1.5, fout = 1.9;
    b.gl.gain.setValueCurveAtTime(curveIn, T, fin); b.gr.gain.setValueCurveAtTime(curveIn, T, fin);
    if (curBank >= 0) { const o = banks[curBank]; o.gl.gain.setValueCurveAtTime(curveOut, T, fout); o.gr.gain.setValueCurveAtTime(curveOut, T, fout); o.freeAt = T + fout; }
    b.freeAt = T + fin; curBank = nb; curPad = pad; lastChordT = T;
  }

  // ---------- bass: one continuous voice ----------
  const bassLayer = g(0, out), bassEnv = g(0), bassLP = ctx.createBiquadFilter(); bassLP.type = 'lowpass'; bassLP.frequency.value = 380; bassLP.Q.value = 0.3;
  bassLP.connect(bassEnv).connect(bassLayer);
  const bassO = ctx.createOscillator(); bassO.type = 'sine'; bassO.frequency.value = 55; bassO.connect(bassLP); bassO.start();
  const bassT = ctx.createOscillator(); bassT.type = 'triangle'; bassT.frequency.value = 110; const bassTg = g(0.12, bassLP); bassT.connect(bassTg); bassT.start();
  function bassNote(T, midi, dur, vel = 1) {
    const f = mtof(midi);
    bassO.frequency.setTargetAtTime(f, T, 0.015); bassT.frequency.setTargetAtTime(f * 2, T, 0.015);
    bassEnv.gain.setTargetAtTime(0.11 * vel, T, 0.07);
    bassEnv.gain.setTargetAtTime(0.075 * vel, T + 0.35, 0.7);
    bassEnv.gain.setTargetAtTime(0, T + Math.max(0.5, dur - 0.45), 0.13);
  }

  // ---------- drone (dark): continuous ----------
  const droneLayer = g(0, out), droneLP = ctx.createBiquadFilter(); droneLP.type = 'lowpass'; droneLP.frequency.value = 260; droneLP.Q.value = 0.5;
  droneLP.connect(droneLayer); const droneVerb = g(0.25, verb); droneLayer.connect(droneVerb);
  const dr1 = ctx.createOscillator(); dr1.setPeriodicWave(warm); dr1.frequency.value = mtof(33); dr1.connect(g(0.056, droneLP)); dr1.start();
  const dr2 = ctx.createOscillator(); dr2.type = 'sine'; dr2.frequency.value = mtof(40); dr2.detune.value = 3; dr2.connect(g(0.025, droneLP)); dr2.start();
  lfo(0.041, 90, droneLP.frequency);

  // ---------- per-note voices ----------
  let voices = 0;
  function bell(T, midi, vel, S) {
    if (voices >= MAX_VOICES || vel <= 0.01) return;
    const f = mtof(midi), fm = f * S.ratio, decay = S.decay * (midi < 64 ? 1.25 : 1), end = T + decay * 6.5;
    const car = ctx.createOscillator(); car.frequency.value = f;
    const mod = ctx.createOscillator(); mod.frequency.value = fm; const mg = ctx.createGain();
    mg.gain.setValueAtTime(fm * S.fmI, T); mg.gain.setTargetAtTime(fm * S.fmI * 0.06, T, 0.11);
    const env = ctx.createGain(); env.gain.setValueAtTime(0, T); env.gain.linearRampToValueAtTime(0.23 * vel, T + 0.009);
    env.gain.setTargetAtTime(0, T + 0.009, decay);
    const pan = ctx.createStereoPanner(); pan.pan.value = (rand() - 0.5) * 0.5;
    mod.connect(mg).connect(car.frequency); car.connect(env).connect(pan).connect(leadIn);
    car.start(T); mod.start(T); car.stop(end); mod.stop(end); voices++;
    car.onended = () => { voices--; for (const n of [car, mod, mg, env, pan]) n.disconnect(); };
  }
  function spark(T, midi, vel) {
    if (voices >= MAX_VOICES - 4) return;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(midi);
    const e = ctx.createGain(); e.gain.setValueAtTime(0, T); e.gain.linearRampToValueAtTime(0.022 * vel, T + 0.018); e.gain.setTargetAtTime(0, T + 0.018, 0.22);
    const p = ctx.createStereoPanner(); p.pan.value = (rand() - 0.5) * 1.2;
    o.connect(e).connect(p).connect(sparkBus); o.start(T); o.stop(T + 1.6); voices++;
    o.onended = () => { voices--; o.disconnect(); e.disconnect(); p.disconnect(); };
  }

  // ---------- melody generation ----------
  const degMidi = (S, d) => { const L = S.scale.length, o = Math.floor(d / L); return S.tonicPc + 12 * o + S.scale[d - o * L]; };
  const midiDeg = (S, m) => { let d = 0; while (degMidi(S, d) < m) d++; return d; };
  const isCT = (S, ch, d) => ch.pcs.includes(degMidi(S, d) % 12);
  const nearestCT = (S, ch, d, prefer = -1) => { for (let k = 0; k < 8; k++) for (const s of [prefer, -prefer]) if (isCT(S, ch, d + s * k)) return d + s * k; return d; };
  function newShape(n) {
    const up = rand() < 0.7, peak = 1 + Math.floor(rand() * Math.max(1, n - 1)), sh = [0];
    for (let i = 1; i < n; i++) { const dir = (i <= peak) === up ? 1 : -1; const st = i === 1 && rand() < 0.2 ? 3 : pick([1, 1, 1, 2, 2]); sh.push(sh[i - 1] + dir * st); }
    return sh;
  }
  const newMotif = (rhy = pick(RHY)) => ({ rhy, shape: newShape(rhy.length) });
  function vary(m) {
    const v = { rhy: m.rhy, shape: m.shape.slice() }, r = rand();
    if (r < 0.45 && v.shape.length > 2) { const i = 1 + Math.floor(rand() * (v.shape.length - 1)); v.shape[i] += rand() < 0.5 ? 1 : -1; }
    else if (r < 0.75) { const i = v.rhy.findIndex(([, d]) => d >= 4); if (i >= 0) { const [p, d] = v.rhy[i];   // split a long note
      v.rhy = [...v.rhy.slice(0, i), [p, d / 2], [p + d / 2, d / 2], ...v.rhy.slice(i + 1)]; v.shape.splice(i + 1, 0, v.shape[i] + (rand() < 0.5 ? 1 : -1)); } }
    return v;
  }
  function realize(m, S, ch, centerDeg, vel = 1) {
    let a = nearestCT(S, ch, centerDeg);
    const lo = Math.min(...m.shape), hi = Math.max(...m.shape);
    for (let k = 0; k < 6 && degMidi(S, a + hi) > S.hi; k++) a = nearestCT(S, ch, a - 1, -1);
    for (let k = 0; k < 6 && degMidi(S, a + lo) < S.lo; k++) a = nearestCT(S, ch, a + 1, 1);
    return m.rhy.map(([pos, dur], i) => {
      let d = a + m.shape[i];
      if ((pos === 0 || pos === 4 || dur >= 4) && !isCT(S, ch, d)) d = nearestCT(S, ch, d, i && m.shape[i] < m.shape[i - 1] ? -1 : 1);
      const v = (pos % 4 === 0 ? 0.9 : pos % 2 === 0 ? 0.75 : 0.62) * (dur >= 4 ? 1.05 : 1) * (0.92 + rand() * 0.16) * vel;
      return { step: pos, midi: degMidi(S, d), dur, vel: v, deg: d };
    });
  }
  function cadence(S, ch, centerDeg) {
    const r = pick(CAD), t = nearestCT(S, ch, centerDeg - 1, -1);
    return r.map(([pos, dur], i) => { const d = i === r.length - 1 ? t : t + (r.length - 1 - i); return { step: pos, midi: degMidi(S, d), dur, vel: (i === r.length - 1 ? 0.8 : 0.7) * (0.92 + rand() * 0.16) }; });
  }

  // ---------- state ----------
  let started = false, nextT = 0, stepIdx = 0, barIdx = 0, cyc = 0, stepDur = 30 / 66;
  let mode = 'dusk', wantMode = 'dusk', phase = 'main', pendingFinale = false, finaleBar = 0, finMode = 'dusk';
  let collected = 0, sparkAmt = 0, S = SECTIONS.dusk, secName = 'dusk';
  let A = newMotif(), B = newMotif(), Av = A, seqDir = 1, plan = [];
  let finaleBpm0 = 66, sparkOn = false;

  function section() { return phase === 'outro' ? (mode === 'dark' ? 'outroDark' : 'outroDusk') : mode; }
  function setTone(T, slow) {
    const tau = slow ? 2.6 : 1.2;
    padFL.frequency.setTargetAtTime(S.padCut, T, tau); padFR.frequency.setTargetAtTime(S.padCut, T, tau);
    leadLP.frequency.setTargetAtTime(S.leadCut, T, tau);
  }

  function startBar(T) {
    if (phase === 'finale') return finaleBarPlan();
    if (wantMode !== mode) { mode = wantMode; barIdx = 0; B = newMotif(); }
    const name = section();
    if (name !== secName) { const was = secName; secName = name; S = SECTIONS[name]; barIdx = 0; setTone(T, true);
      if (S.drone) { dr1.frequency.setTargetAtTime(mtof(S.drone), T, 1.5); dr2.frequency.setTargetAtTime(mtof(S.drone + 7), T, 1.5); }
      if (was === 'dusk' || was === 'dark') cyc = 0; }
    stepDur = 30 / S.bpm; delay.delayTime.setTargetAtTime(stepDur * 1.5, T, 0.5);
    const barDur = stepDur * 8, ch = S.chords[barIdx], lvl = collected < 3 ? 0 : collected < 6 ? 1 : 2;
    if (barIdx === 0) {
      cyc++; seqDir = rand() < 0.6 ? 1 : -1;
      Av = cyc % 2 === 0 ? vary(A) : A;
      if (cyc % 4 === 0) B = newMotif();
      if (cyc % 8 === 0) A = newMotif(rand() < 0.5 ? A.rhy : undefined);
    }
    setChord(ch.pad, T);
    // layers (fade over ~1-2 bars)
    const dark = mode === 'dark', outro = phase === 'outro';
    bassLayer.gain.setTargetAtTime(outro ? 0.8 : collected >= 6 ? (dark ? 0.7 : 1) : 0, T, barDur * 0.55);
    droneLayer.gain.setTargetAtTime(dark ? (outro ? 0.5 : 1) : 0, T, barDur * 0.7);
    const sparkTarget = outro ? 0.7 : collected >= 8 ? (dark ? 0.6 : 1) : 0;
    sparkAmt += Math.max(-0.5, Math.min(0.5, sparkTarget - sparkAmt));
    plan = [];
    const c = midiDeg(S, S.center), add = (notes) => { for (const n of notes) plan.push({ ...n, kind: 'lead' }); };
    if (secName === 'dusk') {
      const fill = lvl === 0 ? 0.8 : 1;
      if (barIdx === 0) add(realize(Av, S, ch, c, fill).slice(0, lvl === 0 ? 3 : 9));
      if (barIdx === 1 && lvl > 0) add(realize(Av, S, ch, c + seqDir, 0.95));
      if (barIdx === 2 && (lvl > 0 || cyc % 2 === 1)) add(realize(B, S, ch, c + 1, fill).slice(0, lvl === 0 ? 2 : 9));
      if (barIdx === 3 && lvl > 0) add(cadence(S, ch, c));
    } else if (secName === 'dark') {
      const quiet = cyc % 2 === 0;           // every other cycle: mostly silence
      if (!quiet && barIdx === 0) add(realize(Av, S, ch, c, 0.85).slice(0, lvl === 0 ? 2 : 3));
      if (!quiet && barIdx === 2) add(cadence(S, ch, c).slice(-2));
      if (quiet && barIdx === 2 && rand() < 0.7) add([{ step: 2, midi: degMidi(S, nearestCT(S, ch, c - 2, -1)), dur: 6, vel: 0.7 }]);
    } else {   // outro
      if (barIdx === 0) add(realize(Av, S, ch, c, 0.8));
      if (barIdx === 2) add(realize(Av, S, ch, c + seqDir, 0.7).slice(0, 2));
      if (barIdx === 3 && cyc % 2 === 0) add(cadence(S, ch, c).slice(-1));
    }
    // bass
    if (collected >= 6 || outro) {
      plan.push({ kind: 'bass', step: 0, midi: ch.bass, dur: dark ? 8 : (barIdx % 2 === 1 && !outro ? 6 : 8) });
      if (!dark && !outro && barIdx % 2 === 1) plan.push({ kind: 'bass', step: 6, midi: ch.bass + 7, dur: 2, vel: 0.55 });
    }
    // sparkles
    const sparkFirst = sparkAmt > 0.05 && !sparkOn; sparkOn = sparkAmt > 0.05;
    if (sparkOn && (sparkFirst || rand() < (dark ? 0.4 : 0.6))) {
      const st = pick([1, 3, 5, 6]), n = dark ? 2 : 3 + Math.floor(rand() * 2);
      let m = 96 + Math.floor(rand() * 4); for (let i = 0; i < n; i++) { while (!SPARK_PCS.includes(m % 12)) m++;
        plan.push({ kind: 'spark', step: st, off: i * stepDur * 0.5, midi: m, vel: sparkAmt * (1 - i * 0.12) }); m++; }
    }
  }

  function startFinale(T) {
    phase = 'finale'; finaleBar = 0; finMode = mode; stepIdx = 0; finaleBpm0 = S.bpm;
    const F = FINALE[finMode];
    padOut.gain.setTargetAtTime(1.15, T, 1.8); padFL.frequency.setTargetAtTime(2100, T, 2); padFR.frequency.setTargetAtTime(2100, T, 2);
    leadLP.frequency.setTargetAtTime(F.cut, T, 1);
    bassLayer.gain.setTargetAtTime(1, T, 0.8); droneLayer.gain.setTargetAtTime(finMode === 'dark' ? 0.45 : 0, T, 2);
    dr1.frequency.setTargetAtTime(mtof(36), T + 3, 1.5); dr2.frequency.setTargetAtTime(mtof(43), T + 3, 1.5);   // drone moves to C
  }
  function finaleBarPlan() {
    const F = FINALE[finMode], k = finaleBar; plan = [];
    const lead = (step, midi, vel) => plan.push({ kind: 'lead', step, midi, dur: 2, vel, S: F });
    if (k === 0) {
      plan.push({ kind: 'chord', step: 0, pad: F.chords[0].pad }, { kind: 'chord', step: 6, pad: F.chords[1].pad });
      plan.push({ kind: 'bass', step: 0, midi: F.chords[0].bass, dur: 6 }, { kind: 'bass', step: 6, midi: F.chords[1].bass, dur: 6 });
      for (let i = 0; i < 8; i++) lead(i, F.arp[i], 0.3 + 0.42 * i / 11);
    } else if (k === 1) {
      for (let i = 8; i < 12; i++) lead(i - 8, F.arp[i], 0.3 + 0.42 * i / 11);
      plan.push({ kind: 'chord', step: 4, pad: F.chords[2].pad }, { kind: 'bass', step: 4, midi: F.chords[2].bass, dur: 14 });
      plan.push({ kind: 'lead', step: 4, midi: F.top[0], dur: 8, vel: 0.85, S: F }, { kind: 'lead', step: 4, off: 0.04, midi: F.top[1] - 12, dur: 8, vel: 0.5, S: F });
      plan.push({ kind: 'resolve', step: 4 });
      let m = 91;
      for (let i = 0; i < 6; i++) { while (!SPARK_PCS.includes(m % 12)) m++; plan.push({ kind: 'spark', step: 4, off: 0.12 + i * 0.11, midi: m, vel: 1 - i * 0.1 }); m++; }
    }
  }

  function play(e, T) {
    const t = T + (e.off || 0);
    if (e.kind === 'lead') bell(t, e.midi, e.vel, e.S || S);
    else if (e.kind === 'bass') bassNote(t, e.midi, e.dur * stepDur, e.vel ?? 1);
    else if (e.kind === 'spark') spark(t, e.midi, e.vel);
    else if (e.kind === 'chord') setChord(e.pad, t);
    else if (e.kind === 'resolve') { padOut.gain.setTargetAtTime(1, t + 1.5, 3); }
  }

  function scheduleStep(T) {
    if (pendingFinale && phase === 'main' && stepIdx % 2 === 0 && T - lastChordT >= 1.95) { pendingFinale = false; startFinale(T); }
    if (stepIdx === 0) startBar(T);
    for (const e of plan) if (e.step === stepIdx) play(e, T);
    if (phase === 'finale') {   // ritardando to the outro tempo
      const k = (finaleBar * 8 + stepIdx + 1) / 16; stepDur = 30 / (finaleBpm0 + (56 - finaleBpm0) * k);
    }
    stepIdx++;
    if (stepIdx === 8) {
      stepIdx = 0;
      if (phase === 'finale') { finaleBar++; if (finaleBar === 2) { phase = 'outro'; barIdx = 0; cyc = 0; } }
      else barIdx = (barIdx + 1) % 4;
    }
  }

  audio.on('mode', (d) => { if (d && (d.mode === 'dusk' || d.mode === 'dark')) wantMode = d.mode; });
  audio.on('finale', () => { if (phase === 'main') pendingFinale = true; });
  audio.on('tick', (d) => {
    const now = ctx.currentTime;
    if (d) {
      if (typeof d.collected === 'number') {
        collected = d.collected;
        if (phase === 'outro' && collected === 0) phase = 'main';                 // new run
        if (collected >= 10 && phase === 'main') pendingFinale = true;            // fallback if the event was missed
      }
      if (d.mode === 'dusk' || d.mode === 'dark') wantMode = d.mode;
    }
    if (!started) { started = true; nextT = now + 0.08; out.gain.setValueAtTime(0, now); out.gain.linearRampToValueAtTime(MUSIC_LVL, now + 3.5); }
    if (nextT < now - 0.1) nextT = now + 0.03;   // resync after a stall (hidden tab)
    for (let i = 0; i < 16 && nextT < now + LOOK; i++) { const T = nextT; scheduleStep(T); nextT = T + stepDur; }
  });
}

export function demo() {
  const orbT = [5, 9, 13, 17, 21, 25, 30, 39, 43, 48];
  const timeline = [[0.1, 'mode', { mode: 'dusk' }], [35, 'mode', { mode: 'dark' }], [48.05, 'finale', { x: 0, y: 0, z: -33.5 }]];
  orbT.forEach((t, i) => timeline.push([t, 'orb', { n: i + 1, total: 10, x: 0, y: 1, z: 30 - t }]));
  timeline.sort((a, b) => a[0] - b[0]);
  return {
    duration: 60, timeline,
    tick: (t) => {
      const z = 30 - t;
      return { t, dt: 0.05, mode: t < 35 ? 'dusk' : 'dark', collected: orbT.filter((x) => x <= t).length,
        player: { x: 0, y: 0, z, speed: 2, grounded: true }, cam: { x: 0, y: 4, z: z + 6 }, camFwd: [0, -0.3, -1],
        stream: { x: 0, z: 0, dist: Math.abs(z) } };
    },
  };
}
