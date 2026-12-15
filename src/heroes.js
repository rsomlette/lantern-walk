// Character choice: the mage or the witch. Picked on the title screen or in the pause menu ([data-hero] buttons),
// remembered between visits; the other character is only downloaded when it's first chosen. ?hero=witch overrides.
import { HEROES, loadHero } from './assets.js';

const KEY = 'lantern-walk.hero';
/** the character to load at startup */
export function initialHero() {
  const q = new URLSearchParams(location.search).get('hero'), pick = (n) => HEROES.find((h) => h.toLowerCase() === String(n).toLowerCase());
  let saved = null; try { saved = localStorage.getItem(KEY); } catch {}
  return pick(q) || pick(saved) || 'Mage';
}

export function setupHeroes({ player, ui, hero, gltf }) {
  const loaded = { [hero]: gltf }; let current = hero, busy = false;
  const refresh = () => {
    document.querySelectorAll('[data-hero]').forEach((b) => b.classList.toggle('current', b.dataset.hero === current));
    document.body.dataset.hero = current.toLowerCase();
  };
  async function choose(name) {
    if (name === current || busy || !HEROES.includes(name)) return;
    busy = true; document.body.classList.add('hero-loading');
    try {
      loaded[name] ||= await loadHero(name);
      player.setBody(loaded[name]); current = name;
      try { localStorage.setItem(KEY, name); } catch {}
    } catch (e) { console.warn('could not load', name, e); ui.toast('could not load the ' + name.toLowerCase() + ', try again'); }
    busy = false; document.body.classList.remove('hero-loading'); refresh();
  }
  document.querySelectorAll('[data-hero]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); choose(b.dataset.hero); }; });
  refresh();
  return { get current() { return current; }, choose };
}
