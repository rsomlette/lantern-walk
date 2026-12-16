// The fallback when two browsers can't connect directly (a VPN, a firewall or a strict network in the way): the walk's
// messages go through public Nostr relays instead. Those run on port 443 like any website, so this works wherever the
// game's page loads. Messages are "ephemeral" Nostr events (passed on live, never stored), encrypted with a key made
// from the room code, so the relays only see noise. They are bundled (one event every ~200 ms per player at most) to
// stay polite to free services. No account, no server of our own.
import { schnorr } from '@noble/secp256k1';

export const RELAYS = ['wss://relay.primal.net', 'wss://relay.snort.social', 'wss://nostr.hifish.org'];
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b) => btoa(String.fromCharCode(...b)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? enc.encode(s) : s));
const now = () => Math.floor(Date.now() / 1000);

/**
 * A channel for one room. send(name, data) queues a message (sent in the next bundle); on(name, fn) listens.
 * The first other player heard becomes the partner; others are ignored (walks are for two).
 */
export async function openChannel(code, { relays = RELAYS, flushMs = 200, helloMs = 2000, goneMs = 9000, onPeer, onFull } = {}) {
  const key = await crypto.subtle.importKey('raw', await sha('lantern-walk/key|' + code), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const topic = hex(await sha('lantern-walk/topic|' + code)).slice(0, 40);
  const kind = 20000 + (parseInt(topic.slice(0, 6), 16) % 10000);   // 20000–29999: ephemeral events
  const { secretKey, publicKey } = schnorr.keygen(), pubkey = hex(publicKey);
  const self = hex(crypto.getRandomValues(new Uint8Array(6)));
  const handlers = {}, seen = new Set(), sockets = [];
  let queue = [], partner = null, lastHeard = 0, lastSent = 0, closed = false, flushT = null, full = false;
  const opened = now();
  const stats = { sent: 0, got: 0, old: 0, bad: 0, mine: 0, other: 0, used: 0, relay: {}, said: [] };   // for debugging a walk
  const others = new Map();   // sender → when last heard

  async function seal(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
    return b64(iv) + '.' + b64(ct);
  }
  async function open(content) {
    const [iv, ct] = content.split('.');
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct))));
  }
  async function publish(obj) {
    const ev = { pubkey, created_at: now(), kind, tags: [['x', topic]], content: await seal(obj) };
    const id = await sha(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]));
    const msg = JSON.stringify(['EVENT', { ...ev, id: hex(id), sig: hex(await schnorr.signAsync(id, secretKey)) }]);
    for (const s of sockets) if (s.ws?.readyState === 1) s.ws.send(msg);
    lastSent = Date.now(); stats.sent++;
  }
  async function receive(ev, url) {
    if (!ev || ev.kind !== kind || seen.has(ev.id)) return;
    seen.add(ev.id); if (seen.size > 2000) seen.clear();
    stats.got++; stats.relay[url] = (stats.relay[url] || 0) + 1;
    if (ev.created_at < opened - 5) { stats.old++; return; }   // some relays keep and replay these: old news
    let m; try { m = await open(ev.content); } catch { stats.bad++; return; }   // not ours (wrong key)
    if (!m || m.f === self) { stats.mine++; return; }
    const t = Date.now(); others.set(m.f, t);
    // every bundle says who its sender walks with (m.t): someone walking with a third person is taken (walks are for two)
    if (m.t && m.t !== self) { stats.other++; if (m.f === partner) partner = null; if (!partner && !full) { full = true; onFull?.(); } return; }
    // walks are for two: once we have a partner, others are ignored until the partner has been quiet for goneMs
    // (a closed tab, a reload: the tick below lets them go, and the next one to talk takes over)
    if (partner && m.f !== partner) { stats.other++; return; }
    const joined = !partner; partner = m.f; lastHeard = t; stats.used++; full = false;
    if (joined) onPeer?.(true);
    for (const [name, data] of m.m || []) for (const fn of handlers[name] || []) fn(data);
  }
  function connect(s) {
    if (closed) return;
    const ws = new WebSocket(s.url); s.ws = ws; const sub = 'lw' + self;
    ws.onopen = () => { s.tries = 0; ws.send(JSON.stringify(['REQ', sub, { kinds: [kind], '#x': [topic], since: now() - 5 }])); };
    ws.onmessage = (e) => { try { const d = JSON.parse(e.data);
      if (d[0] === 'EVENT' && d[1] === sub) receive(d[2], s.url);
      else if ((d[0] === 'OK' && !d[2]) || d[0] === 'NOTICE' || d[0] === 'CLOSED') { stats.said.push(s.url.slice(6, 18) + ': ' + String(d[d.length - 1]).slice(0, 60)); if (stats.said.length > 8) stats.said.shift(); }
    } catch { /* not for us */ } };
    ws.onclose = () => { if (!closed) setTimeout(() => connect(s), Math.min(30000, 1000 * 2 ** (s.tries++))); };
    ws.onerror = () => ws.close();
  }
  function flush() {
    flushT = null;
    if (!queue.length) return;
    const m = queue; queue = []; publish({ f: self, t: partner, m }).catch(() => {});
  }
  const tick = setInterval(() => {
    if (Date.now() - lastSent > helloMs && !queue.length) { queue.push(['hi', 0]); flush(); }   // presence
    if (partner && Date.now() - lastHeard > goneMs) { partner = null; onPeer?.(false); }
  }, 500);
  for (const url of relays) { const s = { url, tries: 0, ws: null }; sockets.push(s); connect(s); }

  return {
    self, topic, kind,
    get peer() { return partner; },
    stats,
    get relaysOpen() { return sockets.filter((s) => s.ws?.readyState === 1).length; },
    send(name, data) { queue.push([name, data]); if (!flushT) flushT = setTimeout(flush, Math.max(0, flushMs - (Date.now() - lastSent))); },
    /** replace any queued message of this kind (poses: only the newest matters) */
    /** the partner is known from elsewhere (the direct link): walk with them, whoever else was heard first */
    pair(id) { if (!id || id === self || partner === id) return; const was = !!partner; partner = id; lastHeard = Date.now(); full = false; if (!was) onPeer?.(true); },
    sendLatest(name, data) { queue = queue.filter(([n]) => n !== name); this.send(name, data); },
    on(name, fn) { (handlers[name] ||= []).push(fn); },
    close() { closed = true; clearInterval(tick); for (const s of sockets) s.ws?.close(); },
  };
}
