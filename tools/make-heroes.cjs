// node tools/make-heroes.cjs <assets dir with Mage.glb + Rogue.glb> [--preview out.png] [--write]
// Serves tools/heroes with Vite, runs make.js in a browser, saves previews and/or public/models/kaykit/{Mage,Witch}.glb.
const { chromium } = require('playwright-core');
const { createServer } = require('vite');
const fs = require('fs'), path = require('path');
const [src, ...flags] = process.argv.slice(2);
const previewOut = flags.includes('--preview') ? flags[flags.indexOf('--preview') + 1] : null, write = flags.includes('--write');
const opts = JSON.parse(fs.readFileSync(path.join(__dirname, 'heroes/witch.json'), 'utf8'));
(async () => {
  const server = await createServer({ root: path.join(__dirname, 'heroes'), logLevel: 'error', server: { port: 5399 } }); await server.listen();
  const b = await chromium.launch({ args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 900, height: 700 } }); p.on('pageerror', (e) => console.error('page:', e.message));
  await p.route('**/src/*.glb', (r) => r.fulfill({ path: path.join(src, path.basename(new URL(r.request().url()).pathname)) }));
  await p.goto('http://127.0.0.1:5399/'); await p.waitForFunction(() => window.heroesReady);
  if (previewOut) {
    for (const [i, pose] of [{ clip: 'Idle', t: 0.4, yaw: 0.35 }, { clip: 'Running_A', t: 0.3, yaw: 1.3 }, { clip: 'Idle', t: 0.4, yaw: 3.0 }].entries()) {
      await p.evaluate(async ([o, pose]) => { document.querySelectorAll('canvas').forEach((c) => c.remove()); window.heroes.preview(await window.heroes.build(o), pose); }, [opts, pose]);
      await p.screenshot({ path: previewOut.replace('.png', `-${i}.png`) });
    }
  }
  if (write) {
    const out = path.join(__dirname, '../public/models/kaykit');
    for (const k of ['mage', 'witch']) {
      const b64 = await p.evaluate(async ([o, k]) => { const m = await window.heroes.build(o); const buf = new Uint8Array(await window.heroes.exportGlb(m[k]));
        let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(s); }, [opts, k]);
      const file = path.join(out, k === 'mage' ? 'Mage.glb' : 'Witch.glb'); fs.writeFileSync(file, Buffer.from(b64, 'base64')); console.log(file, (fs.statSync(file).size / 1024).toFixed(0), 'KB');
    }
  }
  await b.close(); await server.close();
})();
