// Desktop mouse look + pause menu. Once a mode is chosen the cursor is captured (Pointer Lock) and moving the mouse turns
// the camera. Esc (which browsers reserve for releasing the mouse) or leaving the window opens the pause menu: resume,
// switch Dusk / Pitch Black, mouse settings, sound, start over. Touch devices get a ⏸ button for the same menu.
// Browsers without pointer lock, and automated tests (unless ?lock), keep click-and-drag camera controls.
import { isTouch } from './touch.js';

const params = new URLSearchParams(location.search);
export const lockMode = !isTouch() && 'requestPointerLock' in HTMLElement.prototype && (!navigator.webdriver || params.has('lock'));

const SETTINGS_KEY = 'lantern-walk.settings';
const load = () => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch {} };

export function setupDesktop({ dom, player, modes, audio, ui }) {
  const $ = (id) => document.getElementById(id);
  const menu = $('pause'), resumeBtn = $('resume'), sens = $('sens'), invert = $('invert'), soundBtn = $('sound'), note = $('pause-note');
  const settings = { sens: 1, invertY: false, ...load() };
  const apply = () => { player.lookSens = 0.0024 * settings.sens; player.invertY = settings.invertY; sens.value = settings.sens; invert.checked = settings.invertY; };
  apply();
  sens.oninput = () => { settings.sens = +sens.value; apply(); save(settings); };
  invert.onchange = () => { settings.invertY = invert.checked; apply(); save(settings); };

  const state = { paused: false, started: false };
  const locked = () => document.pointerLockElement === dom;
  let lockedAt = 0;

  function lock() {
    if (!lockMode) return;
    const plain = () => { try { return dom.requestPointerLock(); } catch { return null; } };
    let p; try { p = dom.requestPointerLock({ unadjustedMovement: true }); } catch { p = plain(); }
    // raw input isn't supported everywhere; Chrome also refuses for ~1 s right after Esc
    p?.catch?.(() => { const q = plain(); q?.catch?.(() => { if (state.paused) note.textContent = 'one moment… click Resume again'; }); });
  }

  // ---- mouse look ----
  document.addEventListener('mousemove', (e) => {
    if (!locked() || state.paused || performance.now() - lockedAt < 120) return;   // browsers sometimes send one bogus jump right after capture
    if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;          // …or a rare spike later: drop it
    player.look(e.movementX, e.movementY);
  });
  // clicking the game while the mouse is free takes it back (the click is not also a throw)
  dom.addEventListener('pointerdown', (e) => { if (lockMode && e.pointerType === 'mouse' && state.started && !state.paused && !locked()) lock(); });

  // ---- pause menu ----
  function refresh() {
    for (const b of menu.querySelectorAll('[data-mode]')) b.classList.toggle('current', !!modes.pinned && b.dataset.mode === (modes.time === 'night' ? 'dark' : modes.time));
    soundBtn.querySelector('span').textContent = audio?.muted ? 'off' : 'on';
  }
  const title = menu.querySelector('h2'), resumeLabel = resumeBtn.innerHTML, restartLabel = $('restart').innerHTML;
  function setEnded(on, text = '', heading = 'The forest is awake ✨') {   // the end of the walk reuses this menu: "Play again" first, "Keep exploring" to stay
    state.ended = on; document.body.classList.toggle('ended', on);
    title.textContent = on ? heading : 'Paused';
    resumeBtn.innerHTML = on ? '▶&nbsp; Keep exploring' : resumeLabel;
    $('restart').innerHTML = on ? '↺&nbsp; Play this forest again' : restartLabel;   // the new-forest button (shown only now) is the default
    $('pause-end').innerHTML = text;   // our own markup (stars), never user input
  }
  function pause() {
    if (state.paused || !state.started) return;
    state.paused = true; player.locked = true; note.textContent = '';
    refresh(); menu.classList.add('show'); document.body.classList.add('paused');
    if (audio?.ctx.state === 'running') audio.ctx.suspend();   // sound stops too, and resumes where it left off
    if (locked()) document.exitPointerLock();
  }
  // the end card: the same menu over the still-running forest (the finale music plays on); only she stands still
  function showEnd(text, heading) {
    if (!state.started || state.paused || state.ended) return;
    setEnded(true, text, heading); player.locked = true; note.textContent = '';
    refresh(); menu.classList.add('show'); document.body.classList.add('paused');
    if (locked()) document.exitPointerLock();
  }
  function resume({ lock: relock = true } = {}) {
    if (!state.paused && !state.ended) return;
    if (state.ended) setEnded(false);
    state.paused = false; player.locked = false; menu.classList.remove('show'); document.body.classList.remove('paused');
    if (audio?.ctx.state === 'suspended') audio.ctx.resume();
    if (relock && !player.padActive) lock();   // controller players don't need the mouse captured
  }
  document.addEventListener('pointerlockchange', () => { lockedAt = performance.now(); document.body.classList.toggle('mouselook', locked()); if (!locked() && state.started && !state.ended) pause(); });
  addEventListener('blur', () => { if (lockMode && state.started && !state.ended) pause(); });
  addEventListener('keydown', (e) => {
    if (!state.started) return;
    if (e.code === 'Escape') { if (state.ended) resume(); else if (state.paused) { if (!lockMode) resume(); } else pause(); return; }   // with lock, the browser's Esc releases the mouse → pause
    if (!state.paused && !state.ended) return;
    if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); state.ended ? $('nextforest').click() : resume(); }
    if (e.code === 'KeyR') restartNow();
    if (document.body.classList.contains('debug')) { const n = /^(?:Digit|Numpad)([1-4])$/.exec(e.code); if (n) { modes.setMode(['dawn', 'day', 'dusk', 'dark'][n[1] - 1]); refresh(); } }   // ?debug only
    if (e.code === 'KeyM') setTimeout(refresh, 0);   // main.js toggles the sound
  });
  resumeBtn.onclick = () => resume();
  for (const b of menu.querySelectorAll('[data-mode]')) b.onclick = () => { modes.setMode(b.dataset.mode); refresh(); };
  soundBtn.onclick = () => { audio?.setMuted(!audio.muted); refresh(); };
  // restart in place (main.js supplies onRestart); falls back to reloading the page
  const restartNow = () => { if (api.onRestart) { api.onRestart(); resume(); } else location.href = location.pathname; };
  $('restart').onclick = restartNow;
  $('pausebtn').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); pause(); });

  const api = {
    get paused() { return state.paused; },
    pause, resume, onRestart: null,
    get menuOpen() { return state.paused || state.ended; },
    end: showEnd,
    // call when play begins (inside the click/keypress that chose the mode, so the browser allows capturing the mouse)
    start() { state.started = true; lock(); },
  };
  return api;
}
