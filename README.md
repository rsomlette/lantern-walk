# Lantern Walk

A small 3D walk through a forest at dusk, in the browser. You play a little mage who follows a lantern-lit path,
crosses a stream on stepping stones and collects ten glowing orbs on the way to a clearing.

**Play it: https://rsomlette.github.io/lantern-walk/**

![Dusk mode on the left, Pitch Black mode on the right](docs/screenshot.jpg)

## Two ways to play

- **Dusk** is the calm version. Mushrooms glow, lanterns are lit and fireflies drift around.
- **Pitch Black** turns the moon off. Your staff is the only light, and it casts real shadows as you walk. You can throw
  little suns that light up the area for a few seconds. You get three, and they recharge. Walk up to a dark lantern, or
  land a sun next to it, and it lights up for good.

## Controls

| | Keyboard and mouse | Touch |
|---|---|---|
| Move | WASD or arrow keys | joystick under your left thumb |
| Run | hold Shift | push the joystick to the edge |
| Jump | Space | ⤒ button |
| Camera | drag to orbit, wheel to zoom | drag on the right side, pinch to zoom |
| Throw a sun (Pitch Black) | click the ground, or F | tap the ground, or ☀ |
| Mute | M | |

The sound starts on your first click or tap. A GPU from the last few years helps, since the forest is dense and Pitch
Black renders moving shadows.

## Sound

Every sound is generated live with the Web Audio API. There are no audio files. The game has three layers:

- an ambient bed with wind, crickets, the stream, an owl and frogs
- a generative soundtrack that adds layers as you collect orbs and turns darker in Pitch Black
- sound effects for footsteps, orb chimes, spells and lanterns

The orb chimes and the music share a key, so collecting orbs plays in tune with the soundtrack.
`tools/AUDIO-CONTRACT.md` describes how the game talks to the audio code, and `tools/render-audio.cjs` renders any
module offline to a WAV file for testing.

## Run it locally

```sh
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`. Any static host can serve it. Every push to `main` is
deployed to GitHub Pages by `.github/workflows/pages.yml`.

Add `?mode=dusk` or `?mode=dark` to the URL to skip the title menu, and `?touch` to try the touch controls on a desktop.

## Built with

- [three.js](https://threejs.org/) and [postprocessing](https://github.com/pmndrs/postprocessing)
- [Vite](https://vite.dev/)

## Credits

The 3D models are free CC0 assets:

- [Stylized Nature MegaKit](https://quaternius.com/) by Quaternius (trees, plants, rocks, mushrooms)
- [KayKit Adventurers](https://kaylousberg.com/game-assets) by Kay Lousberg (the mage)

The code is MIT licensed, see [LICENSE](LICENSE).
