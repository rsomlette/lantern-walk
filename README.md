# Lantern Walk

A small 3D walk through a forest at dusk, in the browser. You play a little mage or witch who follows a lantern-lit path,
crosses a stream on stepping stones and collects ten glowing gems and lights the lamp posts on the way to a clearing.

**Play it: https://rsomlette.github.io/lantern-walk/**

![Dusk on the left, Night on the right](docs/screenshot.jpg)

## Time of day, weather and stars

The day turns as you walk: dawn, day, dusk and night, about twelve minutes round. Each forest's seed decides the hour
you arrive. Dawn, day and dusk are calm walks in different light. **Night** has no moon: your staff is the only light, and it casts real shadows as you walk. You can throw little suns
that light up the area for a few seconds. You start with none: each gem you collect gives you one, and your staff holds
more as you go.

The weather changes on its own too: spells of clear sky, mist or rain, a few minutes each, with wind to match. Rain
comes in showers that swell and ease, and you can hear it. Both follow from the seed and the time played, so the same
forest has the same sky for everyone (ready for walking together later).

A walk earns up to three stars: ★ reach the clearing, ★ find all ten gems, ★ light all six lamp posts. The lamps start
dark; walk up to one (or, at night, land a sun next to it) and it lights for good. Stand under the old tree in the
clearing to end your walk and see your stars, or keep exploring.

Pick who you play as on the title screen or in the pause menu: the mage or the witch. Rabbits, frogs, moths, an owl
and the odd fox live in the forest too.

## A new forest every time

Every visit grows a new forest from a random seed, like a Minecraft world: the path, the stream, the clearing and
everything along them are different, and the seed is in the address bar, so you can share a forest by sharing the link.
The title screen and the pause menu show the forest's name and seed, with **New forest** for another one and
**The old wood** for the original hand-made map (`?seed=classic`).

Each forest is checked before you see it: a flood fill with the player's real movement rules makes sure every gem and
the clearing can be reached, the path crosses the stream exactly once on the stones, and the stream really is in the
way. A seed whose first draft fails tries its next variant, so the same seed always gives the same forest.

## Walk together

Open the menu and press **Walk together**: the game copies an invite link to send to a friend. When they open it, you
are in the same forest, under the same sky, and you can see each other. Gems and lamps count for both of you, a sun
one of you throws lights the forest for the other too, and **Restart** or **New forest** takes you both along.

There is no game server. [Trystero](https://github.com/dmotz/trystero) finds the other browser through public Nostr
relays (only the handshake goes through them, encrypted with the room code in the link), and after that the two
browsers talk directly over WebRTC. The forest and the sky are already the same on both sides (they come from the seed
and the time played), so all the two players send each other is where they are and what they do: a few KB a second.

Some networks (VPNs, firewalls, many office and mobile networks) block direct connections between browsers. Then the
walk goes through those same public Nostr relays instead (`src/net/nostr.js`): short-lived messages that the relays
pass on and don't store, encrypted with the room code, ten a second. It adds a little delay (around 150 ms) and
needs no account or server of our own, and it works on any network that can open the game's page. Add `&relay` to a
link to try this mode on purpose.

Good to know:

- Anyone with the link can join, so share it only with the person you want to walk with. Rooms are for two.
- A direct connection shows each player the other's IP address, as with any peer-to-peer game.
- Through the relays, the walk depends on free public services run by volunteers. If they are all down, players on
  blocked networks can't connect (players who can connect directly aren't affected).

## Controls

| | Keyboard and mouse | Touch |
|---|---|---|
| Move | WASD or arrow keys | joystick under your left thumb |
| Run | hold Shift | push the joystick to the edge |
| Jump | Space | ⤒ button |
| Camera | move the mouse, wheel to zoom | drag on the right side, pinch to zoom |
| Throw a sun (Night) | click to throw at the ring on the ground, or F | tap the ground, or ☀ |
| Menu | Esc | ❚❚ button |

Once the walk begins, the game captures the mouse so moving it turns the camera, as in most third-person PC games.
Esc gives the mouse back and opens the menu. From there you can resume, switch character, get a new forest (N), change the mouse speed or invert it, turn the sound on
or off (also M), or start over (R).

The sound starts with your first click or tap. A GPU from the last few years helps, since the forest is dense and
Night renders moving shadows.

## Sound

Every sound is generated live with the Web Audio API. There are no audio files. The game has three layers:

- an ambient bed with wind, crickets, the stream, an owl and frogs
- a generative soundtrack that adds layers as you collect gems and turns darker at night
- sound effects for footsteps, gem chimes, spells and lanterns

The gem chimes and the music share a key, so collecting gems plays in tune with the soundtrack.
`tools/AUDIO-CONTRACT.md` describes how the game talks to the audio code, and `tools/render-audio.cjs` renders any
module offline to a WAV file for testing.

## Run it locally

```sh
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`. Any static host can serve it. Every push to `main` is
deployed to GitHub Pages by `.github/workflows/pages.yml`.

Add `?seed=<anything>` to pick a forest (`?seed=classic` for the hand-made one), `?mode=dawn|day|dusk|night` to skip the
title menu and hold that time of day, `?weather=clear|mist|rain` to hold the weather, `?debug` for pause-menu buttons
that pin the time (or keys 1–4) and the weather, with a fast-forward, `?hero=witch` to play as the witch, and `?touch` to try the touch controls on a desktop.

`node tools/mapgen.mjs [first seed] [count] [out dir]` draws generated forests from above into a contact sheet
(`index.html`), with the checker's notes, for reviewing seeds without playing them. The map code in `src/map/` is plain
JavaScript with no DOM: `classic.js` (the hand-made map as data), `generate.js` (seed → map), `place.js` (map → where
everything goes) and `validate.js` (is it playable).
The sky follows the same idea: `src/timeofday.js` holds the looks and the day's schedule, `src/weather.js` the weather
spells, and `src/climate.js` blends the two from the seed and the time played.
`src/net/` holds walking together: `together.js` (the room and what the players tell each other) and `friend.js`
(the other player's character).

The two characters are built from the KayKit models by `node tools/make-heroes.cjs <folder with Mage.glb and Rogue.glb> --write`
(the witch is the rogue wearing the mage's hat and holding his staff, recoloured; both are trimmed to the animations the
game uses). `tools/heroes/witch.json` holds her colours.

## Built with

- [three.js](https://threejs.org/) and [postprocessing](https://github.com/pmndrs/postprocessing)
- [Vite](https://vite.dev/)
- [Trystero](https://github.com/dmotz/trystero) for walking together
- [@geckos.io/snapshot-interpolation](https://github.com/geckosio/snapshot-interpolation) to show your friend's movement smoothly

## Credits

The 3D models are free CC0 assets:

- [Stylized Nature MegaKit](https://quaternius.com/) by Quaternius (trees, plants, rocks, mushrooms)
- [KayKit Adventurers](https://kaylousberg.com/game-assets) by Kay Lousberg (the mage, and the rogue who became the witch)

The code is MIT licensed, see [LICENSE](LICENSE).
