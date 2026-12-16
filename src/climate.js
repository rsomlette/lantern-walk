// The day turns and the weather changes on their own while you walk. Both are functions of the forest's seed and the
// time played (not of the clock on the wall), so everyone in the same forest at the same moment of play sees the same
// sky: ready for multiplayer, where the host only has to share how long the walk has been going.
// ?mode= / ?time= pins the time of day and ?weather= the weather (the automated tests); ?debug adds buttons for both
// and a fast-forward to the pause menu.
import { CYCLE, CENTER, phaseAt, startOfDay, timeOf } from './timeofday.js';
import { rng } from './util.js';
import { seedHash } from './map/generate.js';

export const TIME_WORDS = { dawn: 'dawn is breaking', day: 'it is a bright day', dusk: 'dusk is falling', night: 'it is night, and your staff is the only light' };

export function createClimate({ seed, modes, weather, ui, refreshEnv }) {
  const start = startOfDay(rng((seedHash(seed) ^ 0xc10c4) >>> 0)());
  let t = 0, speed = 1, pinned = null, last = null, envT = 0, started = false;
  const look = {};
  const cycleAt = () => (pinned ? CENTER[pinned] : start + t);

  function step(dt) {
    t += dt * speed;
    const [a, b, k] = pinned ? [pinned, pinned, 0] : phaseAt(cycleAt());
    modes.lerpLook(modes.looks[a], modes.looks[b], k, look);
    const night = (a === 'night' ? 1 - k : 0) + (b === 'night' ? k : 0), W = weather.mix(t);
    modes.applyLook(look, night, W); weather.update(dt, t, W);
    const time = k < 0.5 ? a : b, mode = night > 0.5 ? 'dark' : 'dusk';
    if (!last || time !== last.time || mode !== last.mode) {
      if (last && started && mode !== last.mode) ui.toast(mode === 'dark' ? 'night is falling · your staff is your light' : 'dawn breaks', 3500);
      last = { time, mode }; modes.setGameplay(mode, time);   // last first: the 'mode' event's listeners read climate.time
    }
    if ((envT += dt) > 10 && night < 0.9) { envT = 0; refreshEnv?.(); }   // the water reflects the sky as it changes
  }

  return {
    update(dt) { step(dt); },
    /** walking begins (toasts only from here on) */
    begin() { started = true; },
    /** back to the start of this forest's day (restart) */
    reset() { t = 0; last = null; envT = 99; step(0); },
    /** pin a time of day ('dawn' | 'day' | 'dusk' | 'dark' | 'night'), or null to let the day turn again */
    pin(m) { pinned = m ? timeOf(m)[0] : null; last = null; envT = 99; step(0); },
    pinWeather(k) { weather.pin(k); step(0); },
    /** walk together: catch up with a friend who has walked longer (the clock only moves forward) */
    sync(t2) { if (typeof t2 === 'number' && t2 > t + 1) { t = t2; last = null; envT = 99; step(0); } },
    setSpeed(s) { speed = s; }, get speed() { return speed; },
    get pinned() { return pinned; }, get pinnedWeather() { return weather.pinned; },
    get time() { return last?.time ?? 'dusk'; }, get weather() { return weather.kindAt(t); },
    /** how far through the day (0..1 from dawn), for the debug read-out */
    get dayFraction() { return (((cycleAt()) % CYCLE) + CYCLE) % CYCLE / CYCLE; },
    get played() { return t; },
  };
}
