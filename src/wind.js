// Wind gusts. One formula drives both the plant shaders (GUST_GLSL) and the sound (gustAt), so a gust you see rolling
// across the grass is the gust you hear. Broad bands of wind travel along WIND_DIR at about 6 m/s.
export const WIND_DIR = [0.89, 0.45];
export const wind = { uniforms: { uWind: { value: 1 }, uTime: { value: 0 }, uPlayer: { value: { x: 0, y: -99, z: 0, isVector3: true } }, uTrail: { value: { x: 0, y: -99, z: 0, isVector3: true } } } };   // uTrail: where she was ~0.4 s ago   // uTime = game time; uPlayer = the mage (plants part around her)

// written once, in syntax valid in both GLSL and JS (sin / sm are supplied below); every literal has a decimal point
const GUST = 'sm(0.5, 0.92, (0.5 + 0.5 * (0.6 * sin(x * 0.105 + z * 0.053 - t * 0.75) + 0.4 * sin(x * 0.047 - z * 0.081 - t * 0.52 + 1.7))) * (0.75 + 0.25 * sin(t * 0.09)))';

// uWind: the weather's wind strength (1 = a calm evening; storms ~1.8 lean everything harder, and never quite drop to still)
export const GUST_GLSL = `
uniform float uWind;
float gustAt(vec2 p, float t) { float x = p.x, z = p.y; float g = ${GUST.replaceAll('sm(', 'smoothstep(')}; return min(1.5, g * uWind + max(0.0, uWind - 1.0) * 0.3); }
const vec2 WIND_DIR = vec2(${WIND_DIR[0].toFixed(3)}, ${WIND_DIR[1].toFixed(3)});`;

const sm = (a, b, v) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
const gustFn = new Function('sin', 'sm', 'x', 'z', 't', `return ${GUST};`);
/** gust strength 0..1 at world (x, z) and game time t — the same value the shaders compute */
export const gustAt = (x, z, t) => { const k = wind.uniforms.uWind.value; return Math.min(1.5, gustFn(Math.sin, sm, x, z, t) * k + Math.max(0, k - 1) * 0.3); };
