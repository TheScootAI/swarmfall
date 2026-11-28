// Records Swarmfall gameplay frame by frame for a promo video.
//   node capture.js <spec.json> <work-dir> [scene ...]
// The game's clock is stepped by hand (30 frames a second of game time), so the footage is smooth however slowly
// software WebGL renders. Each scene in spec.scenes becomes <work-dir>/frames/<scene>/0000.jpg ... at 720x1280.
// Scene options: up (booster levels, ids from UP in index.html), wave, frames (default 270), warm (frames run before
// recording, default 150, so the formation has flown in), dive (enemies dive often), chase (the ship steers under the
// lowest diver: for boosters with short reach such as the Arc Caster), setup (a JS string run in the page once the wave
// has started, with s = window.__swarmfall; it may set window.__extra = (s, frame) => {...}, run every frame),
// god (the ship is unhittable the test bench's way instead of by blinking, so a latcher can clamp on). The ship cannot be hurt and weaves from side to side on its own.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const [specPath, WORK, ...only] = process.argv.slice(2);
if (!specPath || !WORK) { console.log('usage: node capture.js <spec.json> <work-dir> [scene ...]'); process.exit(1); }
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const GAME = 'file://' + path.resolve(__dirname, '../../../../index.html') + '?intro=off&sim=off&gfx=high';
const names = only.length ? only : Object.keys(spec.scenes);

async function scene(browser, name) {
  const set = spec.scenes[name], N = set.frames || 270, OUT = path.join(WORK, 'frames', name);
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => {
    let q = [], t = 1000; window.requestAnimationFrame = cb => { q.push(cb); return q.length; };
    window.__adv = n => { for (let i = 0; i < n; i++) { t += 1000 / 30; const c = q; q = []; for (const f of c) f(t); if (window.__tick) window.__tick(); } };
    localStorage.setItem('swarmfall.meta', JSON.stringify({}));   // a fresh save
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log(name, 'page error:', e.message));
  await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await page.route('**/gc.zgo.at/**', r => r.abort());
  await page.goto(GAME); await page.addStyleTag({ content: '#fb{display:none!important}' });   // no feedback button in a promo
  await page.evaluate(() => window.__adv(20));
  await page.tap('#btnPlay'); await page.evaluate(() => window.__adv(10));
  for (let i = 0; i < 400; i++) {   // play through the launch scene
    const st = await page.evaluate(() => { window.__adv(5); return window.__swarmfall.G.state; });
    if (st === 'play') break; if (i % 20 === 5) await page.touchscreen.tap(180, 400);
  }
  await page.evaluate(set => { const s = window.__swarmfall, G = s.G, P = s.P;
    Object.assign(G.up, set.up || {}); s.recalc(); G.wave = (set.wave || 5) - 1; s.nextWave(); let f = 0;
    if (set.setup) new Function('s', set.setup)(s);
    const gap = set.chase ? 0.25 : 0.6;
    if (set.god) G.god = true;
    window.__tick = () => { f++; if (!set.god) P.inv = 9; P.hp = s.S.maxHp; G.revive = 9; P.target = 180 + Math.sin(f / 38) * 110;
      if (set.dive && G.state === 'play' && G.waveT > 4 && G.diveT > gap) G.diveT = gap;
      if (set.chase) { const d = G.enemies.filter(e => !e.dead && e.state !== 'form' && e.y > 150).sort((a, b) => b.y - a.y)[0]; if (d) P.target = d.x; }
      if (window.__extra) window.__extra(s, f); };
  }, set);
  await page.evaluate(n => window.__adv(n), set.warm ?? 150);
  for (let i = 0; i < N; i++) {
    await page.evaluate(() => window.__adv(1));
    await page.screenshot({ path: path.join(OUT, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 90 });
  }
  const st = await page.evaluate(() => window.__swarmfall.G.state);
  await ctx.close(); console.log(`${name}: ${N} frames (game state at the end: ${st})`);
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const queue = [...names]; const work = async () => { while (queue.length) await scene(browser, queue.shift()); };
  await Promise.all(Array.from({ length: Math.min(4, names.length) }, work));
  // a contact sheet per scene (frames 25%, 50%, 75%, last) to check each booster is really seen doing its thing
  const { execFileSync } = require('child_process');
  for (const n of names) {
    const dir = path.join(WORK, 'frames', n), f = fs.readdirSync(dir).sort(), pick = [0.25, 0.5, 0.75, 1].map(k => path.join(dir, f[Math.max(0, Math.round(k * f.length) - 1)]));
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...pick.flatMap(p => ['-i', p]), '-filter_complex', 'hstack=4,scale=1440:-1', path.join(WORK, `sheet_${n}.jpg`)]);
  }
  console.log('contact sheets:', names.map(n => path.join(WORK, `sheet_${n}.jpg`)).join(' '));
  await browser.close();
})();
