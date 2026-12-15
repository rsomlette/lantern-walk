// Three stars per walk: ★ reach the clearing, ★ find all the gems, ★ light every lamp post. Reaching the clearing earns
// its star and says what is still out there; standing under the old tree in the middle ends the walk (the end card),
// and so does earning the last of the three stars. Nothing pauses on its own when she just passes through.
import { bus } from './events.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

export function createScore({ layout, player, orbs, modes, ui, desktop }) {
  const [cx, cz] = layout.clearing;
  let reached = false, cardT = -1, shownFull = false, time = 0, wasFull = false, gemsSeen = 0, sinceGem = 99, underT = 0, armed = true;
  const stars = () => {
    const gems = orbs.collected, gemsAll = orbs.orbs.length, { lit, total } = modes.lamps;
    return { reached, gems: gems === gemsAll, lamps: lit === total, gemsN: gems, gemsAll, lit, total };
  };
  const card = () => {
    const s = stars(), n = [s.reached, s.gems, s.lamps].filter(Boolean).length;
    const row = (ok, text) => `<span class="star ${ok ? 'on' : ''}">${ok ? '★' : '☆'}</span> ${text}`;
    const html = `<span class="stars">${'★'.repeat(n)}${'☆'.repeat(3 - n)}</span><br>` +
      `${row(s.reached, 'reached the clearing')}<br>${row(s.gems, `gems ${s.gemsN} / ${s.gemsAll}`)}<br>${row(s.lamps, `lamps lit ${s.lit} / ${s.total}`)}<br><small>${fmt(time)}</small>`;
    desktop.end(html, n === 3 ? 'The forest is awake ✨' : 'You reached the clearing');
    if (n === 3) shownFull = true;
    bus.emit('stars', { n, ...s, time });
  };
  return {
    get stars() { return stars(); }, get time() { return time; },
    update(dt) {
      if (desktop.menuOpen) return;
      time += dt;
      const p = player.root.position;
      sinceGem += dt; if (orbs.collected !== gemsSeen) { gemsSeen = orbs.collected; sinceGem = 0; }
      const dc = Math.hypot(p.x - cx, p.z - cz);
      if (!reached && dc < 7) {
        reached = true; const s0 = stars(), left = [s0.gems ? '' : `${s0.gemsAll - s0.gemsN} gems`, s0.lamps ? '' : `${s0.total - s0.lit} lamps`].filter(Boolean).join(' and ');
        ui.toast(left ? `★ the clearing · stand under the old tree to end your walk, or find the ${left} still out there` : '★ the clearing · stand under the old tree to end your walk', 6000);
      }
      // under the old tree (the ring's middle) for a moment: the end of the walk. Leave and come back to see it again.
      if (dc > 4.5) armed = true;
      underT = dc < 3.2 && armed ? underT + dt : 0;
      if (underT > 1.5 && cardT < 0) { armed = false; underT = 0; cardT = 2.5; }
      const s = stars(), full = s.reached && s.gems && s.lamps;
      if (full && !wasFull && !shownFull && cardT < 0) cardT = 0;   // the last star: the card again, with all three
      wasFull = full;
      if (cardT >= 0 && (cardT += dt) > 2.5 && sinceGem > 5) { cardT = -1; ui.hideFinale(); card(); }   // never on top of the gem finale
    },
    reset() { reached = false; cardT = -1; shownFull = false; wasFull = false; time = 0; gemsSeen = orbs.collected; sinceGem = 99; underT = 0; armed = true; },
  };
}
