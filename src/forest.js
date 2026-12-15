// The forest's name and seed in the title and pause menus, plus "New forest" (a fresh random seed) and "The old wood"
// (the hand-made map). Switching forests reloads the page with the new seed, keeping the character; the browser has
// the models cached, so it is quick. The address bar always holds the current seed, so a forest can be shared.
import { randomSeed } from './map/generate.js';
import { WEATHER_LABEL } from './weather.js';

export function setupForestUI({ layout, seed, hero, weather }) {
  const classic = seed === 'classic';
  for (const el of document.querySelectorAll('.forest-name')) el.textContent = layout.name;
  for (const el of document.querySelectorAll('.forest-seed')) el.textContent = classic ? 'the hand-made map' : `seed ${seed}`;
  for (const el of document.querySelectorAll('.oldwood')) el.hidden = classic;
  // weather: shown with the forest; the pause menu can change it
  const showWeather = () => {
    for (const el of document.querySelectorAll('.forest-weather')) el.textContent = WEATHER_LABEL[weather.kind];
    for (const b of document.querySelectorAll('[data-weather]')) b.classList.toggle('current', b.dataset.weather === weather.kind);
  };
  for (const b of document.querySelectorAll('[data-weather]')) b.onclick = () => { weather.set(b.dataset.weather); showWeather(); };
  showWeather();
  const go = (s) => {
    const q = new URLSearchParams(location.search); q.set('seed', s); q.delete('mode');   // back to the title menu: the click there also starts the sound
    const h = hero(); if (h) q.set('hero', h.toLowerCase());
    window.__releaseGPU?.();   // free the GPU before the next forest loads (Safari)
    location.href = `${location.pathname}?${q}`;
  };
  for (const b of document.querySelectorAll('.newforest')) b.onclick = () => go(randomSeed());
  for (const b of document.querySelectorAll('.oldwood')) b.onclick = () => go('classic');
  addEventListener('keydown', (e) => { if (e.code === 'KeyN' && document.body.classList.contains('paused')) go(randomSeed()); });
}
