// Controller support (Xbox-style layout via the Gamepad API: ROG Ally / Steam Deck built-in controls, Xbox and
// PlayStation pads). Left stick moves (push all the way to run), right stick looks, A jumps, RT throws a sun at the aim
// ring and B just ahead (Pitch Black), Menu/View opens the pause menu. In menus the D-pad or left stick moves between
// buttons, A presses, B goes back. As soon as the pad is used the hints switch to controller wording; touching the mouse,
// keyboard or screen switches them back.
import { bus } from './events.js';

const A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, LT = 6, RT = 7, VIEW = 8, MENU = 9, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;
const DEAD = 0.16, LOOK_RATE = 2.7;   // stick deadzone; full right-stick deflection turns the camera ~2.7 rad/s

const dead = (x, y) => {   // radial deadzone, rescaled so movement starts smoothly just past it
  const m = Math.hypot(x, y); if (m < DEAD) return [0, 0, 0];
  const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m; return [x * k, y * k, Math.min(1, (m - DEAD) / (1 - DEAD))];
};

export function setupGamepad({ player, modes, desktop, ui, unlock, audio }) {
  if (!('getGamepads' in navigator)) return { get active() { return false; } };
  const prev = [];   // previous frame's buttons, for presses
  let active = false, ownsStick = false, focusIdx = 0, navHeld = 0, navT = 0, soundNagged = false, last = performance.now();

  const setActive = (on) => {
    if (active === on) return; active = on; player.padActive = on;
    document.body.classList.toggle('pad', on); ui.setMode(modes.mode);   // re-show the hint in the right wording
  };
  // any mouse, key or touch use hands control back to them
  const off = () => setActive(false);
  addEventListener('keydown', off); addEventListener('pointerdown', off);
  let mx = 0; addEventListener('mousemove', (e) => { mx += Math.abs(e.movementX) + Math.abs(e.movementY); if (mx > 40) { mx = 0; off(); } });

  // ---- menus: move a highlight between the visible buttons ----
  const menuItems = () => {
    const open = document.querySelector('#menu.show, #pause.show'); if (!open) return null;
    return [...open.querySelectorAll('button, input')].filter((e) => e.offsetParent !== null && !e.disabled);
  };
  const highlight = (items) => { focusIdx = (focusIdx + items.length) % items.length; items.forEach((e, i) => e.classList.toggle('padfocus', i === focusIdx)); items[focusIdx].focus({ preventScroll: true }); };
  const clearHighlight = () => document.querySelectorAll('.padfocus').forEach((e) => e.classList.remove('padfocus'));
  function navigate(items, dir, horiz) {
    const el = items[focusIdx];
    if (horiz && el?.type === 'range') { const step = +el.step || 0.1; el.value = Math.min(+el.max, Math.max(+el.min, +el.value + dir * step)); el.dispatchEvent(new Event('input')); return; }
    focusIdx += dir; highlight(items);
  }
  function press(el) { if (!el) return; if (el.type === 'checkbox') { el.checked = !el.checked; el.dispatchEvent(new Event('change')); } else if (el.type !== 'range') el.click(); }

  function rumble(pad, ms, strong, weak) {
    try { pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }); } catch {}
  }
  let lastPad = null;
  bus.on('orb', () => active && rumble(lastPad, 120, 0.25, 0.6));
  bus.on('finale', () => active && rumble(lastPad, 700, 0.6, 0.9));
  bus.on('cast', () => active && rumble(lastPad, 60, 0, 0.35));

  function poll(now) {
    requestAnimationFrame(poll);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((p) => p && p.connected) : [];
    // use whichever pad was touched most recently
    let pad = null; for (const p of pads) if (!pad || p.timestamp > pad.timestamp) pad = p;
    if (!pad) { if (ownsStick) { player.analog.on = false; ownsStick = false; } return; }
    lastPad = pad;
    const btn = (i) => { const b = pad.buttons[i]; return !!b && (b.pressed || b.value > 0.5); };
    const pressed = (i) => btn(i) && !prev[i];
    const [lx, ly, lm] = dead(pad.axes[0] || 0, pad.axes[1] || 0), [rx, ry, rm] = dead(pad.axes[2] || 0, pad.axes[3] || 0);
    const anyInput = lm > 0 || rm > 0 || pad.buttons.some((b, i) => i < 16 && (b.pressed || b.value > 0.5));
    if (anyInput) {
      setActive(true); unlock();
      // browsers only let sound start after a click, key or tap; a controller press doesn't count everywhere
      if (!soundNagged && audio?.ctx && audio.ctx.state !== 'running' && !desktop.paused) { soundNagged = true;
        setTimeout(() => { if (audio.ctx.state !== 'running') ui.toast('tap the screen or press any key once to turn on the sound'); }, 600); }
    }

    const items = menuItems();
    if (items) {   // ---- in a menu ----
      if (ownsStick) { player.analog.on = false; ownsStick = false; }
      if (!items.some((e) => e.classList.contains('padfocus'))) { if (anyInput) { const def = items.findIndex((e) => e.hasAttribute('data-default')); focusIdx = def >= 0 ? def : Math.max(0, items.findIndex((e) => e.classList.contains('primary') || e.closest('.cards') || (e.dataset.mode && e.classList.contains('current')))); highlight(items); } }
      else {
        const v = btn(UP) || ly < -0.5 ? -1 : btn(DOWN) || ly > 0.5 ? 1 : 0, h = btn(LEFT) || lx < -0.5 ? -1 : btn(RIGHT) || lx > 0.5 ? 1 : 0;
        const dir = v || h;
        if (dir) { navT -= dt; if (navHeld !== dir || navT <= 0) { navigate(items, dir, !v && !!h); navT = navHeld === dir ? 0.12 : 0.4; navHeld = dir; } } else navHeld = 0;
        if (pressed(A)) press(items[focusIdx]);
      }
      if ((pressed(B) || pressed(MENU)) && desktop.menuOpen) { clearHighlight(); desktop.resume({ lock: false }); }
    } else {       // ---- playing ----
      clearHighlight();
      if (lm > 0) { player.analog.x = lx * lm / Math.hypot(lx, ly); player.analog.y = -ly * lm / Math.hypot(lx, ly); player.analog.on = true; ownsStick = true; }
      else if (ownsStick) { player.analog.on = false; player.analog.x = player.analog.y = 0; ownsStick = false; }
      if (rm > 0) {   // a curve: gentle near the centre for aiming, quick at full tilt
        const k = Math.pow(rm, 1.7) / Math.hypot(rx, ry), s = LOOK_RATE * dt / player.lookSens;
        player.look(rx * k * s * 1.0, ry * k * s * 0.6);
      }
      if (pressed(A)) player.jump();
      if (modes.mode === 'dark' && !player.locked) {
        if (pressed(RT) || pressed(X)) modes.throwAtAim();
        if (pressed(B)) modes.throwAhead();
      }
      if (pressed(MENU) || pressed(VIEW)) desktop.pause();
    }
    pad.buttons.forEach((b, i) => (prev[i] = b.pressed || b.value > 0.5));
  }
  requestAnimationFrame(poll);
  return { get active() { return active; } };
}
