// Touch controls (phones/tablets): floating joystick on the left (push to the edge to run), drag the rest of the screen to
// look, pinch to zoom, jump button, sun button (Pitch Black), fullscreen. Enabled on coarse pointers or with ?touch.
import { bus } from './events.js';

export const isTouch = () => matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch');

export function setupTouch({ player, modes }) {
  if (!isTouch()) return { on: false };
  document.body.classList.add('touch');
  const card = document.querySelector('#dark small'); if (card) card.textContent = 'No moon. Your staff is the only light. Tap the ground or ☀ to throw a little sun: 3 charges, they recharge. Touch a dark lantern to wake it.';
  const el = (tag, cls, html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };
  const ui = document.getElementById('ui');
  const zone = el('div', 'tzone'), base = el('div', 'tbase'), knob = el('div', 'tknob'); base.append(knob); zone.append(base);
  const jump = el('button', 'tbtn tjump', '<span>⤒</span>'), sun = el('button', 'tbtn tsun', '<span>☀</span>'), fs = el('button', 'tfs', '⛶');
  const rotate = el('div', 'trotate', 'turn your device sideways for the best view ↻');
  ui.append(zone, jump, sun, fs, rotate);

  // ---- joystick ----
  const R = 62; let id = null, cx = 0, cy = 0;
  const rest = () => { base.classList.remove('on', 'run'); base.style.left = ''; base.style.top = ''; knob.style.transform = ''; };
  zone.addEventListener('pointerdown', (e) => {
    if (id !== null) return; id = e.pointerId; zone.setPointerCapture(id); cx = e.clientX; cy = e.clientY;
    base.style.left = `${cx}px`; base.style.top = `${cy}px`; base.classList.add('on'); e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const dx = e.clientX - cx, dy = e.clientY - cy, m = Math.hypot(dx, dy), k = Math.min(1, m / R), nx = m ? (dx / m) * k : 0, ny = m ? (dy / m) * k : 0;
    knob.style.transform = `translate(${nx * R}px, ${ny * R}px)`; base.classList.toggle('run', k > 0.85);
    Object.assign(player.analog, { x: nx, y: -ny, on: true });
  });
  const end = (e) => { if (e.pointerId !== id) return; id = null; Object.assign(player.analog, { x: 0, y: 0, on: false }); rest(); };
  zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);

  // ---- buttons ----
  const press = (b, fn) => b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); b.classList.add('down'); fn(); setTimeout(() => b.classList.remove('down'), 140); });
  press(jump, () => player.jump());
  press(sun, () => modes.throwAhead());
  bus.on('mode', ({ mode }) => sun.classList.toggle('on', mode === 'dark'));
  const buzz = (p) => { try { navigator.vibrate?.(p); } catch {} };   // Android; iPhones ignore it
  bus.on('orb', () => buzz(18)); bus.on('finale', () => buzz([30, 60, 30, 60, 80]));
  if (document.fullscreenEnabled || document.webkitFullscreenEnabled) {
    press(fs, () => {
      const d = document, r = d.documentElement;
      if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else Promise.resolve((r.requestFullscreen || r.webkitRequestFullscreen).call(r, { navigationUI: 'hide' })).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
    });
  } else fs.remove();
  // keep the browser from scrolling/zooming the page
  for (const t of ['gesturestart', 'dblclick']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
  return { on: true };
}
