const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const run = async (wave, homing, secs) => {
    const page = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
    page.on('pageerror', e => console.log('ERR', e.message));
    await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await page.goto('file:///home/user/swarmfall/index.html?gfx=low&intro=off&sim=off'); await page.waitForTimeout(600);
    await page.tap('#btnPlay'); await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 30000 });
    const r = await page.evaluate(([wave, homing, secs]) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P;
      if (!homing) s.DRONE.turn = [0, 0, 0];
      G.wave = wave - 1; s.nextWave(); const g0 = G.time, seen = new Map(); let fired = 0, hits = 0;
      (function f() { P.inv = 9; G.revive = 1; P.fireT = 99; P.missT = 99; s.S.drones = 3; P.target = 180 + Math.sin((G.time - g0) * 0.5) * 120;
        if (G.state !== 'play') { G.wave = wave - 1; s.nextWave(); }
        const now = new Set(G.pb.filter(b => b.kind === 2));
        for (const b of now) if (!seen.has(b)) { fired++; seen.set(b, b.y); }
        for (const [b] of seen) if (!now.has(b)) { if (b.y > 5 && b.x > -15 && b.x < 375) hits++; seen.delete(b); } else seen.set(b, b.y);
        if (G.time - g0 > secs) res({ wave, homing, fired, hits, rate: +(hits / fired).toFixed(2) }); else requestAnimationFrame(f); })(); }), [wave, homing, secs]);
    console.log(JSON.stringify(r)); await page.context().close();
  };
  for (const w of [5, 9]) for (const h of [false, true]) await run(w, h, 30);
  await browser.close();
})();
