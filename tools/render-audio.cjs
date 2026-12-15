// Render sound modules offline to a WAV + stats (you can't hear it, so read the stats; humans listen to the WAV).
//   node tools/render-audio.cjs <out.wav> <module[,module...]> [--scenario <module>] [--seconds N]
//   e.g. node tools/render-audio.cjs /tmp/sfx.wav sfx            (sfx.js's demo() scenario, only sfx installed)
//        node tools/render-audio.cjs /tmp/mix.wav ambience,music,sfx --scenario sfx
// Modules live in src/audio/<name>.js and export install(audio) + demo() (see tools/AUDIO-CONTRACT.md).
const { chromium } = require('playwright-core');
const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const net = require('net');
const args = process.argv.slice(2); const out = args[0], mods = (args[1] || '').split(',').filter(Boolean);
const opt = (k) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : undefined; };
const scenario = opt('--scenario') || mods[0], seconds = opt('--seconds') ? +opt('--seconds') : undefined;
if (!out || !mods.length) { console.error('usage: render-audio.cjs <out.wav> <module[,module...]> [--scenario m] [--seconds n]'); process.exit(2); }
const root = path.resolve(__dirname, '..');
(async () => {
  const port = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const srv = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  let b; try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/tools/audio-harness.html`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    b = await chromium.launch(); const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    await p.goto(`http://127.0.0.1:${port}/tools/audio-harness.html`); await p.waitForFunction(() => window.ready);
    const r = await p.evaluate((a) => window.render(a), { mods, scenario, seconds });
    fs.writeFileSync(out, Buffer.from(r.wav, 'base64'));
    const s = r.stats; console.log(JSON.stringify({ wav: out, ...s, windows: undefined, pageErrors: errs }, null, 0));
    console.log('per 0.5 s  (t: rmsDb / peakDb / zcr)'); console.log(s.windows.map((w) => `${w.t}: ${w.rmsDb}/${w.peakDb}/${w.zcr}`).join('  '));
  } catch (e) { console.error('render failed:', e.message); process.exitCode = 1; }
  finally { if (b) await b.close(); srv.kill(); }
})();
