// Audio engine shared by the sound modules (ambience.js, music.js, sfx.js). Pure Web Audio, no files.
// Graph: module voices -> buses.{music, ambience, sfx} -> master -> compressor -> destination; plus a shared reverb send.
// Works with a live AudioContext (game) or an OfflineAudioContext (tools/render-audio.cjs renders WAVs).
export function createAudio({ ctx, bus }) {
  const master = ctx.createGain(); master.gain.value = 0.85;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
  master.connect(comp).connect(ctx.destination);
  const buses = {};
  for (const [name, level] of [['music', 0.5], ['ambience', 0.7], ['sfx', 0.9]]) { const g = ctx.createGain(); g.gain.value = level; g.connect(master); buses[name] = g; }
  // shared reverb (forest-ish: 2.6 s, dark), fed through audio.reverb
  const reverb = ctx.createGain(); reverb.gain.value = 1;
  const conv = ctx.createConvolver(); conv.buffer = impulse(ctx, 2.6, 2.4);
  const verbOut = ctx.createGain(); verbOut.gain.value = 0.4; reverb.connect(conv).connect(verbOut).connect(master);

  const noiseCache = {};
  const audio = {
    ctx, bus, master, buses, reverb, offline: typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext,
    on: (ev, fn) => bus.on(ev, fn), emit: (ev, data) => bus.emit(ev, data),
    get now() { return ctx.currentTime; },
    /** cached noise buffer: 'white' | 'pink' | 'brown', `seconds` long, looping-safe */
    noise(kind = 'white', seconds = 4) {
      const key = kind + seconds; if (noiseCache[key]) return noiseCache[key];
      const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'white') d[i] = w;
        else if (kind === 'pink') { b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926; }
        else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
      }
      return (noiseCache[key] = buf);
    },
    /** positional source: returns a PannerNode at (x, y, z) already connected to `dest` (default: sfx bus) */
    panner(x, y, z, dest = buses.sfx, opts = {}) {
      const p = ctx.createPanner(); p.panningModel = opts.model ?? 'HRTF'; p.distanceModel = 'inverse';   // opts.model: 'equalpower' is cheaper
      p.refDistance = opts.ref ?? 2; p.maxDistance = opts.max ?? 60; p.rolloffFactor = opts.rolloff ?? 1.1;
      setPos(p, x, y, z); p.connect(dest); return p;
    },
    setPannerPos: (p, x, y, z) => setPos(p, x, y, z),
    /** listener = the camera; called every frame by the game */
    setListener(px, py, pz, fx, fy, fz) {
      const l = ctx.listener;
      if (l.positionX) { l.positionX.value = px; l.positionY.value = py; l.positionZ.value = pz; l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; }
      else { l.setPosition(px, py, pz); l.setOrientation(fx, fy, fz, 0, 1, 0); }
    },
    muted: false,
    setMuted(m) { this.muted = m; master.gain.setTargetAtTime(m ? 0 : 0.85, ctx.currentTime, 0.08); },
    unlock() { if (ctx.state === 'suspended') ctx.resume(); },
  };
  return audio;
}
function setPos(p, x, y, z) { if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z); }
function impulse(ctx, seconds, decay) {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); let lp = 0;
    for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; lp += (w - lp) * (0.25 + 0.5 * (1 - i / n)); d[i] = lp * Math.pow(1 - i / n, decay); } }
  return buf;
}
