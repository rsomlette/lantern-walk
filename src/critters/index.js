// Wild critters: rabbits, frogs, moths, an owl and a fox. Each lives in its own file and gets the same per-frame
// context ({ player, world, camera, dark, suns }); their sounds are in audio/sfx.js (thump, croak, plop, hoot, flap, yip).
import { rng } from '../util.js';
import { createRabbits } from './rabbit.js';
import { createFrogs } from './frog.js';
import { createMoths } from './moths.js';
import { createOwl } from './owl.js';
import { createFox } from './fox.js';

export function createCritters({ scene, world, player, camera, modes, fx, points, touch = false }) {
  const R = rng(57);
  const rabbits = createRabbits({ scene, world, R, count: touch ? 4 : 6 });
  const frogs = createFrogs({ scene, world, R, fx, count: touch ? 6 : 8 });
  const moths = createMoths({ scene, points });
  const owl = createOwl({ scene, world });
  const fox = createFox({ scene, world });
  const ctx = { player, world, camera, dark: false, day: false, suns: () => modes.state().suns };   // day: broad daylight (no moths, the owl sleeps)
  return {
    update(t, dt) {
      ctx.dark = modes.mode === 'dark'; ctx.day = modes.time === 'day';
      rabbits.update(t, dt, ctx); frogs.update(t, dt, ctx); moths.update(t, dt, ctx); owl.update(t, dt, ctx); fox.update(t, dt, ctx);
    },
    resize: moths.resize,
    spawnFox: (x, z, h) => (x === undefined ? fox.spawnNow(ctx) : fox.placeAt(x, z, h)),
    debug: () => ({ rabbits: rabbits.debug(), frogs: frogs.debug(), moths: moths.debug(), owl: owl.debug(), fox: fox.debug() }),
  };
}
