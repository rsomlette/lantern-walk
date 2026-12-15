import { lockMode } from './desktop.js';
// Counter, start hint, finale message, title menu, sun charges, toasts.
const TOUCH_HINTS = { dusk: 'Left thumb: move (push to the edge to run) · drag: look · pinch: zoom · ⤒ jump', dark: 'Left thumb: move · drag: look · tap the ground or ☀ to throw a little sun · ⤒ jump' };
const HINTS = { dusk: 'Mouse to look · WASD to move · Shift to run · Space to jump · Esc for the menu', dark: 'Mouse to look · WASD to move · Space to jump · Click to throw a little sun at the ring (or F) · Esc for the menu' };
const DRAG_HINTS = { dusk: 'WASD to move · Shift to run · Space to jump · drag to look', dark: 'WASD to move · Shift to run · Space to jump · Click or F to throw a little sun' };
export function createUI() {
  const $ = (id) => document.getElementById(id);
  const count = $('count'), counter = $('counter'), hint = $('hint'), msg = $('msg'), charges = $('charges'), toast = $('toast'), menu = $('menu');
  const dots = [...charges.children]; let hintTimer = 0, toastTimer = 0;
  return {
    ready() { const l = $('loading'); l.style.opacity = '0'; setTimeout(() => l.remove(), 1100); },
    progress(p) { $('loading').textContent = `entering the forest… ${Math.round(p * 100)}%`; },
    setCount(n, total = 10) { count.textContent = `${n} / ${total}`; counter.classList.remove('pop'); void counter.offsetWidth; counter.classList.add('pop'); setTimeout(() => counter.classList.remove('pop'), 260); },
    finale() { msg.classList.add('show'); },
    setMode(m) { hint.textContent = (document.body.classList.contains('touch') ? TOUCH_HINTS : lockMode ? HINTS : DRAG_HINTS)[m]; hint.style.opacity = '0.9'; clearTimeout(hintTimer); hintTimer = setTimeout(() => { hint.style.opacity = '0'; }, m === 'dark' ? 9000 : 6000);
      charges.classList.toggle('on', m === 'dark'); },
    setCharges(n, progress, max) { const sb = document.querySelector('.tsun'); if (sb) sb.dataset.n = n; dots.forEach((d, i) => { d.style.display = i < max ? '' : 'none'; d.classList.toggle('full', i < n); d.style.setProperty('--fill', i === n ? progress.toFixed(3) : i < n ? 1 : 0); }); },
    deny() { charges.classList.remove('deny'); void charges.offsetWidth; charges.classList.add('deny'); },
    toast(text) { toast.textContent = text; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 1800); },
    // title menu: resolves with the chosen mode
    chooseMode() {
      menu.classList.add('show'); document.body.classList.add('menu-open'); hint.style.opacity = '0';
      return new Promise((done) => {
        const pick = (m) => { removeEventListener('keydown', onKey); menu.classList.remove('show'); document.body.classList.remove('menu-open'); done(m); };
        const onKey = (e) => { if (e.code === 'Digit1' || e.code === 'Numpad1') pick('dusk'); if (e.code === 'Digit2' || e.code === 'Numpad2') pick('dark'); };
        $('dusk').onclick = () => pick('dusk'); $('dark').onclick = () => pick('dark'); addEventListener('keydown', onKey);
      });
    },
  };
}
