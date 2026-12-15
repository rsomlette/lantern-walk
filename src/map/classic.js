// The original hand-made forest, as data. Every map (hand-made or generated from a seed) is one of these objects;
// everything else (terrain, placement, colliders, critter spots, sound positions) is derived from it, so two players
// with the same map object get the same forest. Plain data only: no three.js, no DOM.
//
// Path-relative spots are [u, side]: u = 0..1 along the path, side = metres to the left (+) or right (−) of it.
// Clearing-relative spots are [dx, dz] from the clearing centre.
export const classic = {
  format: 1, id: 'classic', name: 'The old wood',
  start: [0, 30],                                   // spawn
  clearing: [0, -33.5],                             // the old tree with the fairy ring
  path: [[0, 32], [0, 30], [7, 22], [-6, 14], [4, 5], [-2, -3], [-10, -11], [2, -19], [-3, -24], [0, -28], [0, -30]],
  stream: { sines: [[1.2, 0.11, 0], [0.45, 0.31, 1.3]] },   // z = Σ a·sin(f·x + p)
  terrain: { noise: [0, 0] },
  spots: {
    lanterns: [[0.1, 2.2], [0.27, -2.2], [0.47, 2.3], [0.63, -2.2], [0.8, 2.2]],
    clearingLantern: [3.2, 4.9],
    orbs: [0.06, 0.18, 0.31, 0.6, 0.73, 0.86],      // on the path
    bankOrbs: [[6, 2.9], [-6.5, -2.9]],             // [along the stream from the crossing, off the water]
    clearingOrbs: [[-4.6, 3], [4.4, 1.3]],
    giants: [[-31, 18, 1], [30, 4, 2], [-29, -16, 4], [27, -24, 5], [26, 28, 1], [-33, 33, 2]],   // [x, z, kind]
    logs: [[0.14, -5, 4.5, 0.42], [0.36, 5.5, 3.6, 0.36], [0.52, -6, 5, 0.48], [0.69, 5, 4, 0.4], [0.9, -5.5, 3.4, 0.34], [0.22, 7.5, 4.2, 0.45], [0.78, -7, 3.8, 0.38]],
    glow: [[0.04, 2.6], [0.15, -2.8], [0.24, 3.0], [0.35, -2.7], [0.42, 3.2], [0.56, -2.9], [0.67, 3.1], [0.75, -3.0], [0.84, 2.8], [0.93, -2.6]],
    clearingRock: [-3, 5.5],
  },
  decor: { seed: 7, grass: 31 },
  weather: 'clear',
};
