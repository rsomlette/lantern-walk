# Audio contract: Dusk Forest sound modules

The game is a small three.js forest walk. A little mage walks from the
spawn point at (0, 30) along a winding path south to a clearing at (0, −33.5), collecting 10 golden orbs. A stream crosses the
whole 80 m map; the path crosses it on stepping stones. That is the classic map (stream near z ≈ 0); generated maps put the
start, clearing, path and stream anywhere, so modules take positions from the `world` and `tick` events, never from constants.
Two modes, chosen on a title screen:
- **Dusk**: twilight, glowing mushrooms, warm lanterns, fireflies. Calm, cozy, magical.
- **Pitch Black**: no moon; the mage's staff is the only light; she throws "little suns" (3 charges, recharge 5 s each) that
  light an area for ~7 s, sputter, then go out. Lanterns start dark and wake up when she touches them. Mysterious, a bit eerie, still gentle.

Sound is pure Web Audio. There are three sound modules, each written separately:

| file | bus | owns |
|---|---|---|
| `src/audio/ambience.js` | `audio.buses.ambience` | the world: wind, leaves, insects, stream, night animals, mode-specific atmosphere |
| `src/audio/music.js` | `audio.buses.music` | a generative soundtrack that reacts to mode and progress |
| `src/audio/sfx.js` | `audio.buses.sfx` | everything the mage does: footsteps, jump/land, orb pickups, finale, all spell sounds, lanterns |

## Rules
1. Edit only your own file (`src/audio/<name>.js`). You may add helper files named `src/audio/<name>-*.js`. Never edit
   `engine.js`, `events.js` or any game file. If you need something from them, say so in your final report.
2. Pure Web Audio API. No audio files, no samples, no npm packages, no bare imports (only relative imports inside `src/audio/`).
3. Your module exports exactly:
   - `install(audio)`: build your graph and subscribe to events with `audio.on(event, fn)`. Called once at game start.
   - `demo()`: returns `{ duration, timeline, tick }`, a scripted scenario for offline rendering (see "Testing").
4. It must work identically on a live `AudioContext` and an `OfflineAudioContext`. All timing comes from `audio.ctx.currentTime`
   and the `tick` event: **never use setTimeout/setInterval/requestAnimationFrame/Date for audio timing** (they don't advance
   in offline renders). For sequencing, schedule ahead (e.g. a 0.3 s look-ahead) on each tick.
5. Performance: the game must keep 60 fps. Create continuous layers once; create short voices per event and let them end
   (`osc.stop(t)`; disconnect on `onended`). Never create nodes on every tick. Cap concurrent voices (e.g. ≤ 24 per module).
   Prefer a handful of long-running nodes with automation over many short ones.
6. Levels (as read by the render tool, which measures the final output after master gain and compressor): ambience bed about −32 to −26 dB RMS;
   music about −30 to −24 dB RMS; sfx event peaks no louder than −6 dBFS, footsteps much quieter (they are frequent). No clipping.
   Gentle and calm; nothing harsh, shrill, buzzy or noisy. Use `audio.reverb` (a send) for space.
7. Mode-aware: listen to `mode` and change character smoothly (crossfade over ≥ 1 s). The game starts in no mode until the
   player picks one (assume dusk until a `mode` event arrives).
8. Don't run `vite build`/`vite dev`, don't touch `dist/`, don't commit to git.

## The engine (`src/audio/engine.js`, read it)
`audio.ctx`, `audio.buses.{music, ambience, sfx}`, `audio.reverb` (send input), `audio.noise(kind, seconds)` → cached
noise `AudioBuffer` (`'white' | 'pink' | 'brown'`), `audio.panner(x, y, z, dest, {ref, max, rolloff})` → an HRTF `PannerNode`
already connected to `dest` (its `positionX/Y/Z` are AudioParams you can automate), `audio.setPannerPos(p, x, y, z)`,
`audio.on(ev, fn)`, `audio.emit(ev, data)`, `audio.now`. The listener is the camera (the game updates it every frame).
World units are metres; y is up; the camera is usually 4–7 m from the mage.

## Events (exact payloads)
| event | when | data |
|---|---|---|
| `tick` | every frame in game (~60 Hz); every 0.05 s in renders | `{ t, dt, mode: 'dusk'|'dark', collected, player: {x, y, z, speed, grounded}, cam: {x, y, z}, stream: {x, z, dist, tx, tz} }`. `stream` = nearest point of the stream centre line to the player, `dist` in m, `(tx, tz)` = unit direction of the water there (the stream can run any way on generated maps) |
| `world` | once, after the map is built (and again when a new map loads) | `{ clearing: {x, z}, start: {x, z} }`. Audio modules must take positions from here, never hard-code the map |
| `mode` | when a mode or time of day is chosen | `{ mode: 'dusk' | 'dark', time: 'dawn' | 'day' | 'dusk' | 'night' }`. `mode` is the gameplay (night = 'dark'); `time` is the look: dawn and day play as 'dusk' |
| `step` | each footfall (walk ≈ 3/s, run ≈ 3.8/s) | `{ run, speed, surface: 'ground' | 'stone', x, y, z }` |
| `jump` | take-off | `{ x, y, z }` |
| `land` | touch-down | `{ impact (m/s, ≈ 6 for a normal jump), surface, x, y, z }` |
| `orb` | an orb is collected | `{ n (1…10), total (10), x, y, z }` |
| `finale` | right after the 10th orb | `{ x, y, z }` |
| `cast` | the mage swings the staff to throw a sun | `{ x, y, z (staff tip), charges (left after this throw), dist }` |
| `sunLaunch` | 0.16 s later, the sun leaves the staff | `{ id, x, y, z, tx, ty, tz, dur (flight s), arc (m) }`: flies on a parabola from (x,y,z) to (tx,ty,tz): `pos = lerp(from, to, k) + up · 4·arc·k(1−k)`, k = time/dur |
| `sunLand` | the sun lands and starts glowing | `{ id, x, y, z, life (7 s), fade (1.6 s) }` |
| `sunSputter` | ~1.2 s before its light starts to fade | `{ id, x, y, z }` |
| `sunOut` | the sun is gone (also sent early if a sun is recycled) | `{ id, x, y, z }` |
| `deny` | throw refused (no charges / cooldown) | `{ x, y, z }` |
| `lantern` | a dark lantern wakes up (Pitch Black only) | `{ x, y, z }` |

## Testing (you can't hear, so measure)
Render your module offline to a WAV and read the stats:
```
# from the repo root (needs: npm i -D playwright-core, plus a Chromium from `npx playwright install chromium`)
node tools/render-audio.cjs <out.wav> <module[,module...]> [--scenario <module>] [--seconds N]
```
It loads `tools/audio-harness.html` in headless Chromium, installs the listed modules on an `OfflineAudioContext`, plays the
scenario's `timeline` (`[[time, event, data], ...]`) plus a `tick` every 0.05 s whose payload is `scenario.tick(t)` (return
`cam` and optionally `camFwd: [x, y, z]` to place the listener), and prints peak/RMS/clipping, page errors, warnings and per-0.5 s
`rmsDb/peakDb/zcr` (zcr = zero crossings per second, a rough brightness measure). Make your `demo()` a 40–60 s scene that
exercises everything you made, in both modes, with quiet gaps between events so each one can be judged. Check: no page errors,
no clipped samples, levels in range, each event visible as a bump at its time, no stuck/never-ending voices (level returns to the
bed after events), mode change audible. Save your final demo WAV(s) to `results/audio/<name>-demo.wav`
(make the folder if needed) and list timestamps of what to listen for in your report.
