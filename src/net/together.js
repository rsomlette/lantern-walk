// Walk together: two players in the same forest, browser to browser, with no server of our own.
// Trystero finds the other browser through public Nostr relays (only the handshake goes through them, encrypted with
// the room code); after that everything goes directly between the two browsers over WebRTC.
//
// The link is only a room code: whoever opens it connects first and gets the forest's seed from their friend
// (seedFromFriend), and keeps their own character. The forest is then the same because the seed is; the sky is the same because it only depends on the seed and
// how long the walk has been going. So the two players only exchange:
//   pose   [x, y, z, facing, anim, anim speed], ~12 a second
//   state  { v, seed, epoch, t, gems, lamps, hero }: on joining and every few seconds. Merged, not obeyed: a gem or a
//          lamp counts as taken if either has taken it, the clock follows whoever has walked longer. So there is no
//          host, nobody has to join first, and a reload just rejoins.
//   gem / lamp / sun   as they happen; restart (epoch + 1) and forest (a new seed) take both players along.
// Trystero is only downloaded when it is needed (an invite, or a link with ?room=).
import { createFriend, ANIMS } from './friend.js';

const APP = 'lantern-walk/rsomlette.github.io', V = 1;
const ACTIONS = ['pose', 'state', 'gem', 'lamp', 'sun', 'restart', 'forest'];
let early = null;   // a room opened before the forest was built (an invite link that has no seed)
/** a connection problem in plain words */
export function explain(e) {
  const m = String(e?.message || e?.code || e || '');
  if (e?.code === 'room-full') return 'this walk already has two people in it';
  if (/SDP|TURN|ICE|connect to peer/i.test(m)) return 'found your friend, but your two networks won\'t let the browsers connect directly (a VPN, a firewall or a strict network can do this)';
  return 'could not connect: ' + m;
}
async function openRoom(code) {
  const { joinRoom } = await import('trystero');
  // ?relay: only relayed connections (to test a TURN relay; without one it shows what a blocked network looks like)
  const relayOnly = new URLSearchParams(location.search).has('relay');
  const room = joinRoom({ appId: APP, password: code, identity: 'none', maxUsers: 2, ...(relayOnly ? { rtcConfig: { iceTransportPolicy: 'relay' } } : {}) }, code);   // walks are for two
  const act = {}; for (const n of ACTIONS) act[n] = room.makeAction(n);
  const peers = new Set(); room.onPeerJoin(({ peerId }) => peers.add(peerId)); room.onPeerLeave(({ peerId }) => peers.delete(peerId));
  return { code, room, act, peers };
}
/**
 * An invite link is just ?room=…: the forest comes from the friend. Connect before building anything and wait for
 * their seed. onSlow(alone) is called after a while with a function that gives up and walks a forest of one's own.
 */
export async function seedFromFriend(code, { onSlow, onError } = {}) {
  early = await openRoom(code);
  early.room.onError?.((e) => onError?.(e));
  return new Promise((resolve) => {
    let done = false; const finish = (s) => { if (!done) { done = true; resolve(String(s)); } };
    early.act.state.onMessage((s) => { if (s?.v === V && s.seed) finish(s.seed); });
    setTimeout(() => { if (!done) onSlow?.(finish); }, 12000);
  });
}
const roomCode = () => { const a = new Uint8Array(8); crypto.getRandomValues(a); return [...a].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join(''); };

export function setupTogether({ seed, scene, renderer, camera, world, player, heroes, orbs, modes, climate, ui, fx, desktop }) {
  const params = new URLSearchParams(location.search);
  let room = null, code = params.get('room'), epoch = 0, peers = 0, sendT = 0, stateT = 0, wasNight = false;
  let act = {}, friend = null, copied = false;
  const COPIED = 'link copied ✓ · send it to a friend, then wait here or keep walking';
  const els = { box: document.querySelector('.together'), status: document.querySelector('.together-status'), link: document.querySelector('.together-link'),
    invite: document.getElementById('invite'), leave: document.getElementById('leave-room'), pill: document.getElementById('friendpill') };

  const linkFor = (c) => `${location.origin}${location.pathname}?room=${c}`;   // just the room: the forest comes from you, the character is theirs
  function show(status) {
    if (els.status) els.status.textContent = status;
    if (els.link) { els.link.hidden = !code; if (code) els.link.value = linkFor(code); }
    if (els.invite) els.invite.textContent = code ? '📋 Copy the invite link' : '👥 Walk together';
    if (els.leave) els.leave.hidden = !code;
    if (els.pill) els.pill.classList.toggle('on', peers > 0);
  }
  const mine = () => ({ v: V, seed: String(seed), epoch, t: climate.played, gems: orbs.taken, lamps: modes.litLamps, hero: heroes.current });

  // ---- what the friend tells us ----
  const P = { x: 0, y: 0, z: 0 };
  function merge(s) {
    if (!s || s.v !== V) return;
    if (s.seed !== String(seed)) { ui.toast('your friend is in another forest'); return; }
    if (s.epoch > epoch) { epoch = s.epoch; desktop.onRestart?.(true); }   // they started over: so do we
    else if (s.epoch < epoch) { act.state?.send(mine()); return; }          // we started over: they will follow
    friend.dress(s.hero);
    for (const i of s.gems) orbs.friendTake(i, (out) => friend.chest(out), fx.sparks);
    for (const i of s.lamps) modes.friendLamp(i);
    climate.sync(s.t);
  }

  async function join(c) {
    if (room) return;
    code = c; show('finding your friend…');
    const r = early?.code === c ? early : await openRoom(c); early = null;
    room = r.room; act = r.act; peers = r.peers.size;   // (a friend may already be here: the room was opened early)
    friend ||= createFriend({ scene, renderer, camera, world });
    act.pose.onMessage((p) => friend.pose(p));
    act.state.onMessage(merge);
    act.gem.onMessage(({ e, i }) => { if (e === epoch) orbs.friendTake(i, (out) => friend.chest(out), fx.sparks); });
    act.lamp.onMessage(({ e, i }) => { if (e === epoch) modes.friendLamp(i); });
    act.sun.onMessage(({ x, z, fx: sx, fz: sz }) => { if (friend.here) modes.friendSun(x, z, (out) => friend.staffTip(out), { x: sx, z: sz }); });
    act.restart.onMessage(({ e }) => { if (e > epoch) { epoch = e; desktop.onRestart?.(true); ui.toast('your friend started the walk over'); } });
    act.forest.onMessage(({ s }) => { ui.toast('your friend found a new forest…'); setTimeout(() => goTo(s), 900); });
    room.onPeerJoin(() => { peers++; show('your friend is here ✨'); ui.toast('your friend joined you', 3000); act.state.send(mine()); });
    room.onPeerLeave(() => { peers = Math.max(0, peers - 1); friend.gone(); show(peers ? 'your friend is here ✨' : 'your friend left · the link still works'); if (!peers) ui.toast('your friend left'); });
    room.onError?.((e) => { console.warn('together:', e); if (!peers) show(explain(e)); });
    if (peers) { show('your friend is here ✨'); act.state.send(mine()); }
    else show(copied ? COPIED : 'waiting for your friend… send them the link');
  }
  function leave() {
    room?.leave(); room = null; peers = 0; code = null; friend?.gone();
    const q = new URLSearchParams(location.search); q.delete('room'); history.replaceState(null, '', `${location.pathname}?${q}`);
    show('');
  }
  function goTo(s) {   // a new forest, together: same room, new seed
    const q = new URLSearchParams(location.search); q.set('seed', s); q.delete('mode'); q.delete('time'); if (code) q.set('room', code);
    q.set('hero', heroes.current.toLowerCase()); window.__releaseGPU?.(); location.href = `${location.pathname}?${q}`;
  }

  // ---- what we tell the friend ----
  orbs.onTake = (i) => act.gem?.send({ e: epoch, i });
  modes.onLamp = (i) => act.lamp?.send({ e: epoch, i });
  modes.onThrow = (x, z) => { const p = player.root.position; act.sun?.send({ x, z, fx: p.x, fz: p.z }); };

  // ---- the pause menu ----
  els.invite?.addEventListener('click', async () => {
    if (!code) { const c = roomCode(); const q = new URLSearchParams(location.search); q.set('room', c); history.replaceState(null, '', `${location.pathname}?${q}`); join(c); }
    copied = false; try { await navigator.clipboard.writeText(linkFor(code)); copied = true; } catch { /* no clipboard: the field below is selected instead */ }
    show(peers ? 'your friend is here ✨' : copied ? COPIED : 'copy the link below and send it to a friend');
    if (!copied) els.link?.select();
  });
  els.leave?.addEventListener('click', leave);
  els.link?.addEventListener('focus', () => els.link.select());
  if (code) { join(code); document.body.classList.add('invited'); }
  show(code ? 'finding your friend…' : '');

  return {
    get active() { return !!room; }, get connected() { return peers > 0; }, get code() { return code; },
    /** a restart from this player's menu: both start over */
    restarted() { if (!room) return; epoch++; act.restart.send({ e: epoch }); },
    /** a new forest from this player's menu: both go (returns true if it took care of the navigation) */
    newForest(s) { if (!room || !peers) return false; act.forest.send({ s }); setTimeout(() => goTo(s), 300); return true; },
    update(dt) {
      if (!room) return;
      friend.update(dt);
      const night = modes.mode === 'dark'; if (night !== wasNight) { wasNight = night; friend.setNight(night); }
      if (!peers) return;
      if ((sendT -= dt) <= 0) {
        sendT = 1 / 12; const p = player.root.position, [a, s] = player.anim, ai = Math.max(0, ANIMS.indexOf(a));
        act.pose.send([+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +player.facing.toFixed(3), ai, +s.toFixed(2)]);
      }
      if ((stateT -= dt) <= 0) { stateT = 4; act.state.send(mine()); }
    },
    debug: () => ({ code, peers, epoch, friend: friend ? { here: friend.here, hero: friend.hero, x: +friend.root.position.x.toFixed(2), z: +friend.root.position.z.toFixed(2) } : null }),
  };
}
