// Times of day. Night is the old "Pitch Black" (gameplay mode 'dark': the staff is the light, suns, dark lamps); dawn,
// day and dusk all play the calm way (mode 'dusk') and differ only in look. Dusk's values are the scene as built
// (lighting.js), captured at start; dawn and day are listed here. dir = where the sun/moon light comes from.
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
  day: {
    fog: '#a9bfd2', fogD: 0.017, zen: '#3f7fd6', mid: '#93bfea', hor: '#e9f1fb',
    hemi: 1.25, hemiSky: '#d6e8ff', hemiGround: '#46552f', moon: 2.6, moonColor: '#fff1d6', dir: [-12, 40, 10],
    rim: 0.3, rimColor: '#fff4e0', staff: [0.4, 3], env: 1.2, vignette: 0.22, bloom: 0.4,
    glowDim: 0.12, glowLight: 0.0, pool: 0.12, mist: 0.2, stars: 0, fireflies: false, motes: 1,
  },
};
