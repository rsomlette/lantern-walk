// Tiny event bus: game code emits, audio (or anything else) listens. No dependency on audio.
const handlers = {};
export const bus = {
  on(ev, fn) { (handlers[ev] ||= []).push(fn); return () => { handlers[ev] = handlers[ev].filter((f) => f !== fn); }; },
  emit(ev, data) { for (const f of handlers[ev] || []) { try { f(data); } catch (e) { console.warn(`[bus] ${ev} handler failed:`, e); } } },
};
export function createBus() {   // a separate bus (used by the offline audio renderer)
  const h = {};
  return { on(ev, fn) { (h[ev] ||= []).push(fn); }, emit(ev, data) { for (const f of h[ev] || []) f(data); } };
}
