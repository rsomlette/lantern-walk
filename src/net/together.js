// Walk together: two players in the same forest, browser to browser, with no server of our own and no account.
// Trystero finds the other browser through public Nostr relays (the handshake, encrypted with the room code) and then
// connects the two directly over WebRTC. When their networks won't allow that (a VPN, a firewall, a strict network),
// the walk goes through the Nostr relays instead (nostr.js): a little more delay, but it works wherever the page loads.
//
// The link is only a room code: whoever opens it connects first and gets the forest's seed from their friend
// (seedFromFriend), and keeps their own character. The forest is the same because the seed is; the sky is the same
// because it only depends on the seed and how long the walk has been going. So the two players only exchange:
//   pose   a snapshot { id, time, state: [{ x, y, z, f, a, s }] }, 12 a second direct, 10 through the relays
//   state  { v, seed, epoch, t, gems, lamps, hero }: on joining and every few seconds. Merged, not obeyed: a gem or a
//          lamp counts as taken if either has taken it, the clock follows whoever has walked longer. So there is no
//          host, nobody has to join first, and a reload just rejoins.
//   gem / lamp / sun   as they happen; restart (epoch + 1) and forest (a new seed) take both players along.
// All of this is only downloaded when it is needed (an invite, or a link with ?room=).
import { createFriend, ANIMS, poseSnapshot } from './friend.js';

const APP = 'lantern-walk/rsomlette.github.io', V = 1;
const ACTIONS = ['pose', 'state', 'gem', 'lamp', 'sun', 'restart', 'forest'];
let early = null;   // a link opened before the forest was built (an invite link that has no seed)
/** a connection problem in plain words */
export function explain(e) {
  const m = String(e?.message || e?.code || e || '');
  if (e?.code === 'room-full') return 'this walk already has two people in it';
  if (/SDP|TURN|ICE|connect to peer/i.test(m)) return 'found your friend, but could not reach them, even through the relays';
  return 'could not connect: ' + m;
}
/**
 * The link to the friend: direct (WebRTC) when the two browsers can connect, through the Nostr relays when they can't.
 * send() picks the way; on() listens to both. ?relay pretends direct connections are blocked (to test the fallback).
 */
async function openLink(code) {
  const [{ joinRoom }, { openChannel }] = await Promise.all([import('trystero'), import('./nostr.js')]);
  const direct = new Set(), on = { change: [], error: [] };
  let was = false, full = false;   // full: the relays say both others are walking together already
  const change = () => { const now = link.connected; if (now !== was) { was = now; on.change.forEach((f) => f(now)); } };
  const ch = await openChannel(code, { flushMs: 100, onPeer: () => { full = false; change(); },
    onFull: () => { full = true; change(); if (!link.connected) on.error.forEach((f) => f({ code: 'room-full' })); } });
  const noDirect = new URLSearchParams(location.search).has('relay');
  const room = joinRoom({ appId: APP, password: code, identity: 'none', maxUsers: 2,
    ...(noDirect ? { rtcConfig: { iceServers: [], iceTransportPolicy: 'relay' } } : {}) }, code);   // walks are for two
  const act = {}; for (const n of ACTIONS) act[n] = room.makeAction(n);
  const hello = room.makeAction('hello');   // over the direct link: our id on the relays, so both relay sides pair up too
  hello.onMessage((id) => ch.pair(id));
  room.onPeerJoin(({ peerId }) => { direct.add(peerId); hello.send(ch.self, { target: peerId }).catch(() => {}); change(); });
  room.onPeerLeave(({ peerId }) => { direct.delete(peerId); change(); });
  // a failed direct connection is normal on many networks (the relays take over), so only a full room is news to the player
  room.onError?.((e) => { console.warn('together:', e?.code, e?.message); if (e?.code === 'room-full') on.error.forEach((f) => f(e)); });
  const link = {
    code,
    get connected() { return direct.size > 0 || !!ch.peer; }, get full() { return full; },
    get mode() { return direct.size ? 'direct' : ch.peer ? 'relay' : 'none'; },
    send(n, d) {
      if (direct.size) act[n].send(d).catch(() => {});
      else if (ch.peer) n === 'pose' ? ch.sendLatest(n, d) : ch.send(n, d);
    },
    on(n, fn) { act[n].onMessage(fn); ch.on(n, fn); },
    onChange(fn) { on.change.push(fn); }, onError(fn) { on.error.push(fn); },
    leave() { room.leave(); ch.close(); },
    get stats() { return { ...ch.stats, open: ch.relaysOpen }; },
  };
  return link;
}
/**
 * An invite link is just ?room=…: the forest comes from the friend. Connect before building anything and wait for
 * their seed. onSlow(alone) is called after a while with a function that gives up and walks a forest of one's own.
 */
export async function seedFromFriend(code, { onSlow, onError } = {}) {
  early = await openLink(code);
  early.onError((e) => onError?.(e));
  return new Promise((resolve) => {
    let done = false; const finish = (s) => { if (!done) { done = true; resolve(String(s)); } };
    early.on('state', (s) => { if (s?.v === V && s.seed) finish(s.seed); });
    setTimeout(() => { if (!done) onSlow?.(finish); }, 12000);
  });
}
const roomCode = () => { const a = new Uint8Array(8); crypto.getRandomValues(a); return [...a].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join(''); };

export function setupTogether({ seed, scene, renderer, camera, world, player, heroes, orbs, modes, climate, ui, fx, desktop }) {
  const params = new URLSearchParams(location.search);
  let link = null, code = params.get('room'), epoch = 0, sendT = 0, stateT = 0, wasNight = false, wasMode = '';
  let friend = null, copied = false;
  const connected = () => !!link?.connected;
  const COPIED = 'link copied ✓ · send it to a friend, then wait here or keep walking';
  const els = { box: document.querySelector('.together'), status: document.querySelector('.together-status'), link: document.querySelector('.together-link'),
    invite: document.getElementById('invite'), leave: document.getElementById('leave-room'), pill: document.getElementById('friendpill') };

  const linkFor = (c) => `${location.origin}${location.pathname}?room=${c}`;   // just the room: the forest comes from you, the character is theirs
  function show(status) {
    if (els.status) els.status.textContent = status;
    if (els.link) { els.link.hidden = !code; if (code) els.link.value = linkFor(code); }
    if (els.invite) els.invite.textContent = code ? '📋 Copy the invite link' : '👥 Walk together';
    if (els.leave) els.leave.hidden = !code;
    if (els.pill) els.pill.classList.toggle('on', connected());
  }
  const mine = () => ({ v: V, seed: String(seed), epoch, t: climate.played, gems: orbs.taken, lamps: modes.litLamps, hero: heroes.current });

  // ---- what the friend tells us ----
  const P = { x: 0, y: 0, z: 0 };
  function merge(s) {
    if (!s || s.v !== V) return;
    if (s.seed !== String(seed)) { ui.toast('your friend is in another forest'); return; }
    if (s.epoch > epoch) { epoch = s.epoch; desktop.onRestart?.(true); }   // they started over: so do we
    else if (s.epoch < epoch) { link?.send('state', mine()); return; }       // we started over: they will follow
    if (!friend.hero) link?.send('state', mine());   // first news from them: answer right away, so they see us without waiting
    friend.dress(s.hero);
    for (const i of s.gems) orbs.friendTake(i, (out) => friend.chest(out), fx.sparks);
    for (const i of s.lamps) modes.friendLamp(i);
    climate.sync(s.t);
  }

  const here = () => 'your friend is here ✨' + (link?.mode === 'relay' ? ' · through the relays (your networks block a direct link), so a little delay' : '');
  async function join(c) {
    if (link) return;
    code = c; show('finding your friend…');
    const r = early?.code === c ? early : await openLink(c); early = null; link = r;   // (a friend may already be here: the link was opened early)
    friend ||= createFriend({ scene, renderer, camera, world });
    link.on('pose', (p) => friend.pose(p));
    link.on('state', merge);
    link.on('gem', ({ e, i }) => { if (e === epoch) orbs.friendTake(i, (out) => friend.chest(out), fx.sparks); });
    link.on('lamp', ({ e, i }) => { if (e === epoch) modes.friendLamp(i); });
    link.on('sun', ({ x, z, fx: sx, fz: sz }) => { if (friend.here) modes.friendSun(x, z, (out) => friend.staffTip(out), { x: sx, z: sz }); });
    link.on('restart', ({ e }) => { if (e > epoch) { epoch = e; desktop.onRestart?.(true); ui.toast('your friend started the walk over'); } });
    link.on('forest', ({ s }) => { ui.toast('your friend found a new forest…'); setTimeout(() => goTo(s), 900); });
    link.onChange((on) => {
      if (on) { show(here()); ui.toast('your friend joined you', 3000); link.send('state', mine()); }
      else { friend.gone(); if (!link.full) { show('your friend left · the link still works'); ui.toast('your friend left'); } }
    });
    link.onError((e) => { if (!connected()) show(explain(e)); });
    if (connected()) { show(here()); link.send('state', mine()); }
    else show(copied ? COPIED : 'waiting for your friend… send them the link');
  }
  function leave() {
    link?.leave(); link = null; code = null; friend?.gone();
    const q = new URLSearchParams(location.search); q.delete('room'); history.replaceState(null, '', `${location.pathname}?${q}`);
    show('');
  }
  function goTo(s) {   // a new forest, together: same room, new seed
    const q = new URLSearchParams(location.search); q.set('seed', s); q.delete('mode'); q.delete('time'); if (code) q.set('room', code);
    q.set('hero', heroes.current.toLowerCase()); window.__releaseGPU?.(); location.href = `${location.pathname}?${q}`;
  }

  // ---- what we tell the friend ----
  // On its own timer, not the frame loop: the walk keeps talking while the menu is open (copying the invite) or the tab
  // is in the background (sending the link), when the game draws no frames.
  let lastNet = performance.now();
  setInterval(() => {
    const now = performance.now(), dt = Math.min(1, (now - lastNet) / 1000); lastNet = now;
    if (!connected()) return;
    const relay = link.mode === 'relay';
    if (link.mode !== wasMode) { wasMode = link.mode; friend.setBuffer(relay ? 200 : 170); show(here()); }   // two send intervals behind
    if ((sendT -= dt) <= 0) {
      sendT = Math.max(0, sendT + (relay ? 0.1 : 1 / 12)); const p = player.root.position, [a, s] = player.anim, ai = Math.max(0, ANIMS.indexOf(a));
      link.send('pose', poseSnapshot(+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +player.facing.toFixed(3), ai, +s.toFixed(2)));
    }
    if ((stateT -= dt) <= 0) { stateT = relay ? 6 : 4; link.send('state', mine()); }
  }, 25);
  orbs.onTake = (i) => link?.send('gem', { e: epoch, i });
  modes.onLamp = (i) => link?.send('lamp', { e: epoch, i });
  modes.onThrow = (x, z) => { const p = player.root.position; link?.send('sun', { x, z, fx: p.x, fz: p.z }); };

  // ---- the pause menu ----
  els.invite?.addEventListener('click', async () => {
    if (!code) { const c = roomCode(); const q = new URLSearchParams(location.search); q.set('room', c); history.replaceState(null, '', `${location.pathname}?${q}`); join(c); }
    copied = false; try { await navigator.clipboard.writeText(linkFor(code)); copied = true; } catch { /* no clipboard: the field below is selected instead */ }
    show(connected() ? here() : copied ? COPIED : 'copy the link below and send it to a friend');
    if (!copied) els.link?.select();
  });
  els.leave?.addEventListener('click', leave);
  els.link?.addEventListener('focus', () => els.link.select());
  if (code) { join(code); document.body.classList.add('invited'); }
  show(code ? 'finding your friend…' : '');

  return {
    get active() { return !!link; }, get connected() { return connected(); }, get code() { return code; }, get mode() { return link?.mode ?? 'none'; },
    /** a restart from this player's menu: both start over */
    restarted() { if (!link) return; epoch++; link.send('restart', { e: epoch }); },
    /** a new forest from this player's menu: both go (returns true if it took care of the navigation) */
    newForest(s) { if (!connected()) return false; link.send('forest', { s }); setTimeout(() => goTo(s), 600); return true; },
    update(dt) {
      if (!link) return;
      friend.update(dt);
      const night = modes.mode === 'dark'; if (night !== wasNight) { wasNight = night; friend.setNight(night); }
    },
    debug: () => ({ code, peers: connected() ? 1 : 0, mode: link?.mode ?? 'none', epoch, net: link?.stats, friend: friend ? { timing: friend.timing, here: friend.here, hero: friend.hero, x: +friend.root.position.x.toFixed(2), z: +friend.root.position.z.toFixed(2) } : null }),
  };
}
