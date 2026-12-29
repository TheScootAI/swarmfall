// Takes a fixed set of screenshots for judging the game's look by eye: colours, glow, readability.
//   cd tools && node shots.js <out-dir> [query] [bosses|pad|console|version|bay|pwa|field|safe]  e.g.  node shots.js /tmp/look "gfx=high"
// The checks in smoke.js cannot see colour. Run this after any change to rendering and look at the pictures:
// enemy fire must read red, pickup halos blue, scrap gold, and nothing good may look red.
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = process.argv[2] || path.join(__dirname, 'out', 'shots'), QUERY = '?intro=off&sim=off' + (process.argv[3] ? '&' + process.argv[3] : '');   // enemy introductions off: they would stop the game mid-picture
const BOSSES_ONLY = process.argv[4] === 'bosses';   // only the pictures of the five bosses after the Hive Core, and of the clouds
const CONSOLE_ONLY = process.argv[4] === 'console';   // only the Console: a fresh save, a save that has met some things, an entry opened, on two phones
const VERSION_ONLY = process.argv[4] === 'version';   // only the version check's card ("New version ready"), the build stamp on the pause screen (not on the title), on three phones
const PAD_ONLY = process.argv[4] === 'pad';   // only the screens worked with a game controller (a pretend one, fakepad.js), each beside the same screen as a touch player sees it, on two phones
const BAY_ONLY = process.argv[4] === 'bay';   // only the docking bay (the title): a fresh save (every kind flies past), a varied still (a beetle's wall, a wasp's V, a latcher, a lancer), the controller's ring on each station, the shop over it, the first moment of Launch; at 320 by 480, iPhone SE, 402 by 874, iPhone 13 and a 1280 by 720 window
const PWA_ONLY = process.argv[4] === 'pwa';   // only the title's "Play full screen" link and its card, at 320 by 480 and 402 by 874
const FIELD_ONLY = process.argv[4] === 'field';   // only a play frame on swarm 9 at 402 by 874, 390 by 664 and a 1280 by 800 window: the fixed field, centred, with nebula either side where the window is wider
const SAFE_ONLY = process.argv[4] === 'safe';   // only the phone's safe areas: 402 by 874 with ?safe=62,34 (an iPhone Pro from its home-screen icon: the status bar and the home indicator over the page), the title, swarm 4, swarm 15 (lancers on their rail), the Fracture Cube, pause and the booster choice; and the title and swarm 4 at 390 by 664 and 320 by 480 without
const PHONE = { ...devices['iPhone 13'], viewport: { width: 402, height: 874 }, screen: { width: 402, height: 874 } };   // the phone the game is made for: an iPhone 18 Pro from its home-screen icon
const DEV = d => typeof d === 'string' ? (d === 'iPhone 13' ? PHONE : { ...devices[d] }) : d;   // 'iPhone 13' here means the usual phone, now 402 by 874
const GAME = 'file://' + path.join(__dirname, '..', 'index.html') + QUERY;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];
  fs.mkdirSync(OUT, { recursive: true });
  let ctx = null;
  const open = async (device = 'iPhone 13', init = null) => {
    if (ctx) await ctx.close();   // the last scene's page: left open it keeps drawing, and software rendering has no time to spare
    ctx = await browser.newContext(DEV(device)); const page = await ctx.newPage(); if (init) await page.addInitScript(init);
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await page.goto(GAME); await page.waitForTimeout(700); return page;
  };
  const start = async page => { await page.tap('#btnPlay'); await page.waitForTimeout(400); await page.touchscreen.tap(195, 400); await page.waitForFunction(() => window.__swarmfall.G.state === 'play'); await page.evaluate(() => { window.__swarmfall.meta.runs = 9; }); };   // runs = 9: no first-time hint banners over the picture
  // Swarm numbers for boss pictures are asked of the game (bossAt(k): the swarm boss k is on, 1 the Hive Core … 6 the Swarm
  // Queen), so they cannot go stale when the boss swarms move. goTo starts the swarm `before` swarms short of boss k's
  // (nextWave adds one). goBoss also waits for that boss to be on the field: a wrong swarm stops the script there.
  const goTo = (page, k, before = 0) => page.evaluate(([k, before]) => { const s = window.__swarmfall; s.G.wave = s.bossAt(k) - before - 1; s.nextWave(); }, [k, before]);
  const goBoss = async (page, k) => { await goTo(page, k);
    await page.waitForFunction(k => { const s = window.__swarmfall; return s.G.enemies.some(e => !e.dead && e.type === s.BOSSES[k - 1].type); }, k, { timeout: 90000 }); };
  // A picture that does not show what its name says is listed with the page errors.
  const shows = async (page, name, test) => { if (!await page.evaluate(test)) errors.push(name + ': does not show what its name says'); };
  // runs the game for `ms` of game time (software rendering is slow, so the wall clock would give a different picture each run) with the ship safe and parked, calling window.__tick each frame if a scene set one
  const hold = (page, ms, x = 120) => page.evaluate(([ms, x]) => new Promise(r => { const s = window.__swarmfall, t0 = performance.now();
    const g0 = s.G.time;
    (function f() { s.P.inv = 0; s.P.hp = s.S.maxHp; s.G.revive = 9; s.P.target = x; if (window.__tick) window.__tick(s); if ((s.G.time - g0) * 1000 > ms || performance.now() - t0 > ms * 12) r(); else requestAnimationFrame(f); })(); }), [ms, x]);
  // A page drawn taller than its window (the iPhone home-screen quirk emulated: a 402 by 812 window on a 402 by 874 screen)
  // is captured whole, past the window's bottom, so the picture shows what the phone's screen shows.
  const snap = async (page, name) => { const r = await page.evaluate(() => window.__swarmfall && window.__swarmfall.fieldRect()).catch(() => null);
    if (!r || !r.tall) return page.screenshot({ path: path.join(OUT, name + '.png') });
    const cdp = await page.context().newCDPSession(page), shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: r.vw, height: r.vh, scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(shot.data, 'base64')); await cdp.detach(); };

  let page;
  if (PWA_ONLY) for (const [tag, dev] of [['320', { ...devices['iPhone SE'], viewport: { width: 320, height: 480 } }], ['402', PHONE]]) {
    if (ctx) await ctx.close(); ctx = await browser.newContext(dev); page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await page.goto(GAME + '&pwa=show'); await page.waitForTimeout(900); await snap(page, 'pwa-' + tag + '-title');
    await page.tap('#btnPwa'); await page.waitForTimeout(400); await snap(page, 'pwa-' + tag + '-card');
  }
  if (FIELD_ONLY) for (const [tag, dev] of [['402', PHONE], ['402x812', { ...PHONE, viewport: { width: 402, height: 812 } }], ['390x664', { ...devices['iPhone 13'], viewport: { width: 390, height: 664 } }], ['wide', { viewport: { width: 1280, height: 800 } }]]) {
    if (ctx) await ctx.close(); ctx = await browser.newContext(dev); page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await page.goto(GAME); await page.waitForTimeout(700);
    await page.evaluate(() => document.getElementById('btnPlay').click());
    await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 60000 });
    await page.evaluate(() => { const s = window.__swarmfall; s.meta.runs = 9; s.G.wave = 8; s.nextWave(); });
    await hold(page, 6000, 180); await snap(page, 'field-' + tag + '-play');
  }
  if (SAFE_ONLY) for (const [tag, dev, q] of [['402-home', { ...PHONE, viewport: { width: 402, height: 812 } }, '&safe=62,34&pwa=standalone&screen=402x874'], ['402-safe', PHONE, '&safe=62,34'], ['390x664', { ...devices['iPhone 13'], viewport: { width: 390, height: 664 } }, ''], ['320x480', { ...devices['iPhone SE'], viewport: { width: 320, height: 480 } }, '']]) {
    if (ctx) await ctx.close(); ctx = await browser.newContext(dev); page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await page.goto(GAME + q); await page.waitForTimeout(700);
    await page.evaluate(() => { const s = window.__swarmfall; for (const k in s.BAY.types) s.meta.seen[k] = true; s.meta.best = 12; s.meta.scrap = 1234; s.meta.runs = 37; Object.assign(s.meta.stats, { kills: 4821, bosses: 5, shots: 61234, hits: 38720, bestKills: 412, bestScrap: 310, scrapTotal: 5120 }); for (const k in s.BAY.types) s.meta.stats.kinds[k] = 300; s.bayRefresh(); });
    await page.waitForTimeout(300); await snap(page, 'safe-' + tag + '-title');
    await page.evaluate(() => document.getElementById('btnPlay').click());
    await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 60000 });
    await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 3; s.nextWave(); });
    await hold(page, 6000, 180); await snap(page, 'safe-' + tag + '-swarm4');
    if (tag === '402-home') {   // the home-screen quirk: the Console, the Upgrade bay and an introduction's card (a wasp) too
      await page.goto(GAME + q); await page.waitForTimeout(700);
      await page.evaluate(() => { const s = window.__swarmfall; for (const k in s.BAY.types) s.meta.seen[k] = true; s.meta.seen.hive = true; s.meta.scrap = 1234; s.save(); document.getElementById('btnConsole').click(); }); await page.waitForTimeout(400); await snap(page, 'safe-' + tag + '-console');
      await page.evaluate(() => { document.getElementById('cxBack').click(); document.getElementById('btnStation').click(); }); await page.waitForTimeout(400); await snap(page, 'safe-' + tag + '-station');
      await page.goto(GAME.replace('intro=off', 'intro=on') + q); await page.waitForTimeout(700);
      await page.evaluate(() => { const s = window.__swarmfall; for (const k of ['mite', 'scrap', 'heart', 'missile']) s.meta.seen[k] = true; delete s.meta.seen.wasp; s.save(); document.getElementById('btnPlay').click(); });
      await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 60000 });
      await page.evaluate(() => { const s = window.__swarmfall; s.meta.runs = 9; s.G.wave = 1; s.nextWave(); });
      await page.waitForFunction(() => document.getElementById('intro').classList.contains('on'), null, { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(900);
      await snap(page, 'safe-' + tag + '-intro');
      await page.goto(GAME + q); await page.waitForTimeout(700); await page.evaluate(() => document.getElementById('btnPlay').click());
      await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 60000 });
    }
    if (tag !== '402-safe' && tag !== '402-home') continue;
    await page.evaluate(() => { const s = window.__swarmfall; for (const e of [...s.G.enemies]) s.despawn(e); s.G.eb.length = 0; s.G.em.length = 0; s.G.queue.length = 0; s.G.flights = 0; s.G.wave = 14; s.nextWave(); });
    await hold(page, 7000, 180); await snap(page, 'safe-' + tag + '-swarm15');
    await page.evaluate(() => { const s = window.__swarmfall; s.togglePause(); }); await page.waitForTimeout(400); await snap(page, 'safe-' + tag + '-pause');
    await page.evaluate(() => { const s = window.__swarmfall; s.togglePause(); for (const e of [...s.G.enemies]) s.despawn(e); s.G.eb.length = 0; s.G.em.length = 0; s.G.queue.length = 0; s.G.flights = 0; });
    await goBoss(page, 2); await hold(page, 9000, 180); await snap(page, 'safe-' + tag + '-cube');
  }
  if (BAY_ONLY) for (const [tag, dev] of [['320', { ...devices['iPhone SE'], viewport: { width: 320, height: 480 } }], ['se', devices['iPhone SE']], ['402', PHONE], ['390', devices['iPhone 13']], ['375x667', { ...devices['iPhone 13'], viewport: { width: 375, height: 667 } }], ['390x844', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }], ['390x664', { ...devices['iPhone 13'], viewport: { width: 390, height: 664 } }], ['wide', { viewport: { width: 1280, height: 720 } }], ['2000', { viewport: { width: 2000, height: 1136 } }]]) {
    if (process.env.BAY_SIZES && !process.env.BAY_SIZES.split(',').includes(tag)) continue;   // BAY_SIZES=wide,2000 takes only those
    if (ctx) await ctx.close(); ctx = await browser.newContext(dev); page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await page.goto(GAME); await page.waitForTimeout(700);
    const fly = sec => page.evaluate(sec => new Promise(r => { const s = window.__swarmfall; for (let i = 0; i < sec * 30; i++) s.bayStep(1 / 30); requestAnimationFrame(() => requestAnimationFrame(r)); }), sec);
    await fly(8); await snap(page, 'bay-' + tag + '-0-fresh');
    await page.evaluate(() => { const s = window.__swarmfall; for (const k in s.BAY.types) s.meta.seen[k] = true; s.meta.best = 12; s.meta.scrap = 1234; s.meta.runs = 37; Object.assign(s.meta.stats, { kills: 4821, bosses: 5, shots: 61234, hits: 38720, bestKills: 612, bestScrap: 318, scrapTotal: 5410, kinds: { mite: 2410, wasp: 801, weaver: 402, splitter: 333, triplet: 290, beetle: 120, lancer: 88, latcher: 61 } }); s.save(); s.bayRefresh(); s.bayClear();
      // a varied still, placed by hand across the windows: a beetle behind its wall, a latcher, a lancer, a splitter, a weaver
      const B = s.BAYS, w = B.visW, mid = (B.top + B.bot) / 2, hh = (B.top - B.bot) / 2;
      for (const [k, t, x, y] of [['wall', 'beetle', -0.3, 0], ['streak', 'latcher', 0.36, 0.45], ['pass', 'lancer', 0.05, -0.35], ['pass', 'splitter', 0.3, -0.3], ['pass', 'weaver', -0.02, 0.5]]) {
        s.bayFlight(k, t); const f = B.f.filter(f => f.on && !f.lead).pop(); f.x = x * w; f.y0 = mid + y * hh * 0.7; f.ph = 0; } });
    await fly(0.05); await snap(page, 'bay-' + tag + '-1-met');
    for (const id of ['btnConsole', 'btnPlay', 'btnStation']) { await page.evaluate(id => { document.body.classList.add('pad'); for (const b of document.querySelectorAll('.padfocus')) b.classList.remove('padfocus'); document.getElementById(id).classList.add('padfocus'); }, id); await page.waitForTimeout(150); await snap(page, 'bay-' + tag + '-2-pad-' + id); }
    await page.evaluate(() => { document.body.classList.remove('pad'); for (const b of document.querySelectorAll('.padfocus')) b.classList.remove('padfocus'); document.getElementById('btnStation').click(); }); await page.waitForTimeout(400); await snap(page, 'bay-' + tag + '-3-shop');
    await page.evaluate(() => document.getElementById('btnStationBack').click()); await page.waitForTimeout(300);
    await page.evaluate(() => document.getElementById('btnPlay').click());   // the fade out of the bay, held a quarter of the way through (software rendering is too slow to catch it by the clock)
    await page.waitForFunction(() => window.__swarmfall.G.state === 'cut', null, { timeout: 10000 });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => { for (const a of document.getElementById('bayFade').getAnimations()) { a.pause(); a.currentTime = 100; } r(); })))); await page.waitForTimeout(300); await snap(page, 'bay-' + tag + '-4-launch');
  }
  if (PAD_ONLY) {   // the start screen, title, pause, booster choice, station and death screen, with a controller's ring (pad) and as touch sees them (touch)
    for (const dev of ['iPhone 13', 'iPhone SE']) for (const pad of [false, true]) {
      const tag = (dev === 'iPhone SE' ? 'se-' : '390-') + (pad ? 'pad-' : 'touch-'), press = async i => { if (!pad) return; await page.evaluate(i => { __pad.set(i, true); __pad.connect(); }, i); await page.evaluate(() => __frames(3)); await page.evaluate(i => __pad.set(i, false), i); await page.evaluate(() => __frames(3)); };
      page = await open(dev, require('./fakepad.js'));
      await page.evaluate(() => { document.getElementById('gate').hidden = false; }); await page.waitForTimeout(300); await snap(page, tag + '0-gate');
      await page.evaluate(() => { document.getElementById('gate').hidden = true; }); await press(9); await page.waitForTimeout(300); await snap(page, tag + '1-title');
      await page.evaluate(() => { const m = window.__swarmfall.meta; m.scrap = 600; }); await page.evaluate(() => document.getElementById('btnStation').click()); await press(9); await page.waitForTimeout(300); await press(12); await page.waitForTimeout(300); await snap(page, tag + '2-station');
      await page.evaluate(() => document.getElementById('btnStationLaunch').click()); await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 30000 });
      await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 99; s.G.up.rapid = 1; s.G.up.drone = 1; s.recalc(); s.togglePause(); }); await press(12); await page.waitForTimeout(300); await snap(page, tag + '3-pause');
      await page.evaluate(() => { const s = window.__swarmfall; s.togglePause(); s.G.wave = 3; s.nextWave(); s.G.queue.length = 0; s.G.flights = 0; for (const e of s.G.enemies) e.hp = 0; });
      await page.waitForFunction(() => window.__swarmfall.G.state === 'draft', null, { timeout: 60000 }); await press(13); await page.waitForTimeout(300); await snap(page, tag + '4-draft');
      await page.evaluate(() => document.querySelector('#scrDraft .card').click()); await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 30000 });
      await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 0; s.P.hp = 1; s.P.shieldUp = false; s.G.revive = 0; s.G.eb.push({ x: s.P.x, y: s.P.y - 3, vx: 0, vy: 5, r: 6, kind: 0, dead: false }); });
      await page.waitForFunction(() => window.__swarmfall.G.state === 'dead', null, { timeout: 30000 }); await press(15); await page.waitForTimeout(300); await snap(page, tag + '5-dead');
    }
  }
  // the Console (the title's button): a fresh save shows question marks; a save that has met some enemies, a boss,
  // boosters and a bought module shows them; then an enemy, a boss, a booster and a module opened
  if (VERSION_ONLY) for (const [tag, dev] of [['390', 'iPhone 13'], ['se', 'iPhone SE'], ['320', null]]) {   // the card is shown by hand: a page opened as a file never checks
    if (dev) page = await open(dev); else { if (ctx) await ctx.close(); ctx = await browser.newContext({ ...devices['iPhone SE'], viewport: { width: 320, height: 480 } }); page = await ctx.newPage(); await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' })); await page.goto(GAME); await page.waitForTimeout(700); }
    await snap(page, 'version-' + tag + '-0-title');
    await page.evaluate(() => window.__swarmfall.askRefresh('2099-01-01.beef')); await page.waitForTimeout(300); await snap(page, 'version-' + tag + '-1-card');
    await page.evaluate(() => { document.getElementById('scrNew').hidden = true; window.__swarmfall.G.state = 'title'; document.getElementById('btnPlay').click(); }); await page.waitForFunction(() => window.__swarmfall.G.state === 'play' || window.__swarmfall.G.state === 'cut', null, { timeout: 30000 });
    await page.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 30000 });
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 99; s.togglePause(); }); await page.waitForTimeout(300); await snap(page, 'version-' + tag + '-2-pause');
  }
  if (!BOSSES_ONLY && !PAD_ONLY && !VERSION_ONLY && !BAY_ONLY && !PWA_ONLY && !FIELD_ONLY && !SAFE_ONLY) for (const dev of CONSOLE_ONLY ? ['iPhone 13', 'iPhone SE'] : ['iPhone 13']) {
    const tag = 'console-' + (dev === 'iPhone SE' ? 'se-' : '');
    page = await open(dev);
    await page.evaluate(() => { window.__swarmfall.meta.scrap = 1234; window.__swarmfall.bayRefresh(); }); await snap(page, tag + '0-title');
    await page.tap('#btnConsole'); await page.waitForTimeout(300); await snap(page, tag + '1-fresh');
    await page.evaluate(() => { const s = window.__swarmfall; for (const k of ['mite', 'wasp', 'weaver', 'splitter', 'elite', 'boss', 'cube', 'scrap', 'heart']) s.meta.seen[k] = true;
      for (const k of ['rapid', 'heavy', 'twin', 'shield', 'arc', 'emp']) s.meta.seenUp[k] = true; s.meta.mods.push('shield', 'rate'); s.meta.up.dmg = 2; s.drawConsole(); });
    await page.waitForTimeout(200); await snap(page, tag + '2-mixed');
    await page.tap('#cxBody [data-id="e:wasp"]'); await page.waitForTimeout(300); await snap(page, tag + '3-wasp');
    await page.tap('#cxBack'); await page.waitForTimeout(200);
    await page.evaluate(() => document.querySelector('#cxBody [data-id="e:cube"]').click()); await page.waitForTimeout(300); await snap(page, tag + '4-cube');
    await page.tap('#cxBack'); await page.tap('#cxTabU'); await page.waitForTimeout(300); await snap(page, tag + '5-upgrades');
    await page.evaluate(() => { const el = document.getElementById('scrConsole'); el.scrollTop = el.scrollHeight; }); await page.waitForTimeout(300); await snap(page, tag + '6-upgrades-end');
    await page.evaluate(() => document.querySelector('#cxBody [data-id="b:twin"]').click()); await page.waitForTimeout(300); await snap(page, tag + '7-twin');
    await page.tap('#cxBack'); await page.evaluate(() => document.querySelector('#cxBody [data-id="m:dmg"]').click()); await page.waitForTimeout(300); await snap(page, tag + '8-module');
    // everything met: the list with every enemy's picture, and the entry of a few, large
    await page.evaluate(() => { const s = window.__swarmfall; for (const k in s.INTRO_TEXT) s.meta.seen[k] = true; s.openConsole(); }); await page.waitForFunction(() => !window.__swarmfall.CXP.want.length, null, { timeout: 120000 }); await page.waitForTimeout(300); await snap(page, tag + '9-all');
    await page.evaluate(() => { const el = document.getElementById('scrConsole'); el.scrollTop = el.scrollHeight; }); await page.waitForTimeout(300); await snap(page, tag + '9-all-end');
    for (const k of ['mite', 'elite', 'beetle', 'warden', 'triad', 'final', 'scrap', 'heart', 'missile']) { await page.evaluate(k => { window.__swarmfall.CXP.shots = 0; document.querySelector('#cxBody [data-id="e:' + k + '"]').click(); }, k); await page.waitForFunction(() => window.__swarmfall.CXP.shots > 1, null, { timeout: 60000 }); await snap(page, tag + '9-' + k); await page.evaluate(() => document.getElementById('cxBack').click()); }
  }
  if (!BOSSES_ONLY && !PAD_ONLY && !CONSOLE_ONLY && !VERSION_ONLY && !BAY_ONLY && !PWA_ONLY && !FIELD_ONLY && !SAFE_ONLY) {
  page = await open();
  await snap(page, '1-title');
  await page.tap('#btnPlay'); await page.waitForTimeout(1300); await snap(page, '2-launch');

  // a late formation: every enemy type, an elite, darts and balls in flight
  page = await open(); await start(page);
  await page.evaluate(() => { const s = window.__swarmfall; s.G.up.shield = 1; s.G.up.drone = 2; s.recalc(); s.G.wave = 16; s.nextWave(); s.G.shootT = 0.5; window.__tick = s => { s.P.inv = 9; s.P.shieldUp = true; }; });
  await hold(page, 6500); await snap(page, '3-formation');

  // lasers: one firing, one charging; pickups on screen
  await page.evaluate(() => { const s = window.__swarmfall; const L = s.G.enemies.filter(e => e.laser); if (L[0]) { L[0].laser.phase = 'fire'; L[0].laser.t = 1.6; } s.spawnPick('scrap', 250, 380); s.spawnPick('scrap', 300, 300); s.spawnPick('heart', 200, 330); });
  await hold(page, 500); await snap(page, '4-laser-pickups');

  // a wave where every enemy is an elite (swarm 40, violet rings): the rings must leave each enemy's own colour, and the red shots, easy to read
  page = await open(); await start(page);
  await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 39; s.nextWave(); s.G.shootT = 0.4; window.__tick = s => { s.P.inv = 9; s.P.fireT = 9; }; });
  await hold(page, 6500); await snap(page, '4a-all-elites');

  // a beetle stopped to launch its missiles, behind the wall of three mites that left the formation with it
  page = await open(); await start(page);
  await goTo(page, 2, 1);   // the swarm before the Fracture Cube's: beetles are about
  await page.evaluate(() => { const s = window.__swarmfall, G = s.G; G.flights = 0; let b = null;
    window.__tick = s => { s.P.inv = 9; s.P.fireT = 9; G.diveT = 99; G.shootT = 99;
      if (!b && !G.queue.length && G.waveT > 6) { b = G.enemies.filter(e => e.type === 'beetle' && e.state === 'form').sort((p, q) => Math.abs(p.x - 200) - Math.abs(q.x - 200))[0]; if (b) { s.launchDive(b); s.sendEscort(b, 3); } } }; });
  await hold(page, 10500, 200); await shows(page, '4c-escort', () => window.__swarmfall.G.enemies.some(e => !e.dead && e.type === 'beetle' && e.state !== 'form')); await snap(page, '4c-escort');

  // latchers in the back rows, and one clamped onto the ship with its red light on
  page = await open(); await start(page);
  await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P; s.LATCH.chance = 0.3; s.LATCH.most = 0.3; G.wave = 10; s.nextWave(); G.flights = 0; let e = null;
    window.__tick = s => { G.diveT = 99; G.shootT = 99; P.fireT = 9; if (!e && !G.queue.length && G.waveT > 6) { e = s.spawnEnemy('latcher', null, null, { x: P.x + 6, y: P.y - 90 }); s.launchDive(e); e.x = P.x + 6; e.y = P.y - 90; e.vx = 0; e.vy = 220; } if (e && e.state !== 'latch') P.inv = 0; }; });
  await hold(page, 7600, 200); await snap(page, '4d-latcher');

  // the Laser Drone: its thin yellow beam held on an enemy in flight, which is on fire
  page = await open(); await start(page);
  await goTo(page, 2, 1);
  await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P; G.flights = 0; G.up.beam = 2; s.recalc();
    let b = null; window.__tick = s => { G.diveT = 99; G.shootT = 99; P.fireT = 9; P.inv = 9; for (const e of G.enemies) if (e.def.latch) e.leap = 9; if (P.las) P.las.hp = Math.max(P.las.hp, P.las.maxHp * 0.6);
      if ((!b || b.dead || b.state === 'form') && !G.queue.length && G.waveT > 6) { b = G.enemies.find(e => e.type === 'beetle' && !e.dead && e.state === 'form'); if (b) s.launchDive(b); } }; });   // it only takes enemies in flight: a beetle is sent down for it, and another when that one is home
  await hold(page, 9500, 150);
  // the picture is taken while the beam holds an enemy that is well on screen
  await page.waitForFunction(() => { const t = window.__swarmfall.P.las; return t && t.def && t.y > 180 && t.y < 520; }, null, { timeout: 60000, polling: 'raf' }).catch(() => {});
  await snap(page, '4e-laser-drone'); await shows(page, '4e-laser-drone', () => { const t = window.__swarmfall.P.las; return !!(t && t.def); });

  // the simulation after a boss: a neon grid, no station, the ship made of light and lines of holograms in flight
  page = await open(); await start(page);
  await page.evaluate(() => { const s = window.__swarmfall, G = s.G; for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.queue.length = 0; G.wave = s.bossAt(1); s.startSim(); s.SIMS.waitT = 9; s.simBegin(); window.__tick = s => { s.P.fireT = 9; }; });
  await hold(page, 8000, 180); await snap(page, '4f-simulation');

  // reinforcements: most of the formation destroyed, and a fresh flight on its way in under the word
  page = await open(); await start(page);
  await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 8; s.nextWave(); window.__tick = s => { s.P.inv = 9; }; });
  await hold(page, 5000);
  await page.evaluate(() => { const s = window.__swarmfall, h = s.G.enemies.filter(e => e.c != null);
    for (const e of h.slice(Math.floor(h.length * 0.3))) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); });
  await hold(page, 1500); await snap(page, '4b-reinforcements');

  // Hive Core with its fan of shots, missiles homing, seekers and lightning from the ship
  page = await open(); await start(page);
  await page.evaluate(() => { const s = window.__swarmfall; s.G.up.missile = 1; s.G.up.chain = 3; s.G.up.blast = 1; s.G.up.twin = 1; s.recalc(); window.__tick = s => { s.P.inv = 9; }; });
  await goBoss(page, 1); await hold(page, 6600, 190); await page.evaluate(() => { const s = window.__swarmfall; s.fireMissile(90, 220); s.fireMissile(280, 180); });
  await hold(page, 800, 190); await snap(page, '5-hive-core');
  // the kill: big explosion and scrap shower
  await page.evaluate(() => { const s = window.__swarmfall; s.G.boss.hp = 1; });
  await hold(page, 300, 190); await snap(page, '6-core-destroyed');   // 300 ms of game time is about 1.5 real seconds into the slow-motion death scene

  // a hit on the shield, then booster screen for UI over the scene
  page = await open(); await start(page);
  await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 3; s.nextWave(); s.G.queue.length = 0; s.G.flights = 0; for (const e of s.G.enemies) e.hp = 0; window.__tick = null; });   // wave 4: a shuttle follows it
  await page.waitForFunction(() => window.__swarmfall.G.state === 'cut', null, { timeout: 90000 }); await page.waitForTimeout(4000); await snap(page, '7-shuttle');
  await page.waitForFunction(() => window.__swarmfall.G.state === 'draft', null, { timeout: 90000 }); await page.waitForTimeout(300); await snap(page, '8-booster');

  // the pause screen, where the graphics setting lives
  page = await open(); await start(page); await hold(page, 1500);
  await page.evaluate(() => { document.getElementById('btnPause').click(); }); await page.waitForTimeout(600); await snap(page, '9-pause');

  }

  if (!PAD_ONLY && !CONSOLE_ONLY && !VERSION_ONLY && !BAY_ONLY && !PWA_ONLY && !SAFE_ONLY) {
  // the Fracture Cube: whole and firing, then broken into quarters
  const safe = page => page.evaluate(() => { const s = window.__swarmfall; (function k() { s.P.inv = 9; s.P.target = 150; s.G.revive = 9; requestAnimationFrame(k); })(); });
  const smash = page => page.evaluate(() => { const s = window.__swarmfall; for (const e of s.G.enemies) if (e.def.boss) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); });
  const bodies = (page, n) => page.waitForFunction(n => window.__swarmfall.G.enemies.filter(e => !e.dead && e.def.boss).length === n, n, { timeout: 60000 });
  page = await open(); await start(page); await safe(page);
  await page.evaluate(() => { window.__tick = s => { s.P.inv = 9; }; });
  await goBoss(page, 2); await hold(page, 9000, 150); await snap(page, '10-fracture-cube');
  await smash(page); await bodies(page, 2); await hold(page, 900, 150);
  await smash(page); await bodies(page, 4); await hold(page, 3200, 150); await snap(page, '11-cube-quarters');

  // the Beam Warden: its beams aimed (thin lines), then on
  page = await open(); await start(page); await safe(page);
  await goBoss(page, 3);
  const phase = (ph, below) => page.waitForFunction(([ph, below]) => { const b = window.__swarmfall.G.boss; return b && b.bm && b.bm.phase === ph && b.bm.t < below; }, [ph, below], { timeout: 180000 });
  await phase('charge', 0.35); await snap(page, '12-warden-aim');
  await phase('fire', 0.9); await snap(page, '13-warden-beams');
  await phase('idle', 9); await phase('charge', 9); await phase('fire', 0.9); await snap(page, '14-warden-second-fan');
  await page.waitForFunction(() => { const b = window.__swarmfall.G.boss, l = b && b.lnc; return l && !l.dead && l.state === 'form' && l.laser.phase === 'charge' && l.laser.t < 0.4; }, null, { timeout: 180000 }); await snap(page, '14b-warden-lancer');

  // the Siege Beetle: shell shut, mad (shaking and smoking) before a charge, mid-charge, just after the slam, the beetles it let loose coming back down from the top, and open at the top with its core lit
  page = await open(); await start(page); await safe(page);
  await goBoss(page, 4);
  await page.evaluate(() => { const s = window.__swarmfall; (function k() { for (const o of s.G.enemies) if (o.pack) o.hp = o.maxHp; requestAnimationFrame(k); })(); });   // its beetles kept alive for the picture: the ship's gun is on
  const mode = (m, extra) => page.waitForFunction(([m, extra]) => { const b = window.__swarmfall.G.boss; return b && b.mode === m && (!extra || extra === 'settled' && b.intro <= 0 && b.t > 1 || extra === 'low' && b.y > 380 || extra === 'late' && b.pt < 0.45 || extra === 'wide' && b.open > 0.95 && b.pt < 1.8 || extra === 'slam' && b.y > window.__swarmfall.shipY() - 60); }, [m, extra], { timeout: 180000 });
  await mode('guard', 'settled'); await snap(page, '15-siege-shut');
  await mode('aim', 'late'); await snap(page, '16-siege-mad');
  await mode('charge', 'low'); await snap(page, '17-siege-charge');
  await mode('back', 'slam'); await snap(page, '17b-siege-slam');
  await page.waitForTimeout(400); await snap(page, '17c-siege-beetles-pop');
  await mode('open', 'wide'); await snap(page, '18-siege-open');
  await page.waitForFunction(() => { const s = window.__swarmfall; return s.SIEGES.wraps >= 1 && s.G.enemies.some(o => !o.dead && o.pack && o.pass > 0 && o.y > 80 && o.y < 400); }, null, { timeout: 180000 }); await snap(page, '18c-siege-beetles-wrapped');
  await mode('open', 'late'); await page.evaluate(() => { const s = window.__swarmfall, e = s.G.boss; for (let i = 0; i < 4; i++) s.damageEnemy(e, 1); }); await page.waitForTimeout(40); await snap(page, '18b-siege-core-hit');

  // the Triad: a salvo of triangles of dots in flight (three out, turning) from its guards round the core, then its fling (coming down off the wall)
  page = await open(); await start(page); await safe(page);
  await goBoss(page, 5);
  await page.waitForFunction(() => { const b = window.__swarmfall.G.boss; return b && b.hub && b.hub.shots === 1 && b.hub.dot.at > 0; }, null, { timeout: 180000 }); await page.waitForTimeout(250); await snap(page, '19-triad-triangles');
  await page.evaluate(() => { const c = window.__swarmfall.G.boss; c.hp = c.maxHp * 0.45; });
  await page.waitForFunction(() => { const b = window.__swarmfall.G.boss; return b && b.hub && b.hub.wheel.mode === 'down' && b.hub.y > 400; }, null, { timeout: 180000 }); await snap(page, '20-triad-fling');

  // the Swarm Queen (the final boss): phase 1 with its plates and a spread in flight, a phase break, phase 2 with its beams on,
  // phase 3 glowing with a square in flight, then shaking before a charge and low in its charge
  page = await open(); await start(page); await safe(page);
  await goBoss(page, 6);
  const fq = fn => page.waitForFunction(fn, null, { timeout: 180000 });
  await fq(() => { const s = window.__swarmfall, b = s.G.boss; return b && b.type === 'final' && b.intro <= 0 && s.FINALS.spreads >= 2 && s.G.eb.length > 6; }); await page.waitForTimeout(300); await snap(page, '20b-queen-armoured');
  await page.evaluate(() => { const s = window.__swarmfall; s.damageEnemy(s.G.boss, 1e7); });
  await fq(() => { const b = window.__swarmfall.G.boss; return b && b.fx > 0 && b.fx < 1.6; }); await snap(page, '20c-queen-break');
  await fq(() => { const b = window.__swarmfall.G.boss; return b && b.fp === 2 && b.bm.phase === 'fire' && b.bm.t < 0.9; }); await snap(page, '20d-queen-beams');
  await fq(() => { const b = window.__swarmfall.G.boss, l = b && b.lnc; return l && !l.dead && l.state === 'form'; }); await page.waitForTimeout(300); await snap(page, '20e-queen-lancer');
  await page.evaluate(() => { const s = window.__swarmfall; s.damageEnemy(s.G.boss, 1e7); });
  await fq(() => { const s = window.__swarmfall, b = s.G.boss; return b && b.fp === 3 && b.fx <= 0 && b.sq.at > 0 && s.G.time - b.sq.at > 0.6; }); await snap(page, '20f-queen-berserk');
  await fq(() => { const b = window.__swarmfall.G.boss; return b && b.fm === 'aim' && b.pt < 0.45; }); await snap(page, '20g-queen-shaking');
  await fq(() => { const b = window.__swarmfall.G.boss; return b && b.fm === 'charge' && b.y > 420; }); await snap(page, '20h-queen-charge');

  // the cloud boosters: a flame cloud and a gas cloud on the formation, then burning and confused enemies
  page = await open(); await start(page); await safe(page);
  await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 8; s.nextWave(); (function k() { s.G.diveT = 9; s.P.fireT = 9; requestAnimationFrame(k); })(); });
  await page.waitForFunction(() => { const s = window.__swarmfall; return s.G.waveT > 4.5 && s.G.enemies.filter(e => e.state === 'form').length > 12; }, null, { timeout: 120000 });
  await page.evaluate(() => { const s = window.__swarmfall, f = s.G.enemies.filter(e => e.state === 'form'), a = f[1], b = f[f.length - 2]; s.launchCloud(1, a.x, a.y, 2); s.launchCloud(0, b.x, b.y, 2); });
  const gameWait = sec => page.evaluate(sec => new Promise(r => { const s = window.__swarmfall, g0 = s.G.time; (function f() { if (s.G.time - g0 > sec) r(); else requestAnimationFrame(f); })(); }), sec);
  await gameWait(0.45); await snap(page, '21-clouds-flying');
  await gameWait(1.6); await snap(page, '22-clouds-hanging');

  }
  console.log('wrote the screenshots to', OUT, '| page errors:', errors.length, errors.slice(0, 3).join(' | '));
  await browser.close();
})();
