// Review generated forests from above.
//   node tools/mapgen.mjs [first=1] [count=24] [outDir=mapgen-out]
// Writes outDir/index.html (a contact sheet of top-down maps with the validator's notes) and outDir/report.json.
// Uses the game's own generator, placement and validator (src/map/*), so what you see is what the game builds.
import fs from 'node:fs';
import path from 'node:path';
import { generateMap } from '../src/map/generate.js';
import { pathCurve, streamAt, streamLength } from '../src/terrain.js';

const [first = 1, count = 24] = process.argv.slice(2, 4).map(Number), outDir = process.argv[4] || 'mapgen-out';
fs.mkdirSync(outDir, { recursive: true });
const P = (x, z) => `${(x + 40).toFixed(2)},${(z + 40).toFixed(2)}`;

function svg(r) {
  const { layout: L, placement: pl } = r, out = [];
  out.push('<rect width="80" height="80" fill="#3d5a33"/>');
  const s = []; for (let d = 0; d <= streamLength(); d += 1) { const p = streamAt(d); s.push(P(p.x, p.z)); }
  out.push(`<polyline points="${s.join(' ')}" fill="none" stroke="#2c4f66" stroke-width="3.5" stroke-linejoin="round"/>`);
  out.push(`<polyline points="${pathCurve.getSpacedPoints(200).map((v) => P(v.x, v.z)).join(' ')}" fill="none" stroke="#b08a5a" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`);
  out.push(`<circle cx="${L.clearing[0] + 40}" cy="${L.clearing[1] + 40}" r="5" fill="none" stroke="#c79bff" stroke-width="0.5" stroke-dasharray="1 1"/>`);
  for (const t of pl.treeSpots) out.push(`<circle cx="${t.x + 40}" cy="${t.z + 40}" r="${Math.max(0.5, t.r * 1.6).toFixed(2)}" fill="${/Twisted/.test(t.name) ? '#1f3a1c' : /Dead/.test(t.name) ? '#6b5a48' : '#2a4a25'}"/>`);
  for (const c of pl.colliders) if (c.top !== undefined && c.r > 0.5 && !pl.logs.some((l) => Math.hypot(l.x - c.x, l.z - c.z) < l.len)) out.push(`<circle cx="${c.x + 40}" cy="${c.z + 40}" r="${c.r.toFixed(2)}" fill="#8a8a80"/>`);
  for (const l of pl.logs) out.push(`<line x1="${l.x - l.ax * l.half + 40}" y1="${l.z - l.az * l.half + 40}" x2="${l.x + l.ax * l.half + 40}" y2="${l.z + l.az * l.half + 40}" stroke="#7a5534" stroke-width="${(l.rad * 2).toFixed(2)}" stroke-linecap="round"/>`);
  for (const st of pl.stones) out.push(`<circle cx="${st.x + 40}" cy="${st.y + 40}" r="0.55" fill="#c9c2b0"/>`);
  for (const g of pl.glowGroups) out.push(`<circle cx="${g.x + 40}" cy="${g.z + 40}" r="0.7" fill="${g.cyan ? '#7ff3ff' : '#ff7ae6'}" opacity="0.8"/>`);
  for (const v of pl.lanternSpots) out.push(`<circle cx="${v.x + 40}" cy="${v.y + 40}" r="0.9" fill="#ffb35a" stroke="#000" stroke-width="0.15"/>`);
  pl.orbSpots.forEach((o, i) => out.push(`<circle cx="${o.x + 40}" cy="${o.y + 40}" r="1" fill="#a9d4ff" stroke="#fff" stroke-width="0.2"/><text x="${o.x + 41.2}" y="${o.y + 40.6}" font-size="1.8" fill="#fff">${i}</text>`));
  out.push(`<circle cx="${L.start[0] + 40}" cy="${L.start[1] + 40}" r="1.4" fill="#fff"/><text x="${L.start[0] + 42}" y="${L.start[1] + 40.7}" font-size="2.2" fill="#fff">start</text>`);
  return `<svg viewBox="0 0 80 80" width="320" height="320">${out.join('')}</svg>`;
}

const cards = [], report = [];
for (let s = first; s < first + count; s++) {
  const t0 = performance.now(), r = generateMap(s), ms = Math.round(performance.now() - t0), v = r.report;
  report.push({ seed: s, name: r.layout.name, ok: !r.failed, attempt: r.attempt, ms, ...v.stats, errors: v.errors, warnings: v.warnings, layout: r.layout });
  cards.push(`<figure class="${r.failed ? 'bad' : ''}">${svg(r)}<figcaption><b>${r.layout.name}</b> · seed ${s}${r.failed ? ' ✗' : ''}<br>
    ${v.stats.length} m path · crossing ${v.stats.angle}° · ${v.stats.trees} trees · draft ${r.attempt + 1} · ${ms} ms
    ${[...v.errors, ...v.warnings].map((e) => `<br><i>${e}</i>`).join('')}</figcaption></figure>`);
}
fs.writeFileSync(path.join(outDir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Lantern Walk maps ${first}–${first + count - 1}</title>
<style>body{background:#111;color:#ddd;font:12px system-ui;margin:12px;display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;width:320px}figure.bad{opacity:.45}
figcaption{padding:4px 2px;line-height:1.35}i{color:#c9a86a}</style>${cards.join('\n')}`);
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
console.log(`${report.filter((r) => r.ok).length}/${count} playable → ${path.join(outDir, 'index.html')}`);
