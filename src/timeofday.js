// Times of day and the day's cycle. Night is the old "Pitch Black" (gameplay mode 'dark': the staff is the light, suns);
// dawn, day and dusk play the calm way (mode 'dusk') and differ only in look. Dusk's values are the scene as built
// (lighting.js), captured at start; dawn, day and night are listed here. dir = where the sun/moon light comes from.
// The day turns on its own (climate.js): this file is the data.
export const TIMES = ['dawn', 'day', 'dusk', 'night'];
export const TIME_LABEL = { dawn: '🌅 Dawn', day: '☀️ Day', dusk: '🌆 Dusk', night: '🌑 Night' };
/** any accepted name → [time, gameplay mode]. 'dark' and 'night' are the same thing. */
export const timeOf = (m) => { const t = m === 'dark' ? 'night' : TIMES.includes(m) ? m : 'dusk'; return [t, t === 'night' ? 'dark' : 'dusk']; };

export const PRESETS = {
  dawn: {
    fog: '#a88ea6', fogD: 0.026, zen: '#34477e', mid: '#b98aa6', hor: '#ffc08a',
    hemi: 0.85, hemiSky: '#d2b8dc', hemiGround: '#3a3a2c', moon: 1.5, moonColor: '#ffc89a', dir: [-26, 14, 18],
    rim: 1.2, rimColor: '#ffd6b0', staff: [1.2, 3.5], env: 1.0, vignette: 0.32, bloom: 0.75,
    glowDim: 0.5, glowLight: 0.5, pool: 0.5, mist: 1.5, stars: 0.15, fireflies: true, motes: 0.8,
  },
  night: {
    fog: '#000000', fogD: 0.05, zen: '#020309', mid: '#020207', hor: '#030308',
    hemi: 0.05, hemiSky: '#2a3050', hemiGround: '#05070a', moon: 0, moonColor: '#9db4ff', dir: [-14, 30, 16],
    rim: 2.2, rimColor: '#ffbe7a', staff: [5, 7], env: 0.06, vignette: 0.7, bloom: 1.6,
    glowDim: 0.24, glowLight: 0.28, pool: 0.34, mist: 0.2, stars: 0.35, fireflies: true, motes: 0.3,
  },
  day: {
    fog: '#a9bfd2', fogD: 0.017, zen: '#3f7fd6', mid: '#93bfea', hor: '#e9f1fb',
    hemi: 1.25, hemiSky: '#d6e8ff', hemiGround: '#46552f', moon: 2.6, moonColor: '#fff1d6', dir: [-12, 40, 10],
    rim: 0.3, rimColor: '#fff4e0', staff: [0.4, 3], env: 1.2, vignette: 0.22, bloom: 0.4,
    glowDim: 0.12, glowLight: 0.0, pool: 0.12, mist: 0.2, stars: 0, fireflies: false, motes: 1,
  },
};

// one day, in seconds of play: [time, at]; the look blends between neighbouring keys (about 12 minutes per day)
export const CYCLE_KEYS = [['dawn', 0], ['dawn', 50], ['day', 100], ['day', 330], ['dusk', 380], ['dusk', 490], ['night', 540], ['night', 700], ['dawn', 750]];
export const CYCLE = 750;
export const CENTER = { dawn: 25, day: 215, dusk: 435, night: 620 };   // where each time sits in the cycle (pinning, debug)
/** where a forest's day starts, from its seed: mostly late day or dusk, sometimes dawn or the dark */
export const startOfDay = (r) => (r < 0.15 ? 5 + r / 0.15 * 40 : r < 0.35 ? 120 + (r - 0.15) / 0.2 * 200 : r < 0.85 ? 330 + (r - 0.35) / 0.5 * 150 : 545 + (r - 0.85) / 0.15 * 130);
/** the look at cycle time c: [time a, time b, k] (blend k from a to b, smoothed) */
export function phaseAt(c) {
  c = ((c % CYCLE) + CYCLE) % CYCLE;
  for (let i = 0; i < CYCLE_KEYS.length - 1; i++) {
    const [a, ta] = CYCLE_KEYS[i], [b, tb] = CYCLE_KEYS[i + 1];
    if (c < tb) { const k = (c - ta) / (tb - ta); return [a, b, a === b ? 0 : k * k * (3 - 2 * k)]; }
  }
  return ['dawn', 'dawn', 0];
}
