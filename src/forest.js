// The forest's name and seed in the title and pause menus, plus "New forest" (a fresh random seed) and "The old wood"
// (the hand-made map). Switching forests reloads the page with the new seed, keeping the character; the browser has
// the models cached, so it is quick. The address bar always holds the current seed, so a forest can be shared.
import { randomSeed } from './map/generate.js';
import { WEATHER_LABEL, WEATHER_WORDS } from './weather.js';
import { TIME_WORDS } from './climate.js';
import { bus } from './events.js';

export function setupForestUI({ layout, seed, hero, climate, debug = false, onGo = null }) {
  const classic = seed === 'classic';
  for (const el of document.querySelectorAll('.forest-name')) el.textContent = layout.name;
  for (const el of document.querySelectorAll('.forest-seed')) el.textContent = classic ? 'the hand-made map' : `seed ${seed}`;
  for (const el of document.querySelectorAll('.oldwood')) el.hidden = classic;
  // the time and weather right now, in words (title menu, pause menu); they change on their own as the walk goes on
  const ICON = { dawn: '🌅', day: '☀️', dusk: '🌆', night: '🌑' };
  const showNow = () => {
    const t = climate.time, w = climate.weather;
    for (const el of document.querySelectorAll('.forest-weather')) el.textContent = WEATHER_LABEL[w];
    for (const el of document.querySelectorAll('.now-icon')) el.textContent = ICON[t];
    for (const el of document.querySelectorAll('.now-words')) el.textContent = w === 'clear' ? TIME_WORDS[t] : `${TIME_WORDS[t].split(',')[0]}, and ${WEATHER_WORDS[w]}`;
    for (const b of document.querySelectorAll('[data-weather]')) b.classList.toggle('current', b.dataset.weather === climate.pinnedWeather);
  };
  bus.on('mode', showNow); bus.on('weather', showNow); showNow();
  // ?debug: pin the time (1–4, the buttons) or the weather, let the day run again, fast-forward
  if (debug) {
    document.body.classList.add('debug');
    for (const b of document.querySelectorAll('[data-weather]')) b.onclick = () => { climate.pinWeather(climate.pinnedWeather === b.dataset.weather ? null : b.dataset.weather); showNow(); };
    const clock = document.querySelector('.debugbar .clock'), ff = document.querySelector('.debugbar .ffwd');
    const showClock = () => { const h = (6 + climate.dayFraction * 24) % 24; clock.textContent = `${climate.pinned ? 'pinned' : 'running'} · ${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')} · ${Math.round(climate.played)} s`; };
    setInterval(showClock, 250); showClock();
    document.querySelector('.debugbar .letrun').onclick = () => { climate.pin(null); showNow(); };
    ff.onclick = () => { climate.setSpeed(climate.speed === 1 ? 20 : 1); ff.textContent = `⏩ ×${climate.speed}`; };
  }
  const go = (s) => {
    if (onGo?.(s)) return;   // walking together: both go (together.js)
    const q = new URLSearchParams(location.search); q.set('seed', s); q.delete('mode'); q.delete('time');   // back to the title menu: the click there also starts the sound
    const h = hero(); if (h) q.set('hero', h.toLowerCase());
    window.__releaseGPU?.();   // free the GPU before the next forest loads (Safari)
    location.href = `${location.pathname}?${q}`;
  };
  for (const b of document.querySelectorAll('.newforest')) b.onclick = () => go(randomSeed());
  for (const b of document.querySelectorAll('.oldwood')) b.onclick = () => go('classic');
  addEventListener('keydown', (e) => { if (e.code === 'KeyN' && document.body.classList.contains('paused')) go(randomSeed()); });
}
