import { lockMode } from './desktop.js';
// Counter, start hint, finale message, title menu, sun charges, toasts.
const TOUCH_HINTS = { dusk: 'Left thumb: move (push to the edge to run) · drag: look · pinch: zoom · ⤒ jump', dark: 'Left thumb: move · drag: look · tap the ground or ☀ to throw a little sun · ⤒ jump' };
const HINTS = { dusk: 'Mouse to look · WASD to move · Shift to run · Space to jump · Esc for the menu', dark: 'Mouse to look · WASD to move · Space to jump · Click to throw a little sun at the ring (or F) · Esc for the menu' };
const PAD_HINTS = { dusk: 'Left stick: move (push all the way to run) · Right stick: look · Ⓐ jump · ☰ menu', dark: 'Left stick: move · Right stick: look · RT: throw a little sun at the ring · Ⓐ jump · ☰ menu' };
const DRAG_HINTS = { dusk: 'WASD to move · Shift to run · Space to jump · drag to look', dark: 'WASD to move · Shift to run · Space to jump · Click or F to throw a little sun' };
export function createUI() {
  const $ = (id) => document.getElementById(id);
  const count = $('count'), counter = $('counter'), hint = $('hint'), msg = $('msg'), charges = $('charges'), toast = $('toast'), menu = $('menu');
  const dots = [...charges.children]; let hintTimer = 0, toastTimer = 0;
  const load = { target: 0, shown: 0, done: false }, bar = $('load-bar'), pct = $('load-pct');
  let lastT = performance.now();
  const ease = (now) => {
    const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    load.shown += (load.target - load.shown) * Math.min(1, dt * (load.done ? 9 : 4));
    bar.style.transform = `scaleX(${load.shown.toFixed(4)})`; pct.textContent = `${Math.floor(load.shown * 100 + 0.5)}%`;
    if (load.done && load.shown > 0.995) { const l = $('loading'); pct.textContent = '100%'; l.style.opacity = '0'; setTimeout(() => l.remove(), 1100); return; }
    requestAnimationFrame(ease);
  };
  requestAnimationFrame(ease);
  return {
    // loading screen: progress(target, label) sets where the bar is heading; it eases there every frame, so it never jumps
    /** a question on the loading screen (finding a friend): text and one button; null removes it */
    loadingChoice(text, label, onPick) {
      document.getElementById('load-choice')?.remove(); if (!text) return;
      const box = Object.assign(document.createElement('div'), { id: 'load-choice' }); box.append(text + ' ');
      if (label) { const b = Object.assign(document.createElement('button'), { textContent: label }); b.onclick = () => { box.remove(); onPick(); }; box.append(b); }
      document.getElementById('loading')?.append(box);
    },
    progress(p, label) { load.target = Math.max(load.target, p); if (label) $('load-label').textContent = label; },
    ready() { load.target = 1; load.done = true; },
    setCount(n, total = 10) { count.textContent = `${n} / ${total}`; counter.classList.remove('pop'); void counter.offsetWidth; counter.classList.add('pop'); setTimeout(() => counter.classList.remove('pop'), 260); },
    setLamps(n, total) { const el = document.getElementById('lampcount'); if (el) el.textContent = `${n} / ${total}`; },
    finale() { msg.classList.add('show'); },
    hideFinale() { msg.classList.remove('show'); },
    reset(total = 10) { count.textContent = `0 / ${total}`; msg.classList.remove('show'); },
    setMode(m) { hint.textContent = (document.body.classList.contains('pad') ? PAD_HINTS : document.body.classList.contains('touch') ? TOUCH_HINTS : lockMode ? HINTS : DRAG_HINTS)[m]; hint.style.opacity = '0.9'; clearTimeout(hintTimer); hintTimer = setTimeout(() => { hint.style.opacity = '0'; }, m === 'dark' ? 9000 : 6000);
      charges.classList.toggle('on', m === 'dark'); },
    setCharges(n, progress, max) { const sb = document.querySelector('.tsun'); if (sb) sb.dataset.n = n; dots.forEach((d, i) => { d.style.display = i < max ? '' : 'none'; d.classList.toggle('full', i < n); d.style.setProperty('--fill', i === n ? progress.toFixed(3) : i < n ? 1 : 0); }); },
    deny() { charges.classList.remove('deny'); void charges.offsetWidth; charges.classList.add('deny'); },
    toast(text, ms = 1800) { toast.textContent = text; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), ms); },
    // title menu: one button; resolves when the walk begins (the time of day and the weather come on their own)
    waitForStart() {
      menu.classList.add('show'); document.body.classList.add('menu-open'); hint.style.opacity = '0';
      return new Promise((done) => {
        const go = () => { removeEventListener('keydown', onKey); menu.classList.remove('show'); document.body.classList.remove('menu-open'); done(); };
        const onKey = (e) => { if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') { e.preventDefault(); go(); } };
        $('begin').onclick = go; addEventListener('keydown', onKey);
      });
    },
  };
}
