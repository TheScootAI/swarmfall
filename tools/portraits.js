// Renders a portrait of each enemy from the game itself, for the enemy guide (artifacts/enemy-guide/img).
// Run it after changing an enemy's model or colours:  cd tools && node portraits.js [out-dir]   (ONLY=triad,cube for just those)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const GAME = path.join(__dirname, '..', 'index.html');
const OUT = process.argv[2] || path.join(__dirname, '..', 'artifacts', 'enemy-guide', 'img');
// name, model scale for the picture, spawn options
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const SHOTS = [['mite', 3.8, {}], ['wasp', 3.6, {}], ['weaver', 5.4, {}], ['splitter', 3.6, {}], ['beetle', 3, {}], ['elite', 3, { elite: true }],
  ['ray', 1.9, {}], ['triplet', 3.4, {}], ['lancer', 3, {}], ['latcher', 3.6, {}], ['moth', 4.6, {}], ['boss', 1.4, { tint: 0xff4f8b }], ['cube', 1.5, {}], ['warden', 1.6, {}], ['siege', 1.7, {}], ['triad', 1.25, {}], ['final', 1.25, {}]];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await page.goto('file://' + GAME + '?gfx=high&intro=off&sim=off'); await page.waitForTimeout(500);   // every effect on, as a player on a good phone sees it
  await page.tap('#btnPlay'); await page.waitForTimeout(300); await page.touchscreen.tap(195, 400);
  await page.waitForFunction(() => window.__swarmfall.G.state === 'play');
  // Hide the HUD, and at every draw all of the scene but the enemy being posed and the lights (sky, planet, dust, ship,
  // effects): a portrait sits on the plain dark ground the guide's page has.
  await page.evaluate(() => { document.getElementById('ui').style.display = 'none'; const s = window.__swarmfall;
    s.scene.onBeforeRender = () => { const keep = [window.__e, ...(window.__trio || [])].map(e => e && e.g); for (const o of s.scene.children) if (!o.isLight) o.visible = keep.includes(o); }; });
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, scale, opt] of SHOTS.filter(x => !ONLY || ONLY.includes(x[0]))) {
    // one enemy alone, then freeze the game (pause draws one frame) and pose the model in the middle of the screen
    await page.evaluate(([name, opt]) => { const s = window.__swarmfall; s.G.state = 'play'; s.G.queue.length = 0;
      for (const e of s.G.enemies) { e.dead = true; e.g.visible = false; } s.G.enemies.length = 0; s.G.eb.length = 0; s.G.em.length = 0; s.G.pb.length = 0;
      s.P.inv = 99; s.G.form = { cols: 1, top: 96 }; let e; if (name === 'ray') { s.herdRay(0); e = s.G.enemies.find(o => o.type === 'ray'); for (const o of s.G.enemies) if (o !== e) s.despawn(o); e.cr.mode = 'swim'; e.cr.deep = e.cr.low = 0; e.x = e.cr.hx = 180; e.y = 330; e.z = 0; } else { e = s.spawnEnemy(name === 'elite' ? 'wasp' : name, 0, 0, opt); e.state = 'form'; } window.__e = e;   // (a Void Ray has no place in a formation)
     
      window.__trio = name === 'triad' ? [0, 1, 2].map(() => s.spawnEnemy('triadGuard', 0, 0, opt)) : null; if (window.__trio) for (const o of window.__trio) o.state = 'form'; }, [name, opt]);   // the Triad is its core with three guards round it: show them together
    await page.waitForTimeout(120);
    await page.evaluate(sc => { const s = window.__swarmfall, e = window.__e; s.G.state = 'pause'; e.g.position.set(0, 0, 0); e.g.scale.setScalar(sc * (e.elite ? 1.25 : 1));
      if (window.__trio) { const T = s.TRIAD; e.g.rotation.set(0, 0, 0); window.__trio.forEach((o, k) => { const a = Math.PI / 2 + k * Math.PI * 2 / 3; o.g.position.set(Math.cos(a) * T.orbit * sc, Math.sin(a) * T.orbit * sc, 0); o.g.scale.setScalar(sc * T.guard); o.g.rotation.set(0, 0, a); if (o.g.userData.spoke) o.g.userData.spoke.scale.x = 1 / T.guard; }); return; }
      if (e.type === 'boss' || e.type === 'warden' || e.type === 'siege' || e.type === 'final') e.g.rotation.set(0, 0, 0); else if (e.type === 'ray') e.g.rotation.set(0, 0, Math.PI); else if (e.type === 'cube') e.g.rotation.set(0.2, 0.3, 0.35); else if (e.type === 'moth') e.g.rotation.set(0, 0, 0); else e.g.rotation.set(0.25, e.type === 'weaver' ? 0.15 : e.type === 'mite' ? 0.2 : 0.35, 0); }, scale);   // the mite barely turned: its two wings have to read as a pair; the wyrm too, so its curl is seen flat
    await page.waitForTimeout(250);
    const box = ['boss', 'cube', 'warden', 'siege', 'triad', 'final', 'ray'].includes(name) ? 260 : 170;
    // where the middle of the model is on the screen: the camera is not square on to the field's middle
    const at = await page.evaluate(() => { const s = window.__swarmfall, v = window.__e.g.position.clone().project(s.camera), c = document.querySelector('canvas').getBoundingClientRect();
      return { x: c.x + (v.x + 1) / 2 * c.width, y: c.y + (1 - v.y) / 2 * c.height }; });
    await page.screenshot({ path: path.join(OUT, name + '.png'), clip: { x: at.x - box / 2, y: at.y - box / 2, width: box, height: box } });
    // a paused frame is only drawn once, so unpause before the next pose
    await page.evaluate(() => { window.__swarmfall.G.state = 'play'; });
  }
  console.log('wrote', SHOTS.filter(x => !ONLY || ONLY.includes(x[0])).length, 'portraits to', OUT);
  await browser.close();
})();
