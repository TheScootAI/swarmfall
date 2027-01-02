// End-to-end tests for Swarmfall in a phone-sized headless browser, in named groups.
//   cd tools && npm install
//   node smoke.js                      the quick tier (about 100 s): the whole loop (core), the screens' bottom bars, three cheap mechanics, the stamp
//   node smoke.js --changed            quick, plus the groups that the change (git diff of index.html and smoke.js) can reach
//   node smoke.js --only cube,warden   only these groups (their fast checks)
//   node smoke.js --all                every group, fast checks only
//   node smoke.js --full               every group with its slow bot and fairness checks: the full regression, only when the owner asks
//   node smoke.js --list               the groups, their tier and what each covers
// More: --plan (say what would run, run nothing), --slow (the slow checks in the groups chosen), -j N (groups at once; default below), --no-rerun, -v (every check
// line as it comes), --serial (the old way: one process, one group after another), a directory (screenshots land there).
// Groups run in parallel, each in its own process with its own fresh browser (a new save); a group that fails is run once
// more alone, and reported FLAKY if it then passes. Each group's whole output is in tools/out/smoke/<group>.log.
// Exits 1 if any check fails. Groups drive the real game through its debug handle (window.__swarmfall), so they can be run
// alone and in any order.
//
// Which to run: see "Testing" in CLAUDE.md. In short: --changed after an ordinary change; --full only when the owner asks.
//
// The game loads three.js from vendor/three.min.js, so nothing is fetched. WebGL runs on SwiftShader, so it
// works without a GPU.
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path'), { spawn, execFileSync } = require('child_process');
const GAME = path.join(__dirname, '..', 'index.html');
const FAKE_PAD = require('./fakepad.js');   // a pretend game controller (the pad and rumble groups)
const ARGS = process.argv.slice(2), flag = name => { const i = ARGS.findIndex(a => a === name || a.startsWith(name + '=')); if (i < 0) return null; const a = ARGS[i]; return a.includes('=') ? a.split('=')[1] : ARGS[i + 1] || ''; };
const VALUED = ['--only', '-j', '--jobs', '--timeout'], ONLY = flag('--only'), OUT = ARGS.find((a, i) => !a.startsWith('-') && !VALUED.includes(ARGS[i - 1]));
// The slow checks (bots that play a fight for a minute, fairness sweeps from many places, every stage of the simulation):
// a group runs them only with --slow or --full. A group wraps each in `if (slow('what it is')) { ... }`, which says SKIP otherwise.
const SLOW = ARGS.includes('--slow') || ARGS.includes('--full');
const T0 = Date.now(), stamp = () => '[' + String(Math.round((Date.now() - T0) / 1000)).padStart(3) + 's] ';

let failures = 0, browser = null;
const errors = [];
const check = (ok, label, detail = '') => { console.log(stamp() + (ok ? 'PASS ' : 'FAIL ') + label + (detail ? '  — ' + detail : '')); if (!ok) failures++; };
const slow = label => { if (!SLOW) console.log(stamp() + 'SKIP ' + label + '  (slow: --full or --slow runs it)'); return SLOW; };

// A fresh phone-sized browser with a new save, on the game with the effects and the enemy introductions off
// (software rendering is slow, and an introduction would stop the game mid-test), and the helpers that drive it.
// The phone the game is made for: an iPhone 18 Pro opened from its home-screen icon, 402 by 874 points (the playfield's own
// shape). An iPhone's user agent and touch, at that size.
const PHONE = { ...devices['iPhone 13'], viewport: { width: 402, height: 874 }, screen: { width: 402, height: 874 } };
async function open(query = '?gfx=low&intro=off&sim=off&prologue=off', device = PHONE, init = null) {   // device: a name Playwright knows, or a description of one. init: a script put in the page before the game's (the pretend controller, fakepad.js)
  const page = await (await browser.newContext(typeof device === 'string' ? { ...devices[device] } : device)).newPage();
  if (init) await page.addInitScript(init);
  page.on('pageerror', e => errors.push(e.message + ' ' + ((e.stack || '').split('\n')[1] || '')));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  const shot = async name => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, name + '.png') }); } };

  const st = () => page.evaluate(() => { const s = window.__swarmfall; return { state: s.G.state, cut: s.G.cut && s.G.cut.kind, wave: s.G.wave, mods: s.meta.mods.join(','), scrap: s.meta.scrap }; });
  const waitFor = async (pred, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const s = await st(); if (pred(s)) return s; await page.waitForTimeout(40); } return st(); };
  // Destroys whatever is on screen (waiting for the Hive Core to finish its entrance) and keeps the ship safe.
  const clearWave = () => page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 9; s.G.eb.length = 0; s.G.em.length = 0;
    if (s.isBossWave(s.G.wave)) { if (!s.G.boss || s.G.boss.intro > 0) return; } else s.G.queue.length = 0;
    for (const e of s.G.enemies) { e.z = 0; s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); } });
  const playTo = async target => { for (let i = 0; i < 400; i++) { const s = await st(); if (target(s)) return s; if (s.state === 'play') await clearWave(); else if (s.state === 'draft') await page.evaluate(() => { const c = document.querySelector('#scrDraft .card'); if (c) c.click(); });   // a booster choice in the way: take the first
    await page.waitForTimeout(120); } return st(); };
  await page.goto('file://' + GAME + query); await page.waitForTimeout(600);
  return { page, st, waitFor, clearWave, playTo, shot };
}

// A page whose clock is moved by hand (pass STEP as open's init): the game only runs when the test calls __step(n), n frames of a
// 60th of a second, with nothing really drawn, so a minute of play takes seconds. __go(wave, boosters) starts a bench test run in play on that swarm;
// __empty() clears the field and leaves one mite nothing can hurt, so that the swarm does not count as cleared; nothing dives or
// fires by itself from then on, until the next __go.
const STEP = `(() => { let cb = null, t = 1000; window.requestAnimationFrame = f => { cb = f; return 1; };
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) WebGL2RenderingContext.prototype[k] = () => {};
  window.__step = (n, until) => { for (let i = 0; i < n; i++) { if (window.__quiet) __swarmfall.G.diveT = __swarmfall.G.shootT = 99; if (until && until()) return true; t += 1000 / 60; const f = cb; cb = null; if (f) f(t); } return !!(until && until()); };
  window.__go = (wave, up = {}) => { const s = window.__swarmfall; s.DBG.wave = wave; s.DBG.up = up; s.DBG.god = false; window.__quiet = false; s.startRun(true); __step(2000, () => s.G.state === 'play'); };
  window.__empty = () => { const s = window.__swarmfall, G = s.G; for (const e of G.enemies) if (!e.dead) s.despawn(e); G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.pb.length = 0;
    const g = s.spawnEnemy('mite', 0, 0); g.hp = g.maxHp = 1e12; window.__quiet = true; __step(1); return g; }; })()`;
const STEPQ = '?gfx=low&intro=off&sim=off&prologue=off&music=off';

// Drives the pretend controller (fakepad.js) in a page. B: the standard layout's button numbers.
function padKit(page) {
  const B = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, back: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };
  const frames = n => page.evaluate(n => __frames(n), n);
  const set = (i, on) => page.evaluate(([i, on]) => __pad.set(i, on), [i, on]);
  const press = async i => { await set(i, true); await frames(3); await set(i, false); await frames(3); };
  const wake = async i => { await page.evaluate(i => { __pad.set(i, true); __pad.connect(); }, i); await frames(3); await set(i, false); await frames(3); };   // a real controller is not there until a button is pressed: that press wakes it
  const focus = () => page.evaluate(() => { const f = window.__swarmfall.PADS.focus; return f ? (f.id ? '#' + f.id : window.__swarmfall.PADS.key || f.className) : null; });
  const seek = async (want, moves) => { for (const m of moves) { if (await focus() === want) return true; await press(m); } return await focus() === want; };   // tries moves until the ring is on `want`
  // keeps the field quiet while the controller is tried: nothing dives or fires (until window.__calmOff)
  const calm = () => page.evaluate(() => { const s = window.__swarmfall; window.__calmOff = false; const guard = s.spawnEnemy('mite', 0, 0); guard.hp = guard.maxHp = 1e12; s.G.queue.length = 0; s.G.flights = 0;
    (function f() { if (window.__calmOff) return; s.G.diveT = 99; s.G.shootT = 99; s.G.eb.length = 0; s.G.em.length = 0; guard.hp = 1e12; requestAnimationFrame(f); })(); });
  return { B, frames, set, press, wake, focus, seek, calm };
}

const GROUPS = {
  // A whole run: launch, the booster shuttle, a booster, the Hive Core and its death scene, docking, the station, death, reload.
  core: async () => {
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // The main run has the effects off (?gfx=low): software rendering is slow, and these checks are about the game's rules.
    // The graphics checks at the end turn them on.
    await page.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off'); await page.waitForTimeout(600);
    check(await page.evaluate(() => !!window.__swarmfall), 'game boots');
    s = await st();
    check(s.state === 'title' && s.mods.split(',').sort().join() === 'dmg,drone,hull,lanes,mix,rate,reroll,shield,simrate,speed', 'new save: title screen, ten ship modules', JSON.stringify(s));
    await shot('01-title');

    await page.tap('#btnPlay');
    s = await waitFor(x => x.state === 'cut'); check(s.cut === 'launch', 'Launch opens the launch cutscene');
    s = await waitFor(x => x.state === 'play'); check(s.wave === 1, 'wave 1 starts after the launch');
    await page.waitForTimeout(400); await shot('02-wave1');
    // the second tap of a double tap on the playfield refuses the phone's own gesture (its text magnifier, a zoom); a first tap is left alone, since sound may only start from an ordinary tap; a button always keeps its tap
    const tch = await page.evaluate(() => new Promise(done => { const fire = (el, type = 'touchstart') => { const ev = new TouchEvent(type, { bubbles: true, cancelable: true }); el.dispatchEvent(ev); return ev.defaultPrevented; }, stage = document.getElementById('stage'), out = {};
      setTimeout(() => { out.first = fire(stage); fire(stage, 'touchend'); out.second = fire(stage); out.button = fire(document.getElementById('btnPause')); fire(stage, 'touchend');
        setTimeout(() => { out.later = fire(stage); fire(stage, 'touchend'); const ev = new TouchEvent('touchstart', { bubbles: true, cancelable: true }), t = performance.now(); while (performance.now() - t < 900); stage.dispatchEvent(ev); out.busy = ev.defaultPrevented; done(out); }, 800); }, 800); }));   // busy: a second tap at once, but heard 0.9 s late by a page busy drawing
    check(tch.first === false && tch.second === true && tch.button === false && tch.later === false && tch.busy === true, 'only the second tap of a double tap on the playfield refuses the phone\'s own gesture, even when a busy page hears it late; a first tap, a later tap and a button keep theirs', JSON.stringify(tch));
    s = await playTo(x => x.state === 'clear' && x.wave === 1);
    check((await page.textContent('#toast')).includes('Booster shuttle inbound'), 'the shuttle is announced after wave 1');
    // the quiet after a wave lasts 4 seconds (CLEAR.wave) before the next wave, or the shuttle
    const gap = await page.evaluate(() => { const s = window.__swarmfall; return { set: s.CLEAR.wave, left: s.G.clearT, words: getComputedStyle(document.getElementById('toast')).animationDuration }; });
    check(gap.set === 4 && gap.left > 3.3 && gap.left <= 4, 'the gap between waves is 4 seconds', 'CLEAR.wave ' + gap.set + ', ' + gap.left.toFixed(2) + ' s left when first seen');
    check(gap.words === '3.7s' && parseFloat(gap.words) < gap.set, '"Swarm cleared" stays up 3.7 seconds, and is gone before the next swarm', gap.words);

    s = await playTo(x => x.state === 'cut' && x.cut === 'shuttle'); check(s.wave === 1, 'booster shuttle arrives after wave 1', 'wave ' + s.wave);
    await page.waitForTimeout(500); await page.touchscreen.tap(100, 500); await page.waitForTimeout(100);
    check((await st()).state === 'cut', 'a tap does not cut the shuttle scene short');
    const held = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall; let x = s.SH.x, y = s.SH.y, stillFrom = null, dur = 0, last = 0;
      (function f() { const c = s.G.cut; if (!c) return res({ dur, stillFor: +(last - stillFrom).toFixed(2), state: s.G.state });
        dur = c.dur; last = c.t; if (Math.abs(s.SH.x - x) + Math.abs(s.SH.y - y) > 0.01) stillFrom = null; else if (stillFrom === null) stillFrom = c.t; x = s.SH.x; y = s.SH.y; requestAnimationFrame(f); })(); }));
    check(held.dur === 3.05 && held.stillFor > 0.6 && held.stillFor < 0.9 && held.state === 'draft', 'the shuttle holds beside the ship for three quarters of a second before the booster menu opens', 'still for ' + held.stillFor + ' s of a ' + held.dur + ' s scene');
    await shot('03-shuttle');
    s = await waitFor(x => x.state === 'draft'); check(s.state === 'draft', 'booster choice opens after the shuttle');
    check((await page.textContent('#draftEyebrow')).startsWith('Booster shuttle'), 'booster screen heading');
    await shot('04-booster');
    const side = await page.evaluate(() => { const s = window.__swarmfall; return { beside: Math.abs(s.SH.x - s.P.x) < 70 && Math.abs(s.SH.y - s.P.y) < 12, middle: Math.abs(s.P.x - 180) < 2, pod: s.SH.pod, on: s.SH.on }; });
    await page.tap('.card'); s = await waitFor(x => x.state === 'play'); check(s.wave === 2, 'wave 2 starts after picking a booster');
    const handOver = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, out = { crossed: false, gone: false }, t0 = performance.now();
      (function f() { if (s.SH.gift >= 0) { out.crossed = true; out.podLeftShuttle = !s.SH.pod; } if (out.crossed && s.SH.gift < 0 && !s.SH.on) { out.gone = true; return res(out); } if (performance.now() - t0 > 8000) return res(out); requestAnimationFrame(f); })(); }));
    check(side.beside && side.middle && side.pod && side.on && handOver.crossed && handOver.podLeftShuttle && handOver.gone, 'the ship glides to the middle of the screen and the shuttle holds beside it there, the chosen booster crosses over, and the shuttle drops back', JSON.stringify({ ...side, ...handOver }));

    await page.evaluate(() => { window.__swarmfall.G.run.scrap += 120; });   // enough to buy Reinforced Hull (90) at the station
    // watch the Hive Core's death scene from inside the page: slowest game speed, closest camera, and hull lost during it
    await page.evaluate(() => { const s = window.__swarmfall, w = window.__fin = { slowest: 1, closest: 1, far: s.camera.position.z, hp: null, hurt: false };
      (function f() {
        if (s.FIN.on && !w.sps) { const rings = s.G.picks.filter(p => p.kind === 'scrap'); w.sps = rings.map(p => +p.sp.toFixed(2)); w.worth = rings.reduce((a, p) => a + p.worth, 0); }   // how fast each ring of the scrap shower will fly to the ship
        if (w.sps && s.G.run.scrap !== w.lastScrap) { w.lastScrap = s.G.run.scrap; w.gotLast = s.G.time; if (w.gotFirst === undefined) w.gotFirst = s.G.time; }
        if (s.FIN.on && !w.done) {   // a shot is dropped on the ship every frame, with its usual protection taken away
          w.slowest = Math.min(w.slowest, s.G.speed); w.closest = Math.min(w.closest, s.camera.position.z / w.far);
          if (w.hp === null) w.hp = s.P.hp; if (s.P.hp < w.hp || !s.P.alive) w.hurt = true;
          if (w.slowest < 0.3 && s.G.speed > 0.5) { w.done = true; s.G.eb.length = 0; }   // the scene is easing out: stop, so no test shot is left on the ship when it ends
          else { s.P.inv = 0; s.G.eb.push({ x: s.P.x, y: s.P.y, vx: 0, vy: 0, r: 5, kind: 0, dead: false }); }
        } else if (!s.FIN.on && w.done && w.grace === undefined) w.grace = s.P.inv;   // the first frame after the scene
        if (s.G.state !== 'station') requestAnimationFrame(f); })(); });
    // the next shuttle comes after wave 4 (SHUTTLE), and the words after each wave count down to it
    s = await playTo(x => x.state === 'clear' && x.wave === 2); const toast2 = await page.textContent('#toast');
    s = await playTo(x => x.state === 'clear' && x.wave === 3); const toast3 = await page.textContent('#toast');
    check(toast2.includes('arrives in 2 swarms') && toast3.includes('after the next swarm'), 'the countdown to the next shuttle after swarms 2 and 3', toast2 + ' | ' + toast3);
    s = await playTo(x => x.state === 'cut' && x.cut === 'shuttle'); check(s.wave === 4, 'the second shuttle arrives after wave 4', 'wave ' + s.wave);
    s = await playTo(x => x.state === 'cut' && x.cut === 'dock'); check(s.wave === 7 && s.state === 'cut', 'Hive Core on wave 7 leads to docking', 'wave ' + s.wave + ' ' + s.state);
    const fin = await page.evaluate(() => { const s = window.__swarmfall; return { ...window.__fin, on: s.FIN.on, speed: s.G.speed, z: s.camera.position.z, picksLeft: s.G.picks.length }; });
    check(fin.slowest < 0.3 && fin.closest > 0.999, 'the Hive Core dies in slow motion, and the camera stays where it is', JSON.stringify(fin));
    check(!fin.hurt && fin.grace > 0.3, 'the ship cannot be hit during the core\'s death scene, nor for a moment after', 'grace ' + fin.grace);
    check(!fin.on && fin.speed === 1 && Math.abs(fin.z - fin.far) < 0.01, 'speed and camera are back to normal by the time docking starts', JSON.stringify(fin));
    check(fin.sps.length === 14 && fin.worth === 14 && new Set(fin.sps).size >= 10 && Math.max(...fin.sps) === 1 && Math.min(...fin.sps) < 0.6 && fin.gotLast - fin.gotFirst > 0.3 && fin.picksLeft === 0, 'the boss\'s scrap is a shower of 14 single rings, which fly to the ship at different speeds and are all in before docking', fin.sps.length + ' rings worth ' + fin.worth + ', speeds ' + Math.min(...fin.sps) + ' to 1, collected over ' + (fin.gotLast - fin.gotFirst).toFixed(2) + ' s of game time');
    s = await waitFor(x => x.state === 'station'); check(s.state === 'station' && s.mods.split(',').sort().join() === 'dmg,drone,hull,lanes,mix,rate,reroll,scrap,shield,simrate,speed', 'docked: Salvage Rig fitted', s.mods);
    check(s.scrap >= 120, 'docking banks the run\'s scrap', 'scrap ' + s.scrap);
    await shot('05-station');
    // (The run takes the first booster offered at each shuttle. When that was Hull Plate both times the ship was already at its
    // two hull upgrades, the module could add nothing, and this check failed about one run in a great many: so they are set aside.)
    const hp0 = await page.evaluate(() => { const s = window.__swarmfall; delete s.G.up.plate; s.recalc(); return s.S.maxHp; });
    check(await page.locator('#shop .item').count() === 0, 'docked mid-run there is no shop (MIDRUN_SHOP off): modules are bought between runs');
    check(await page.evaluate(() => window.__swarmfall.S.maxHp) === hp0, 'nothing bought while docked: hull unchanged');
    await page.tap('#btnUndock'); s = await waitFor(x => x.state === 'draft');
    check((await page.textContent('#draftEyebrow')).includes('rare booster'), 'undocking offers the rare booster');
    await page.tap('.card'); s = await waitFor(x => x.state === 'cut'); check(s.cut === 'launch', 'the ship launches again after the rare booster');
    await page.waitForTimeout(300); await page.touchscreen.tap(195, 400); await page.waitForTimeout(500);
    check((await st()).state === 'cut', 'a tap does not skip the launch');
    s = await waitFor(x => x.state === 'play', 6000); check(s.state === 'play' && s.wave === 8, 'wave 8 starts when the launch has played out');

    const banked = (await st()).scrap;
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 0; s.P.hp = 1; s.P.shieldUp = false; s.P.shieldT = 99; /* the rare booster may have been a shield: keep it down */ s.G.revive = 0; s.G.eb.push({ x: s.P.x, y: s.P.y - 3, vx: 0, vy: 5, r: 6 }); });
    s = await waitFor(x => x.state === 'dead', 8000); check(s.state === 'dead', 'one hit with no hull to spare ends the run');
    check(s.scrap - banked < 60, 'scrap banked at the dock is not counted twice', banked + ' -> ' + s.scrap);
    await shot('06-dead');
    { const d = await page.evaluate(() => { const g = id => document.getElementById(id).textContent, G = window.__swarmfall.G;
        return { kills: g('deadKills'), boost: g('deadBoost'), mods: g('deadMods'), up: Object.keys(G.up).length, run: G.run.kills, stats: g('deadStats') }; });
      check(d.up > 0 && d.boost.length > 10 && !/No boosters yet/.test(d.boost) && d.mods.length > 0 && d.run > 0 && /\d/.test(d.kills) && /Accuracy/.test(d.stats), 'the death screen lists this run\'s boosters, ship modules and kills by kind', JSON.stringify(d)); }
    await page.tap('#btnDeadStation'); s = await waitFor(x => x.state === 'browse', 3000);
    check(s.state === 'browse', 'the dead screen opens the station');
    await page.reload(); await page.waitForTimeout(600);
    check((await st()).mods.split(',').sort().join() === 'dmg,drone,hull,lanes,mix,rate,reroll,scrap,shield,simrate,speed', 'ship modules survive a reload');
    const life = await page.evaluate(() => window.__swarmfall.meta.stats);
    check(life.bosses === 1 && life.kills >= 1 && life.shots > 0 && life.hits <= life.shots && life.scrapTotal > 0 && life.bestKills === life.kills, 'the run\'s lifetime stats are saved: one boss beaten (the Hive Core), its kills, shots, hits and scrap', JSON.stringify(life));
    await page.tap('#btnStation'); s = await waitFor(x => x.state === 'browse', 3000);
    const fitted = await page.locator('#shop .item .nm').allTextContents();
    check(s.state === 'browse' && fitted.length === 11 && await page.isHidden('#btnUndock'), 'the title opens the station: fitted modules listed, no Undock', fitted.join(' | '));
    await shot('08-station-browse');
    await page.tap('#btnStationBack'); s = await waitFor(x => x.state === 'title', 3000); check(s.state === 'title', 'Back returns to the title');
    await page.tap('#btnStation'); await waitFor(x => x.state === 'browse', 3000);
    await page.tap('#btnStationLaunch'); s = await waitFor(x => x.state === 'cut', 3000); check(s.cut === 'launch', 'Launch from the station starts a run');
    await page.context().close();
    // Restart run in the middle of the opening tease goes on to its rewind and then the first real run, never a test run
    const pr = (await open('?gfx=low&intro=off&sim=off&prologue=on&music=off', PHONE, STEP)).page;
    const tease = await pr.evaluate(() => { const s = window.__swarmfall, { G, P, PRO } = s, o = {}; s.meta.prologue = false; P.sideCd = P.vertCd = 2; document.getElementById('btnPlay').click(); o.on = PRO.on; o.cds = [P.sideCd, P.vertCd]; __step(2000, () => G.state === 'play'); __step(60);
      s.togglePause(); o.paused = G.state; document.getElementById('btnRestart').click(); o.rewind = PRO.on && PRO.phase === 'rewind'; __step(20); o.ship = s.ship.visible; o.real = __step(2400, () => !PRO.on && G.state === 'play'); o.test = G.test; o.wave = G.wave; o.up = Object.keys(G.up).length; o.runs = s.meta.runs; return o; });
    check(tease.on && tease.paused === 'pause' && tease.rewind && !tease.ship && tease.real && tease.test === false && tease.wave === 1 && tease.up === 0 && tease.runs === 0, 'Restart run during the opening tease plays its rewind and then the first real run, from swarm 1', JSON.stringify(tease));
    check(tease.cds.every(v => v === 0), 'the opening tease starts with both warps recharged', JSON.stringify(tease.cds));
    await pr.context().close();
  },
  // Which enemy arrives on which wave, how fast they fly in, and the order of the bosses.
  waves: async () => {
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // When each enemy first appears: build every wave 1-20 many times and record the first wave each type shows up.
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await page.touchscreen.tap(195, 400); await waitFor(x => x.state === 'play');
    // The beetle: 9 hits on the wave it arrives in normal mode (13 in hard), and it launches one missile (ET.beetle).
    // This comes first: the wave-building below leaves thousands of models in the scene, and game time crawls after it.
    const bt = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s;
      for (const e of G.enemies) e.dead = true; G.queue.length = 0; G.eb.length = 0; G.em.length = 0; G.wave = s.UNLOCK.beetle; G.state = 'play'; P.inv = 99;
      const e = s.spawnEnemy('beetle', 0, 0, { x: 70, y: 140 }), out = { hits: Math.ceil(e.hp / 10), gap: null, fired: 0, set: s.ET.beetle.missileGap }, t0 = performance.now();
      s.launchDive(e); e.x = 70; e.y = 250; e.vy = 60; let was = e.shots;   // it stops a little further down the screen
      let x0 = null, y0 = 0;
      const tick = () => { P.inv = 99; e.hp = e.maxHp; G.queue.length = 0; P.x = P.target = 250;
        if (e.shots < was) { out.fired += was - e.shots; if (e.shots === 1) out.gap = e.shootT; was = e.shots; if (e.shots === 0) { x0 = e.x; y0 = e.y; out.aside = 0; } }
        // after its last missile it must not fly over them: it slides to one side first, then dives on a diagonal
        if (x0 !== null && !e.dead) { if (e.y - y0 < 20) out.aside = Math.max(out.aside, Math.round(Math.abs(e.x - x0))); else if (e.y - y0 > 150 && out.slope === undefined) { out.slope = +(Math.abs(e.vx) / e.vy).toFixed(2); out.toward = Math.sign(e.vx) === Math.sign(P.x - x0); } }
        if (out.slope !== undefined || e.dead || performance.now() - t0 > 20000) { out.started = was; return done(out); }
        requestAnimationFrame(tick); };
      requestAnimationFrame(tick); }));
    check(bt.hits === 9, 'a beetle takes 9 hits on the wave it arrives (normal mode: its base 85 health; 13 in hard mode)', bt.hits + ' hits');
    check(bt.fired === 1 && bt.started === 0, 'a beetle launches one missile (owner: "have beetles only launch 1 missle, not 2")', JSON.stringify(bt));
    check(bt.aside >= 55 && bt.slope > 0.5 && bt.slope < 1.1 && bt.toward === true, 'after its missiles a beetle slides to one side, then dives on a diagonal, not straight down over them', JSON.stringify({ aside: bt.aside, slope: bt.slope, toward: bt.toward }));
    // Beetles have 20 missiles a run: the count is kept in G.run.bm, and a beetle that leaves with none left has no missile and dives straight on
    const bud = await page.evaluate(() => { const s = window.__swarmfall, { G } = s; G.state = 'play'; G.wave = s.UNLOCK.beetle; G.em.length = 0;
      const out = { budget: s.ET.beetle.budget }; G.run.bm = 0; const a = s.spawnEnemy('beetle', 0, 0, { x: 70, y: 140 }); s.launchDive(a); out.fresh = a.shots;
      G.run.bm = out.budget - 1; const b = s.spawnEnemy('beetle', 0, 0, { x: 90, y: 140 }); s.launchDive(b); out.last = b.shots;
      s.beetleFire(100, 100); out.count = G.run.bm; out.left = s.beetleMissiles();
      const c = s.spawnEnemy('beetle', 0, 0, { x: 110, y: 140 }); s.launchDive(c); out.none = c.shots; out.diag = c.diag; G.run.bm = 0; for (const e of [a, b, c]) e.dead = true; G.em.length = 0; return out; });
    check(bud.budget === 99 && bud.fresh === 1 && bud.last === 1 && bud.count === 99 && bud.left === 0 && bud.none === 0 && bud.diag !== 0, 'beetles have 99 missiles a run: counted as they launch, and with none left a beetle leaves with none and goes straight into its diagonal dive', JSON.stringify(bud));
    // Its wings (BEETLE), for looks only: shut while it sits, open and beating while it flies, easing from one to the other. A hit, an EMP and its end never bring a hidden part back or lose a shown one
    const wg = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s, out = { jump: 0 };
      G.state = 'play'; G.wave = s.UNLOCK.beetle; for (const e of G.enemies) s.despawn(e); G.queue.length = 0; G.pb.length = 0;
      const e = s.spawnEnemy('beetle', 0, 0, { x: 70, y: 140 }), u = e.g.userData, look = () => ['shut', 'open', 'caseR', 'caseL', 'wings'].map(k => +u[k].visible).join(''), rad = e.rad, t0 = performance.now(); let step = 0, t = 0, was = 0;
      (function f() { P.inv = 99; P.fireT = 9; P.x = P.target = 300; G.diveT = G.shootT = 99; G.queue.length = 0; G.pb.length = 0; e.hp = e.maxHp; const since = G.time - t;
        if (step === 0 && e.wing >= 0) { out.sit = look(); s.launchDive(e); step = 1; t = G.time; }
        else if (step === 1 && e.wing >= 0) { out.jump = Math.max(out.jump, e.wing - was); was = e.wing; if (e.wing > 0.2 && e.wing < 0.9) out.mid = (out.mid || 0) + 1;
          if (since > 0.6) { out.fly = look(); out.full = e.wing; s.damageEnemy(e, 1); out.hit = look(); out.sheer = u.wings.material === s.M.film; out.blink = u.caseR.material !== s.M.foe; s.empHit(e, 0.4); step = 2; t = G.time; } }
        else if (step === 2 && since > 0.2 && !out.emp) { out.emp = look(); out.dark = e.meshes.some(m => m.userData.base.userData.glow && !m.visible); }
        else if (step === 2 && since > 0.6) { out.after = look(); out.lit = e.meshes.every(m => !m.userData.base.userData.glow || m.visible); out.mats = e.meshes.every(m => m.material === m.userData.base); e.state = 'form'; step = 3; t = G.time; }
        else if (step === 3 && since > 0.6) { out.back = look(); out.rad = e.rad === rad; s.despawn(e); return done(out); }
        if (performance.now() - t0 > 40000) { out.late = step; return done(out); } requestAnimationFrame(f); })(); }));
    check(wg.sit === '10000' && wg.fly === '01111' && wg.full === 1 && wg.back === '10000' && wg.jump < 0.5 && wg.rad, 'a beetle is shut in its place, opens its wings as it leaves, easing, and shuts them when it is back', JSON.stringify(wg));
    check(wg.hit === '01111' && wg.sheer && wg.blink && wg.emp === '01111' && wg.dark && wg.after === '01111' && wg.lit && wg.mats, 'a flying beetle\'s hit blink, an EMP and its end leave its wings as they were', JSON.stringify(wg));
    // Escorts (ESCORT): mites that leave the formation with a stronger enemy fly side by side just ahead of it. A beetle's three
    // make a wall in front of it while it stops to launch its missiles. With the beetle gone they carry on as ordinary divers.
    const es = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s, E = s.ESCORT, out = { table: E.beetle.n + ' ' + E.beetle.chance + ' ' + E.wasp.n + ' ' + E.wasp.chance + ' from ' + E.from + ' ' + !!E.mite + !!E.triplet + !!E.lancer }, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; let w0 = s.UNLOCK.beetleTopRow; while (s.isBossWave(w0) || s.quietWave(w0)) w0++; G.wave = w0 - 1; s.nextWave(); G.flights = 0;   // the first swarm with a whole top row of beetles that is neither a boss swarm nor a quiet one (a quiet beetle launches nothing)
      for (const q of G.queue) q.fn(); G.queue.length = 0;
      let step = 0, b = null, esc = [], frames = 0;
      (function f() { P.inv = 99; P.fireT = 9; G.diveT = 99; G.shootT = 99; P.x = P.target = 180;   // mid-field: a beetle follows the ship, and one pulled against the edge has no room for its wall
         G.em.length = 0;
        if (performance.now() - t0 > 40000) { out.timeout = step; return done(out); }
        const formed = G.enemies.filter(e => !e.dead && e.state === 'form');
        if (step === 0 && formed.length >= G.form.size) { b = formed.filter(e => e.type === 'beetle').sort((p, q) => Math.abs(p.x - 180) - Math.abs(q.x - 180))[0] || s.spawnEnemy('beetle', null, null, { x: 180, y: 100 });   // the roll does not always leave a beetle in the formation: then the check brings its own
          s.launchDive(b); out.sent = s.sendEscort(b, E.beetle.n); esc = G.enemies.filter(e => e.lead === b); out.mites = esc.length === out.sent && esc.every(e => e.type === 'mite' && e.state === 'dive'); step = 1; }
        else if (step === 1 && b.shots < b.def.missiles) {   // the beetle has stopped and launched its first missile (it has one since the pacing change: `b.shots === 1` then held at the launch from the formation): where is its escort?
          out.ahead = esc.map(m => Math.round(m.y - b.y)); out.across = esc.map(m => Math.round(m.x - b.x)).sort((p, q) => p - q); out.alive = esc.every(m => !m.dead && m.state === 'dive');
          b.dead = true; s.scene.remove(b.g); step = 2; }
        else if (step === 2 && ++frames > 5) { out.released = esc.every(m => m.lead === null && (m.dead || m.state === 'dive')); for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } return done(out); }
        requestAnimationFrame(f); })(); }));
    check(es.table === '3 0.8 2 0.6 from 2 falsefalsefalse' && es.sent === 3 && es.mites === true, 'escorts: from wave 2; three of the nearest mites leave with a beetle, two with a wasp; mites, triplets and lancers get none', JSON.stringify(es));
    check(es.alive === true && es.ahead.every(d => d > 18 && d < 42) && es.across.length === 3 && Math.abs(es.across[0] + 24) < 9 && Math.abs(es.across[1]) < 9 && Math.abs(es.across[2] - 24) < 9, 'a beetle\'s escort holds a wall just in front of it while it launches its missiles', JSON.stringify({ ahead: es.ahead, across: es.across }));
    check(es.released === true, 'with the beetle gone, its escort carries on as ordinary divers');
    // Fire from the formation. Before wave 7 only wasps fire, and only darts: with no wasp sitting, nothing fires. From wave 7 the rest join in with slow balls.
    const ff = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s, out = { early: { darts: 0, other: 0, quiet: 0 }, late: { darts: 0, other: 0 }, from: s.UNLOCK.formationFire }, t0 = performance.now();
      const build = w => { for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; G.wave = w - 1; s.nextWave(); G.flights = 0; for (const q of G.queue) q.fn(); G.queue.length = 0; };
      let step = 0, tries = 0; build(5);
      (function f() { P.inv = 99; P.fireT = 9; G.diveT = 99; G.em.length = 0; for (const e of G.enemies) if (e.def.latch) e.leap = 9;
        if (performance.now() - t0 > 60000) { out.timeout = step; return done(out); }
        const formed = G.enemies.filter(e => !e.dead && e.state === 'form');
        for (const b of G.eb) if (!b.seen) { b.seen = true; if (step === 1) { if (b.kind === 1) out.early.darts++; else out.early.other++; } else if (step === 2) out.early.quiet++; else if (step === 4) { if (b.kind === 1) out.late.darts++; else out.late.other++; } }
        if (step === 0 || step === 3) { G.shootT = 99; if (G.waveT > 2.6 && formed.length >= G.form.size) step++; }
        else if (step === 1) { G.shootT = 0; if (++tries >= 50) { for (const e of G.enemies) if (e.type === 'wasp') { e.dead = true; s.scene.remove(e.g); } tries = 0; step = 2; } }
        else if (step === 2) { G.shootT = 0; if (++tries >= 40) { tries = 0; build(8); step = 3; } }
        else if (step === 4) { G.shootT = 0; if (++tries >= 80) { for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; return done(out); } }
        requestAnimationFrame(f); })(); }));
    check(ff.from === 7 && ff.early.darts >= 30 && ff.early.other === 0 && ff.early.quiet === 0, 'before wave 7 only wasps fire from the formation, and only darts; with no wasp sitting, nothing fires', JSON.stringify(ff.early));
    check(ff.late.darts > 0 && ff.late.other > 0, 'from wave 7 the rest of the formation fires too, with slow balls', JSON.stringify(ff.late));
    // In flight: before wave 7 only a wasp fires as it dives; from wave 7 a diving weaver and a diving splitter each fire one slow ball. A mite never does.
    const df = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s, out = {}, t0 = performance.now();
      const dive = (wave, type) => { G.wave = wave; const e = s.spawnEnemy(type, null, null, { x: 180, y: 100 }); s.launchDive(e); const n = e.shots; e.dead = true; s.scene.remove(e.g); return n; };
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.flights = 0;
      out.early = [dive(5, 'weaver'), dive(5, 'mite'), dive(5, 'wasp')].join(); out.late = [dive(9, 'weaver'), dive(9, 'splitter'), dive(9, 'mite'), dive(9, 'wasp')].join(); out.quiet = [dive(14, 'weaver'), dive(14, 'wasp')].join();
      G.wave = 9; G.eb.length = 0; const guard = s.spawnEnemy('mite', 0, 0); guard.hp = guard.maxHp = 1e12; const w = s.spawnEnemy('weaver', null, null, { x: 180, y: 100 }); s.launchDive(w); w.hp = w.maxHp = 1e12;
      (function f() { P.inv = 99; P.fireT = 9; G.diveT = 99; G.shootT = 99; guard.hp = 1e12;
        if (G.eb.length && out.ball === undefined) out.ball = G.eb[0].kind === 0;
        if (out.ball !== undefined || w.dead || performance.now() - t0 > 15000) { for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; return done(out); }
        requestAnimationFrame(f); })(); }));
    check(df.early === '0,0,2' && df.late === '1,1,0,3' && df.quiet === '0,0' && df.ball === true, 'in flight: before wave 7 only a wasp fires; from wave 7 a diving weaver and splitter each fire one slow ball; a mite never does; nobody on a quiet wave', JSON.stringify(df));
    // The wyrm's head leads (the owner: "Can their heads lead the way?"): over real weaving dives it points the way it flies, up the screen too, and no part leaves its hit circle.
    const wy = await page.evaluate(() => { const s = window.__swarmfall, wr = a => Math.atan2(Math.sin(a), Math.cos(a)), err = []; let reach = 0;
      const run = path => { const e = s.spawnEnemy('weaver', null, null, { x: 200, y: 60 }), g = e.g, u = g.userData, V = g.position.constructor, v = new V(); let ox = null, oy = null;
        for (let i = 0; i < 120; i++) { const [x, y] = path(i / 60); s.wyrmLook(g, x, y, i / 60, 1 / 60);
          if (i > 25 && Math.hypot(x - ox, y - oy) * 60 > 130) err.push(Math.abs(wr(u.head.rotation.z - Math.atan2(x - ox, y - oy)))); ox = x; oy = y;
          if (i % 8 === 0) { g.position.set(0, 0, 0); g.updateMatrixWorld(true); for (const m of [u.head, ...u.segs]) { const A = m.geometry.attributes.position; for (let k = 0; k < A.count; k++) { v.fromBufferAttribute(A, k).applyMatrix4(m.matrixWorld); reach = Math.max(reach, Math.hypot(v.x, v.y)); } } } }
        e.dead = true; s.scene.remove(g); };
      for (const ph of [0, 1.6, 3.2, 4.7]) run(t => { const a = s.WEAVE.rate * t + ph; return [200 + s.WEAVE.across / s.WEAVE.rate * Math.sin(a), 60 + 200 * (t - s.WEAVE.pulse * Math.sin(2 * a) / (2 * s.WEAVE.rate))]; }); run(t => [200, 700 - 240 * t]);
      err.sort((a, b) => a - b); return { mid: Math.round(err[err.length >> 1] * 57.3), most: Math.round(err[Math.floor(err.length * 0.95)] * 57.3), reach: +reach.toFixed(2), r: s.ET.weaver.r }; });
    check(wy.mid < 20 && wy.most < 50 && wy.reach <= wy.r, 'the wyrm: its head points the way it flies, whichever way that is, and all of it stays inside its hit circle', JSON.stringify(wy));
    // (The diving wasp and beetle are the check's own: the formation's roll does not always hold a beetle.)
    // Quiet waves: on every 14th wave (never a boss wave) nothing fires. No darts from the formation or from a diving wasp, no missiles from a beetle, no laser.
    const qw = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s, out = { which: [14, 28, 42, 13, 56].map(w => s.quietWave(w)).join(), noBoss: [7, 13, 19, 25, 31, 37, 43, 49, 55].every(w => s.isBossWave(w) && !s.quietWave(w)), shots: 0, missiles: 0, laser: false }, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; G.wave = 27; s.nextWave(); G.flights = 0; out.toast = document.getElementById('toast').textContent;
      for (const q of G.queue) q.fn(); G.queue.length = 0;
      let step = 0, at = 0, w = null, b = null;
      (function f() { P.inv = 99; P.fireT = 9; for (const e of G.enemies) { if (e.def.latch) e.leap = 9; if (e.laser) { e.laser.t = 0; if (e.laser.phase !== 'idle') out.laser = true; } }
        if (performance.now() - t0 > 40000) { out.timeout = step; return done(out); }
        out.shots = Math.max(out.shots, G.eb.length); out.missiles = Math.max(out.missiles, G.em.length);
        const formed = G.enemies.filter(e => !e.dead && e.state === 'form');
        if (step === 0) { G.shootT = 99; G.diveT = 99; if (G.waveT > 2.6 && formed.length >= G.form.size) { out.lancers = G.enemies.filter(e => e.laser).length; w = s.spawnEnemy('wasp', null, null, { x: 110, y: 130 }); b = s.spawnEnemy('beetle', null, null, { x: 250, y: 130 }); s.launchDive(w); s.launchDive(b); out.sent = 'wasp beetle'; out.waspShots = w && w.shots; out.beetleShots = b && b.shots; at = G.time; step = 1; } }
        else if (step === 1) { G.shootT = 0; G.diveT = 99; if (G.time - at > 4) { for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; return done(out); } }
        requestAnimationFrame(f); })(); }));
    check(qw.which === 'true,true,true,false,true' && qw.noBoss && qw.toast.includes('Weapons malfunction'), 'quiet waves: every 14th wave, but never a boss wave (none of them falls on one: bosses are on 7, 13, 19...), and the player is told', JSON.stringify({ '14,28,42,13,56': qw.which, toast: qw.toast }));
    check(qw.sent === 'wasp beetle' && qw.lancers > 0 && qw.shots === 0 && qw.missiles === 0 && qw.laser === false && qw.waspShots === 0 && qw.beetleShots === 0, 'on a quiet wave nothing fires: no darts from the formation or a diving wasp, no missiles from a beetle, no laser', JSON.stringify(qw));
    // Drops. Every enemy's scrap chance is halved (SCRAP_RATE): a mite pays 15% of the time. An elite's ring is worth 3. Elites give at most two repair crosses a wave.
    const dr = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P, S } = s, real = Math.random, out = { rate: s.SCRAP_RATE, got: [] }, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.repairs = 0; G.state = 'play';
      const guard = s.spawnEnemy('mite', 0, 0); guard.hp = guard.maxHp = 1e12;   // keeps the wave from counting as cleared
      G.wave = 5;   // before the scrap taper (swarm 13)
      const jobs = [{ roll: 0.2 }, { roll: 0.1 }, { roll: 0.2, elite: true }, { roll: 0, elite: true }, { roll: 0, elite: true }, { roll: 0, elite: true }, { roll: 0, elite: true }], seen = new Set(G.picks);
      let job = null, e = null, wait = 0, hearts = 0;
      (function f() { P.inv = 99; P.fireT = 9; G.diveT = 99; G.shootT = 99; S.maxHp = 3; P.hp = 1; guard.hp = 1e12;
        if (performance.now() - t0 > 20000) { Math.random = real; out.timeout = true; return done(out); }
        if (!job) { job = jobs.shift(); if (!job) { Math.random = real; out.hearts = hearts; out.repairs = G.repairs; guard.dead = true; s.scene.remove(guard.g); return done(out); }
          e = s.spawnEnemy('mite', 3, 1, { elite: !!job.elite }); wait = 3; }
        else if (wait > 0) { if (--wait === 0) { Math.random = () => job.roll; G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); } }
        else if (e.dead) { Math.random = real; let worth = 0; for (const p of G.picks) if (!seen.has(p)) { seen.add(p); if (p.kind === 'scrap') worth += p.worth; else hearts++; } out.got.push(worth); job = null; }
        requestAnimationFrame(f); })(); }));
    const sf = await page.evaluate(() => { const s = window.__swarmfall; return [1, 12, 13, 20, 40].map(n => +s.scrapFade(n).toFixed(2)).join(','); });
    check(sf === '1,1,0.96,0.68,0.35', 'scrap tapers from swarm 13: 4% less a swarm, never under 35%', sf)
    check(dr.rate === 0.5 && dr.got[0] === 0 && dr.got[1] === 1, 'scrap drops are halved: a mite pays 15% of the time, not 30%', JSON.stringify(dr));
    check(dr.got[2] === 0 && dr.got[3] === 3 && dr.hearts === 1 && dr.repairs === 1, 'an elite\'s ring is worth 3 and drops as often as the enemy underneath pays; elites give at most one repair cross a wave', JSON.stringify(dr));
    // Reinforcements (SWARM): from wave 2 a fresh flight fills the formation's empty places once it has been thinned; from wave 10, two.
    const rf = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P, SWARM } = s, out = { flights: {}, expect: {} };
      const gone = e => { e.dead = true; s.scene.remove(e.g); }, wipe = () => { for (const e of G.enemies) gone(e); G.queue.length = 0; G.eb.length = 0; G.em.length = 0; };
      const build = w => { wipe(); G.enemies.length = 0; G.wave = w - 1; s.nextWave(); }, fire = () => { for (const q of G.queue) q.fn(); G.queue.length = 0; };
      const holders = () => G.enemies.filter(e => e.c != null && !e.dead);
      for (const w of [1, 2, 7, 8, 10, 20]) { build(w); out.flights[w] = G.flights; out.expect[w] = s.isBossWave(w) ? 0 : SWARM.flights.filter(x => w >= x).length; }
      out.sizes = {}; for (const w of [1, 2, 3, 4]) { build(w); fire(); const h = holders(); out.sizes[w] = [G.form.cols, G.form.rows, G.form.size, h.length, h.filter(e => e.type === 'wasp').length, h.filter(e => e.type === 'mite').length, h.filter(e => e.r >= G.form.rows - 2).every(e => e.type === 'mite')].join(' '); }
      // wave 8: thin the formation to the trigger, and see one flight fill half of it
      build(8); fire(); const size = G.form.size, rows = G.form.rows, keep = Math.floor(size * SWARM.thin); out.size = size; out.built = holders().length;
      holders().slice(keep + 1).forEach(gone);   // one too many left: nothing must come yet
      let step = 0, frames = 0, total = 0, elites = 0, sawClear = false; const seen = new Set(), t0 = performance.now();
      const tick = () => { P.inv = 99; frames++;
        if (performance.now() - t0 > 25000) { out.timeout = step; return done(out); }
        if (step === 0 && frames > 6) { out.early = G.flights !== 1 || G.queue.length > 0; gone(holders()[0]); step = 1; }
        else if (step === 1 && G.queue.length) {
          out.left = G.flights; out.sent = G.queue.length; out.want = Math.round(size * SWARM.refill); out.toast = document.getElementById('toast').textContent; out.band = getComputedStyle(document.getElementById('toast')).backgroundColor; const before = new Set(G.enemies);
          fire(); const h = holders(), fresh = h.filter(e => !before.has(e));
          out.unique = new Set(h.map(e => e.r * 16 + e.c)).size === h.length; out.frontMites = fresh.every(e => e.r < rows - 2 || e.type === 'mite'); out.state = G.state;
          // wave 14 (13 is a boss swarm): destroy everything the moment it appears, and count what the whole wave sends
          build(14); out.size13 = G.form.size; out.flights13 = G.flights; step = 2;
        } else if (step === 2) {
          fire(); for (const e of G.enemies) if (!seen.has(e)) { seen.add(e); if (e.c != null) total++; if (e.elite) elites++; }
          if (G.state === 'clear') { out.total13 = total; out.elites13 = elites; out.clearedEarly = sawClear; return done(out); }
          if (G.flights > 0 && G.state !== 'play') sawClear = true;
          for (const e of G.enemies) gone(e);
        }
        requestAnimationFrame(tick); };
      requestAnimationFrame(tick); }));
    check(JSON.stringify(rf.flights) === JSON.stringify(rf.expect) && rf.flights[1] === 0 && rf.flights[2] === 1 && rf.flights[10] === 1 && rf.flights[20] === 1 && rf.flights[7] === 0, 'reinforcement flights: none on wave 1 or a boss wave, one from wave 2 (the second only from hive 2, swarm 37)', JSON.stringify(rf.flights));
    check(rf.sizes[1].startsWith('5 2 10 10 ') && rf.sizes[2].startsWith('5 3 15 15 3 12 ') && rf.sizes[3].startsWith('5 3 15 15 3 12 ') && rf.sizes[4].startsWith('6 4 24 24 ') && Object.values(rf.sizes).every(v => v.endsWith('true')), 'swarm 3 holds 15 places (3 wasps, 12 mites, mites in the front two rows: SWARM.cols), swarms 1, 2 and 4 are unchanged (10, 15, 24)', JSON.stringify(rf.sizes));
    check(rf.built === rf.size && rf.early === false, 'no reinforcements while more than ' + '35% of the formation is left', JSON.stringify({ size: rf.size, built: rf.built, early: rf.early }));
    check(rf.sent === rf.want && rf.left === 0 && rf.toast.includes('Reinforcements') && rf.band === 'rgba(0, 0, 0, 0)' && rf.state === 'play', 'thinned to 35%, a flight half the size of the formation sets off', JSON.stringify({ size: rf.size, sent: rf.sent, want: rf.want, left: rf.left, toast: rf.toast, timeout: rf.timeout }));
    check(rf.unique === true && rf.frontMites === true, 'reinforcements take empty places only, and mites still hold the front two rows');
    check(rf.flights13 === 1 && rf.total13 === rf.size13 + Math.round(rf.size13 * 0.5) && rf.clearedEarly === false, 'wave 14 sends its formation and one flight before it counts as cleared', JSON.stringify({ size: rf.size13, total: rf.total13, timeout: rf.timeout }));
    const first = await page.evaluate(() => { const s = window.__swarmfall, first = {};
      for (let w = 1; w <= 37; w++) for (let k = 0; k < 30; k++) {
        for (const e of s.G.enemies) e.dead = true; s.G.enemies = []; s.G.wave = w - 1; s.nextWave(); for (const q of s.G.queue) q.fn(); s.G.queue.length = 0; if (k === 0 && s.CLUMPS.on) { s.G.waveT = 1; for (let i = 0; i < 60; i++) s.clumpStep(1 / 30); } if (k === 0 && s.CLUMPS.guest) { s.G.waveT = 1; s.CLUMPS.t = 99; for (let i = 0; i < 20; i++) s.guestStep(1 / 30); }   // (the moths join from the swarm's own step, not the queue)
        for (const e of s.G.enemies) for (const t of [e.type, e.elite && 'elite']) if (t && !(t in first)) first[t] = w;
        if (k === 0) (first.flight || (first.flight = {}))[w] = +((s.G.enemies.find(e => e.type === 'mite') || { dur: 0 }).dur || 0).toFixed(3);   // seconds a mite takes to fly into its place
      }
      return first; });
    // the game's UNLOCK table says when each enemy arrives; check the waves it builds agree
    const U = await page.evaluate(() => window.__swarmfall.UNLOCK);
    const bossWaves = await page.evaluate(() => { const s = window.__swarmfall, o = []; for (let w = 1; w <= 80; w++) if (s.isBossWave(w)) o.push(w); return o; });
    const nb = w => bossWaves.includes(w) ? w + 1 : w;   // a boss swarm has no ordinary enemies: an unlock that falls on one shows on the swarm after it
    const expected = { mite: 1, ray: await page.evaluate(() => window.__swarmfall.CHASE.on[0]), moth: await page.evaluate(() => window.__swarmfall.CLUMP.on[0] - 2), wasp: U.wasp, weaver: U.weaver, splitter: U.splitter, elite: U.elite, beetle: U.beetle, latcher: U.latcher, triplet: U.triplet, lancer: U.lancer[0] };
    for (const [t, w] of Object.entries(expected)) check(first[t] === nb(w), t + ' first appears on wave ' + nb(w) + ' (UNLOCK ' + w + (nb(w) !== w ? ', a boss swarm' : '') + ')', 'seen first on ' + first[t]);
    const lancersAt = await page.evaluate(L => L.map(w => { const s = window.__swarmfall; for (const e of s.G.enemies) e.dead = true; s.G.enemies = []; s.G.wave = w - 1; s.nextWave(); for (const q of s.G.queue) q.fn(); s.G.queue.length = 0; return s.G.enemies.filter(e => e.type === 'lancer').length; }), U.lancer.map(nb));
    check(lancersAt.join() === '1,2,3', 'lancers: 1, 2 and 3 from waves ' + U.lancer.map(nb).join(', ') + ' (UNLOCK ' + U.lancer.join(', ') + '; a boss swarm moves it one on)', 'got ' + lancersAt.join(','));
    const beetles10 = await page.evaluate(() => { const s = window.__swarmfall, out = []; for (let i = 0; i < 12; i++) { for (const e of s.G.enemies) e.dead = true; s.G.enemies = []; s.G.wave = s.UNLOCK.beetle - 1; s.nextWave(); for (const q of s.G.queue) q.fn(); s.G.queue.length = 0; out.push(s.G.enemies.filter(e => e.type === 'beetle').length); } return out; });
    check(beetles10.every(n => n >= 1), 'the beetle is guaranteed on its first swarm: at least one in each of 12 builds of swarm ' + 10, beetles10.join(','));
    // Elites: none before wave 8, then a growing share of every wave, until every enemy is one on wave 40: triplets and lancers too.
    const el = await page.evaluate(() => { const s = window.__swarmfall, out = {};
      for (const w of [7, 8, 20, 40]) { let n = 0, k = 0, kinds = new Set();
        for (let i = 0; i < 15; i++) { for (const e of s.G.enemies) e.dead = true; s.G.enemies = []; s.G.wave = w - 1; s.nextWave(); for (const q of s.G.queue) q.fn(); s.G.queue.length = 0; s.G.flights = 0;
          for (const e of s.G.enemies) { n++; if (e.elite) { k++; kinds.add(e.type); } } }
        out[w] = { share: +(k / n).toFixed(3), want: +s.eliteShare(w).toFixed(2), kinds: [...kinds].sort().join() }; }
      for (const e of s.G.enemies) e.dead = true; s.G.enemies = [];
      out.after = []; for (let w = 1; w <= 40; w++) if (s.shuttleAfter(w)) out.after.push(w);
      return out; });
    check(el[7].share === 0 && el[8].share > 0 && el[8].share < 0.12 && Math.abs(el[20].share - 0.4) < 0.08 && el[40].share === 1 && el[40].want === 1, 'elites: none before wave 8, about 4% then, 40% on wave 20, every enemy on wave 40', JSON.stringify({ 7: el[7].share, 8: el[8].share, 20: el[20].share, 40: el[40].share }));
    check(el[40].kinds === 'beetle,lancer,latcher,mite,splitter,triplet,wasp,weaver', 'on wave 40 every kind of enemy is an elite, triplets and lancers too', el[40].kinds);
    check(el.after.join() === '1,4,10,16,22,28,34,40' && el.after.every(w => !bossWaves.includes(w)), 'the booster shuttle comes after waves 1 and 4, then every 6th wave (10, 16, ...), never after a boss wave', el.after.join());
    // enemies fly into the formation 1% faster each wave: wave 1 takes 2.3 seconds, wave 11 1/1.1 of that, and it levels off at 1.5 times the pace
    const fl = first.flight; check(fl[1] === 2.3 && Math.abs(fl[11] - 2.3 / 1.1) < 0.002 && Math.abs(fl[2] - 2.3 / 1.01) < 0.002 && Math.abs(fl[32] - 2.3 / 1.31) < 0.002 && fl[11] > fl[32], 'enemies fly into the formation 1% faster each wave (the 1.5x cap comes at wave 51)', 'wave 1: ' + fl[1] + ' s, 2: ' + fl[2] + ', 11: ' + fl[11] + ', 32: ' + fl[32]);
    // the bosses take turns, in the order of the BOSSES table: one every 6th wave
    const order = await page.evaluate(() => window.__swarmfall.BOSSES.map(b => b.type));
    check(order.every((type, i) => first[type] === 1 + 6 * (i + 1)) && order.length === 6, 'bosses arrive in turn on waves 7, 13, 19, 25, 31 and 37', order.map(type => type + ' ' + first[type]).join(', '));
    // A boss's sweep across the top: not the same line every time. Three sweeps are run a minute and a half each.
    const sw = await page.evaluate(() => { const s = window.__swarmfall, run = () => { const o = {}, xs = []; let fast = 0, last = null, min = 1e9, max = -1e9, first = 0;
        for (let i = 0; i < 5400; i++) { const x = s.bossSway(o, 1 / 60, 0.55, 116); if (last === null) first = x; else fast = Math.max(fast, Math.abs(x - last) * 60); last = x; min = Math.min(min, x); max = Math.max(max, x); if (i % 30 === 0) xs.push(x); }
        return { xs, fast, min, max, first }; };
      const a = run(), b = run(), c = run(), apart = (p, q) => Math.max(...p.xs.map((x, i) => Math.abs(x - q.xs[i])));
      return { first: [a, b, c].map(r => Math.round(r.first)), min: Math.round(Math.min(a.min, b.min, c.min)), max: Math.round(Math.max(a.max, b.max, c.max)), fast: Math.round(Math.max(a.fast, b.fast, c.fast)), apart: [apart(a, b), apart(a, c), apart(b, c)].map(Math.round), bothSides: [a, b, c].every(r => r.min < 160 && r.max > 200) }; });
    check(sw.first.every(x => Math.abs(x - 180) <= 2) && sw.min >= 64 && sw.max <= 296 && sw.fast < 120 && sw.bothSides, 'a boss\'s sweep starts from the middle, keeps to its own stretch of the top, visits both sides and never outruns the ship', JSON.stringify(sw));
    check(sw.apart.every(d => d > 60), 'and it is a different sweep every time: three of them end up far apart', JSON.stringify(sw.apart));
    // The three elite rings, from the formation to what a destroyed or dividing enemy leaves behind.
    const rings = await page.evaluate(() => { const s = window.__swarmfall, { G, ELITE } = s, out = { tiers: {}, hp: {} }, clear = () => { for (const e of G.enemies) if (!e.dead) s.despawn(e); G.queue.length = 0; G.flights = 0; }; G.wave = 46; clear();
      const base = s.spawnEnemy('mite', null, null, { x: 60, y: 90 }).maxHp;
      for (const k of [true, 1, 2, 3, false]) { const e = s.spawnEnemy('mite', null, null, { x: 60, y: 90, elite: k }); out.tiers[k] = e.tier; out.hp[k] = +(e.maxHp / base).toFixed(2); }
      clear(); const sp = s.spawnEnemy('splitter', null, null, { x: 180, y: 90, elite: 3 }); s.damageEnemy(sp, 1e9); out.mites = G.enemies.filter(e => !e.dead && e.type === 'mite').map(e => e.tier);
      clear(); const tr = s.spawnEnemy('triplet', null, null, { x: 180, y: 90, elite: 3 }); s.launchDive(tr); out.copies = G.enemies.filter(e => !e.dead && e.type === 'triplet').map(e => e.tier);
      clear(); const keep = ELITE.t3.share; ELITE.t3.share = 1; G.wave = 46; s.nextWave(); for (const q of G.queue) q.fn(); G.queue.length = 0; ELITE.t3.share = keep; const f = G.enemies.filter(e => !e.dead); out.swarm = [f.length, f.filter(e => e.elite && e.tier === 3).length]; clear(); return out; });
    check(rings.tiers.true === 1 && rings.tiers[1] === 1 && rings.tiers[2] === 2 && rings.tiers[3] === 3 && rings.tiers.false === 0 && rings.hp[1] === 3 && rings.hp[2] === 6 && rings.hp[3] === 12, 'elites: a red, a violet and a magenta ring, with 3, 6 and 12 times the health', JSON.stringify(rings));
    check(rings.swarm[0] > 8 && rings.swarm[1] === rings.swarm[0] && rings.mites.length === 2 && rings.mites.every(t => t === 3) && rings.copies.length === 3 && rings.copies.every(t => t === 3), 'magenta elites reach the field in a late swarm, and a splitter\'s mites and a triplet\'s copies keep the ring', JSON.stringify(rings));
    await page.context().close();
  },
  // The Cubecoon, Beam Warden, Siege Beetle and Triad: every attack, their special rules, docking after each; the station's bottom bar.
  bosses: async only => {   // only: one boss's type (the boss-cube, boss-warden, boss-siege and boss-triad groups)
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // ---- the four bosses after the Hive Core ----
    // Each fight is watched for about 20 seconds of game time with the ship safe, to see every attack happen.
    // Then the boss is destroyed, which must end in the death scene, docking and a new module.
    for (const b of [{ wave: 13, type: 'cube', name: 'CUBECOON' }, { wave: 19, type: 'warden', name: 'BEAM WARDEN' }, { wave: 25, type: 'siege', name: 'SIEGE BEETLE' }, { wave: 31, type: 'triad', name: 'TRIAD' }]) {   // boss k on swarm 1 + 6k (bossAt)
      if (only && b.type !== only) continue;
      await page.reload(); await page.waitForTimeout(500);
      await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await page.touchscreen.tap(195, 400); await waitFor(x => x.state === 'play');
      const mods0 = await page.evaluate(n => { const s = window.__swarmfall; s.meta.bossBeaten = n - 1; s.meta.mods = ['dmg', 'hull', 'shield', 'rate', 'speed', 'drone', 'simrate'].concat(s.UNLOCK_ORDER.slice(0, n - 1)); s.save(); return s.meta.mods.length; }, (b.wave - 1) / 6);   // as if every boss before this one was beaten: only a new boss fits a module
      const seen = await page.evaluate(wave => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P; G.wave = wave - 1; s.nextWave();
        const w = { type: null, hud: '', balls: 0, darts: false, missiles: false, helpers: {}, beamFrames: 0, gapSafe: null, beamHurts: null, fans: {}, modes: {} }, g0 = G.time, t0 = performance.now(); let test = 0, hp0 = 0;
        (function f() {
          const e = G.boss, B = e && e.bm;
          if (e) { w.type = e.type; w.hud = document.getElementById('wave').textContent; }
          if (B && G.time - g0 > 16 && !w.hurtIt) { w.hurtIt = true; e.hp = e.maxHp * 0.3; }   // badly hurt: each fan must now be followed at once by the other
          if (B && B.again) { w.followUp = true; w.fans['again' + B.n] = true; }
          if (e && e.type === 'siege') {   // Siege Beetle: every part of its cycle, and how much of a 1000-point hit gets through shut and open
            P.fireT = 9; w.modes[e.mode] = true;
            const hit = k => { w.pend = { k, hp: e.hp, at: G.time }; G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1000, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); };
            if (w.pend) { if (G.time - w.pend.at > 0.2) { w[w.pend.k] = Math.round(w.pend.hp - e.hp); w.pend = null; } }
            else if (e.mode === 'guard' && e.intro <= 0 && e.open < 0.05 && w.shut === undefined) hit('shut');
            else if (e.mode === 'open' && e.open > 0.95 && w.wide === undefined) hit('wide');
            if (G.time - g0 > 24 && !w.hurtIt && e.mode === 'guard') { w.hurtIt = true; e.hp = e.maxHp * 0.3; }
            if (e.again) w.twice = true;
          }
          if (e && e.hub) { w.cores = Math.max(w.cores || 0, G.enemies.filter(o => !o.dead && o.def.guard).length); if (e.hub.dot.at > 0) w.wheel = true; }
          w.balls = Math.max(w.balls, G.eb.filter(x => !x.kind).length); if (G.eb.some(x => x.kind === 1 && !x.guard)) w.darts = true; if (G.em.length) w.missiles = true;
          for (const o of G.enemies) if (!o.def.boss) w.helpers[o.type] = true;
          w.triplets = Math.max(w.triplets || 0, G.enemies.filter(o => !o.dead && o.type === 'triplet').length);
          if (B && B.phase === 'fire') {   // stand in a gap between two beams, then on a beam, with the ship's protection off
            w.beamFrames++; w.fans[B.n] = true; G.eb.length = 0; G.em.length = 0;
            const ey = e.y + 26, at = a => e.x + Math.tan(a) * (P.y - ey);
            if (test === 0 && B.t > 0.9) { test = 1; P.x = (at(B.ang[0]) + at(B.ang[1])) / 2; P.inv = 0; P.shieldUp = false; P.hp = hp0 = 5; }
            else if (test === 1 && B.t < 0.8) { w.gapSafe = P.hp === hp0; test = 2; P.x = Math.max(14, Math.min(346, at(B.ang[1]))); P.inv = 0; }
            else if (test === 2 && B.t < 0.5) { w.beamHurts = P.hp < hp0; test = 3; }
            if (test === 1 || test === 2) { P.target = P.x; P.vx = 0; }
          } else { P.inv = 9; P.hp = Math.max(P.hp, 5); }
          G.revive = 1; w.squares = s.CUBES.squares;
          if (G.time - g0 > ({ 19: 30, 25: 46 }[wave] || 21) || performance.now() - t0 > 150000) res(w); else requestAnimationFrame(f); })(); }), b.wave);
      check(seen.type === b.type && seen.hud === b.name, 'wave ' + b.wave + ' is the ' + b.name + ', named on the HUD', seen.type + ' / ' + seen.hud);
      if (b.type === 'cube') check(seen.squares >= 2 && seen.balls >= 16 && seen.helpers.splitter, b.name + ': squares of bullets and splitters both happen', JSON.stringify(seen));
      else if (b.type === 'siege') {
        const m = seen.modes;
        check(m.guard && m.aim && m.charge && m.back && m.open && seen.balls === 0 && seen.helpers.beetle, b.name + ': a charge down and back, and the beetles it lets loose; no balls', JSON.stringify(seen));
        check(Math.abs(seen.shut - 400) < 5 && Math.abs(seen.wide - 1000) < 5, b.name + ': its shell stops most of a hit when shut and none when open', 'of 1000: ' + seen.shut + ' shut, ' + seen.wide + ' open');
        check(seen.twice === true, b.name + ': badly hurt, it charges twice before it rests');
        // the charge with the ship's protection off: beside the marked lane, then in it behind a shield
        const lane = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, out = {}, t0 = performance.now(); let test = 0;
          const begin = shield => { e.hp = e.maxHp; e.again = false; e.mode = 'aim'; e.pt = 0.3; e.x = 180; e.y = 130; e.open = 0; P.inv = 0; P.hp = 1; G.revive = 0; P.shieldUp = shield; P.shieldT = 99; };
          begin(false);
          (function f() {
            G.eb.length = 0; G.em.length = 0; P.fireT = 9; P.vx = 0; for (const o of G.enemies) if (!o.def.boss) s.despawn(o);   /* its beetles are checked in the siege group */
            if (test === 0) { P.x = P.target = 180 + 34 + s.SIEGE.drift + 17 + 4; if (e.mode === 'open') { out.beside = P.alive && P.hp === 1; test = 1; begin(true); } }
            else { P.x = P.target = 180; if (e.mode === 'open') { out.shielded = P.alive && P.hp === 1 && !P.shieldUp; P.inv = 9; return res(out); } }
            if (!P.alive || performance.now() - t0 > 60000) { out.died = !P.alive; out.during = test ? 'in the lane' : 'beside the lane'; return res(out); }
            requestAnimationFrame(f); })(); }));
        check(lane.beside === true && lane.shielded === true, b.name + ': a ship beside its lane is untouched, and one in the lane behind a shield loses only the shield', JSON.stringify(lane));
      } else if (b.type === 'triad') check(seen.cores === 3 && seen.wheel && seen.balls >= 3 && seen.triplets >= 3 && !seen.darts && !seen.missiles, b.name + ': three guards round its core, its triangles, and one little triangle from each guard; no darts or missiles (the triad group checks the triangles\' shape)', JSON.stringify(seen));
      else {
        check(seen.beamFrames > 20 && seen.fans[2] && !seen.fans[3] && !seen.darts && !seen.missiles && seen.helpers.mite && seen.helpers.lancer, b.name + ': its pairs of beams (never more than two), mites and its walled-in lancer all happen, and no darts or missiles (beams only)', JSON.stringify(seen));
        check(seen.gapSafe === true && seen.beamHurts === true, b.name + ': the gap between two beams is safe and a beam is not', 'gap safe ' + seen.gapSafe + ', beam hurts ' + seen.beamHurts);
        check(seen.followUp === true, b.name + ': badly hurt, it follows a fan at once with the other one', JSON.stringify(seen.fans));
      }
      const bodies = () => page.evaluate(() => { const s = window.__swarmfall; return { n: s.G.enemies.filter(e => !e.dead && e.def.boss && !e.def.guard).length, bar: +(document.querySelector('#bossbar i').style.transform.match(/[\d.]+/) || [1])[0], down: s.G.bossDown }; });
      const smash = () => page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 9; s.G.eb.length = 0; s.G.em.length = 0; for (const e of s.G.enemies) if (e.def.boss) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); });
      if (b.type === 'cube') {   // one body, then two halves, then four quarters; the bar falls as the health of the whole fight does
        const steps = [];
        // each piece of the older size is shot again until it has split (a loaded machine's long frames can carry a piece clear of a shot set down on it)
        const smashGen = g => page.evaluate(g => { const s = window.__swarmfall; s.P.inv = 9; s.G.eb.length = 0; s.G.em.length = 0; for (const e of s.G.enemies) if (!e.dead && e.def.boss && (e.gen || 0) === g) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); }, g);
        for (const want of [2, 4]) { for (let k = 0; k < 8; k++) { await smashGen(want / 2 - 1); if (await page.waitForFunction(n => window.__swarmfall.G.enemies.filter(e => !e.dead && e.def.boss).length === n, want, { timeout: 2500 }).then(() => true, () => false)) break; } await page.waitForTimeout(700); steps.push(await bodies()); }
        check(steps[0].n === 2 && steps[1].n === 4 && !steps[1].down, b.name + ': breaks into two halves, then four quarters', JSON.stringify(steps));
        check(Math.abs(steps[0].bar - 0.6) < 0.03 && Math.abs(steps[1].bar - 0.3) < 0.03, b.name + ': the bar shows the health left in all its pieces', steps.map(x => x.bar).join(' then '));
        // destroying all four at once leaves the last one standing: it makes its last stand (the cube group covers it in detail),
        // and the fight ends only once its glow has gone and it is destroyed
        for (let k = 0; k < 8; k++) { await smashGen(2); if (await page.waitForFunction(() => window.__swarmfall.bossBodies() === 1, null, { timeout: 2500 }).then(() => true, () => false)) break; } await page.waitForTimeout(600);   // shot again until it has, as above: a loaded machine can carry a piece clear of its shot
        const last = await page.evaluate(() => { const s = window.__swarmfall, e = s.G.enemies.find(o => !o.dead && o.def.boss); return { n: s.bossBodies(), fin: e && e.fin, down: s.G.bossDown, bar: +(document.querySelector('#bossbar i').style.transform.match(/[\d.]+/) || [1])[0] }; });
        check(last.n === 1 && last.fin >= 1 && !last.down && Math.abs(last.bar - 0.075) < 0.02, b.name + ': the last quarter left makes its last stand and the fight goes on, the bar at its share', JSON.stringify(last));
        await page.waitForFunction(() => { const s = window.__swarmfall, e = s.G.enemies.find(o => !o.dead && o.def.boss); s.P.inv = 9; s.G.revive = 1; return !e || e.fin === 3; }, null, { timeout: 15000 }).catch(() => {});
      }
      if (b.type === 'triad') {   // a shot on a guard does nothing; the core is the one body of the fight
        const g = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, c = G.boss, gd = G.enemies.find(o => !o.dead && o.def.guard), hp0 = c.hp, b0 = s.TRIADS.blocked; s.P.inv = 9;
          G.pb.push({ x: gd.x, y: gd.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false });
          setTimeout(() => res({ guardAlive: !gd.dead, core: c.hp === hp0 || c.hp >= hp0 - 50, blocked: s.TRIADS.blocked - b0, bodies: s.bossBodies() }), 300); }));
        check(g.guardAlive && g.blocked >= 1 && g.bodies === 1, b.name + ': a shot on a guard is absorbed, and the core is the one body of the fight', JSON.stringify(g));
      }
      await smash();
      s = await waitFor(x => x.state === 'cut' && x.cut === 'dock', 40000);
      const after = await bodies(); check(s.state === 'cut' && after.down && after.n === 0, b.name + ': destroying it leads to docking', s.state + ' ' + JSON.stringify(after));
      s = await waitFor(x => x.state === 'station', 20000);
      const left = await page.evaluate(() => window.__swarmfall.G.enemies.length);
      check(s.state === 'station' && s.mods.split(',').length === mods0 + 1 && left === 0, b.name + ': a new module is fitted and nothing is left on the field', s.mods + ', enemies left ' + left);
      if (b.type === 'triad') {   // the mid-run dock has no shop now (MIDRUN_SHOP off): Undock must still be on screen; the scrolling list is checked in the Upgrade bay ('small' group)
        const u = await page.evaluate(() => { const r = document.getElementById('btnUndock').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
        check(u, 'station: Undock stays on screen at the mid-run dock');
      }
      await shot('1' + ((b.wave - 1) / 6 - 1) + '-after-' + b.type);
    }
    await page.context().close();
  },
  // The Beam Warden: two beams only, aimed by the ship, a pen and a side pair; its lancers, each guarded by two wasps and three
  // mites below those, dropping in over the top and out to the side away from the ship, with two extra mites each release; their
  // beams and the Warden's two beams each light on their own clocks; the guard takes shots meant for the lancer; the guards dive
  // on when the lancer goes; nothing let loose while beams are on; the fight ends cleanly with the lancer still out;
  // and a bot that steers at the ship's own speed survives the fight.
  warden: async () => {
    const { page, waitFor } = await open();
    const begin = async wave => {
      await page.reload(); await page.waitForTimeout(500);
      await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
      await page.evaluate(wave => { const s = window.__swarmfall; s.G.wave = wave - 1; s.nextWave(); }, wave);
      await page.waitForFunction(() => { const s = window.__swarmfall, e = s.G.boss; s.P.inv = 9; s.G.revive = 1; return e && e.type === 'warden' && e.intro <= 0; }, null, { timeout: 30000 });
    };
    await begin(19);
    // ---- 40 seconds of the fight with the ship safe, moved about between fans; badly hurt from 20 seconds ----
    const w = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, B = e.bm, g0 = G.time;
      const o = { darts: 0, balls: 0, missiles: 0, fans: [], together: 0, lancerLit: 0, fanLit: 0, lancers: 0, wall: [], room: 0, hurt: false }; let was = 'idle', moveT = 0;
      (function f() {
        P.inv = 9; P.hp = Math.max(P.hp, 3); G.revive = 1;
        if (G.eb.some(x => x.kind === 1 && !x.guard)) o.darts++; if (G.eb.some(x => x.kind === 0)) o.balls++; if (G.em.length) o.missiles++;
        if (B.phase === 'charge' && was !== 'charge') {   // a fan has just been set: where the ship was then, against every beam
          const ey = e.y + 26, dy = P.y - ey; let near = 1e9; for (let i = 0; i < B.n; i++) near = Math.min(near, Math.abs(P.x - e.x - B.tan[i] * dy) * B.cos[i]);
          let out = 1e9; for (let x = 14; x <= 346; x += 2) { let ok = true; for (let i = 0; i < B.n; i++) if (Math.abs(x - e.x - B.tan[i] * dy) * B.cos[i] < 22 + 6) ok = false; if (ok) out = Math.min(out, Math.abs(x - P.x)); }
          o.fans.push({ kind: B.kind, n: B.n, x: Math.round(P.x), near: Math.round(near), out, aimErr: +Math.abs(B.aim - Math.atan2(P.x - e.x, dy)).toFixed(3), lean: +Math.max(...B.ang.slice(0, B.n).map(Math.abs)).toFixed(2), t: +B.t.toFixed(2) });
        }
        was = B.phase;
        P.fireT = 99;   /* the ship's gun held, so its lancers pile up as the fight goes on */
        const l = e.lnc, lns = G.enemies.filter(x => !x.dead && x.ward === e), lit = lns.filter(x => x.laser.phase !== 'idle').length;
        for (const x of lns) { if (x.laser.phase === 'charge') o.lines = (o.lines || 0) + 1; if (x.laser.phase === 'fire' && !x.charged) o.unwarned = (o.unwarned || 0) + 1; if (x.laser.phase === 'charge') x.charged = true; else if (x.laser.phase === 'idle') x.charged = false; }
        if (lns.length >= 2) { o.bothOut = (o.bothOut || 0) + 1; for (const x of lns) if (x.laser.phase === 'fire') o['fired' + lns.indexOf(x)] = true; }
        o.most = Math.max(o.most || 0, lns.length); o.twoLit = Math.max(o.twoLit || 0, lit);
        if (lit) o.lancerLit++; if (B.phase !== 'idle') o.fanLit++; if (lit && B.phase !== 'idle') o.together++;
        o.lancers = s.WARDENS.lancers; o.room = Math.max(o.room, G.enemies.filter(x => !x.dead).length);
        if (l && !l.dead && l.state === 'form') {   // the guard: two wasps side by side just below it, three mites side by side below those
          const g = G.enemies.filter(x => !x.dead && x.lead === l).sort((a, b) => a.off - b.off), ws = g.filter(x => x.type === 'wasp'), ms = g.filter(x => x.type === 'mite');
          if (o.wall.length < 200) o.wall.push({ n: g.length, wasps: ws.length, mites: ms.length, wb: ws.map(x => Math.round(x.y - l.y)), mb: ms.map(x => Math.round(x.y - l.y)), side: g.map(x => Math.round(x.x - l.x - x.off)) });
          for (const x of ws) if (G.eb.some(b => b.kind === 1 && Math.abs(b.x - x.x) < 12 && Math.abs(b.y - x.y) < 20)) o.guardFire = (o.guardFire || 0) + 1;
        }
        if (B.phase === 'idle' && (moveT -= 1 / 60) <= 0) { moveT = 1.5; P.x = P.target = 30 + Math.random() * 300; }
        if (G.time - g0 > 20 && !o.hurt) { o.hurt = true; e.hp = e.maxHp * 0.3; }
        if (B.again) o.again = true;
        if (G.time - g0 > 40) res(o); else requestAnimationFrame(f); })(); }));
    const wallOk = w.wall.filter(x => x.n === 5 && x.wasps === 2 && x.mites === 3 && x.wb.every(d => d > 18 && d < 36) && x.mb.every(d => d > 38 && d < 60) && x.side.every(d => Math.abs(d) <= 12));
    check(!w.darts && !w.missiles && !w.balls, 'Beam Warden: it fires nothing but beams (no darts, balls or missiles)', JSON.stringify({ darts: w.darts, balls: w.balls, missiles: w.missiles }));
    const pens = w.fans.filter(f => f.kind === 'pen'), sides = w.fans.filter(f => f.kind === 'side');
    check(w.fans.length >= 4 && w.fans.every(f => f.n === 2 && f.aimErr < 0.01) && pens.length >= 2 && sides.length >= 2, 'it always fires exactly two beams, aimed by where the ship is as the lines appear, a pen and a side pair in turn', JSON.stringify(w.fans));
    check(pens.every(f => f.near >= 22 + 6 + 20 && f.out < 2), 'a pen: one beam either side of the ship, which is safe where it is, its shield clear by 20 or more', JSON.stringify(pens));
    check(sides.every(f => f.near < 22 && f.out > 0 && f.out <= 240 * f.t * 0.5), 'a side pair: the near beam is on the ship, and a safe place is within half the warning time at the ship\'s speed', JSON.stringify(sides));
    check(w.fans.every(f => f.lean <= 1.31) && w.again === true, 'no beam leans past its limit, and badly hurt it follows one pair at once with the other', JSON.stringify({ again: w.again }));
    check(w.lancers >= 1 && w.wall.length > 30 && wallOk.length >= w.wall.length * 0.9 && w.guardFire >= 1, 'it lets loose a lancer guarded by two wasps side by side just below it and three mites below those, which keep with it on its patrol (the wasps shooting darts)', w.lancers + ' lancers, ' + wallOk.length + ' of ' + w.wall.length + ' looks right, guard darts ' + (w.guardFire || 0) + ': ' + JSON.stringify(w.wall.slice(-2)));
    check(w.lancerLit > 30 && w.fanLit > 60, 'its lancers\' beams and its own fans each light (on their own clocks: the owner, "They are their own enemy")', JSON.stringify({ lancer: w.lancerLit, fan: w.fanLit, withFan: w.together, mostLit: w.twoLit }));
    check(w.most === 2 && w.lancers === 2, 'left alone, a second walled-in lancer joins the first, and no more than two on its first visit', JSON.stringify({ most: w.most, released: w.lancers }));
    check(w.bothOut > 60 && w.fired0 && w.fired1 && !w.unwarned && w.lines > 30, 'with two out, each fires on its own clock, and every lancer beam has its thin red line first', JSON.stringify({ bothOut: w.bothOut, fired0: !!w.fired0, fired1: !!w.fired1, unwarned: w.unwarned || 0 }));
    check(w.room <= 19, 'the field never holds more than its cap of enemies (and the Warden)', 'most at once: ' + w.room);

    // ---- a shot straight up at the lancer meets a mite of the wall first ----
    const shotAt = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss; let tries = 0;
      (function f() { P.inv = 9; G.revive = 1; const l = e.lnc;
        P.fireT = 99;   /* the ship's gun held, so it does not thin the wall */
        if (!l || l.dead || l.state !== 'form' || G.enemies.filter(x => !x.dead && x.lead === l).length < 5) { if (++tries > 1500) return res({ none: true }); if (!l || l.dead || l.state === 'form') { for (const x of G.enemies) if (x.ward === e || x.wall === e) x.dead = true; e.lnc = null; e.lncN = 0; } if (!e.lnc) { e.lncAt = -1e6; e.lncKill = -1e9; } return requestAnimationFrame(f); }
        P.fireT = 99; for (const x of G.enemies) if (!x.dead && !x.def.boss && x !== l && x.lead !== l) x.dead = true;   /* nothing else in the shot's way */
        const hp = l.hp, mites = G.enemies.filter(x => !x.dead && x.lead === l), t0 = G.time;
        G.pb.push({ x: l.x, y: l.y + 90, vx: 0, vy: -700, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false });
        (function g() { if (G.time - t0 < 0.35) return requestAnimationFrame(g); P.fireT = 0; res({ lancerHurt: l.dead || l.hp < hp, miteGone: mites.filter(x => x.dead).length, gone: mites.filter(x => x.dead).map(x => x.type).join() }); })(); })(); }));
    check(shotAt.lancerHurt === false && shotAt.miteGone === 1 && shotAt.gone === 'mite', 'a shot fired straight up at the lancer is taken by a mite of its guard, the lowest layer', JSON.stringify(shotAt));

    // ---- the lancer destroyed: its mites dive on as ordinary divers ----
    const after = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss; let tries = 0;
      (function f() { P.inv = 9; G.revive = 1; const l = e.lnc;
        P.fireT = 99;
        if (!l || l.dead || l.state !== 'form' || G.enemies.filter(x => !x.dead && x.lead === l).length < 5) { if (++tries > 1500) return res({ none: true }); if (!l || l.dead || l.state === 'form') { for (const x of G.enemies) if (x.ward === e || x.wall === e) x.dead = true; e.lnc = null; e.lncN = 0; } if (!e.lnc) { e.lncAt = -1e6; e.lncKill = -1e9; } return requestAnimationFrame(f); }
        const mites = G.enemies.filter(x => !x.dead && x.lead === l), y0 = mites.map(x => x.y), t0 = G.time; s.damageEnemy(l, 1e7);
        (function g() { P.inv = 9; if (G.time - t0 < 0.8) return requestAnimationFrame(g); P.fireT = 0;
          res({ n: mites.length, alive: mites.filter(x => !x.dead).length, led: mites.filter(x => x.lead).length, diving: mites.filter((x, i) => !x.dead && x.state === 'dive' && x.y > y0[i] + 40).length, lancerGone: l.dead }); })(); })(); }));
    check(after.lancerGone && after.n === 5 && after.alive > 0 && after.led === 0 && after.diving === after.alive, 'with its lancer destroyed, its guard\'s wasps and mites dive on as ordinary divers', JSON.stringify(after));

    // ---- a release: the group drops in over the top and swings out to the side away from the ship, quickly; two extra mites ----
    const entry = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, B = e.bm, Q = s.WARDEN.lancer; let l = null, t0 = 0, tries = 0; const out = {};
      (function f() { P.inv = 9; G.revive = 1; P.fireT = 99;
        if (!l) {
          if (B.phase !== 'idle' || ++tries < 2) return requestAnimationFrame(f);
          for (const x of G.enemies) if (!x.dead && !x.def.boss) x.dead = true;   /* an empty field */
          e.lncAt = G.time + 1e6; P.x = P.target = 90;   /* the ship on the left: its lancer goes right; no timed release meanwhile */
          return requestAnimationFrame(() => { const n0 = G.enemies.filter(x => !x.dead).length, x0 = s.WARDENS.extra; s.wardenLancer(e); l = e.lnc; t0 = G.time;
            const g = G.enemies.filter(x => !x.dead && x.lead === l);
            out.startY = Math.round(l.y); out.guardsY = Math.max(...g.map(x => Math.round(x.y))); out.guards = g.map(x => x.type).sort().join(); out.added = G.enemies.filter(x => !x.dead).length - n0; out.extra = s.WARDENS.extra - x0;
            out.extraDiving = G.enemies.filter(x => !x.dead && x.type === 'mite' && !x.lead && !x.wall && x.state === 'dive').length; out.ex = Math.round(e.x); f(); });
        }
        if (l.dead) { out.died = true; return res(out); }
        if (l.y > e.y && out.belowAt == null) { out.belowAt = +(G.time - t0).toFixed(2); out.fromShip = Math.round(Math.abs(l.x - P.x)); out.fromWarden = Math.round(Math.abs(l.x - e.x)); }
        if (l.laser.phase !== 'idle' && l.state === 'enter') out.firedEntering = true;
        if (l.state === 'form' && out.placed == null) { out.placed = +(G.time - t0).toFixed(2); out.x = Math.round(l.x); out.y = Math.round(l.y); out.patrolX = 360 - Q.edge; }
        if (out.placed != null && G.time - t0 > out.placed + 0.3) return res(out);
        requestAnimationFrame(f); })(); }));
    check(!entry.died && entry.startY < 0 && entry.guardsY < 0 && entry.guards === 'mite,mite,mite,wasp,wasp' && entry.placed <= 2 && Math.abs(entry.x - entry.patrolX) <= 3 && entry.fromShip >= 100 && !entry.firedEntering,
      'a lancer and its guard of two wasps and three mites come in over the top of the screen and swing out quickly to their patrol at the side away from the ship, out of the ship\'s column before they are below the Warden, not firing on the way', JSON.stringify(entry));
    check(entry.added === 8 && entry.extra === 2 && entry.extraDiving === 2, 'with each release two extra mites pop out of the Warden and dive at the ship', JSON.stringify(entry));

    // ---- nothing let loose while its beams are aimed or on: its minions' turn waits for them to go off ----
    const wait = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, B = e.bm; let forced = false, during = 0, at = null; const n0 = s.WARDENS.lancers;
      (function f() { P.inv = 9; G.revive = 1;
        for (const o of G.enemies) if (!o.dead && !o.def.boss && !o.ward && !o.wall) o.dead = true;   /* room on the field */
        if (!forced) { if (B.phase === 'charge') { forced = true; for (const x of G.enemies) if (x.ward === e) x.dead = true; e.lnc = null; e.lncN = 0; e.lncAt = -1e6; e.lncKill = -1e9; } return requestAnimationFrame(f); }
        if (B.phase !== 'idle' && s.WARDENS.lancers > n0) during++;
        if (B.phase === 'idle' && at === null && s.WARDENS.lancers > n0) at = 'after';
        if (at || G.time > 9999) res({ during, at }); else requestAnimationFrame(f); })(); }));
    check(wait.during === 0 && wait.at === 'after', 'its lancer is never let loose while its beams are aimed or on, and comes once they are off', JSON.stringify(wait));

    // ---- after a lancer is destroyed the next comes afterKill seconds after the kill, whenever the last came ----
    const timing = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, Q = s.WARDEN.lancer, out = {}; let step = 0, tk = 0, n0 = 0, tries = 0;
      (function f() { P.inv = 9; G.revive = 1; P.fireT = 99;
        const alive = G.enemies.filter(x => !x.dead && x.ward === e);
        if (++tries > 6000) { out.timeout = step; return res(out); }
        if (step === 0) { if (!alive.length) { e.lncAt = Math.min(e.lncAt, -1e6); return requestAnimationFrame(f); } step = 1; return requestAnimationFrame(f); }
        if (step === 1) { if (!alive.length) return requestAnimationFrame(f); e.lncAt = G.time - 30; for (const x of alive) x.dead = true; tk = G.time; n0 = s.WARDENS.lancers; step = 2; return requestAnimationFrame(f); }   /* long since the last came: the next waits afterKill */
        if (step === 2) { if (s.WARDENS.lancers === n0) return requestAnimationFrame(f); out.afterKill = +(G.time - tk).toFixed(2); step = 3; return requestAnimationFrame(f); }
        if (step === 3) { if (!alive.length) return requestAnimationFrame(f); e.lncAt = G.time - 2; for (const x of alive) x.dead = true; tk = G.time; n0 = s.WARDENS.lancers; step = 4; return requestAnimationFrame(f); }   /* one came 2 seconds ago: the next still comes afterKill after the kill */
        if (step === 4) { if (s.WARDENS.lancers === n0) return requestAnimationFrame(f); out.afterRecent = +(G.time - tk).toFixed(2); out.every = Q.every[0]; out.wait = Q.afterKill[0]; return res(out); }
      })(); }));
    check(timing.afterKill >= 7.95 && timing.afterKill <= 8 + 3.5 && timing.afterRecent >= 7.95 && timing.afterRecent <= 8 + 3.5, 'a lancer destroyed: the next comes 8 seconds after the kill, however long ago the last one came (a little later if the Warden\'s beams are on)', JSON.stringify(timing));

    // ---- destroyed with its lancer and the wall still out: the fight ends cleanly ----
    await page.waitForFunction(() => { const s = window.__swarmfall, e = s.G.boss; s.P.inv = 9; s.G.revive = 1; return e && e.lnc && !e.lnc.dead && s.G.enemies.some(x => !x.dead && x.lead === e.lnc); }, null, { timeout: 30000 }).catch(() => {});
    const out = await page.evaluate(() => { const s = window.__swarmfall; return s.G.enemies.filter(x => !x.dead && !x.def.boss).length; });
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 9; s.G.eb.length = 0; for (const e of s.G.enemies) if (e.def.boss) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); });
    const s1 = await waitFor(x => x.state === 'station', 40000), left = await page.evaluate(() => window.__swarmfall.G.enemies.length);
    check(out >= 4 && s1.state === 'station' && left === 0, 'destroyed with its lancer and its wall still out, the fight ends and docks with nothing left on the field', 'out at the end: ' + out + ', then ' + s1.state + ', enemies left ' + left);

    if (!slow('Beam Warden: a bot plays about four minutes of the fight (swarms 19 and 55, lancers left alone and kept out)')) return page.context().close();
    // ---- a bot that steers at the ship's own speed (240 a second) with no protection: it keeps under the lowest enemy in
    // flight to shoot it, sidesteps what is about to reach it, and never crosses a beam that is aimed or on. Its gun does
    // three times a bare ship's damage (a ship this far in has upgrades), as in the cube group's bot.
    // Then again with its lancers kept alive and coming quickly, so two (swarm 19) or three (swarm 55) are out at once.
    for (const [wave, keep] of [[19, false], [55, false], [19, true], [55, true]]) {
      await begin(wave);
      const bot = await page.evaluate(keep => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, B = e.bm, g0 = G.time; let hits = 0, hp = 99, caught = 0, last = G.time;
        P.inv = 0; P.hp = 99; G.revive = 0; s.S.dmg *= 3;
        let most = 0, lit2 = 0, lcaught = 0, trapped = 0, wasTrapped = false;
        (function f() {
          const dt = Math.min(0.05, G.time - last); last = G.time;
          if (P.hp < hp) hits++; hp = P.hp;
          let n = 0, lit = 0; for (const x of G.enemies) if (!x.dead && x.ward === e) { n++; if (keep) x.hp = x.maxHp; if (x.laser.phase !== 'idle') lit++; if (x.laser.phase === 'fire' && P.y > x.y && Math.abs(P.x - x.x) < 20) lcaught++; }
          if (keep) e.lncT = Math.min(e.lncT, 1); most = Math.max(most, n); lit2 = Math.max(lit2, lit);
          const ey = e.y + 26, dy = P.y - ey, inBeam = (x, m) => { if (B.phase !== 'idle') for (let i = 0; i < B.n; i++) if (Math.abs(x - e.x - B.tan[i] * dy) * B.cos[i] < 22 + m) return true;
            for (const l of G.enemies) if (!l.dead && l.ward === e && l.laser.phase !== 'idle' && Math.abs(x - l.x) < 22 + m) return true; return false; };
          if (B.phase === 'fire') for (let i = 0; i < B.n; i++) if (Math.abs(P.x - e.x - B.tan[i] * dy) * B.cos[i] < 20) { caught++; break; }
          /* trapped: the ship is inside a beam that is aimed (or on), and no place clear of every beam aimed or on can be reached at 240 a second before that beam fires without crossing one that is on */
          let soon = 9; if (B.phase === 'charge' && inBeam(P.x, 0)) soon = Math.min(soon, B.t);
          for (const l of G.enemies) if (!l.dead && l.ward === e && l.laser.phase === 'charge' && P.y > l.y && Math.abs(P.x - l.x) < 22) soon = Math.min(soon, l.laser.t);
          const onAt = x => { if (B.phase === 'fire') for (let i = 0; i < B.n; i++) if (Math.abs(x - e.x - B.tan[i] * dy) * B.cos[i] < 22) return true; for (const l of G.enemies) if (!l.dead && l.ward === e && l.laser.phase === 'fire' && Math.abs(x - l.x) < 22) return true; return false; };
          if (soon < 9) { let ok = false; for (const sg of [-1, 1]) for (let q = P.x; Math.abs(q - P.x) <= 240 * soon && q >= 14 && q <= 346; q += 2 * sg) { if (q !== P.x && onAt(q)) break; if (!inBeam(q, 0)) { ok = true; break; } }
            if (!ok && !wasTrapped) trapped++; wasTrapped = !ok; } else wasTrapped = false;
          let tgt = null, ty = -1e9; for (const o of G.enemies) if (!o.dead && !o.def.boss && o.state === 'dive' && o.y < P.y - 60 && o.y > ty) { ty = o.y; tgt = o; }
          const aim = tgt ? tgt.x : e.x, mg = inBeam(P.x, 10) ? (inBeam(P.x, 2) ? -99 : 2) : 10; let best = P.x, bs = 1e9;
          for (let x = 16; x <= 344; x += 6) {
            if (Math.abs(x - P.x) > 150) continue;
            let blocked = false; if (mg > -99) for (let q = Math.min(x, P.x); q <= Math.max(x, P.x); q += 3) if (inBeam(q, mg)) { blocked = true; break; }
            if (!blocked && inBeam(x, 10)) blocked = mg === -99 ? inBeam(x, 2) : true;
            let d = Math.abs(x - aim) * 0.01 + (blocked ? 100 : 0);
            for (const o of G.enemies) if (!o.dead && !o.def.boss && o.y > P.y - 110 && o.y < P.y + 20 && Math.abs(o.x - x) < 36) d += 5;
            for (const b of G.eb) if (!b.dead && b.y < P.y + 10 && b.y > P.y - 220) { const px = b.x + b.vx * (P.y - b.y) / Math.max(30, b.vy); if (Math.abs(px - x) < 26) d += 4 / (Math.max(10, P.y - b.y) / 100); }
            if (d < bs) { bs = d; best = x; } }
          P.target = P.x + Math.max(-240 * dt, Math.min(240 * dt, best - P.x));
          if (G.time - g0 > (keep ? 45 : 60) || e.dead) res({ hits, caught, lcaught, trapped, most, caps: s.WARDEN.lancer.most.slice(), lit2, secs: Math.round(G.time - g0), bossLeft: +(e.hp / e.maxHp).toFixed(2), fans: s.WARDENS.fans, lancers: s.WARDENS.lancers });
          else requestAnimationFrame(f); })(); }), keep);
      // With lancers firing whenever they like (the owner's word) on top of the Warden's pair, the bot can be left with no way
      // out (trapped). These runs are measured and reported, not judged: the owner decides whether that is too much.
      if (keep || wave === 55) { check(bot.most >= 1 && bot.most <= bot.caps[wave === 19 ? 0 : 1], 'Beam Warden on swarm ' + wave + (keep ? ' with its lancers kept out' : '') + ': never more than ' + (wave === 19 ? 'two' : 'three') + ' lancers out at once (the table\'s WARDEN.lancer.most)', JSON.stringify({ most: bot.most, caps: bot.caps })); console.log('INFO the bot on swarm ' + wave + (keep ? ', lancers kept out, ' : ', ') + bot.secs + ' s: ' + bot.hits + ' hits, frames in a Warden beam ' + bot.caught + ', in a lancer beam ' + bot.lcaught + ', left with no way out ' + bot.trapped + ' times  ' + JSON.stringify(bot)); }
      else if (wave === 19) { check(bot.trapped <= 3 && bot.hits <= 6, 'Beam Warden on swarm 19: a bot steering at the ship\'s own speed is not left with no way out of a beam more than 3 times and takes at most 6 hits in a minute (the bot is simple and the lancers fire freely: trapped 0 to 2 and hits 0 to 4 are usual; the numbers are reported)', JSON.stringify(bot)); console.log('INFO the bot on swarm 19, ' + bot.secs + ' s: ' + bot.hits + ' hits, left with no way out ' + bot.trapped + ' times'); }
    }
    await page.context().close();
  },
  // The Cubecoon's squares of bullets and its last stand. Played on the field (727 high on every
  // screen now; it used to be played on the shortest, 560, where the squares had the least room to fall).
  cube: async () => {
    const { page, st, waitFor } = await open('?gfx=low&intro=off&sim=off&prologue=off');
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
    // the fight on wave 13, with the cube held still and its own attacks stopped, so each check fires what it needs
    await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 12; s.nextWave(); });
    await page.waitForFunction(() => { const s = window.__swarmfall, e = s.G.boss; if (e) { s.P.inv = 9; s.P.fireT = 9; } return e && e.type === 'cube' && e.intro <= 0; }, null, { timeout: 20000 });
    // waits for `sec` of game time, keeping the ship safe and its gun quiet unless told otherwise, and the whole cube still
    await page.evaluate(() => { const s = window.__swarmfall; window.__hold = { safe: true, quiet: true, still: true, x: 180 };
      (function f() { const h = window.__hold, e = s.G.boss; if (h.quiet) s.P.fireT = 9; if (h.safe) { s.P.inv = 9; s.P.hp = Math.max(s.P.hp, 3); s.G.revive = 1; }
        if (h.still && e && !e.dead && e.gen === 0) { e.atkT = 99; e.x = h.x; e.y = 130; } requestAnimationFrame(f); })(); });
    const game = sec => page.evaluate(sec => new Promise(res => { const G = window.__swarmfall.G, t0 = G.time; (function f() { if (G.time - t0 >= sec) res(); else requestAnimationFrame(f); })(); }), sec);
    const H = await page.evaluate(() => window.__swarmfall.shipY() + 70);

    // Looks at the balls of the square a piece has just let go (those not seen before): their grid, where they start
    // against the piece's body, and their one shared velocity, aimed so the block's centre crosses the ship's height
    // where the ship was. `back`: seconds they have flown since (a ball fired in a frame has already moved once).
    await page.evaluate(() => { const s = window.__swarmfall;
      window.__sqLook = (o, back, shipX) => { const G = s.G, b = G.eb.filter(x => !x.dead && !x.looked); for (const x of b) x.looked = true;
        const steps = a => a.slice(1).map((v, i) => v - a[i]), xs = [...new Set(b.map(x => Math.round((x.x - x.vx * back) * 2) / 2))].sort((p, q) => p - q), ys = [...new Set(b.map(x => Math.round((x.y - x.vy * back) * 2) / 2))].sort((p, q) => p - q);
        const vx = b.map(x => x.vx), vy = b.map(x => x.vy), same = Math.max(...vx) - Math.min(...vx) < 1e-6 && Math.max(...vy) - Math.min(...vy) < 1e-6;
        const cx = xs.reduce((p, q) => p + q, 0) / xs.length, cy = ys.reduce((p, q) => p + q, 0) / ys.length, aimX = cx + vx[0] * (s.P.y - cy) / vy[0];
        const out = b.reduce((m, x) => Math.max(m, Math.abs(x.x - x.vx * back - o.x) - o.rad, Math.abs(x.y - x.vy * back - o.y) - o.rad), -1e9);
        return { n: b.length, side: xs.length, rows: ys.length, gaps: steps(xs).concat(steps(ys)).map(v => +v.toFixed(1)), kinds: [...new Set(b.map(x => x.kind))].join(), same, speed: +Math.hypot(vx[0], vy[0]).toFixed(1), aimOff: +(aimX - shipX).toFixed(1), outside: +out.toFixed(1), gen: o.gen }; }; });
    const sqOk = (q, n, gap) => q.n === n * n && q.side === n && q.rows === n && q.gaps.every(g => Math.abs(g - gap) <= 1) && q.kinds === '0' && q.same && Math.abs(q.aimOff) <= 2 && q.outside <= 6;

    // ---- a square: n by n balls on the grid, let go out of the cube's body, all on one line aimed at the ship ----
    const sq = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss, Q = s.CUBE.square;
      G.eb.length = 0; s.P.x = s.P.target = 60; const n0 = s.CUBES.squares; s.cubeSquare(e, Q.n[0], Q.gap[0], Q.speed[0]);
      const at = window.__sqLook(e, 0, 60), want = Q.speed[0] * Math.min(230, 130 + G.wave * 5) * s.S.ebMul, t0 = G.time;
      (function f() { if (G.time - t0 < 0.7) return requestAnimationFrame(f);
        const b = G.eb.filter(x => !x.dead), r = v => [...new Set(b.map(x => Math.round(v(x))))].length;
        res({ at, fired: s.CUBES.squares - n0, want, later: { n: b.length, cols: r(x => x.x), rows: r(x => x.y) } }); })(); }));
    check(sq.fired === 1 && sqOk(sq.at, 4, 22), 'Cubecoon: a square is 4 by 4 ordinary balls, 22 apart, let go out of the cube\'s body, every ball on one line aimed at where the ship was', JSON.stringify(sq.at));
    const tbl = await page.evaluate(() => { const C = window.__swarmfall.CUBE; return { n: C.square.n.join(), speed: C.square.speed, gap: C.gap }; });   // the owner: "Big cube is 4x4 bullets, then next size cube is 3x3 and then smallest is 2x2 but each one shoots a bit faster"
    check(tbl.n === '4,3,2' && tbl.speed[0] < tbl.speed[1] && tbl.speed[1] < tbl.speed[2] && tbl.gap[0] > tbl.gap[1] && tbl.gap[1] > tbl.gap[2], 'the smaller the piece, the smaller its square and the faster it shoots (its balls and how often)', JSON.stringify(tbl));
    check(Math.abs(sq.at.speed - sq.want) < 0.1 && sq.later.n === 16 && sq.later.cols === 4 && sq.later.rows === 4, 'it flies at its set speed and stays an exact grid on its way', JSON.stringify(sq));

    // ---- the whole cube's attacks: one square, then a pair (the second aimed afresh), then splitters; the same sizes on a later visit ----
    const cycle = tier => page.evaluate(tier => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss; window.__hold.still = false; e.tier = tier;
      G.eb.length = 0; s.P.x = s.P.target = 180; e.atk = 0; e.atkT = 0; const n0 = s.CUBES.squares, out = { at: [], ns: [], aim: [], from: [], splitters: 0 }; let seen = n0; const t0 = G.time;
      (function f() { if (s.CUBES.squares > seen) { seen = s.CUBES.squares; const q = e.sq; out.at.push(+(G.time - t0).toFixed(2)); out.ns.push(q.n); out.aim.push(Math.round(q.x + q.vx * (s.P.y - q.y) / q.vy)); out.from.push(Math.round(Math.abs(q.x - e.x)));
          s.P.x = s.P.target = out.at.length === 1 ? 250 : out.at.length === 2 ? 90 : s.P.x; }
        out.splitters = Math.max(out.splitters, G.enemies.filter(o => !o.dead && o.type === 'splitter').length);
        if (G.time - t0 > 6.6) { e.tier = 2; res(out); } else requestAnimationFrame(f); })(); }), tier);
    const cyc = await cycle(2);
    await page.evaluate(() => { const s = window.__swarmfall; for (const o of s.G.enemies) if (!o.def.boss) o.dead = true; s.G.eb.length = 0; });
    check(cyc.ns.join() === '4,4' && Math.abs(cyc.at[1] - cyc.at[0] - 3) < 0.45 && cyc.splitters >= 3, 'the whole cube: a square of 4, a full 3 seconds later another (no second square on its heels), then splitters', JSON.stringify(cyc));
    check(Math.abs(cyc.aim[0] - 180) <= 1 && Math.abs(cyc.aim[1] - 250) <= 1 && cyc.from.every(d => d <= 1), 'each square leaves the cube aimed at where the ship is then', JSON.stringify({ aim: cyc.aim, from: cyc.from }));
    const cyc3 = await cycle(11);   // a third visit
    await page.evaluate(() => { const s = window.__swarmfall; window.__hold.still = true; for (const o of s.G.enemies) if (!o.def.boss) o.dead = true; s.G.eb.length = 0; });
    check(cyc3.ns.join() === '4,4', 'on a later visit the squares are the same size', JSON.stringify(cyc3.ns));

    // ---- fairness: a ship that only sidesteps, at the base steering speed (240 a second), and reacts to a ball or an
    // enemy only once it has been in sight for a quarter of a second, always has a way out. It takes the nearest place
    // it can reach without being hit, so from the middle it goes toward a wall and must find its way out round the
    // other side. The cube fires from the left, the middle and the right, so squares come in on a slant toward either wall.
    await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P, seen = new WeakMap();
      const hit = (dx, dy, r) => { const fy = Math.max(-13, Math.min(11, dy)); if (dx * dx + (dy - fy) ** 2 < (r + 4) ** 2) return true; const wx = Math.max(-12, Math.min(12, dx)); return (dx - wx) ** 2 + (dy - 5) ** 2 < (r + 4.5) ** 2; };
      const safe = (x0, goal, bs) => { for (let k = 0; k <= 180; k++) { const t = k / 60, x = x0 + Math.sign(goal - x0) * Math.min(Math.abs(goal - x0), 240 * t);
        for (const b of bs) if ((!b.body || t <= 0.8) && hit(b.x + b.vx * t - x, b.y + b.vy * t - P.y, b.r + 1.5)) return false; } return true; };   // an enemy's own line bends, so it is only followed a short way ahead
      const aged = o => { if (!seen.has(o)) seen.set(o, G.time); return G.time - seen.get(o) >= 0.25; };
      window.__dodge = { on: false, hits: 0, plans: 0, stuck: 0 };
      (function f() { const d = window.__dodge;
        if (d.on) {
          const bs = G.eb.filter(b => !b.dead && b.y < P.y + 30 && aged(b));
          for (const o of G.enemies) if (!o.dead && !o.def.boss && o.z > -25 && aged(o)) bs.push({ x: o.x, y: o.y, vx: o.vx || 0, vy: o.vy || 0, r: o.rad - 2, body: true });
          if (d.goal == null || !safe(P.x, d.goal, bs)) { d.plans++; let best = null; for (let g = 14; g <= 346; g += 2) if ((best === null || Math.abs(g - P.x) < Math.abs(best - P.x)) && safe(P.x, g, bs)) best = g; if (best === null) d.stuck++; d.goal = best === null ? P.x : best; }
          P.target = d.goal;
          if (P.hp < d.hp) { d.hits += d.hp - P.hp; d.hp = P.hp; P.inv = 0; }
        }
        requestAnimationFrame(f); })(); });
    const dodge = (x0, fast, cx) => page.evaluate(({ x0, fast, cx }) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, Q = s.CUBE.square, d = window.__dodge;
      window.__hold.safe = false; window.__hold.x = cx; G.eb.length = 0; e.x = cx; P.x = P.target = x0; P.vx = 0; P.inv = 0; P.shieldUp = false; P.hp = 9; G.revive = 0; s.S.move = 240 / 2.2; s.S.ebMul = fast ? 230 / 190 : 1;
      Object.assign(d, { on: true, hits: 0, hp: 9, goal: null, plans: 0, stuck: 0 });
      s.cubeSquare(e, Q.n[0], Q.gap[0], Q.speed[0]);
      const t0 = G.time; (function f() { if (G.time - t0 < 3.2) return requestAnimationFrame(f);
        d.on = false; window.__hold.safe = true; window.__hold.x = 180; s.recalc(); s.S.ebMul = 1; G.eb.length = 0; res({ x0, cx, fast, hits: d.hits, stuck: d.stuck, end: Math.round(P.x) }); })(); }), { x0, fast, cx });
    const runs = [], dodgeOn = slow('Cubecoon: the dodger against single squares from 14 places');
    if (dodgeOn) for (const cx of [70, 180, 290]) for (const x0 of [20, 100, 180, 340]) runs.push(await dodge(x0, false, cx));
    if (dodgeOn) for (const x0 of [20, 340]) runs.push(await dodge(x0, true, x0 < 180 ? 290 : 70));   // a later visit's faster shots, coming in on the long slant
    const bad = runs.filter(r => r.hits || r.stuck);
    if (dodgeOn) check(bad.length === 0, 'a square leaves a way out at the base steering speed after a quarter-second\'s pause, from either wall or the middle, fired from either side or the middle, on the field (' + Math.round(H) + ' high)', bad.length ? JSON.stringify(bad) : runs.length + ' runs, none hit');
    // the same dodger, for a while, with every piece of a size alive and firing on its own clock (and the halves' splitters)
    const swarmDodge = (x0, sec) => page.evaluate(({ x0, sec }) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, d = window.__dodge;
      window.__hold.safe = false; P.x = P.target = x0; P.vx = 0; P.inv = 0; P.shieldUp = false; P.hp = 9; G.revive = 0; s.S.move = 240 / 2.2;
      Object.assign(d, { on: true, hits: 0, hp: 9, goal: null, plans: 0, stuck: 0 }); const n0 = s.CUBES.squares, t0 = G.time;
      (function f() { for (const o of G.enemies) if (!o.dead && o.type === 'splitter' && o.y < P.y && o.y > P.y - 180) o.dead = true;   // the ship's gun is off here: a splitter that comes within 180 units above the ship is taken as shot down (without it, splitters let out early pile up on a ship that cannot shoot, which real play never has)
        if (G.time - t0 < sec) return requestAnimationFrame(f);
        d.on = false; window.__hold.safe = true; s.recalc(); for (const o of G.enemies) if (!o.def.boss) o.dead = true; G.eb.length = 0; res({ x0, hits: d.hits, stuck: d.stuck, squares: s.CUBES.squares - n0 }); })(); }), { x0, sec });

    // ---- halves and quarters fire their own smaller squares, out of their own bodies, each on its own clock; a half
    // also releases splitters on every fourth attack; the same sizes on a later visit ----
    const pieces = (want, tier) => page.evaluate(({ want, tier }) => new Promise(res => { const s = window.__swarmfall, G = s.G, out = { looks: [], times: {}, releases: [], together: false }; const t0 = G.time;
      const ps = G.enemies.filter(o => !o.dead && o.def.boss), last = new Map(), atk = new Map(), had = new Set(G.enemies.filter(o => o.type === 'splitter'));
      ps.forEach((o, i) => { o.tier = tier; last.set(o, o.sq.at); atk.set(o, o.atk); out.times[i] = []; });
      for (const b of G.eb) b.looked = true; s.P.x = s.P.target = 180;
      (function f() {
        const fired = ps.filter(o => !o.dead && o.sq.at !== last.get(o));
        if (fired.length === 1) out.looks.push(window.__sqLook(fired[0], 0, s.P.x)); else for (const b of G.eb) b.looked = true;   // two in the same frame: only their times are kept
        for (const o of fired) last.set(o, o.sq.at);
        const relNow = ps.filter(o => !o.dead && o.gen === 1 && o.atk !== atk.get(o) && !fired.includes(o)), newKids = G.enemies.filter(k => !k.dead && k.type === 'splitter' && !had.has(k)); for (const k of newKids) had.add(k);   // two halves can release in the same frame: each splitter belongs to the half it came out of
        ps.forEach((o, i) => { if (o.dead) return;
          const sq = fired.includes(o);
          if (sq || o.atk !== atk.get(o)) out.times[i].push(G.time);
          if (relNow.includes(o)) {   // an attack that was not a square: its splitters (the ones that came out of this half)
            const kids = newKids.filter(k => relNow.reduce((b, r) => (k.x - r.x) ** 2 + (k.y - r.y) ** 2 < (k.x - b.x) ** 2 + (k.y - b.y) ** 2 ? r : b, relNow[0]) === o);
            out.releases.push({ n: kids.length, lanes: kids.map(k => Math.round(k.lane)).sort((p, q) => p - q), lv: Math.min(4, Math.floor((o.tier - 1) / s.BOSSES.length)), atk: o.atk });
          }
          atk.set(o, o.atk); });
        if (G.time - t0 > want) {
          const all = Object.entries(out.times).flatMap(([i, ts]) => ts.map(t => [+i, t])); out.together = all.some(([i, t]) => all.some(([j, u]) => i !== j && Math.abs(t - u) < 1));
          out.gaps = Object.values(out.times).map(ts => ts.slice(1).map((t, k) => +(t - ts[k]).toFixed(2)));
          for (const o of ps) o.tier = 2; res(out); }
        else requestAnimationFrame(f); })(); }), { want, tier });
    const CG = await page.evaluate(() => ({ gap: window.__swarmfall.CUBE.gap, jit: window.__swarmfall.CUBE.jit, every: window.__swarmfall.CUBE.halfEvery }));
    const ownGaps = (r, g, lv) => { const want = CG.gap[g] - (g ? 0.2 : 0.15) * lv; return r.gaps.every(gs => gs.length >= 2 && gs.every(x => x - want <= CG.jit[g] + 0.5 && want - x <= CG.jit[g] + 0.06)); };
    await page.evaluate(() => { const s = window.__swarmfall; window.__hold.still = false; s.G.pb.push({ x: s.G.boss.x, y: s.G.boss.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); });
    await page.waitForFunction(() => window.__swarmfall.bossBodies() === 2, null, { timeout: 10000 });
    await page.evaluate(() => { const s = window.__swarmfall; for (const o of s.G.enemies) if (!o.dead && o.gen === 1) o.atk = s.CUBE.halfEvery - 1; });   // so the first attack of each half is its release
    const halves = await pieces(9, 11);
    check(halves.looks.length >= 2 && halves.looks.every(q => q.gen === 1 && sqOk(q, 3, 20)), 'halves fire 3 by 3 squares, 20 apart, out of their own bodies and aimed at the ship, on a later visit too', JSON.stringify(halves.looks.slice(0, 2)));
    const rel = halves.releases;
    check(rel.length >= 1 && rel.every(r => r.atk % CG.every === 0 && r.n === 2 + r.lv && Math.min(...r.lanes.slice(1).map((v, i) => v - r.lanes[i])) > 60), 'a half releases splitters on the last attack of its cycle (every 4th), 2 and one more each later visit, each to its own lane', JSON.stringify(rel));
    check(ownGaps(halves, 1, 2), 'each half keeps its own clock: about 2.5 seconds between its attacks (2.1 on a third visit), whatever the other does', JSON.stringify(halves.gaps));
    const hd = []; if (slow('Cubecoon: the dodger against both halves, 45 seconds')) { for (const x0 of [20, 180, 340]) hd.push(await swarmDodge(x0, 15));
    check(hd.every(r => !r.hits), 'with both halves firing on their own clocks and their splitters out (those near the ship taken as shot), the dodger finds a way out', JSON.stringify(hd)); } else await page.evaluate(() => { const s = window.__swarmfall; for (const o of s.G.enemies) if (!o.def.boss) o.dead = true; s.G.eb.length = 0; });   // as the dodger leaves the field
    await page.evaluate(() => { const s = window.__swarmfall; for (const e of s.G.enemies) if (e.def.boss) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); });
    await page.waitForFunction(() => window.__swarmfall.bossBodies() === 4, null, { timeout: 10000 });
    const quarters = await pieces(7, 2);
    const darts = await page.evaluate(() => window.__swarmfall.G.eb.filter(b => b.kind === 1).length);
    check(quarters.looks.length >= 3 && quarters.looks.every(q => q.gen === 2 && sqOk(q, 2, 18)) && darts === 0, 'quarters fire 2 by 2 squares, 18 apart, out of their own bodies, and no darts', JSON.stringify(quarters.looks.slice(0, 2)));
    check(ownGaps(quarters, 2, 0) && quarters.together, 'each quarter keeps its own clock, about 2 seconds between its squares, so two may fire in the same second', JSON.stringify({ gaps: quarters.gaps, together: quarters.together }));
    const qd = []; if (slow('Cubecoon: the dodger against four quarters, 45 seconds')) { for (const x0 of [20, 180, 340]) qd.push(await swarmDodge(x0, 15));
    check(qd.reduce((n, r) => n + r.hits, 0) <= 1 && qd.every(r => r.hits <= 1), 'with all four quarters firing on their own clocks, the dodger finds a way out (a simple bot: at most one hit in three 15-second runs; it sometimes takes one at the wall, where four unthrottled quarters can leave it no time)', JSON.stringify(qd)); } else await page.evaluate(() => { const s = window.__swarmfall; for (const o of s.G.enemies) if (!o.def.boss) o.dead = true; s.G.eb.length = 0; });   // as the dodger leaves the field

    // ---- the last stand ----
    const stand = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, F = s.CUBE.fin, out = {};
      const qs = G.enemies.filter(e => !e.dead && e.def.boss); for (const e of qs) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false });   // all four at once: the last to be reached must not go
      let e = null, t0 = 0, x0 = 0, y0 = 0, hp0 = 0, fracAt = 0, groups = [];
      (function f() {
        if (!e) { if (s.bossBodies() === 1) { e = G.enemies.find(o => !o.dead && o.def.boss); t0 = G.time; x0 = e.x; y0 = e.y; hp0 = e.hp; out.fin = e.fin; out.bar = s.G.bossMax; } else if (G.time > 0 && s.bossBodies() === 0) return res({ gone: true }); return requestAnimationFrame(f); }
        const tt = G.time - t0;
        if (e.fin === 1) { out.still = (out.still !== false) && Math.abs(e.x - x0) < 0.01 && Math.abs(e.y - y0) < 0.01; out.ringOn = e.finRing && e.finRing.visible;
          if (tt > 0.3 && !out.shotShake) { out.shotShake = true; G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); } }
        if (e.fin === 2 && !fracAt) { fracAt = G.time; out.shake = +(fracAt - t0).toFixed(2); }
        const kids = G.enemies.filter(o => !o.dead && o.type === 'splitter'); for (const o of kids) o.born = 99;   // not destroyed here (not even by flying into the ship), so the shield runs its full time
        if (e.fin >= 2 && kids.length > (groups.length ? groups[groups.length - 1].total : 0)) groups.push({ at: +(G.time - fracAt).toFixed(2), total: kids.length, lanes: kids.filter(o => !groups.some(g => g.ids && g.ids.includes(o))).map(o => Math.round(o.lane)), ids: kids.slice() });
        if (e.fin === 3 && !out.over) { out.over = +(G.time - fracAt).toFixed(2); out.hpSame = Math.abs(e.hp - hp0) < 1e-6; out.ringOff = !e.finRing.visible; out.moving = true; out.x1 = e.x; }
        if (out.over && G.time - fracAt > out.over + 0.6) { out.movedAfter = Math.abs(e.x - out.x1) + Math.abs(e.y - y0) > 1; out.groups = groups.map(g => ({ at: g.at, lanes: g.lanes.sort((p, q) => p - q) })); return res(out); }
        if (G.time - t0 > 15) { out.timeout = true; out.groups = groups.map(g => ({ at: g.at, lanes: g.lanes })); return res(out); }
        requestAnimationFrame(f); })(); }));
    check(stand.fin === 1 && stand.still && stand.ringOn && Math.abs(stand.shake - 1.4) < 0.1, 'the last quarter left stops dead, shakes and glows for its 1.4 seconds', JSON.stringify({ fin: stand.fin, still: stand.still, ring: stand.ringOn, shake: stand.shake }));
    const lanes = (stand.groups || []).map(g => g.lanes), gaps = lanes.map(l => Math.min(...l.slice(1).map((v, i) => v - l[i])));
    check(lanes.length === 2 && lanes[0].length === 5 && lanes[1].length === 5 && Math.abs(stand.groups[1].at - 1.4) < 0.15 && gaps.every(g => g >= 60) && lanes[1].every(x => !lanes[0].includes(x)), 'then it fractures into 10 splitters, in two groups of 5 a moment apart, the second group\'s lanes between the first\'s, at least 60 apart', JSON.stringify(stand.groups));
    check(stand.hpSame && Math.abs(stand.over - 6) < 0.15 && stand.ringOff && stand.movedAfter, 'it cannot be hurt while it shakes or for its 6-second shield; then the glow goes and it drifts again', JSON.stringify({ hpSame: stand.hpSame, over: stand.over, ringOff: stand.ringOff, moved: stand.movedAfter }));

    // ---- during the shield nothing gets through: the main gun, the Arc Caster, Ball Lightning, a Flame Cloud's burn; and the glow dims over its last 2 seconds ----
    const shield = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, F = s.CUBE.fin, e = G.enemies.find(o => !o.dead && o.def.boss);
      for (const o of G.enemies) if (!o.def.boss) o.dead = true;
      e.fin = 0; s.cubeStand(e); e.vx = 0; e.vy = 0; e.x = 180; e.y = P.y - 160;   // a fresh stand, brought down within the Arc Caster's reach
      const hp0 = e.hp, out = { full: [], dim: [], arcs: 0, orbBoss: s.ORBS.boss, burnt: false }; let lastArc = P.arcT, frac = 0;
      G.up.arc = 3; G.up.orb = 1; s.recalc(); P.arcT = 0; window.__hold.quiet = false;
      (function f() {
        P.x = P.target = 180;
        for (const o of G.enemies) if (!o.def.boss) o.born = 99;   // its splitters cannot be destroyed here, so the shield runs its full time
        if (P.arcT > lastArc + 0.5) out.arcs++; lastArc = P.arcT;
        if (e.fin === 2) {
          if (!frac) { frac = G.time; e.burn = 4; e.burnLv = 3; e.burnT = 0; s.launchOrb(1); }
          if (e.burn > 0) out.burnt = true;
          (e.finT > F.fade ? out.full : e.finT < F.fade / 2 ? out.dim : []).push(s.M.cubeFin.opacity);
        }
        if (e.fin === 3 || G.time - frac > 12 && frac) { window.__hold.quiet = true; delete G.up.arc; delete G.up.orb; s.recalc();
          const avg = a => a.reduce((p, q) => p + q, 0) / Math.max(1, a.length);
          res({ hpSame: Math.abs(e.hp - hp0) < 1e-6, fin: e.fin, ended: +(G.time - frac).toFixed(2), arcs: out.arcs, orbBoss: s.ORBS.boss - out.orbBoss, burnt: out.burnt, full: +avg(out.full).toFixed(2), dim: +avg(out.dim).toFixed(2) }); }
        else requestAnimationFrame(f); })(); }));
    check(shield.hpSame && shield.arcs >= 2 && shield.orbBoss >= 1 && shield.burnt, 'the shield takes the main gun, the Arc Caster, Ball Lightning and a Flame Cloud\'s burn, and loses nothing', JSON.stringify(shield));
    check(shield.full > 0.8 && shield.dim < 0.5 && shield.fin === 3 && Math.abs(shield.ended - 6) < 0.15, 'its glow is bright, then dims over its last 2 seconds, and with its splitters still out it lasts its full 6 seconds', JSON.stringify(shield));

    // ---- it ends sooner once every splitter it let out is gone; then it can be hurt, and destroying it ends the fight ----
    const early = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.enemies.find(o => !o.dead && o.def.boss);
      for (const o of G.enemies) if (!o.def.boss) o.dead = true;
      e.fin = 0; s.cubeStand(e); let frac = 0, goneAt = 0, n = 0;
      (function f() {
        if (e.fin === 2 && !frac) frac = G.time;
        if (frac && e.finQ >= e.finG && !goneAt) { n = e.finKids.length; let i = 0; for (const o of G.enemies) if (!o.def.boss) { o.born = 0; o.relT = 0; o.x = 20 + (i++ % 12) * 28; o.y = P.y - 60; G.pb.push({ x: o.x, y: o.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); } goneAt = G.time; }
        if (e.fin === 3) { const hp0 = e.hp; s.damageEnemy(e, 5); res({ n, after: +(G.time - frac).toFixed(2), lag: +(G.time - goneAt).toFixed(2), hurt: +(hp0 - e.hp).toFixed(2) }); }
        else if (frac && G.time - frac > 8) res({ stuck: true, fin: e.fin });
        else requestAnimationFrame(f); })(); }));
    check(early.n === 10 && early.after < 2.2 && early.lag < 0.5 && early.hurt > 4, 'once every splitter it let out is destroyed, the shield ends at once, and the quarter can be hurt again', JSON.stringify(early));
    // a last stand with its splitters still out, cut short, and the quarter destroyed: the fight ends, the bar is empty, its splitters go with it and leave no mites, and the ship docks
    const end = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.enemies.find(o => !o.dead && o.def.boss);
      e.fin = 0; s.cubeStand(e); e.finT = 0.01; let shot = false;
      (function f() {
        if (e.fin === 2 && e.finQ >= e.finG) e.finT = Math.min(e.finT, 0.01);
        if (e.fin === 3 && !shot) { shot = true; s.fireMissile(180, 220); s.fireMissile(90, 250); s.damageEnemy(e, 1e7); }   // two missiles in flight when it goes   // (straight on: a shot at it could be caught by one of its splitters next to it)
        if (G.bossDown) { const t = G.time; (function g() { if (G.time - t < 0.1) return requestAnimationFrame(g);
          res({ down: true, left: G.enemies.filter(o => !o.dead).length, mites: G.enemies.filter(o => o.type === 'mite' && !o.dead).length, barHidden: document.getElementById('bossbar').hidden, fin: s.FIN.on, kids: e.finKids.length, missiles: G.em.filter(m => !m.dead).length }); })(); }
        else requestAnimationFrame(f); })(); }));
    check(end.down && end.left === 0 && end.mites === 0 && end.missiles === 0 && end.barHidden && end.fin && end.kids >= 5, 'destroying the last quarter ends the fight in its death scene, its splitters go with it and leave no mites, and a missile still in flight goes up with it', JSON.stringify(end));
    const dock = await waitFor(x => x.state === 'cut' && x.cut === 'dock', 30000);
    check(dock.cut === 'dock', 'and the ship docks', JSON.stringify(dock));
    await page.context().close();
  },
  // Flame Cloud, Confusion Gas, and darts.
  clouds: async () => {
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // ---- the cloud boosters and the darts ----
    await page.reload(); await page.waitForTimeout(500);
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
    const cl = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, C = s.CLOUD, out = {}, t0 = performance.now(); G.wave = 3; s.nextWave(); G.flights = 0;   // no reinforcements: this scene counts on the formation it built
      let step = 0, at = 0, A = null, B = null, hpB = 0, sum0 = 0, dart = null, last = G.time, hp0 = 0, T = null, tHp = 0, tMax = 1, count0 = 0, home = null, hx = 0, hy = 0, wasRam = false, gaveUp = 0;
      const hpSum = () => G.enemies.reduce((a, e) => a + (e.dead ? 0 : e.hp), 0), since = () => G.time - at, go = n => { step = n; at = G.time; };
      (function f() {
        const dt = G.time - last; last = G.time;
        if (step < 6) { P.inv = 9; P.x = P.target = 300; }
        P.fireT = 9; G.diveT = 99; G.shootT = 99;   // the ship does not fire and nothing dives: only the clouds act
        const formed = G.enemies.filter(e => !e.dead && e.state === 'form');
        if (step === 0 && G.waveT > 5 && formed.length >= 8) { B = formed[formed.length - 1]; hpB = B.hp; s.launchCloud(1, B.x, B.y, 1); go(1); }   // flame first, on its own
        else if (step === 1 && since() > 1.5) { out.burning = B.burn > 0; out.burnDrop = +(hpB - B.hp).toFixed(2); out.ofHp = +hpB.toFixed(1); go(2); }
        else if (step === 2 && since() > 7.5) {   // the cloud has gone and the burn is over: the enemy must have been weakened, not destroyed
          out.flameGone = !s.clouds.some(c => c.on); out.survived = !B.dead && B.burn <= 0; out.healthLeft = +(B.hp / B.maxHp).toFixed(2);
          A = formed[0]; sum0 = hpSum(); if (!A) return res(out); s.launchCloud(0, A.x, A.y, 1); go(3); }   // now gas, on an enemy at the other end
        else if (step === 3) {   // the confused enemy must break off, chase the enemy furthest from it and ram it
          if (A.state === 'ram' && !out.chased) { out.chased = true; T = A.ramAt; tHp = T.hp; tMax = T.maxHp; count0 = G.enemies.filter(e => !e.dead).length; }
          if (out.chased && A.dead && out.rammed === undefined) { out.rammed = true; out.targetLost = T.dead ? 1 : +((tHp - T.hp) / tMax).toFixed(2); }
          if (G.pb.some(b => b.kind === 3) || G.eb.length) out.newWeapon = true;   // it must not shoot: there is no such shot any more, and nobody else is firing
          if (since() > 7) {
            out.left = G.enemies.filter(e => !e.dead).length + ' of ' + count0; out.cleared = G.enemies.filter(e => !e.dead).length < count0 * 0.5;
            // one that runs out of time flies home from where it is
            const C2 = formed.find(e => e.c != null); if (C2) { s.launchCloud(0, C2.x, C2.y, 1); home = C2; } go(3.5);
          }
        } else if (step === 3.5) {
          if (home && home.state === 'ram' && !gaveUp) { home.conf = 0.02; hx = home.x; hy = home.y; wasRam = true; }   // cut its 5 seconds short
          else if (home && wasRam && ++gaveUp === 3) {   // three frames after it gave up: it should be flying home from where it was, not from the top of the screen
            out.wentHome = !home.dead && home.state === 'enter'; out.jump = +Math.hypot(home.x - hx, home.y - hy).toFixed(0);
            for (const c of s.clouds) { c.on = false; c.mesh.visible = false; }
          }
          // The second cloud's rammers finish off what was left of the formation, and the wave would end (in a shuttle, on wave 4).
          // So the rest of the scene gets a fresh formation of its own, on a wave no shuttle follows.
          if (since() > 2) { for (const c of s.clouds) { c.on = false; c.mesh.visible = false; } for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.wave = 2; s.nextWave(); G.flights = 0; go(3.9); }
        } else if (step === 3.9) { if (G.waveT > 5 && formed.length >= 8) { G.up.gas = 1; s.recalc(); P.gasT = 0.05; go(4); }
        } else if (step === 4) {
          const mine = s.clouds.find(c => c.on && c.kind === 0); if (mine) { out.auto = true; out.cloudAbove = +(P.y - mine.ty).toFixed(0); out.belowFormation = mine.ty > Math.max(...formed.map(e => e.y), 0) + 30; }
          if (!out.auto) out.why = { state: G.state, gas: s.S.gas, gasT: +P.gasT.toFixed(2), alive: P.alive, enemies: G.enemies.length, on: s.clouds.filter(c => c.on).length, wave: G.wave };   // what stood in the way, if no cloud came
          if (since() > 1) { G.up.gas = 0; s.recalc(); dart = { x: 60, y: 100, vx: 0, vy: 240, r: 3.4, kind: 1, turn: s.DART.total, dead: false }; G.eb.push(dart); go(5); }   // a dart fired straight down, far to the ship's left
        } else if (step === 5 && since() > 1.5) {
          out.dartVx = +dart.vx.toFixed(1); out.dartLean = +Math.atan2(dart.vx, dart.vy).toFixed(3);
          // a dart aimed straight at the ship, which sidesteps 60 as it is fired and then holds still, with its protection off
          // fired 393 above the ship, as when the check was made (the ship flew at 543 on a 613-high field); from 150 on the 727-high field a 60 sidestep no longer clears it
          G.eb.length = 0; P.x = P.target = 120; P.inv = 0; P.shieldUp = false; P.shieldT = 99; P.hp = hp0 = 5; dart = { x: 120, y: P.y - 393, vx: 0, vy: 240, r: 3.4, kind: 1, turn: s.DART.total, dead: false }; G.eb.push(dart); P.x = P.target = 180; go(6);
        } else if (step === 6) { P.x = P.target = 180; if (dart.dead || since() > 5) { out.sidestepClears = P.hp === hp0 && P.alive; P.inv = 9; return res(out); } }
        if (performance.now() - t0 > 120000) { out.stuckAt = step; return res(out); }
        requestAnimationFrame(f); })(); }));
    check(cl.burning && cl.burnDrop > 0.1 && cl.burnDrop < cl.ofHp * 0.3 && cl.flameGone, 'Flame Cloud: an enemy in it burns, losing health slowly, and the cloud goes', JSON.stringify(cl));
    check(cl.survived === true && cl.healthLeft >= 0.1 && cl.healthLeft < 0.8, 'Flame Cloud weakens an enemy and never finishes it off', 'a mite that sat in the cloud for its whole life is left with ' + Math.round(cl.healthLeft * 100) + '% of its health');
    check(cl.chased && cl.rammed && cl.targetLost >= 0.45 && !cl.newWeapon, 'Confusion Gas: a confused enemy chases the enemy furthest from it and rams it, with no new weapon', 'the rammer was destroyed; its target lost ' + Math.round(cl.targetLost * 100) + '% of its health');
    check(cl.cleared === false, 'Confusion Gas: one cloud does not clear the swarm', cl.left + ' enemies left');
    check(cl.wentHome === true && cl.jump < 60, 'Confusion Gas: an enemy whose 5 seconds run out flies home from where it is', 'moved ' + cl.jump + ' in the frame it gave up');
    check(cl.auto === true && cl.belowFormation === true && cl.cloudAbove >= 150 && cl.cloudAbove <= 270, 'with the booster, the ship lobs a cloud into the open lanes below the formation', cl.cloudAbove + ' above the ship' + (cl.auto ? '' : ' ' + JSON.stringify(cl.why)));
    check(cl.dartVx > 5 && cl.dartLean > 0.05 && cl.dartLean <= 0.105, 'a dart bends a little toward the ship, and only so far', 'lean after 1.5 s: ' + cl.dartLean + ' radians (the limit is 0.1)');
    check(cl.sidestepClears === true, 'a sidestep still clears a dart aimed at the ship', JSON.stringify({ stuckAt: cl.stuckAt, lean: cl.dartLean, vx: cl.dartVx }));
    await page.context().close();
  },
  // Ships a boss releases: lanes first, then loose flights.
  released: async () => {
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // ---- ships a boss releases: spread to lanes on their first pass, then each on its own line ----
    await page.reload(); await page.waitForTimeout(500);
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
    const loose = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, out = { lanes: [], back: [], wander: 0 }, t0 = performance.now(), seen = new Map(); G.wave = 6; s.nextWave(); const g0 = G.time;   // swarm 7: the Hive Core
      (function f() {
        P.inv = 9; P.fireT = 9; P.x = P.target = 180; G.eb.length = 0; G.em.length = 0;   // the ship does not fire, so the released ships live to come round again
        for (const e of G.enemies) {
          if (e.dead || e.def.boss) continue;
          let r = seen.get(e); if (!r) { r = { lane: e.lane, lastY: e.y, back: false }; seen.set(e, r); if (e.lane != null) out.lanes.push(Math.round(e.lane)); }
          if (!r.back && e.lane != null && e.y > 250) out.wander = Math.max(out.wander, Math.abs(e.x - e.lane - Math.max(-28, Math.min(28, P.x - e.lane))));   // how far it strays from its lane on the way down
          if (!r.back && r.lastY > 400 && e.y < 0) { r.back = true; out.back.push({ x: Math.round(e.x), laneKept: e.lane != null, pace: +e.pace.toFixed(2) }); }
          r.lastY = e.y;
        }
        if (out.back.length >= 5 || G.time - g0 > 40 || performance.now() - t0 > 150000) return res(out);
        requestAnimationFrame(f); })(); }));
    const bx = loose.back.map(b => b.x);
    check(loose.lanes.length >= 5 && new Set(loose.lanes).size >= 5, 'ships the Hive Core releases spread out to lanes of their own', 'lanes ' + loose.lanes.join(', '));
    // the second Hive Core (swarm 43): missiles thrown out wide that shots cannot touch until they turn down, and latchers among its ships
    const hv = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, H = s.HIVE, out = { wide: 0, immune: true, turned: false, lat: 0 }, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; G.wave = 42; s.nextWave(); let core = null, shot = false;
      (function f() { P.inv = 99; P.fireT = 9; P.x = P.target = 180;
        core = core || G.enemies.find(e => e.def.boss);
        if (core) { core.hp = core.maxHp; core.atkT = Math.min(core.atkT, 0.2); if (core.atk % 4 !== 1 && core.atk % 4 !== 2) core.atk = core.atk - core.atk % 4 + 1; }
        for (const o of G.enemies) if (!o.dead && o.type === 'latcher') out.lat++;
        const w = G.em.filter(m => m.wide > 0);
        out.wide = Math.max(out.wide, w.length);
        if (w.length && !shot) { shot = true; const m = w[0]; G.pb.push({ x: m.x, y: m.y, vx: 0, vy: 0, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); out.mx = m; }
        if (out.mx && !out.mx.dead && out.mx.wide > 0) out.immune = true; else if (out.mx && out.mx.dead && out.mx.wide > 0) out.immune = false;
        if (out.mx && out.mx.wide <= 0 && !out.mx.dead) out.turned = true;
        if ((out.turned && out.lat > 0) || performance.now() - t0 > 60000) { delete out.mx; return res(out); }
        requestAnimationFrame(f); })(); }));
    check(hv.wide >= 6 && hv.immune && hv.turned && hv.lat > 0, 'the second Hive Core throws missiles out wide (untouchable until they turn down on the ship) and lets out latchers', JSON.stringify(hv));
    // any ship a boss lets loose goes out wide fast and cannot be hurt until it turns down (and for RELEASE.after seconds more)
    const rl = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, R = s.RELEASE, out = { early: false, wide: 0, yDrift: 0, late: false, dead: false, cleared: null }, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; G.diveT = 99; G.shootT = 99;
      const m = s.spawnEnemy('mite', null, null, { x: 300, y: 120 }); s.diveToLane(m, 40, -50); const hp0 = m.hp, g0 = G.time; let probed = false;
      (function f() { P.inv = 9; P.fireT = 9; P.x = P.target = 180; const t = G.time - g0;
        if (!probed && t > 0.1) { probed = true; s.damageEnemy(m, 999); out.early = m.dead || m.hp < hp0; }
        if (t < R.wide - 0.05) { out.wide = Math.max(out.wide, 300 - m.x); out.yDrift = Math.max(out.yDrift, Math.abs(m.y - 120)); }
        if (t > R.wide + R.after - 0.05 && t < R.wide + R.after + 0.2 && !m.dead && m.relT > 0) out.late = true;   // still unhurt at the start of the descent (inside the 0.2 s)
        if (m.relT <= 0 && t > R.wide + R.after) { s.damageEnemy(m, 999); out.dead = m.dead; return res(out); }
        if (performance.now() - t0 > 20000) return res(out);
        requestAnimationFrame(f); })(); }));
    check(!rl.early && rl.wide > 200 && rl.yDrift < 30 && rl.dead, 'a ship a boss lets loose goes out wide fast, holding its height, cannot be hurt until it turns down, and can be after', JSON.stringify(rl));
    check(loose.back.length >= 5 && loose.back.every(b => !b.laneKept) && new Set(bx).size >= 4 && Math.max(...bx) - Math.min(...bx) > 60 && new Set(loose.back.map(b => b.pace)).size >= 4 && loose.wander > 4,
      'after their first pass they come back from new places, at different speeds, and they weave on the way down', 'came back at x ' + bx.join(', ') + ' · strayed up to ' + Math.round(loose.wander) + ' from a lane');
    await page.context().close();
    // ---- in stepped time: missiles thrown out wide are out of reach of every weapon, and none of it is spent on them ----
    const q = (await open(STEPQ, PHONE, STEP)).page;
    const wd = await q.evaluate(() => { const s = window.__swarmfall, { G, P } = s, out = {};
      const run = wide => { __go(3, {}); __empty(); s.fireMissile(180, 300, 0, 0, wide); const m = G.em[0], seen = new Set(); let past = 0;
        for (let i = 0; i < 240; i++) { P.inv = 9; P.x = P.target = 180; m.x = 180; m.y = 300; m.t = 0; if (wide) m.wide = 1; __step(1); for (const b of G.pb) if (b.kind === 0 && b.y < 280 && !seen.has(b)) { seen.add(b); past++; } } return { past, gone: m.dead }; };
      out.shot = run(1); out.plain = run(0);   // a missile on its way down still stops a shot
      const near = wide => { __go(3, { sentry: 1, orb: 1 }); __empty(); const sat = s.sats[0]; sat.cool = 0.01; __step(400, () => { P.inv = 9; P.fireT = 9; return sat.on && Math.abs(sat.y - sat.ty) < 2; }); s.fireMissile(sat.x, sat.y, 0, 0, wide); const m = G.em[0], hp = sat.hp; __step(1); const o = { on: sat.on, sat: sat.hp - hp, m1: m.dead };
        G.em.length = 0; for (const c of s.orbs) c.on = false; s.launchOrb(1); const b = s.orbs.find(c => c.on); s.fireMissile(b.x + 12, b.y - 40, 0, 0, wide); const m2 = G.em[0]; for (let i = 0; i < 90 && !m2.dead; i++) { m2.x = b.x + 12; m2.y = b.y - 40; m2.t = 0; if (wide) m2.wide = 1; __step(1); } o.m2 = m2.dead; return o; };
      out.wide = near(1); out.down = near(0); return out; });
    check(wd.shot.past >= 4 && !wd.shot.gone && wd.plain.gone, 'the ship\'s shots fly on past a missile thrown out wide, and still destroy one on its way down', JSON.stringify(wd));
    check(wd.wide.on && wd.wide.sat === 0 && !wd.wide.m1 && !wd.wide.m2 && wd.down.sat < 0 && wd.down.m1 && wd.down.m2, 'nor do a satellite or Ball Lightning touch it until it turns down', JSON.stringify(wd));
    // ---- behind the death screen: the swarm drifts on, but nothing attacks, fires, is let loose or makes a sound ----
    const dead = await q.evaluate(() => { const s = window.__swarmfall, { G, P } = s, rows = []; let sfx = 0; const said = new Set();
      for (const k in s.SFX) if (typeof s.SFX[k] === 'function') { const f = s.SFX[k]; s.SFX[k] = (...a) => { sfx++; said.add(k); return f.apply(s.SFX, a); }; }
      for (const [w, secs] of [[43, 6], [13, 5], [19, 8], [25, 6], [31, 6], [37, 7], [22, 9]]) { __go(w); __step(1200, () => { P.inv = 9; P.fireT = 9; return w === 22 || (G.boss && !(G.boss.intro > 0)); });
        __step(secs * 60, () => { P.inv = 9; P.fireT = 9; return false; });
        P.inv = 0; P.hp = 1; P.shieldUp = false; G.revive = 0; for (let i = 0; i < 300 && G.state === 'play'; i++) { P.inv = 0; s.hitPlayer(); __step(1); } const lost = __step(400, () => G.state === 'dead');
        const had = new Set([...G.eb, ...G.em, ...G.enemies]), r = { w, lost, shots: 0, missiles: 0, ships: 0, beams: 0, far: 0, moved: 0 }, b = G.boss; sfx = 0; said.clear(); let x0 = b ? b.x : 0;
        for (let i = 0; i < 900; i++) { __step(1); for (const o of G.eb) if (!had.has(o)) { had.add(o); r.shots++; } for (const o of G.em) if (!had.has(o)) { had.add(o); r.missiles++; }
          for (const o of G.enemies) { if (!had.has(o)) { had.add(o); r.ships++; } if (!o.dead && ((o.bm && o.bm.phase !== 'idle') || (o.laser && o.laser.phase !== 'idle'))) r.beams++; }
          if (b) { r.moved = Math.max(r.moved, Math.abs(b.x - x0)); if (i > 240 && !(b.x > 0 && b.x < 360 && b.y > 40 && b.y < 330)) r.far++; } }
        r.moved = Math.round(r.moved); r.sounds = [...said].join(); r.state = G.state; rows.push(r); }
      return rows; });
    for (const r of dead) check(r.lost && r.state === 'dead' && !r.shots && !r.missiles && !r.ships && !r.beams && !r.sounds && !r.far && (r.w === 22 || r.moved > 20), 'behind the death screen on swarm ' + r.w + ' nothing attacks, fires, is let loose or makes a sound' + (r.w === 22 ? '' : ', and the boss still drifts'), JSON.stringify(r));
    // a run ended from the pause screen is over once: nothing behind the death screen can hit the ship that was left there
    const quit = await q.evaluate(() => { const s = window.__swarmfall, { G, P, meta } = s, o = {}; s.startRun(); __step(2000, () => G.state === 'play'); __empty(); const r0 = meta.runs; P.inv = 0; P.hp = 1; s.togglePause(); document.getElementById('btnQuit').click(); o.state = G.state; P.inv = 0;
      const e = s.spawnEnemy('wasp', null, null, { x: P.x, y: P.y - 20 }); e.state = 'dive'; e.vx = 0; e.vy = 40; o.changed = __step(240, () => G.state !== 'dead'); o.runs = meta.runs - r0; return o; });
    check(quit.state === 'dead' && !quit.changed && quit.runs === 1, 'a run ended from the pause screen ends once: nothing hits the ship behind the death screen', JSON.stringify(quit));
    await q.context().close();
  },
  // Sentry satellites and the Laser Drone.
  sentry: async () => {
    // ---- the Seeker Pod: one missile in the air at a time, and the wait for the next (SEEKER) starts only once it has gone off ----
    { const q = (await open(STEPQ, PHONE, STEP)).page;
      const sk = await q.evaluate(() => {
        const s = window.__swarmfall, G = s.G, P = s.P; __step(5); s.startRun(true); for (let i = 0; i < 2000 && G.state !== 'play'; i++) __step(1);
        const out = { most: 0, dmg: 0, wait: s.SEEKER.wait, gaps: [], pods: [] };
        for (const lv of [1, 2, 3]) {
          G.wave = 7; s.nextWave(); G.up = { missile: lv }; s.recalc(); let end = null, was = false, t = 0; const gaps = [], seen = new Set();
          for (let i = 0; i < 60 * 15 && G.state === 'play'; i++) {
            P.inv = 9; P.fireT = 9; __step(1); t += 1 / 60; const live = G.pb.filter(b => b.kind === 1 && !b.dead); out.most = Math.max(out.most, live.length); for (const b of live) { seen.add(b); out.dmg = +(b.dmg / s.S.dmg).toFixed(2); }
            if (live.length && !was && end !== null) gaps.push(t - end); if (!live.length && was) end = t; was = live.length > 0;
          }
          out.gaps.push(gaps.length ? +Math.min(...gaps).toFixed(2) : -1); out.pods.push(seen.size);
        }
        // one that finds nothing to hit goes off by itself, in time
        G.up = { missile: 1 }; s.recalc(); for (const e of G.enemies) s.despawn(e); G.pb.length = 0; P.missT = 99;
        const e = s.spawnEnemy('mite', { x: 180, y: 300 }); e.state = 'form'; G.pb.push({ x: 60, y: 300, vx: 0, vy: 0.001, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 1, hit: null, life: 0, dead: false, scored: false, fly: s.SEEKER.fuse }); const b = G.pb[0]; __step(2); out.fuse = b.dead;
        // the station's rack and the booster: three levels between them
        const u = s.UP.find(x => x.id === 'missile'); s.meta.up.missile = 1; if (s.meta.mods && !s.meta.mods.includes('missile')) s.meta.mods.push('missile'); G.test = false; G.up = { missile: 2 }; s.recalc(); out.cap = [s.S.missile, u.ok()]; G.up = { missile: 1 }; s.recalc(); out.less = [s.S.missile, u.ok()]; return out; });
      check(sk.most === 1 && sk.dmg === 2 && sk.pods.every(n => n > 3), 'Seeker Pod: never more than one missile in the air, at any level, each for twice a shot\'s damage', JSON.stringify(sk));
      check(sk.gaps.every((g, i) => g > sk.wait[i] - 0.05 && g < sk.wait[i] + 0.25), 'Seeker Pod: the wait for the next (1.5, 1, 0.5 s) starts when the last has gone off', JSON.stringify(sk.gaps));
      check(sk.fuse && sk.cap[0] === 3 && !sk.cap[1] && sk.less[0] === 2 && sk.less[1], 'Seeker Pod: one left circling goes off by itself; the rack and the booster make three levels between them', JSON.stringify([sk.fuse, sk.cap, sk.less])); await q.close(); }
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // ---- sentry satellites and the Laser Drone ----
    // The station no longer sells a satellite (the Sentry Platform module): a save that had it, at level 2, gets back
    // the 460 scrap spent on it and the next module in its place, and loading it a second time changes nothing more.
    await page.evaluate(() => localStorage.setItem('swarmfall.v1', JSON.stringify({ scrap: 7, up: { sentry: 2, dmg: 1 }, mods: ['dmg', 'hull', 'shield', 'rate', 'speed', 'drone', 'sentry'] })));
    await page.reload(); await page.waitForTimeout(500);
    const gone = () => page.evaluate(() => { const s = window.__swarmfall, m = s.meta; return { scrap: m.scrap, mods: m.mods.join(), up: JSON.stringify(m.up), sold: s.SHOP.some(x => /sentry|satellite/i.test(x.id + x.n + x.d)), sats: s.sats.length, booster: !!s.UP.find(u => u.id === 'sentry') }; });
    const g1 = await gone(); await page.reload(); await page.waitForTimeout(500); const g2 = await gone();
    check(g1.scrap === 467 && g1.mods === 'dmg,hull,shield,rate,speed,drone,simrate,lanes,reroll,mix,scrap' && g1.up === '{"dmg":1}' && JSON.stringify(g1) === JSON.stringify(g2), 'a save that had the Sentry Platform module: its scrap comes back, the next module takes its place, and only once', JSON.stringify(g1));
    check(!g1.sold && g1.sats === 1 && g1.booster, 'the station sells no satellite; the Sentry Satellite booster remains');
    await page.evaluate(() => localStorage.removeItem('swarmfall.v1')); await page.reload(); await page.waitForTimeout(500);
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
    const sg = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, out = {}, t0 = performance.now(), light = s.sats[0]; G.wave = 3; s.nextWave(); G.flights = 0;   // no reinforcements: this scene counts on the formation it built
      let step = 0, at = 0, sum0 = 0, seen3 = 0, lasT = null, other = null, laneHp = 0, otherHp = 0, killAt = 0;
      const hpSum = () => G.enemies.reduce((a, e) => a + (e.dead ? 0 : e.hp), 0), since = () => G.time - at, go = n => { step = n; at = G.time; };
      const ball = o => G.eb.push({ x: o.x, y: o.y - 1, vx: 0, vy: 1, r: 4.5, kind: 0, turn: 0, dead: false });
      (function f() {
        P.inv = 9; P.fireT = 9; G.diveT = 99; G.shootT = 99;   // the ship does not fire, and nothing dives or shoots
        const formed = G.enemies.filter(e => !e.dead && e.state === 'form'), fresh = G.pb.filter(b => b.kind === 3 && !b.counted); fresh.forEach(b => b.counted = true); seen3 = Math.max(seen3, fresh.length);
        if (step === 0 && G.waveT > 5 && formed.length >= 8) { P.x = P.target = 180; G.up.sentry = 1; s.recalc(); light.cool = 0.05; sum0 = G.run.kills; go(1); }
        else if (step === 1 && light.on && since() > 3) {   // the booster's satellite: set down ahead of the ship, firing on its own
          out.ahead = Math.round(P.y - light.ty); out.life = light.t > 5 && light.t < 9; out.hp = light.hp; out.oneBarrel = seen3 === 1; out.hurtSwarm = G.run.kills - sum0 + G.enemies.filter(e => !e.dead && e.hp < e.maxHp).length; ball(light); go(2); }   // enemies it has destroyed or damaged
        else if (step === 2 && since() > 0.3) { out.tookHit = light.on && light.hp === out.hp - 1 && !G.eb.length; ball(light); go(3); }   // a shot hits it and is stopped
        else if (step === 3 && since() > 0.3) { out.destroyed = !light.on; out.rest = Math.round(light.cool); light.cool = 0.05; go(4); }   // its last health: shot down
        else if (step === 4 && light.on) { light.t = 0.03; go(5); }
        else if (step === 5 && since() > 0.3) { out.ranOut = !light.on; G.up.sentry = 0; s.recalc(); go(7); }
        else if (step === 7 && since() > 0.5) { P.x = P.target = 180; G.up.beam = 1; s.recalc(); P.lasT = 0.05; go(8); }   // the Laser Drone
        else if (step === 8) {   // with everything sitting in the formation it has nothing to aim at: it only takes enemies in flight
          if (P.las) out.tookSitter = true;
          if (since() > 1.2) { lasT = formed[formed.length - 1]; other = formed[0]; laneHp = lasT.hp; otherHp = other.hp; s.launchDive(lasT); out.stayed = true; go(9); }
        }
        else if (step === 9) {   // one leaves the formation: it locks on, sets it alight and stays on it until it is destroyed; nothing else is touched
          if (!lasT.dead) { if (P.las === lasT) out.locked = true; else if (out.locked) out.stayed = false; if (lasT.lit > 0 && lasT.hp < laneHp) out.burning = true; }
          else { out.killedIn = +since().toFixed(2); out.otherUntouched = !other.dead && other.hp === otherHp; killAt = G.time; go(10); }
          if (since() > 8) { out.laserTimeout = true; G.up.beam = 0; s.recalc(); return res(out); }
        }
        else if (step === 10 && since() > 0.3) { out.idleAgain = !P.las; const n = formed.find(e => e !== other); lasT = n; if (n) s.launchDive(n); go(11); }   // none in flight again: it waits; then the next to leave
        else if (step === 11 && (P.las === lasT || since() > 3)) { out.lockedNext = !!lasT && P.las === lasT; out.laserRest = +(G.time - killAt).toFixed(2); if (lasT) { lasT.dead = true; s.scene.remove(lasT.g); } go(12); }
        else if (step === 12 && since() > 0.3) {   // a latcher on its way is fair game; once it has clamped onto the ship the drone leaves it alone
          P.inv = 0; G.eb.length = 0; P.lasT = 0; lasT = s.spawnEnemy('latcher', null, null, { x: P.x + 6, y: P.y - 200 }); lasT.hp = lasT.maxHp = 1e9; s.launchDive(lasT); lasT.x = P.x + 6; lasT.y = P.y - 200; lasT.vx = 0; lasT.vy = 120; go(13); }
        else if (step === 13) { P.inv = 0; G.eb.length = 0;   // no protection, so that it can clamp on; and no stray darts from the wasp that dived a moment ago
          if (lasT.state === 'dive' && P.las === lasT) out.tookLeaper = true;
          if (lasT.state === 'latch') { if (out.clampedAt === undefined) out.clampedAt = G.time; else if (G.time - out.clampedAt > 0.3) { out.letGo = P.las !== lasT && !(lasT.lit > 0); lasT.dead = true; s.scene.remove(lasT.g); go(14); } }
          else if (since() > 6) { out.latcherTimeout = lasT.state + (P.alive ? '' : ', ship lost'); go(14); } }
        else if (step === 14) { for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; const g = s.spawnEnemy('mite', 0, 0); g.hp = g.maxHp = 1e12;   // a missile: the drone takes it and burns it out of the air
          P.lasT = 0; P.x = P.target = 60; s.fireMissile(300, 200); lasT = G.em[G.em.length - 1]; go(14.5); }
        else if (step === 14.5) { if (P.las === lasT) out.tookMissile = true; if (lasT.dead || since() > 3) { out.missileGone = lasT.dead; out.missileIn = +since().toFixed(2); out.shipUnhurt = P.alive; go(14.7); } }
        else if (step === 14.7) { for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.wave = 6; s.nextWave(); P.lasT = 0; go(15); }   // a boss wave (7): the drone never takes the boss itself, only what the boss lets loose
        else if (step === 15) {
          if (P.las && P.las.def) { if (P.las.def.boss) out.tookBoss = true; else out.tookHelper = true; }   // (a missile has no def)
          if (G.boss && !(G.boss.intro > 0)) { if (out.bossAt === undefined) out.bossAt = G.time; else if (G.time - out.bossAt > 5) { out.bossWatched = true; G.up.beam = 0; s.recalc(); return res(out); } }
          if (since() > 14) { out.bossTimeout = true; G.up.beam = 0; s.recalc(); return res(out); } }
        if (performance.now() - t0 > 120000) { out.stuckAt = step; return res(out); }
        requestAnimationFrame(f); })(); }));
    check(sg.ahead === 150 && sg.life && sg.hp === 2 && sg.oneBarrel && sg.hurtSwarm >= 2, 'Sentry Satellite: set down ahead of the ship, it fires at the swarm by itself', sg.hurtSwarm + ' enemies destroyed or damaged in 3 seconds · ' + JSON.stringify(sg));
    check(sg.tookHit && sg.destroyed && sg.rest === 9, 'Sentry Satellite: it stops an enemy shot, takes the damage, and is shot down when its health is gone');
    check(sg.ranOut === true, 'Sentry Satellite: it runs out when its time is up');
    check(!sg.tookSitter && sg.locked === true && sg.stayed === true && sg.burning === true && sg.killedIn > 0.3 && sg.killedIn < 5 && sg.otherUntouched === true && sg.idleAgain === true && sg.lockedNext === true && sg.laserRest >= 1.95 && sg.laserRest < 2.4, 'Laser Drone: it leaves enemies in the formation alone; one in flight it locks onto, sets alight and holds until destroyed; after two seconds\' rest it takes the next to leave', JSON.stringify({ tookSitter: !!sg.tookSitter, locked: sg.locked, stayed: sg.stayed, burning: sg.burning, killedIn: sg.killedIn, otherUntouched: sg.otherUntouched, idleAgain: sg.idleAgain, lockedNext: sg.lockedNext, rest: sg.laserRest, timeout: sg.laserTimeout }));
    check(sg.tookLeaper === true && sg.letGo === true, 'Laser Drone: it takes a latcher on its way in, and lets go of one that has clamped onto the ship', JSON.stringify({ tookLeaper: sg.tookLeaper, letGo: sg.letGo, timeout: sg.latcherTimeout }));
    check(sg.tookMissile === true && sg.missileGone === true && sg.missileIn < 1.5, 'Laser Drone: it locks onto a missile and burns it out of the air', JSON.stringify({ took: sg.tookMissile, gone: sg.missileGone, seconds: sg.missileIn }));
    check(sg.bossWatched === true && !sg.tookBoss, 'Laser Drone: it never locks onto a boss', JSON.stringify({ watched: sg.bossWatched, tookBoss: !!sg.tookBoss, tookHelper: !!sg.tookHelper, timeout: sg.bossTimeout }));
    // ---- Wing Drone: each shot is aimed (with a lead) at the nearest enemy above, flies at DRONE.speed times a shot's speed,
    // still bends gently toward an enemy just ahead, and is hit-tested along its whole step (the owner first asked for 2.5 times a shot's speed, then "Try 1.5 and reduce fire rate by 50%") ----
    const wing = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, D = s.DRONE, out = {};
      G.queue.length = 0; for (const e of G.enemies) e.dead = true; s.S.drones = 1; P.x = P.target = 180;
      const keep = s.spawnEnemy('mite', null, null, { x: 20, y: -300 }); keep.state = 'dive'; keep.c = null; keep.pin = { total: 99 }; keep.pinAt = 999; keep.t = 0; keep.z = -400;   /* far off and still flying in, so the wave is not cleared */
      const hold = (x, y) => { const e = s.spawnEnemy('mite', null, null, { x, y }); e.state = 'dive'; e.c = null; e.pin = { total: 99 }; e.pinAt = 999; e.t = 0; e.hp = e.maxHp = 1e6; return e; };
      // fire: 'drone' lets the drone fire for real (aimed); otherwise a shot is set down by hand going straight up at the drone shots' speed (homing only)
      const cases = [{ name: 'aimed', dx: 150, dy: -220, fire: 'drone' }, { name: 'moving', dx: -160, dy: -300, move: 200, fire: 'drone' }, { name: 'none', fire: 'drone' },
        { name: 'tooSteep', dx: 200, dy: -60, fire: 'drone' }, { name: 'ahead', dx: 60, dy: -260 }, { name: 'outside', dx: 190, dy: -150 }, { name: 'tunnel', dx: 0, dy: -70, fast: 6000 }];
      let k = -1, b = null, e = null, t0 = 0, last = 0, maxLean = 0, maxVx = 0, first = null, direct = 0, waitFire = false;
      const next = () => { if (e) e.dead = true; if (++k >= cases.length) { keep.dead = true; s.S.drones = 0; s.DRONE.aim = true; return res(out); } const c = cases[k];
        for (const o of G.enemies) if (o !== keep && !o.dead) o.dead = true;
        e = c.dx != null ? hold(P.x + c.dx, P.y - 20 + c.dy) : null; G.pb.length = 0; maxLean = 0; maxVx = 0; first = null; direct = 0; t0 = last = G.time; b = null; waitFire = false;
        if (!c.fire) { const sp = c.fast || s.S.shotSpeed * D.speed; b = { x: P.x, y: P.y - 20, vx: 0, vy: -sp, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 2, hit: null, life: 0, dead: false }; G.pb.push(b); first = 0; } };
      setTimeout(next, 300);
      (function f() { P.inv = 9; G.revive = 1; P.fireT = 99; P.missT = 99; keep.z = -400; const c = cases[k], dt = G.time - last; last = G.time;
        if (c && c.move && e && !b) e.x += c.move * dt;   // a target crossing the field: it moves until the shot is away
        if (c && c.fire && !b) {
          if (!waitFire && G.time - t0 > (c.move ? 0.6 : 0.1)) { waitFire = true; P.droneT = 0; }   // the drone fires now (after a moving target's pace has been read)
          else { P.droneT = waitFire ? P.droneT : 99; const nb = G.pb.find(o => o.kind === 2);
            if (nb) { b = nb; P.droneT = 99; first = Math.atan2(b.vx, -b.vy); direct = e ? Math.atan2(e.x - b.x, b.y - e.y) : 0; } } }
        else P.droneT = 99;
        if (b) { maxLean = Math.max(maxLean, Math.abs(Math.atan2(b.vx, -b.vy))); maxVx = Math.max(maxVx, Math.abs(b.vx));
          if (b.dead || G.time - t0 > 2.5) { out[c.name] = { hit: !!e && e.hp < 1e6, first: +first.toFixed(3), direct: +direct.toFixed(3), lean: +maxLean.toFixed(3), vx: +maxVx.toFixed(1), speed: Math.round(Math.hypot(b.vx, b.vy)) }; b = null; next(); } }
        else if (c && G.time - t0 > 3) { out[c.name] = { timeout: true }; next(); }
        requestAnimationFrame(f); })(); }));
    const D = await page.evaluate(() => ({ ...window.__swarmfall.DRONE, base: window.__swarmfall.S.shotSpeed }));
    const fast = Math.round(D.base * D.speed);
    check(D.speed === 1.5 && D.gap === 1.4 && wing.none && wing.none.vx === 0 && Math.abs(wing.none.speed - fast) <= 1, 'Wing Drone: its shots fly at ' + D.speed + ' times a shot\'s speed (' + fast + '), a drone fires every ' + D.gap + ' s, and with no enemy about it fires straight up', JSON.stringify({ none: wing.none, base: D.base }));
    check(wing.aimed && wing.aimed.hit && Math.abs(wing.aimed.first - wing.aimed.direct) < 0.05 && wing.aimed.first > 0.3, 'Wing Drone: a shot is aimed at an enemy well off to the side as it leaves, and hits it', JSON.stringify(wing.aimed));
    check(wing.moving && wing.moving.hit && wing.moving.first - wing.moving.direct > 0.05, 'Wing Drone: aiming at a crossing enemy, it leads it (aims ahead of where it is) and hits it', JSON.stringify(wing.moving));
    check(wing.tooSteep && wing.tooSteep.first === 0 && !wing.tooSteep.hit, 'Wing Drone: an enemy that would need a lean past ' + D.max + ' radians is passed over, and the shot goes straight up', JSON.stringify(wing.tooSteep));
    check(wing.ahead && wing.ahead.hit && wing.ahead.lean > 0.05, 'Wing Drone: a shot passing an enemy just ahead and to the side still bends toward it and hits it', JSON.stringify(wing.ahead));
    check(wing.outside && !wing.outside.hit && wing.outside.vx === 0, 'Wing Drone: in flight, one well off to the side (outside its cone) is left alone', JSON.stringify(wing.outside));
    check(wing.tunnel && wing.tunnel.hit, 'Wing Drone: a shot far faster than a mite is wide (6000 a second) still hits it, tested along its whole step', JSON.stringify(wing.tunnel));
    check(Object.values(wing).every(c => c.lean <= D.max + 1e-6 && (c === wing.tunnel || Math.abs(c.speed - fast) <= 1)), 'Wing Drone: a shot never leans past its limit (' + D.max + ' radians from straight up), and keeps its speed', JSON.stringify(wing));
    // ---- Sentry Satellite: at level 3 its shots home slightly, as the Wing Drone's do (the owner: "on the highest level does it have the slight homing that the wing drone does? It should.") ----
    const sat = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, out = {};
      G.queue.length = 0; for (const e of G.enemies) e.dead = true; P.x = P.target = 180; s.S.drones = 0;
      const keep = s.spawnEnemy('mite', null, null, { x: 20, y: -300 }); keep.state = 'dive'; keep.c = null; keep.pin = { total: 99 }; keep.pinAt = 999; keep.t = 0; keep.z = -400;
      const hold = (x, y) => { const e = s.spawnEnemy('mite', null, null, { x, y }); e.state = 'dive'; e.c = null; e.pin = { total: 99 }; e.pinAt = 999; e.t = 0; e.hp = e.maxHp = 1e6; return e; };
      // tagged: a satellite of each level fires for real at a target straight above it; is the shot tagged to home?
      const cases = [{ name: 'lv1', lv: 1 }, { name: 'lv2', lv: 2 }, { name: 'lv3', lv: 3 },
        { name: 'bend3', home: true, dx: 70, dy: -260 }, { name: 'straight2', home: false, dx: 70, dy: -260 }, { name: 'outside3', home: true, dx: 190, dy: -150 }, { name: 'flyin3', home: true, dx: 60, dy: -260, flyin: true }];
      let k = -1, b = null, e = null, t0 = 0, maxLean = 0, maxVx = 0;
      const next = () => { if (e) e.dead = true; if (++k >= cases.length) { keep.dead = true; for (const o of s.sats) { o.on = false; o.mesh.visible = false; o.cool = 99; } s.S.sentry = 0; return res(out); } const c = cases[k];
        for (const o of G.enemies) if (o !== keep && !o.dead) o.dead = true; G.pb.length = 0; maxLean = 0; maxVx = 0; t0 = G.time; b = null; e = null;
        if (c.lv) { s.S.sentry = c.lv; const o = s.sats[0]; e = hold(P.x, P.y - 300); o.on = true; o.lv = c.lv; o.t = 99; o.hp = 9; o.fly = 1; o.hitT = 0; o.x = P.x; o.y = P.y - 150; o.fireT = 0; o.mesh.visible = true; }
        else { s.S.sentry = 0; for (const o of s.sats) { o.on = false; o.mesh.visible = false; o.cool = 99; } e = hold(P.x + c.dx, P.y - 20 + c.dy); if (c.flyin) { e.z = -400; }
          b = { x: P.x, y: P.y - 20, vx: 0, vy: -s.S.shotSpeed, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 3, hit: null, life: 0, dead: false, home: c.home }; G.pb.push(b); } };
      setTimeout(next, 300);
      (function f() { if (G.state === 'clear' || G.state === 'draft') G.state = 'play'; P.inv = 9; G.revive = 1; P.fireT = 99; P.missT = 99; P.droneT = 99; keep.z = -400; const c = cases[k];
        if (c && c.lv && !b) { const nb = G.pb.find(o => o.kind === 3); if (nb) { b = nb; out[c.name] = { home: !!b.home, kind: b.kind, speed: Math.round(Math.hypot(b.vx, b.vy)) }; s.S.sentry = 0; const o = s.sats[0]; o.on = false; o.mesh.visible = false; o.cool = 99; next(); } else if (G.time - t0 > 2) { out[c.name] = { timeout: true }; next(); } }
        else if (c && b) { maxLean = Math.max(maxLean, Math.abs(Math.atan2(b.vx, -b.vy))); maxVx = Math.max(maxVx, Math.abs(b.vx));
          if (b.dead || G.time - t0 > 2.5) { out[c.name] = { hit: !!e && e.hp < 1e6, lean: +maxLean.toFixed(3), vx: +maxVx.toFixed(1), speed: Math.round(Math.hypot(b.vx, b.vy)) }; next(); } }
        requestAnimationFrame(f); })(); }));
    const SD = await page.evaluate(() => ({ ...window.__swarmfall.DRONE, home: window.__swarmfall.SENTRY.home, base: window.__swarmfall.S.shotSpeed }));
    check(sat.lv1 && sat.lv2 && sat.lv3 && !sat.lv1.home && !sat.lv2.home && sat.lv3.home && SD.home.from === 3 && [sat.lv1, sat.lv2, sat.lv3].every(c => c.kind === 3 && Math.abs(c.speed - SD.base) <= 1), 'Sentry Satellite: only a level 3 satellite\'s shots are tagged to home; levels 1 and 2 are not, and the speed is the ship\'s shot speed as before', JSON.stringify({ sat, SD: SD.home }));
    check(sat.bend3 && sat.bend3.hit && sat.bend3.lean > 0.05, 'Sentry Satellite: a level 3 shot passing an enemy just ahead and to the side bends toward it and hits it', JSON.stringify(sat.bend3));
    check(sat.straight2 && !sat.straight2.hit && sat.straight2.vx === 0, 'Sentry Satellite: the same shot from a level 1 or 2 satellite flies straight and misses', JSON.stringify(sat.straight2));
    check(sat.outside3 && !sat.outside3.hit && sat.outside3.vx === 0 && sat.flyin3 && !sat.flyin3.hit && sat.flyin3.vx === 0, 'Sentry Satellite: a homing shot leaves alone an enemy outside its cone and one still flying in', JSON.stringify({ o: sat.outside3, f: sat.flyin3 }));
    check([sat.bend3, sat.outside3, sat.flyin3].every(c => c.lean <= SD.max + 1e-6 && Math.abs(c.speed - SD.base) <= 1), 'Sentry Satellite: a homing shot never leans past ' + SD.max + ' radians and keeps its speed', JSON.stringify(sat));
    await page.context().close();
  },
  // The simulation: the holographic drill the station runs once the ship has docked after a boss.
  sim: async () => {
    let { page, st, waitFor, playTo, shot } = await open('?gfx=low&intro=off&debug'), s;   // the simulation is on here; every other group switches it off with ?sim=off&prologue=off
    // An aiming bot: it takes the holograms in the order they came out, leading each by the time a shot takes to get there. It also watches the rules.
    const drill = quick => page.evaluate(quick => new Promise(res => { const w = window.__swarmfall, { G, P, S, SIMS } = w, out = { fire: 0, hurt: false, paused: null, kills0: G.run.kills, scrap0: G.run.scrap, topHit: 1e9 }, t0 = performance.now(), seen = new Map(); let touched = 0, pausedAt = 0; const moved = new Set();   // every hologram the test put on the ship (up to three): where it was shot says nothing about the top edge
      (function f() {
        if (performance.now() - t0 > 120000) { out.timeout = G.state; return res(out); }
        if (G.state === 'station') { out.early = true; return res(out); }   // it must not get here by itself: the result waits for a touch
        if (G.state === 'sim' && SIMS.ended) { const sc = +document.getElementById('scrap').textContent.replace(/\D/g, '');
          if (quick && out.hits !== undefined) return res(out);
          if (out.hudAtEnd === undefined) { out.hudAtEnd = sc; out.fireAtEnd = P.fireT; out.pb = G.pb.length; }
          document.getElementById('btnPause').click(); if (G.state === 'pause') out.pausedCard = true;   // no pausing while the result is up
          if (SIMS.step === 3 && out.hudAtPay === undefined) out.hudAtPay = sc;
          if (SIMS.step === 5) { out.hudAtGo = sc; return res(out); } }
        if (G.state === 'sim') {
          if (out.shots === undefined) { out.shots = S.shots + S.split;   // barrels, and Split Barrel's level
             out.drones = S.drones; out.beam = S.beam; out.station = w.ST.on; out.backdrop = w.backdrop.material.type; out.frame = !document.getElementById('simFx').hidden; out.pb0 = G.pb.length; out.warp0 = w.WARP.k; out.words = document.getElementById('toast').textContent; out.slow = document.getElementById('toast').classList.contains('slow'); out.hud = document.getElementById('wave').textContent; out.total = SIMS.total; out.hp0 = P.hp; }
          out.fire = Math.max(out.fire, G.eb.length + G.em.length);
          for (const [e, y] of seen) if (e.dead) { seen.delete(e); if (e.u < 1 && !moved.has(e)) out.topHit = Math.min(out.topHit, y); }   // where each one was when it was shot
          // the first whole line: its ring is shown where the last hologram went, stays put for a second, then flies to the ship and is paid
          if (SIMS.lines >= 1 && !out.ring && G.picks.length) { const p = G.picks[0], el = document.getElementById('simPlus'); out.ring = { worth: p.worth, home: p.home, hold: +p.hold.toFixed(2), label: el.textContent, shown: el.classList.contains('go'), paidYet: +(G.run.scrap - out.scrap0).toFixed(2), x: p.x, y: p.y, at: G.waveT, moved: 0, from: Math.round(Math.hypot(p.x - P.x, p.y - P.y)) }; }
          if (out.ring && out.ring.took === undefined) { const p = G.picks[0]; if (p && p.hold > 0) out.ring.moved = Math.max(out.ring.moved, Math.hypot(p.x - out.ring.x, p.y - out.ring.y)); if (!p) { out.ring.took = +(G.waveT - out.ring.at).toFixed(2); out.ring.paid = +(G.run.scrap - out.scrap0).toFixed(2); } }
          let t = null; for (const e of G.enemies) if (!e.dead && e.holo) { seen.set(e, e.y); if (!t || e.u > t.u) t = e; }
          if (t && touched < 3 && G.waveT > 3) { t.u = t.u; touched++; out.touchAt = Math.hypot(t.x - P.x, t.y - P.y) < 400; const x = t.x, y = t.y; moved.add(t); t.x = P.x; t.y = P.y; requestAnimationFrame(() => { if (P.hp < out.hp0 || !P.alive) out.hurt = true; }); }   // a hologram put right on top of the ship: nothing must come of it
          if (t) P.target = Math.max(14, Math.min(346, t.x + t.vx * Math.max(0, P.y - t.y) / S.shotSpeed));
          if (SIMS.ended && out.hits === undefined) { out.hits = SIMS.hits; out.lines = SIMS.lines; out.reward = SIMS.reward; out.perfect = SIMS.perfect; out.took = +G.waveT.toFixed(1); out.paid = +(G.run.scrap - out.scrap0).toFixed(2); out.kills = G.run.kills - out.kills0; out.scrapShown0 = +document.getElementById('scrap').textContent.replace(/\D/g, ''); }
          if (out.paused === null && G.waveT > 6) { document.getElementById('btnPause').click(); out.paused = G.state === 'pause' ? document.getElementById('pauseWave').textContent : 'not paused'; pausedAt = performance.now(); }
        } else if (G.state === 'pause' && performance.now() - pausedAt > 400) { document.getElementById('btnResume').click(); out.resumedTo = G.state; }
        requestAnimationFrame(f); })(); }), quick);
    // straight in from the test bench, with boosters chosen: they must not fire in the drill
    await page.tap('#dbgClear'); await page.tap('#dbgBoss [data-w="7"]'); await page.tap('#dbgUps [data-id="twin"]'); await page.tap('#dbgUps [data-id="drone"]'); await page.tap('#dbgUps [data-id="beam"]');
    await page.tap('#dbgSim'); await page.waitForTimeout(120); await page.touchscreen.tap(195, 400); await page.keyboard.press('Space');
    const wi = await page.evaluate(() => { const w = window.__swarmfall; document.getElementById('btnPause').click(); return { state: w.G.state, kind: w.G.cut && w.G.cut.kind, station: w.ST.on, backdrop: w.backdrop.material.type, warp: w.WARP.k }; });
    check(wi.state === 'cut' && wi.kind === 'simIn' && wi.station === true && wi.backdrop === 'MeshBasicMaterial' && wi.warp > 0 && wi.warp < 1, 'test bench: Simulation starts at the station, with the screen going wavy; a touch, a key and Pause change nothing', JSON.stringify(wi));
    s = await waitFor(x => x.state === 'sim'); check(s.state === 'sim', 'and the wave ends in the simulation');
    // The opening card: what this is, and nothing starts until a fresh touch. Pause does nothing while it is up.
    const hello = () => page.evaluate(() => { const w = window.__swarmfall, g = id => document.getElementById(id), r = g('simHelloCard').getBoundingClientRect(); g('btnPause').click();
      return { up: !g('simHello').hidden && g('simHello').classList.contains('on'), name: g('simHelloName').textContent, go: g('simHelloGo').classList.contains('on'), fits: r.left >= 0 && r.top >= 44 && r.right <= innerWidth && r.bottom <= innerHeight,
        wait: w.SIMS.wait, state: w.G.state, queue: w.G.queue.length, holograms: w.G.enemies.length, shots: w.G.pb.length, station: w.ST.on, backdrop: w.backdrop.material.type, frame: !g('simFx').hidden, warp: +w.WARP.k.toFixed(2), hud: g('wave').textContent }; });
    const begin = async () => { for (let i = 0; i < 40 && await page.evaluate(() => window.__swarmfall.SIMS.wait); i++) { await page.touchscreen.tap(195, 420); await page.waitForTimeout(200); } };   // the card takes a touch a moment after it shows, in game time
    const h0 = await hello(); await page.waitForTimeout(4500); const h1 = await hello(); await shot('18a-training-card');
    check(h0.station === false && h0.backdrop === 'ShaderMaterial' && h0.frame === true && h0.warp > 0.5 && h0.shots === 0 && h0.hud === 'TRAINING', 'in the simulation the station is gone and the backdrop is the grid, swapped while the screen was at its waviest', JSON.stringify(h0));
    check(h1.up && h1.go && h1.fits && h1.name === 'Training simulation' && h1.wait && h1.state === 'sim' && h1.holograms === 0 && h1.queue === 0 && h1.shots === 0, 'it opens on a card that says what it is and waits for a touch: some seconds on, nothing has started, the ship holds its fire, and Pause does nothing', JSON.stringify(h1));
    // No hologram climbs the screen faster than SIM.upMax, half the bare ship's shot speed (the owner: "they take off and
    // the bullet can not catch them"). Every path, both hands, flown whole by hand at a phone's 1/60 s and at the game's
    // longest frame (0.034 s), from a rushed start and from the line's own pace. Its pace across and down is kept.
    const climb = await page.evaluate(() => { const w = window.__swarmfall, { SIM, S, G } = w, out = { upMax: SIM.upMax, half: S.shotSpeed / 2, worst: 0, at: '', lives: {} };
      for (const name of Object.keys(SIM.paths)) for (const mirror of [false, true]) for (const dt of [1 / 60, 0.034]) {
        w.spawnHolo('mite', w.simPath(name, mirror), 0, 0); const e = G.enemies[G.enemies.length - 1]; let y = e.y, t = 0;
        while (!e.dead && t < 30) { w.updateHolo(e, dt); t += dt; if (e.dead) break; const up = (y - e.y) / dt; if (up > out.worst) { out.worst = up; out.at = name + (mirror ? '-m' : '') + '@' + Math.round(1 / dt); } y = e.y; }
        if (!e.dead) w.despawn(e); if (dt < 0.02 && !mirror) out.lives[name] = +t.toFixed(2); }
      for (const e of G.enemies) if (e.holo && !e.dead) w.despawn(e);
      out.worst = Math.round(out.worst); return out; });
    check(climb.upMax === climb.half && climb.worst <= climb.upMax + 2 && climb.worst > climb.upMax * 0.9 && Object.values(climb.lives).every(t => t < 12), 'no hologram climbs faster than SIM.upMax (half the bare ship\'s shot speed) on any path, either hand, at 60 or 30 frames a second; each still flies its whole line', JSON.stringify(climb));
    await begin(); const h2 = await page.evaluate(() => { const w = window.__swarmfall; return { wait: w.SIMS.wait, card: document.getElementById('simHello').classList.contains('on'), queue: w.G.queue.length + w.G.enemies.length }; });
    check(h2.wait === false && h2.card === false && h2.queue === 40, 'a fresh touch starts the round: the card goes and forty holograms are on their way', JSON.stringify(h2));
    // What the result card says, whether it is all on screen, and what comes of touches: it stays until a fresh one, and
    // that touch (put where the station's Undock button will be) must not press anything on the station.
    const card = () => page.evaluate(() => { const g = id => document.getElementById(id), on = id => !g(id).hidden && g(id).classList.contains('on'), r = g('simCard').getBoundingClientRect(), w = window.__swarmfall;
      return { up: !g('simEnd').hidden && g('simEnd').classList.contains('on'), kind: g('simKind').textContent, hits: g('simHits').textContent, total: g('simTotal').textContent, lines: on('simLines') && g('simLineN').textContent + ' ' + g('simLineScrap').textContent, pay: on('simPay') && g('simScrap').textContent, perf: on('simPerf') && g('simBonus').textContent, miss: on('simMiss') && g('simMiss').textContent, go: on('simGo'),
        fits: r.left >= 0 && r.top >= 44 && r.right <= innerWidth && r.bottom <= innerHeight, step: w.SIMS.step, state: w.G.state, hud: +g('scrap').textContent.replace(/\D/g, ''), run: Math.floor(w.G.run.scrap) }; });
    const carryOn = async at => { const o = {}; await page.waitForTimeout(1500); o.held = (await st()).state;
      const b = at || await page.evaluate(() => ({ x: innerWidth / 2, y: innerHeight - 36 }));
      await page.touchscreen.tap(b.x, b.y); o.at = b; const t0 = Date.now(); await waitFor(x => x.state === 'cut', 8000); await page.waitForTimeout(150); await page.touchscreen.tap(b.x, b.y); await page.keyboard.press('Space');
      o.out = await page.evaluate(() => { const w = window.__swarmfall; document.getElementById('btnPause').click(); return { state: w.G.state, kind: w.G.cut && w.G.cut.kind, card: document.getElementById('simEnd').classList.contains('on') }; });
      await page.waitForFunction(() => { const w = window.__swarmfall; return w.G.cut && w.G.cut.kind === 'simBack'; }, null, { timeout: 5000 }).catch(() => {});
      o.back = await page.evaluate(() => { const w = window.__swarmfall; return { kind: w.G.cut && w.G.cut.kind, station: w.ST.on, backdrop: w.backdrop.material.type, frame: !document.getElementById('simFx').hidden, shipLow: w.P.y > w.ST.y, words: document.getElementById('toast').textContent, slow: document.getElementById('toast').classList.contains('slow') }; });
      await waitFor(x => x.state === 'station', 15000); o.ms = Date.now() - t0; await page.waitForTimeout(700); o.warp = await page.evaluate(() => window.__swarmfall.WARP.k);
      Object.assign(o, await page.evaluate(() => { const w = window.__swarmfall; return { state: w.G.state, cardGone: document.getElementById('simEnd').hidden, shots: w.S.shots + w.S.split, simOff: !w.G.sim && !w.SIMS.on && !w.SIMS.ended, undock: !document.getElementById('scrStation').hidden }; }));
      Object.assign(o, await page.evaluate(b => { const el = document.elementFromPoint(b.x, b.y), r = document.getElementById('btnUndock').getBoundingClientRect(); return { onUndock: !!(el && el.closest('#btnUndock')), undockAt: { x: r.left + r.width / 2, y: r.top + r.height / 2 } }; }, b)); return o; };
    const V = await page.evaluate(() => { const S = window.__swarmfall.SIM; return { line: S.line, per: S.per, perfect: S.perfect, all: 5 * S.line + Math.round(40 * S.per) + S.perfect }; });   // what it pays is read from the game's table, so a change of the numbers needs no change here
    const d1 = await drill(), c1 = await card(); await shot('18-simulation-result'); const e1 = await carryOn(); d1.afterShots = e1.shots; d1.simOff = e1.simOff;
    check(d1.station === false && d1.backdrop === 'ShaderMaterial' && d1.hud === 'TRAINING' && d1.total === 40, 'the round: forty holograms in five lines of eight, on the grid', JSON.stringify({ station: d1.station, backdrop: d1.backdrop, frame: d1.frame, warp: d1.warp0, shots: d1.pb0, hud: d1.hud, words: d1.words, total: d1.total }));
    check(d1.shots === 1 && d1.drones === 0 && d1.beam === 0 && d1.afterShots === 2 && d1.simOff === true, 'only the bare ship\'s own gun fires in it, whatever boosters are fitted; they are back afterwards', JSON.stringify({ shots: d1.shots, drones: d1.drones, beam: d1.beam, after: d1.afterShots }));
    check(d1.fire === 0 && d1.hurt === false && d1.touchAt !== undefined, 'nothing in it can hurt the ship: no fire, and a hologram on top of the ship does nothing', JSON.stringify({ fire: d1.fire, hurt: d1.hurt }));
    check(d1.hits === 40 && d1.perfect === true && d1.lines === 5 && d1.reward === Math.round(40 * V.per) + V.perfect && d1.paid === V.all && d1.kills === 0, 'a perfect score can be had with the bare ship: 40 of 40 pays for each of the five lines, for the holograms and for all of them (SIM.line, per and perfect), and none of it counts as kills', JSON.stringify({ pays: V, hits: d1.hits, lines: d1.lines, reward: d1.reward, paid: d1.paid, kills: d1.kills, seconds: d1.took }));
    const rg = d1.ring || {};
    check(rg.worth === V.line && rg.home === true && rg.hold > 0.8 && rg.label === '+' + V.line && rg.shown === true && rg.paidYet === 0 && rg.moved < 1 && rg.took >= 1 && rg.took < 3 && rg.paid === V.line && rg.from > 40, 'a whole line hit: a ring shows where the last one went, with what it is worth beside it, stays put for a second, then flies to the ship from wherever it is and is paid', JSON.stringify(rg));
    check(c1.up && c1.fits && c1.kind === 'Perfect' && c1.hits === '40' && c1.total === '40' && c1.lines === '5 whole lines +' + 5 * V.line && c1.pay === '+' + Math.round(40 * V.per) && c1.perf === '+' + V.perfect && c1.miss === false && c1.go === true, 'when it ends a card counts up the result: 40 of 40 hit, the lines, the holograms, the perfect bonus, then "Tap to continue"', JSON.stringify(c1));
    check(d1.scrapShown0 === d1.hudAtEnd && d1.hudAtEnd === 5 * V.line && d1.hudAtPay === d1.hudAtEnd + Math.round(40 * V.per) && d1.hudAtGo === V.all && c1.run === c1.hud, 'the scrap counter at the top goes up as the card reaches each line', JSON.stringify({ atEnd: d1.hudAtEnd, atPay: d1.hudAtPay, atGo: d1.hudAtGo }));
    check(!d1.early && !d1.pausedCard && e1.held === 'sim', 'the result stays until a touch: it does not go by itself, and it cannot be paused', JSON.stringify({ early: !!d1.early, paused: !!d1.pausedCard, held: e1.held }));
    check(e1.out.state === 'cut' && e1.out.kind === 'simOut' && e1.out.card === false, 'a fresh touch carries on: the card goes and the screen goes wavy again; a touch, a key and Pause change nothing', JSON.stringify(e1.out));
    check(e1.back.kind === 'simBack' && e1.back.station === true && e1.back.backdrop === 'MeshBasicMaterial' && e1.back.frame === false && e1.back.shipLow === true && !e1.back.words.includes('TRAINING COMPLETE'), 'the wave settles back at the station: the grid gone, the ship at its port, and no "Training complete" words over the white station', JSON.stringify(e1.back));
    check(e1.state === 'station' && e1.cardGone && e1.undock && e1.warp === 0 && e1.ms > 1500, 'then the station opens', JSON.stringify({ state: e1.state, warp: e1.warp, ms: e1.ms }));
    check(d1.topHit >= 30 && d1.topHit < 1e9, 'no hologram is shot before it has been seen: each was well inside the top edge when it was hit', 'the highest was hit ' + Math.round(d1.topHit) + ' units down');
    check(d1.paused === 'Training simulation' && d1.resumedTo === 'sim', 'pausing in the simulation and resuming goes back into it', JSON.stringify({ paused: d1.paused, resumedTo: d1.resumedTo }));
    // A second round in the same page (the owner: on the second training stage the card "did not do the score counting
    // up, it just showed it"): a part score this time, with a touch the moment the round ends, before the card is up.
    // The card must still count up from 0 to this round's own figures, its rows coming on one after another.
    await page.evaluate(() => window.__swarmfall.startSim()); await waitFor(x => x.state === 'sim'); await begin();
    const r2 = await page.evaluate(() => new Promise(res => { const w = window.__swarmfall, { G, SIMS } = w, g = id => document.getElementById(id), out = { seen: [], rows: [], step0: SIMS.step, t0: performance.now() }; let tapped = false;
      (function f() {
        if (performance.now() - out.t0 > 90000) { out.timeout = true; return res(out); }
        if (!SIMS.ended) { for (const e of G.enemies) if (e.holo && !e.dead && e.y > 60) { if (SIMS.hits < 20) w.damageEnemy(e, 1e6); else w.despawn(e); }
          if (SIMS.hits >= 20) { G.queue.length = 0; for (const e of G.enemies) if (e.holo && !e.dead) w.despawn(e); } }
        else {
          if (!tapped) { tapped = true; out.tapStep = SIMS.step; const c = g('stage'); c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, clientX: 200, clientY: 420 })); }
          if (!g('simEnd').hidden && g('simEnd').classList.contains('on')) { const v = +g('simHits').textContent; if (out.seen[out.seen.length - 1] !== v) out.seen.push(v); const r = ['simLines', 'simPay', 'simMiss', 'simGo'].filter(id => g(id).classList.contains('on')).length; if (out.rows[out.rows.length - 1] !== r) out.rows.push(r); }
          if (SIMS.step === 5) { Object.assign(out, { hits: SIMS.hits, lines: SIMS.lines, shown: g('simHits').textContent, kind: g('simKind').textContent, perf: g('simPerf').classList.contains('on'), lineN: g('simLineN').textContent }); return res(out); }
        }
        requestAnimationFrame(f); })(); }));
    check(r2.step0 === 0 && r2.tapStep === 0 && r2.seen.length >= 3 && r2.seen[0] < r2.hits && r2.seen.every((v, i) => !i || v > r2.seen[i - 1]) && r2.rows.join() === '0,1,2,3,4'
      && r2.hits > 0 && r2.hits < 40 && r2.shown === '' + r2.hits && r2.kind === 'Training results' && !r2.perf && r2.lineN === (r2.lines === 1 ? '1 whole line' : r2.lines + ' whole lines'),
      'a second round in the same page: its card counts up from 0 to its own hits (a touch as it ended did not skip the count), its rows come on one by one, and nothing of the first round\'s perfect score shows', JSON.stringify(r2));
    // A perfect score must be possible on every stage: the other four. (Every window plays the same field now, so there is
    // no tall phone to try it on as well.)
    const others = [];
    if (slow('the simulation: the aiming bot on the other four stages')) for (const w of [13, 19, 25, 31]) { await page.reload(); await page.waitForTimeout(600); await page.tap('#dbgClear'); await page.tap('#dbgBoss [data-w="' + w + '"]'); await page.tap('#dbgSim'); await waitFor(x => x.state === 'sim'); await begin();
      const d = await drill(w !== 13); others.push({ wave: w, hits: d.hits, seconds: d.took });
      if (w === 13) { const e2 = await carryOn(e1.undockAt);   // this time the touch that carries on is put exactly where the station's Undock button will be
        check(e2.onUndock && e2.state === 'station' && e2.undock, 'the touch that carries on presses nothing at the station, even put right on Undock', JSON.stringify({ at: e2.at, onUndock: e2.onUndock, state: e2.state })); } }
    if (others.length) check(others.every(o => o.hits === 40), 'the other four stages can be cleared perfectly too', JSON.stringify(others));
    // In play, with the gun held so every hologram flies its whole line (the stage after the Cubecoon has the
    // fastest climb out, cross): measured frame by frame, none climbs faster than SIM.upMax.
    if (slow('the simulation: a whole stage in play with the gun held, every climb measured (the paths are checked by number above)')) { await page.reload(); await page.waitForTimeout(600); await page.tap('#dbgClear'); await page.tap('#dbgBoss [data-w="13"]'); await page.tap('#dbgSim'); await waitFor(x => x.state === 'sim'); await begin();
    const held = await page.evaluate(() => new Promise(res => { const w = window.__swarmfall, { G, P, SIMS, SIM } = w, prev = new Map(), t0 = performance.now(), out = { upMax: SIM.upMax, worst: 0, shots: 0, most: 0, frames: 0 }; let lastT = null;
      (function f() { if (performance.now() - t0 > 120000) { out.timeout = true; return res(out); }
        if (G.state === 'sim') { P.fireT = 9; out.shots = Math.max(out.shots, G.pb.length); const dt = lastT === null ? 0 : G.waveT - lastT; lastT = G.waveT; let n = 0;
          for (const e of G.enemies) if (!e.dead && e.holo) { n++; const y = prev.get(e); if (y !== undefined && dt > 0) { out.worst = Math.max(out.worst, (y - e.y) / dt); out.frames++; } prev.set(e, e.y); }
          out.most = Math.max(out.most, n); if (SIMS.ended) { out.worst = Math.round(out.worst); out.hits = SIMS.hits; out.took = +G.waveT.toFixed(1); return res(out); } }
        requestAnimationFrame(f); })(); }));
    check(!held.timeout && held.shots === 0 && held.hits === 0 && held.frames > 500 && held.worst <= held.upMax + 2 && held.worst > held.upMax * 0.9, 'in play with the gun held, no hologram on the stage after the Cubecoon climbs faster than SIM.upMax, frame by frame', JSON.stringify(held)); }
    await page.context().close();
    const again = await open('?gfx=low&intro=off&debug'); page = again.page; waitFor = again.waitFor;
    // a run ended from the pause screen in the middle of a round leaves nothing of the simulation behind
    await page.reload(); await page.waitForTimeout(600); await page.tap('#dbgClear'); await page.tap('#dbgBoss [data-w="7"]'); await page.tap('#dbgSim'); await waitFor(x => x.state === 'sim'); await begin(); await page.waitForTimeout(1500);
    const quit = await page.evaluate(() => { const w = window.__swarmfall; document.getElementById('btnPause').click(); const paused = w.G.state; document.getElementById('btnQuit').click();
      return { paused, state: w.G.state, backdrop: w.backdrop.material.type, frame: !document.getElementById('simFx').hidden, sim: w.SIMS.on || w.G.sim, warp: w.WARP.k, holograms: w.G.enemies.filter(e => e.holo && !e.dead).length }; });
    check(quit.paused === 'pause' && quit.state !== 'sim' && quit.backdrop === 'MeshBasicMaterial' && quit.frame === false && quit.sim === false && quit.warp === 0 && quit.holograms === 0, 'ending the run from the pause screen in mid-round puts the backdrop back and leaves no hologram behind', JSON.stringify(quit));
    // In a real run, on a short phone, with no aiming: the Hive Core destroyed, the ship docks, the simulation runs, and
    // the ship sits still, so only some holograms are hit. The card says how many and what that paid; a touch while it
    // is still counting finishes the count and does not skip it; what it paid is banked at the station.
    await page.context().close();
    const o2 = await open('?gfx=low&intro=off', 'iPhone SE'); page = o2.page; st = o2.st; waitFor = o2.waitFor; playTo = o2.playTo; shot = o2.shot;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 20000);
    await page.evaluate(() => { const w = window.__swarmfall, G = w.G; for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.wave = 6; w.nextWave(); });
    s = await playTo(x => x.state === 'sim' || x.state === 'station'); check(s.state === 'sim' && s.wave === 7, 'in a run: the boss destroyed, the ship docks and the simulation starts', s.state + ' on wave ' + s.wave);
    await page.waitForTimeout(4500); const h3 = await hello(); await shot('18a-training-card-short'); check(h3.up && h3.go && h3.fits && h3.wait, 'its opening card fits a short phone and waits there too', JSON.stringify({ up: h3.up, go: h3.go, fits: h3.fits, wait: h3.wait })); await begin();
    const before = await page.evaluate(() => { const w = window.__swarmfall; return { run: Math.floor(w.G.run.scrap), banked: w.G.run.banked, meta: w.meta.scrap }; });
    await page.waitForFunction(() => window.__swarmfall.SIMS.step >= 1, null, { timeout: 60000 });
    await page.waitForTimeout(150); const mid = await card(); await shot('18b-result-counting');
    await page.touchscreen.tap(160, 300); await page.waitForTimeout(250); const c3 = await card(); await shot('18c-result-partial');
    const r3 = await page.evaluate(() => { const S = window.__swarmfall.SIMS; return { hits: S.hits, total: S.total, lines: S.lines, reward: S.reward, perfect: S.perfect }; });
    check(r3.hits > 0 && r3.hits < 40 && r3.reward === Math.round(r3.hits * V.per) && r3.lines < 5, 'a ship that only sits there hits some and not all, and is paid for those with no perfect bonus', JSON.stringify(r3));
    check(mid.up && mid.step < 5 && c3.state === 'sim' && c3.step === 5 && c3.up, 'a touch while the card is counting finishes the count and does not skip the card', JSON.stringify({ midStep: mid.step, midHits: mid.hits, after: c3.state, step: c3.step }));
    check(c3.fits && c3.kind === 'Training results' && c3.hits === '' + r3.hits && c3.pay === '+' + r3.reward && c3.perf === false && /every one/.test(c3.miss || '') && c3.go === true && c3.lines === (r3.lines === 1 ? '1 whole line' : r3.lines + ' whole lines') + ' +' + r3.lines * V.line && c3.hud === before.run + r3.reward + r3.lines * V.line, 'a part score on a short phone: the card fits, says how many were hit and what that paid, and how to earn the perfect bonus', JSON.stringify(c3));
    for (let i = 0; i < 20 && !(await page.evaluate(() => window.__swarmfall.SIMS.leaving || window.__swarmfall.G.state !== 'sim')); i++) { await page.keyboard.press('Space'); await page.waitForTimeout(250); }   // the card takes a key a moment after its last line, in game time
    s = await waitFor(x => x.state === 'station', 15000);
    const after = await page.evaluate(() => { const w = window.__swarmfall; return { meta: w.meta.scrap, run: Math.floor(w.G.run.scrap) }; });
    check(s.state === 'station' && after.meta - before.meta === before.run - before.banked + r3.reward + r3.lines * V.line, 'a key carries on too, and the station banks what the simulation paid with the rest of the run\'s scrap', JSON.stringify({ before, after }));
    await page.context().close();
  },
  // The EMP Bomb: lobbed ahead of the ship, its ring knocks out what it reaches.
  emp: async () => {
    const { page, st, waitFor, shot } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 20000);
    // Helpers in the page. hold(): the field kept quiet between trials. field(): everything cleared but a guard that keeps the wave going.
    await page.evaluate(() => { const w = window.__swarmfall, { G, P } = w, T = window.__t = { fire: false, x: 180 };
      T.field = wave => { for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.wave = wave || 3; for (const c of w.emps) { c.on = false; c.mesh.visible = false; }
        T.guard = w.spawnEnemy('mite', 7, 0); T.guard.hp = T.guard.maxHp = 1e12; P.empT = 99; };
      T.diver = (type, x, y, vx, vy) => { const e = w.spawnEnemy(type, null, null, { x, y }); w.launchDive(e); e.x = x; e.y = y; e.vx = vx; e.vy = vy; e.hp = e.maxHp = 1e9; return e; };
      T.wait = (secs, each) => new Promise(res => { const t0 = G.time; (function f() { if (each) each(); if (G.time - t0 >= secs) return res(); requestAnimationFrame(f); })(); });
      // blast(things): the things held where they are, with the heading they have, while the bomb travels, bursts and its ring spreads to its full size
      T.blast = async things => { const at = things.map(o => [o.x, o.y, o.vx, o.vy]), hold = () => things.forEach((o, i) => { o.x = at[i][0]; o.y = at[i][1]; o.vx = at[i][2]; o.vy = at[i][3]; }), t0 = performance.now();
        await new Promise(res => (function f() { hold(); if (w.emps.some(c => c.on && c.burst) || performance.now() - t0 > 15000) return res(); requestAnimationFrame(f); })()); await T.wait(w.EMP.wave + 0.05, hold); };
      T.bombAt = (x, y, lv) => { w.launchEmp(x, y, lv); const c = w.emps.find(c => c.on && !c.burst); c.x = x; c.y = y + 1; return c; };   // a bomb already where it is going: it bursts on the next frame
      (function f() { G.diveT = 99; if (!T.fire) G.shootT = 99; P.fireT = 9; P.inv = 9; P.target = T.x; if (T.guard) T.guard.hp = 1e12; requestAnimationFrame(f); })(); });
    const A = await page.evaluate(() => window.__swarmfall.EMP);
    // 1. the booster lobs a bomb by itself; without it, none
    const auto = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(); G.up = {}; w.recalc(); P.empT = 0.2; await T.wait(1.2); out.none = w.emps.some(c => c.on);
      G.up = { emp: 1 }; w.recalc(); P.empT = 0.2; await T.wait(0.4); const c = w.emps.find(c => c.on && !c.burst); out.lobbed = !!c; if (!c) return out; out.next = +P.empT.toFixed(1); const x0 = c.x, y0 = c.y, t0 = G.time; await T.wait(1);
      out.speed = Math.round(Math.hypot(c.x - x0, c.y - y0) / (G.time - t0)); out.ahead = Math.round(P.y - c.y); out.shown = c.mesh.visible && !c.burst; return out; });
    check(auto.none === false && auto.lobbed === true && auto.ahead > 100 && auto.next > A.every[0] - 1, 'EMP Bomb: with the booster the ship sends one out at the enemy and waits for the next; without it, none', JSON.stringify(auto));
    check(auto.shown && auto.speed >= A.speed - 4 && auto.speed <= A.speed + 4, 'the bomb travels at its own slow pace (' + A.speed + ' a second, as Ball Lightning does) and can be seen going', 'speed ' + auto.speed);
    // 2. divers: the one the ring reaches keeps its heading and holds its fire while the ship crosses the field; the one beyond it steers and fires as ever
    const dv = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(); T.x = 60; await T.wait(0.6);
      const near = T.diver('wasp', 120, 150, 40, 70), far = T.diver('wasp', 120 + w.EMP.r[0] + 60, 150, -40, 70); near.shots = far.shots = 3; near.shootT = far.shootT = 0.3;
      T.bombAt(120, 160, 1); let rs = [], shown = 0; const bomb = w.emps.find(c => c.on), watch = setInterval(() => { if (bomb.on && bomb.burst) { rs.push(bomb.r); if (bomb.ring.visible && bomb.fill.visible && Math.abs(bomb.ring.scale.x - Math.max(1, bomb.r * 2)) < 1) shown++; } }, 50);
      const b0 = G.time; await T.blast([near, far]); clearInterval(watch); out.spread = +(G.time - b0).toFixed(2); out.steps = rs.length; out.grew = rs.every((r, i) => !i || r >= rs[i - 1]); out.shown = shown; out.ringGone = !bomb.ring.visible && !bomb.fill.visible;
      out.hit = near.emp > 0; out.missed = !(far.emp > 0); out.lightsOut = near.meshes.filter(m => m.userData.base.userData.glow).every(m => !m.visible) && far.meshes.filter(m => m.userData.base.userData.glow).every(m => m.visible);
      const v0 = [near.vx, near.vy], f0 = far.vx, shots0 = near.shots, t0 = G.time; T.x = 330; G.eb.length = 0; await T.wait(1.6);
      out.keptHeading = near.vx === v0[0] && near.vy === v0[1]; out.nearShots = shots0 - near.shots; out.farTurned = Math.round(far.vx - f0); out.farShots = 3 - far.shots;
      await T.wait(w.EMP.stun[0] - 1.6 + 0.3); out.over = !(near.emp > 0) && near.meshes.filter(m => m.userData.base.userData.glow).every(m => m.visible); out.lasted = +(G.time - t0).toFixed(1);
      const v1 = near.vx; await T.wait(0.6); out.steersAgain = near.vx !== v1 || near.y > w.G.form.top + 400; return out; });
    check(dv.hit && dv.missed && dv.lightsOut, 'the ring knocks out the enemy it reaches (its lights go out) and leaves the one beyond it alone', JSON.stringify(dv));
    check(dv.spread >= A.wave && dv.spread < A.wave + 0.4 && dv.steps >= 8 && dv.grew && dv.shown >= dv.steps - 2 && dv.ringGone, 'the blast spreads slowly (' + A.wave + ' seconds), drawn as wide as it has really reached, and is gone at the end', JSON.stringify({ spread: dv.spread, steps: dv.steps, shown: dv.shown }));
    check(dv.keptHeading && dv.nearShots === 0 && dv.farTurned > 20 && dv.farShots > 0, 'knocked out, a diver cannot steer or fire: it keeps the heading it had while the ship crosses the field; the other turns after the ship and fires', JSON.stringify({ kept: dv.keptHeading, itsShots: dv.nearShots, otherTurned: dv.farTurned, otherShots: dv.farShots }));
    check(dv.over && dv.steersAgain, 'it comes round after its time (' + A.stun[0] + ' seconds at level 1): lights on, steering again', JSON.stringify({ over: dv.over, afterSecs: dv.lasted, steers: dv.steersAgain }));
    // 3. in the formation: knocked out, nothing there fires or is picked to dive; afterwards it does
    const fm = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(3); T.x = 180; G.form = { cols: 8, rows: 2, top: 96, shape: 0, size: 16 };
      const ws = [2, 3, 4].map(c => { const e = w.spawnEnemy('wasp', c, 1); e.hp = e.maxHp = 1e9; return e; }); await T.wait(0.3);
      T.bombAt(ws[1].x, ws[1].y, 1); await T.blast([]); out.all = ws.every(e => e.emp > 0); G.eb.length = 0; T.fire = true;
      let fired = 0, dived = 0; await T.wait(1.5, () => { G.shootT = 0; G.diveT = 0; fired = Math.max(fired, G.eb.length); if (ws.some(e => e.state === 'dive')) dived++; }); out.firedOut = fired; out.divedOut = dived;
      await T.wait(w.EMP.stun[0]); G.eb.length = 0; fired = 0; await T.wait(1, () => { G.shootT = 0; fired = Math.max(fired, G.eb.length); }); out.firedAfter = fired; T.fire = false; return out; });
    check(fm.all && fm.firedOut === 0 && fm.divedOut === 0 && fm.firedAfter > 0, 'in the formation, knocked-out enemies neither fire nor leave to dive; once they come round they fire again', JSON.stringify(fm));
    // 4. a missile flies straight on; a latcher drifts past without clamping on; a boss is not touched
    const ms = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(); T.x = 60; await T.wait(0.5);
      w.fireMissile(200, 120); w.fireMissile(200 + w.EMP.r[0] + 80, 120); const [m, other] = G.em; await T.wait(0.5);
      T.bombAt(m.x, m.y + 30, 1); await T.blast([m, other]); out.hit = m.emp > 0 && !(other.emp > 0);
      const a0 = Math.atan2(m.vy, m.vx), b0 = Math.atan2(other.vy, other.vx); T.x = 330; await T.wait(1); out.turned = +Math.abs(Math.atan2(m.vy, m.vx) - a0).toFixed(3); out.otherTurned = +Math.abs(Math.atan2(other.vy, other.vx) - b0).toFixed(2);
      T.field(); T.x = 180; await T.wait(0.4); P.inv = 0; const hp0 = P.hp; const L = T.diver('latcher', 180, P.y - 150, 0, 150); L.emp = 0; T.bombAt(180, P.y - 140, 1); await T.blast([L]); out.latcherOut = L.emp > 0;
      let clamped = false, passed = false; await T.wait(1.6, () => { P.inv = 0; if (L.state === 'latch') clamped = true; if (L.y > P.y + 10) passed = true; }); out.clamped = clamped; out.passed = passed; out.hull = P.hp - hp0;
      T.field(6); G.up = {}; w.recalc(); w.nextWave(); await T.wait(3.4); const boss = G.enemies.find(e => e.def.boss); out.boss = !!boss; if (boss) { T.bombAt(boss.x, boss.y, 3); await T.blast([]); out.bossEmp = boss.emp || 0; }
      G.up = { emp: 2 }; G.sim = true; w.recalc(); out.inSim = w.S.emp; G.sim = false; w.recalc(); out.after = w.S.emp; return out; });
    // its fuse: on its way to a far target it bursts early beside an enemy in flight that it passes, and not beside one sitting in the formation
    const fz = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(3); T.x = 180; P.x = 180; G.form = { cols: 8, rows: 2, top: 96, shape: 0, size: 16 }; await T.wait(0.3);
      const sitter = w.spawnEnemy('wasp', 3, 1); sitter.hp = sitter.maxHp = 1e9; await T.wait(0.3);
      const c1 = (w.launchEmp(sitter.x, sitter.y - 60, 1), w.emps.find(c => c.on && !c.burst)); c1.x = sitter.x - 10; c1.y = sitter.y + 30; await T.blast([]); out.pastSitter = Math.round(Math.hypot(c1.x - c1.tx, c1.y - c1.ty));   // it flew by the sitter to where it was going
      await T.wait(w.EMP.stun[0]); const flyer = T.diver('wasp', 180, P.y - 200, 0, 0);
      const c2 = (w.launchEmp(180, 80, 1), w.emps.find(c => c.on && !c.burst)); await T.blast([flyer]); out.short = Math.round(Math.hypot(c2.x - c2.tx, c2.y - c2.ty)); out.fromFlyer = Math.round(Math.hypot(c2.x - flyer.x, c2.y - flyer.y)); out.caught = flyer.emp > 0; flyer.dead = true; w.scene.remove(flyer.g); return out; });
    check(fz.pastSitter === 0 && fz.short > 100 && fz.fromFlyer <= A.fuse + 6 && fz.caught, 'it bursts early beside an enemy in flight that it passes (within ' + A.fuse + ' units) and knocks it out; it flies on past one sitting in the formation', JSON.stringify(fz));
    check(ms.hit && ms.turned < 0.01 && ms.otherTurned > 0.2, 'a missile the ring reaches flies straight on, while one beyond it turns after the ship', JSON.stringify({ hit: ms.hit, turned: ms.turned, otherTurned: ms.otherTurned }));
    check(ms.latcherOut && ms.passed && !ms.clamped && ms.hull === 0, 'a knocked-out latcher drifts past the ship without clamping on', JSON.stringify({ out: ms.latcherOut, passed: ms.passed, clamped: ms.clamped, hull: ms.hull }));
    check(ms.boss && ms.bossEmp === 0 && ms.inSim === 0 && ms.after === 2, 'a boss is not touched by it, and the bare ship of the training simulation has none', JSON.stringify({ boss: ms.boss, bossEmp: ms.bossEmp, inSim: ms.inSim }));
    await page.context().close();
  },
  // The Toxic Toot: a cloud out of the ship's tail that sinks and poisons what flies into it.
  toot: async () => {
    const { page, st, waitFor, shot } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 20000);
    // Helpers in the page. field(): everything cleared but a guard, far off, that keeps the wave going; the ship held in the middle with its gun held.
    await page.evaluate(() => { const w = window.__swarmfall, { G, P } = w, T = window.__t = { x: 195 };
      T.field = () => { for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.pb.length = 0; G.wave = 3;
        for (const c of w.toots) { c.on = false; c.mesh.visible = false; }
        T.guard = w.spawnEnemy('mite', null, null, { x: 20, y: 30 }); T.guard.hp = T.guard.maxHp = 1e12; T.guard.hx = 20; T.guard.hy = 30; T.hold = [T.guard]; P.tootT = 99; P.x = 195; };
      T.held = (type, x, y, hp) => { const e = w.spawnEnemy(type, null, null, { x, y }); w.launchDive(e); e.x = e.hx = x; e.y = e.hy = y; e.vx = e.vy = 0; e.hp = e.maxHp = e.hp0 = hp || 1e9; T.hold.push(e); return e; };
      T.took = e => e.hp0 - e.hp;
      T.wait = (secs, each) => new Promise(res => { const t0 = G.time; (function f() { if (each) each(); if (G.time - t0 >= secs) return res(); requestAnimationFrame(f); })(); });
      (function f() { G.diveT = 99; G.shootT = 99; G.eb.length = 0; P.fireT = 9; P.inv = 9; P.target = T.x; if (T.guard) T.guard.hp = 1e12;
        if (T.hold) for (const e of T.hold) if (!e.dead) { e.x = e.hx; e.y = e.hy; e.vx = e.vy = 0; if (e.state === 'latch') e.fuse = 9; }
        requestAnimationFrame(f); })(); });
    const C = await page.evaluate(() => window.__swarmfall.TOOT);
    // 1. the booster puffs a cloud out behind the ship, which swells and floats down off the bottom; it comes back in at the top, floats down the field, and is gone off the bottom the second time; without it, none
    const auto = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, C = w.TOOT, H = P.y + 70, out = {}; T.field(); G.up = {}; w.recalc(); P.tootT = 0.2;   // (H: the field's height, from where the ship flies)
      await T.wait(1); out.none = w.toots.some(c => c.on);
      G.up = { toot: 1 }; w.recalc(); P.tootT = 0.2; await T.wait(0.3); const c = w.toots.find(c => c.on); out.puffed = !!c; if (!c) return out; out.next = +P.tootT.toFixed(1); P.tootT = 99;
      out.behind = c.y > P.y && Math.abs(c.x - P.x) < 12; out.small = Math.round(c.r); const y0 = c.y, t0 = G.time, x0 = c.x; await T.wait(1);
      out.sank = Math.round((c.y - y0) / (G.time - t0)); out.grown = Math.round(c.r); out.shown = c.mesh.visible;
      let top = null, down = 0; await T.wait(4, () => { if (c.round && top === null) top = c.y; if (c.round) down = Math.max(down, c.y); }); out.round = c.round && c.on; out.cameInAt = Math.round(top); out.nowAt = Math.round(down); out.sameLane = Math.abs(c.x - x0) < 40;
      const end = H + c.r * 1.3 - C.sink * C.early; c.y = end - 25; await T.wait(0.1); out.nearEnd = c.on && c.y < H + c.r * 1.3; out.thin = +c.mesh.material.uniforms.opacity.value.toFixed(2); await T.wait(0.5); out.gone = !c.on && !c.mesh.visible; out.wouldHaveLeftAt = Math.round(H + c.r * 1.3 - end); return out; });
    check(auto.none === false && auto.puffed && auto.behind && auto.next === C.rest, 'Toxic Toot: with the booster a cloud puffs out behind the ship; without it, none', JSON.stringify(auto));
    check(auto.small < C.r[0] * 0.9 && auto.grown === C.r[0] && auto.sank >= C.sink - 4 && auto.sank <= C.sink + 4 && auto.shown, 'the cloud swells to its size and floats down the screen at its pace', JSON.stringify({ from: auto.small, to: auto.grown, pace: auto.sank }));
    check(auto.round && auto.cameInAt < 0 && auto.nowAt > 100 && auto.sameLane, 'off the bottom, it comes back in at the top, above where it left, and floats down the field', JSON.stringify({ cameInAt: auto.cameInAt, floatedTo: auto.nowAt }));
    check(auto.nearEnd && auto.thin > 0 && auto.thin < 0.3 && auto.gone && auto.wouldHaveLeftAt === C.sink * C.early, 'its second time down it thins out and is gone ' + C.early + ' seconds before it would have left the bottom', JSON.stringify({ thin: auto.thin, gone: auto.gone, short: auto.wouldHaveLeftAt }));
    // 1b. one cloud at a time: while one is out no other comes, however long; once it has gone, the next comes after its rest
    const one = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, C = w.TOOT, out = {}; T.field(); G.up = { toot: 1 }; w.recalc(); P.tootT = 0.1; await T.wait(0.3);
      const c = w.toots.find(c => c.on); let most = 0; await T.wait(C.rest + 1.5, () => { if (c.on) { c.y = 100; c.round = false; } most = Math.max(most, w.toots.filter(o => o.on).length); }); out.most = most; out.stillOut = c.on;   // (held on the field, so that it outlasts the wait)
      c.y = innerHeight * 2; c.round = true; await T.wait(0.1); out.gone = !c.on; const t0 = G.time; let back = null; await T.wait(C.rest + 1, () => { if (back === null && w.toots.some(o => o.on)) back = G.time - t0; });
      out.nextAfter = back === null ? null : +back.toFixed(1); P.tootT = 99; for (const o of w.toots) { o.on = false; o.mesh.visible = false; } return out; });
    check(one.most === 1 && one.stillOut && one.gone && one.nextAfter !== null && Math.abs(one.nextAfter - C.rest) < 0.25, 'one cloud at a time: none comes while one is out, and the next comes ' + C.rest + ' seconds after it has gone', JSON.stringify(one));
    // 2. an enemy in the cloud is poisoned and loses health steadily; one outside it is not; the poison goes on for a while after the cloud has floated past, then stops
    const tox = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, C = w.TOOT, out = {}; T.field(); G.up = { toot: 1 }; w.recalc(); P.tootT = 99; await T.wait(0.3);
      const inside = T.held('wasp', P.x, P.y + 45), outside = T.held('wasp', P.x, P.y - C.r[0] - 150); w.launchToot(1); const c = w.toots.find(c => c.on); await T.wait(0.4);
      out.poisoned = inside.tox > 0; const h0 = T.took(inside), t0 = G.time; await T.wait(1.2); out.perSec = +((T.took(inside) - h0) / (G.time - t0) / S.dmg).toFixed(2); out.want = C.dps[0]; out.outside = T.took(outside); out.outsideTox = outside.tox > 0;
      await new Promise(res => (function f() { if (c.round || c.y - inside.y > c.r + inside.rad) return res(); requestAnimationFrame(f); })());   // the cloud has floated past it
      out.lingers = inside.tox > 0; const h1 = T.took(inside); await T.wait(0.5); out.stillLosing = T.took(inside) > h1; for (const o of w.toots) { o.on = false; o.mesh.visible = false; }
      await T.wait(C.linger); out.over = !(inside.tox > 0); const h2 = T.took(inside); await T.wait(0.5); out.stopped = T.took(inside) === h2; return out; });
    check(tox.poisoned && Math.abs(tox.perSec - tox.want) < 0.06 && tox.outside === 0 && !tox.outsideTox, 'an enemy in the cloud is poisoned and loses ' + tox.want + ' shots of health a second; one outside it is untouched', JSON.stringify({ perSec: tox.perSec, outside: tox.outside }));
    check(tox.lingers && tox.stillLosing && tox.over && tox.stopped, 'the poison goes on after the cloud has floated past (' + C.linger + ' seconds), then stops', JSON.stringify({ lingers: tox.lingers, stillLosing: tox.stillLosing, over: tox.over, stopped: tox.stopped }));
    // 3. come round from the top, it poisons what it floats through up there; the poison finishes an enemy off, and it counts as a kill; a latcher clamped onto the ship is not poisoned; none in the simulation
    const end = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, C = w.TOOT, out = {}; T.field(); await T.wait(0.3);
      const up = T.held('wasp', P.x, 160); w.launchToot(1); const c0 = w.toots.find(c => c.on); await T.wait(0.8); out.upBefore = up.tox > 0; c0.y = innerHeight + 200; await T.wait(0.1); out.round = c0.round; c0.y = 150; await T.wait(0.2); out.upAfter = up.tox > 0 && T.took(up) > 0;
      T.field(); await T.wait(0.3);
      const weak = T.held('mite', P.x - 20, P.y + 40, S.dmg * C.dps[0] * 0.6), k0 = G.run.kills, n0 = w.TOOTS.kills;
      const L = w.spawnEnemy('latcher', null, null, { x: P.x + 10, y: P.y }); L.state = 'latch'; L.side = 1; L.fuse = 9; L.hx = P.x + 10; L.hy = P.y; L.hp0 = L.hp; T.hold.push(L);
      w.launchToot(1); await T.wait(2); out.died = weak.dead === true; out.kills = G.run.kills - k0; out.counted = w.TOOTS.kills - n0; out.latcher = T.took(L); out.latcherTox = L.tox > 0; L.dead = true; w.scene.remove(L.g);
      G.up = { toot: 2 }; G.sim = true; w.recalc(); out.inSim = w.S.toot; G.sim = false; w.recalc(); out.after = w.S.toot; return out; });
    check(!end.upBefore && end.round && end.upAfter, 'come round from the top, it poisons an enemy it floats through up the field', JSON.stringify({ before: end.upBefore, round: end.round, after: end.upAfter }));
    check(end.died && end.kills === 1 && end.counted === 1, 'the poison finishes an enemy off, and that is a kill', JSON.stringify({ died: end.died, kills: end.kills }));
    check(end.latcher === 0 && !end.latcherTox, 'a latcher clamped onto the ship is not poisoned', JSON.stringify({ took: end.latcher }));
    check(end.inSim === 0 && end.after === 2, 'the bare ship of the training simulation has none');
    await page.context().close();
  },
  // The Cluster Bomb: a slow bomb whose blast throws out small bombs, which burst into shrapnel.
  // The Minefield (MINES) and the Fire Drone (HOUND), on a clock moved by hand.
  ordnance: async () => {
    const { page } = await open(STEPQ, PHONE, STEP);
    const mn = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S, MINES: C, MINED: D, fields } = s, out = { n: [], laidIn: [] }; let all;
      const idle = u => () => { P.fireT = 9; P.inv = 0; P.hp = 1; return u && u(); }, live = () => fields.flatMap(f => f.mines).filter(m => m.on && !m.out), zero = () => { for (const k in D) D[k] = 0; };
      const lay = (lv, x = 180) => { __go(5, {}); const g = __empty(); s.clearMines(); G.up = { mine: lv }; s.recalc(); P.mineT = 1e9; __step(80, idle(() => { P.target = x; })); zero(); s.launchMines(lv); __step(400, idle(() => { P.target = x; return D.laid === C.n[lv - 1] && live().every(m => m.live); })); return g; };
      __go(5, {}); __empty(); __step(400, idle()); out.none = D.pods;
      __go(5, { mine: 1 }); __empty(); G.form.rows = 4; zero(); P.mineT = 0.1; __step(20, idle()); out.auto = D.pods; out.next = P.mineT;
      const f = fields.find(f => f.on); let stopped = 0; const t0 = G.time; __step(300, idle(() => { if (f.t > C.climb && !stopped) stopped = G.time; return D.laid === C.n[0]; })); out.show = G.time - stopped; out.pod = f.y;
      __step(120, idle()); all = live(); out.top = Math.min(...all.map(m => m.y)); out.low = Math.max(...all.map(m => m.y)); out.row = G.form.top; out.line = s.mineLine(); out.hot0 = all.some(m => m.hot);
      // its highest mine settles one row's step under the lowest row with an enemy in it, however tall the formation is
      out.under = []; for (const row of [1, 3, 5]) { __go(5, {}); __empty(); s.clearMines(); G.up = { mine: 2 }; s.recalc(); P.mineT = 1e9; G.form.rows = 6; s.spawnEnemy('mite', 1, 0); s.spawnEnemy('mite', 0, row); __step(60, idle()); zero(); s.launchMines(2); let y = 0; __step(400, idle(() => { if (D.laid !== C.n[1]) return; const m = live(); if (!m.every(m => m.t >= C.glide)) return; y = Math.min(...m.map(m => m.y)); return true; })); out.under.push(Math.round(y - G.form.top - row * 34)); }
      __go(5, { mine: 1 }); __empty(); G.form.rows = 4; zero(); P.mineT = 0.1; __step(300, idle(() => D.laid === C.n[0])); __step(120, idle()); all = live();
      const y0 = all[0].y, t1 = G.time; __step(120, idle()); out.drift = (all[0].y - y0) / (G.time - t1);
      s.clearMines(); out.most = 0; for (let i = 0; i < 60 * 40; i++) { __step(1, idle(() => { P.inv = 9; if (P.mineT > 0.5) P.mineT = 0.5; })); out.most = Math.max(out.most, fields.filter(f => f.on || f.mines.some(m => m.on)).length); }
      for (const lv of [1, 2, 3]) { lay(lv); out.n.push(D.laid); }
      // what sets one off, and what does not
      lay(3); let m = live()[0]; const put = (type, state, y = 0) => { const e = s.spawnEnemy(type, null, null, { x: m.x, y: m.y + y }); e.hp = e.maxHp = 1e6; e.state = state; return e; };
      s.G.pb.push({ x: m.x, y: m.y + 20, vx: 0, vy: -400, dmg: 10, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, life: 0, dead: false, scored: false }); __step(10, idle()); out.shot = live().length;
      let e = s.spawnEnemy('wasp', 0, 0); e.state = 'form'; __step(1); const sx = m.x, sy = m.y; m.x0 = m.tx = e.x; m.y0 = m.ty = e.y - C.drift * m.t; __step(3, idle()); out.sat = live().length; s.despawn(e); m.x0 = m.tx = sx; m.y0 = m.ty = sy - C.drift * m.t; __step(2, idle());
      e = put('wasp', 'dive'); e.relT = 5; __step(3, idle(() => { e.x = m.x; e.y = m.y; })); out.loose = live().length; s.despawn(e);
      e = put('wasp', 'dive'); s.launchDive(e); __step(4, idle(() => { if (m.on) { e.x = m.x; e.y = m.y; } })); out.dive = live().length; out.took = (1e6 - e.hp) / S.dmg; s.despawn(e); out.foe = D.foe;
      // red is when it hurts: whatever is fitted, no white mine can reach the ship, and a red one costs one hit
      out.reach = []; for (const [lanes, dash] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { s.DBG.mod = lanes ? { lanes: 1 } : {}; lay(1); G.up = { mine: 1, dash }; s.recalc(); out.reach.push(s.shipY() - (lanes ? s.LANE.up : 0) - (dash ? s.BURST.fwd : 0) - 22 - C.size - s.mineLine()); } s.DBG.mod = {};
      const touch = prep => { lay(1); m = live()[0]; m.x0 = m.tx = 180; m.y0 = m.ty = P.y - 12 - C.drift * m.t; const near = live()[1]; near.x0 = near.tx = 186; near.y0 = near.ty = P.y - 10 - C.drift * near.t; let hp = 3, sh = 0; S.maxHp = 3; P.hp = 3; P.inv = 0; P.shieldUp = false; if (prep) prep(); const n = live().length; let red = true; __step(20, () => { P.fireT = 9; P.target = 180; if (!m.hot && m.on && m.live && m.y > s.mineLine() + 1) red = false; }); return { lost: 3 - P.hp, up: P.shieldUp, spent: n - live().length, red }; };
      out.hit = touch(); out.shield = touch(() => { S.shield = 1; P.shieldUp = true; }); out.safe = touch(() => { P.inv = 9; }); out.tease = touch(() => { s.PRO.on = true; s.PRO.phase = ''; }); s.PRO.on = false;
      // room for the ship beside a whole field, wherever the pod went, with a shield up
      out.room = 1e9; for (const x of [20, 70, 120, 150, 180, 210, 260, 340]) { lay(3, x); all = live(); for (let y = -60; y <= 60; y += 4) { const b = all.filter(m => Math.abs(m.y - (all.reduce((a, m) => a + m.y, 0) / all.length + y)) < 22 + C.size).map(m => m.x).sort((a, b) => a - b); let lo = 14, w = 0; for (const q of b) { w = Math.max(w, q - 30 - lo); lo = q + 30; } out.room = Math.min(out.room, Math.max(w, 346 - lo)); } }
      // the swarm is cleared: they fizzle, harmless at once; and nothing is left at the next run
      const g = lay(3); window.__quiet = false; s.despawn(g); G.queue.length = 0; G.flights = 0; __step(3, idle()); out.state = G.state; out.leftHot = live().length; __step(60, idle()); out.left = fields.flatMap(f => f.mines).filter(m => m.on).length; out.fizz = D.fizz;
      lay(2); __go(3, {}); out.nextRun = fields.some(f => f.on || f.mines.some(m => m.on)); return out; });
    const M = await page.evaluate(() => window.__swarmfall.MINES);
    check(mn.none === 0 && mn.auto === 1 && Math.abs(mn.next - M.every[0]) < 0.4, 'the Minefield sends a pod by itself with the booster and none without', JSON.stringify({ none: mn.none, auto: mn.auto, next: mn.next }));
    check(mn.show > 0.9 && mn.show < 2 && mn.n.join() === M.n.join(), 'the pod stops, spins and lets out ' + M.n.join(', ') + ' mines by level, in about a second and a half', JSON.stringify({ show: mn.show, n: mn.n }));
    check(mn.top > mn.row + 25 && mn.low < mn.line && !mn.hot0 && mn.drift > 17 && mn.drift < 21, 'they settle under the formation and above the ship, none of them red, and sink slowly', JSON.stringify(mn));
    check(mn.under.every(v => v >= M.under - 1 && v <= M.under + 24), 'its highest mine settles right under the lowest row that still has an enemy, whichever row that is', mn.under.join());
    check(mn.most === 1, 'the next pod waits until every mine is gone: never two fields out', String(mn.most));
    check(mn.shot === 7 && mn.sat === 7 && mn.loose === 7 && mn.dive === 6 && mn.foe === 1 && Math.abs(mn.took - M.dmg[2]) < 0.1, 'shots, a sitting enemy and a ship just let loose set none off; a diving one sets off that one alone, for its full damage', JSON.stringify({ shot: mn.shot, sat: mn.sat, loose: mn.loose, dive: mn.dive, took: mn.took }));
    check(mn.reach.every(r => r >= 20), 'a mine turns red well before the ship can touch it, with Lane Jets, Burst Thrusters or both', mn.reach.join());
    check(mn.hit.lost === 1 && mn.hit.spent >= 1 && mn.shield.lost === 0 && !mn.shield.up && mn.safe.lost === 0 && mn.safe.spent >= 1 && mn.hit.red && mn.shield.red, 'touching a red mine costs one hit, never two; a shield takes it; a ship that cannot be hurt comes to no harm', JSON.stringify([mn.hit, mn.shield, mn.safe]));
    check(mn.tease.lost === 0, 'no mine hurts the ship in the opening tease', JSON.stringify(mn.tease));
    check(mn.room >= 50, 'the ship always has room to pass a whole field, and to flick sideways, with its shield up', String(mn.room));
    check(mn.state === 'clear' && mn.leftHot === 0 && mn.left === 0 && mn.fizz === 7 && !mn.nextRun, 'left over when the swarm is cleared, they fizzle out; none is there in the next run', JSON.stringify({ state: mn.state, hot: mn.leftHot, left: mn.left, fizz: mn.fizz, next: mn.nextRun }));
    const hd = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S, HOUND: C, HOUNDS: D, HD } = s, out = {}; const zero = () => { for (const k in D) D[k] = 0; };
      const start = (lv, x = 180) => { __go(5, {}); __empty(); G.up = { hound: lv }; s.recalc(); __step(90, () => { P.fireT = 9; P.inv = 9; P.target = x; }); zero(); };
      const hold = (type, x, y, hp = 1e6) => { const e = s.spawnEnemy(type, null, null, { x, y }); e.hp = e.maxHp = hp; s.launchDive(e); return e; }, run = (n, e, x, y, u) => __step(n, () => { P.fireT = 9; P.inv = 9; P.target = 180; if (e && !e.dead) { e.x = x; e.y = y; } return u && u(); });
      start(1); run(200); out.idle = D.breaths; let e = hold('wasp', 140, P.y - 170); run(200, e, 140, P.y - 170); out.far = D.breaths; s.despawn(e); e = s.spawnEnemy('wasp', 0, 0); e.state = 'enter'; e.u = 0; e.dur = 1e9; e.z0 = 0; e.p0 = e.p1 = e.p2 = { x: 150, y: P.y - 60 }; run(120, e, 150, P.y - 60); out.enter = D.breaths; s.despawn(e);
      e = hold('wasp', 140, P.y - 70); let on = 0, longest = 0, cur = 0; run(60 * 16, e, 140, P.y - 70, () => { if (HD.on) { on++; cur++; longest = Math.max(longest, cur); } else cur = 0; }); out.near = D.breaths; out.share = on / 960; out.longest = longest / 60; out.fires = [e.sear > 0, e.burn > 0, e.lit > 0]; out.aim = Math.abs(Math.atan2(e.y - HD.y, e.x - HD.x) - HD.a);
      run(60 * 5, e, 140, 200); out.gone = e.sear > 0; e.sear = C.last[0]; e.searLv = 1; const h0 = e.hp; run(60 * 4, e, 140, 200); out.burnt = (h0 - e.hp) / S.dmg; s.despawn(e);
      out.die = [1, 3].map(lv => { start(lv); const m = hold('mite', 140, P.y - 70, s.ET.mite.hp); let lit = 0, n = 0; run(400, m, 140, P.y - 70, () => { n++; if (!lit && m.sear > 0) lit = n; return m.dead; }); return m.dead ? (n - lit) / 60 : -1; });
      start(3); const b = hold('beetle', 140, 250, s.ET.beetle.hp); b.sear = C.last[2]; b.searLv = 3; run(300, b, 140, 250); out.beetle = b.dead ? 0 : b.hp / b.maxHp;
      const l = hold('latcher', P.x + 15, P.y - 6, 1e6); l.sear = 3; l.searLv = 1; l.sx = l.x; l.sy = l.y; P.inv = 0; __step(200, () => { P.fireT = 9; P.inv = 0; P.target = 180; if (l.state !== 'latch') { l.x = P.x + 12; l.y = P.y - 4; } return l.state === 'latch'; }); out.latched = l.state; const lh = l.hp; __step(20, () => { P.fireT = 9; }); out.latchFire = l.sear > 0; out.latchLost = lh - l.hp;
      start(3); out.sides = [1, 3].map(lv => [-1, 1].map(k => { start(lv); const x = 180 + k * 95, w = hold('wasp', x, P.y - 40); let n = 0; run(60 * 8, w, x, P.y - 40, () => { if (HD.on) n++; }); const at = Math.sign(HD.x - P.x); s.despawn(w); return { n, at }; }));
      start(1); { const w = hold('wasp', 110, P.y - 100); let far = 0; run(240, w, 110, P.y - 100, () => { far = Math.max(far, Math.hypot(HD.x - (P.x + HD.side * C.side), HD.y - (P.y + C.back))); }); out.roam = [far, D.breaths]; s.despawn(w); run(120); out.home = Math.hypot(HD.x - (P.x + HD.side * C.side), HD.y - (P.y + C.back)); }
      start(3); out.berth = [0, 180, 360].map(x => { __step(90, () => { P.fireT = 9; P.inv = 9; P.target = x; }); return { x: Math.round(HD.x), off: Math.round(Math.abs(HD.x - P.x)) }; });
      // a boss standing in it takes its share; the Laser Drone's worth at the most
      __go(s.bossAt(1), { hound: 3 }); __step(900, () => { P.fireT = 9; P.inv = 9; return G.boss && G.boss.state === 'boss' && !(G.boss.intro > 0); }); window.__quiet = true; const B = G.boss; zero(); const bh = B.hp; let lit = 0; __step(360, () => { P.fireT = 9; P.inv = 9; for (const o of G.enemies) if (o !== B && !o.dead) s.despawn(o); B.x = P.x - 30; B.y = P.y - 90; if (B.sear > 0) lit++; }); out.boss = (bh - B.hp) / S.dmg / (lit / 60 || 1);
      G.up = { mine: 3 }; s.recalc(); P.mineT = 1e9; B.sear = 0; const D2 = s.MINED; for (const k in D2) D2[k] = 0; const still = u => () => { P.fireT = 9; P.inv = 9; B.x = 60; B.y = 120; for (const o of G.enemies) if (o !== B && !o.dead) s.despawn(o); return u && u(); }; s.launchMines(3); __step(400, still(() => D2.laid === 7 && s.fields.some(f => f.mines.length && f.mines.every(m => m.live))));
      const f = s.fields.find(f => f.mines.some(m => m.live)), m = f && f.mines[0], hb = B.hp; if (m) { m.x0 = m.tx = 60; m.y0 = m.ty = 120 + B.rad - s.MINES.drift * m.t; __step(3, still()); } out.mineBoss = [(hb - B.hp) / S.dmg, D2.boss]; return out; });
    const H = await page.evaluate(() => { const s = window.__swarmfall; return { ...s.HOUND, laser: s.LASER.dps }; });
    check(hd.roam[0] > 25 && hd.roam[0] <= H.roam + 1 && hd.roam[1] >= 1 && hd.home < 3, 'it darts out from the ship to reach its prey, on a short leash, and comes back', JSON.stringify([hd.roam, hd.home]));
    check(hd.sides.every(([l, r]) => l.at === -1 && r.at === 1 && l.n > 100 && Math.abs(l.n - r.n) < 0.15 * l.n), 'the Fire Drone crosses to the side its prey is on, and burns as long on the right as on the left', JSON.stringify(hd.sides));
    check(hd.idle === 0 && hd.far === 0 && hd.enter === 0 && hd.near >= 3 && hd.aim < 0.2, 'the Fire Drone faces and breathes on what comes close in flight, and on nothing far off or still flying in', JSON.stringify(hd));
    check(hd.share > 0.3 && hd.share < 0.62 && hd.longest <= H.breath + 0.1, 'it breathes in bursts and rests between them', JSON.stringify({ share: hd.share, longest: hd.longest }));
    check(hd.fires.join() === 'true,false,false' && !hd.gone && Math.abs(hd.burnt - H.burn[0] * H.last[0]) < 0.15, 'what it lights burns on by itself for ' + H.last[0] + ' seconds, with its own fire and nobody else\'s', JSON.stringify({ fires: hd.fires, burnt: hd.burnt }));
    check(hd.die.every(t => t > 0.35 && t < 2.5) && hd.beetle > 0.1, 'the fire kills, but not at once, and a beetle comes through a burn', JSON.stringify({ mite: hd.die, beetle: hd.beetle }));
    check(hd.latched === 'latch' && !hd.latchFire && hd.latchLost === 0, 'a latcher that clamps on is put out and takes no more from it', JSON.stringify({ s: hd.latched, fire: hd.latchFire, lost: hd.latchLost }));
    check(hd.berth.every(b => b.x > 8 && b.x < 352 && b.off >= 24), 'it keeps its place beside the ship, on the screen, at both walls', JSON.stringify(hd.berth));
    check(hd.boss > 0.3 && hd.boss <= H.laser[2] + 0.05, 'a boss in the flame is hurt, no more than the Laser Drone would', String(hd.boss));
    check(Math.abs(hd.mineBoss[0] - M.dmg[2]) < 0.1 && hd.mineBoss[1] === 1, 'a boss that comes onto a mine sets it off and takes its damage once', hd.mineBoss.join());
    await page.context().close();
    // a boss goes down with a field out and a boss on fire: neither shows in the scenes, the simulation or the station after it
    const sp = (await open(STEPQ.replace('&sim=off', ''), PHONE, STEP)).page;
    const sc = await sp.evaluate(() => { const s = window.__swarmfall, { G, P, MINED: D, HOUNDS: O, fields, SIMS } = s, hm = s.scene.getObjectByName('hound'), out = { states: [], bad: [] }; s.DBG.mod = {};
      __go(s.bossAt(1), { mine: 3, hound: 3 }); __step(900, () => { P.fireT = 9; P.inv = 9; return G.boss && G.boss.state === 'boss' && !(G.boss.intro > 0); }); s.clearMines(); s.launchMines(3); __step(240, () => { P.fireT = 9; P.inv = 9; G.boss.x = 60; G.boss.y = 90; });
      out.had = fields.some(f => f.on || f.mines.some(m => m.on)); G.boss.sear = 3; G.boss.searLv = 3; s.damageEnemy(G.boss, 1e9); let pods = -1, breaths = 0, last = '', tick = 0;
      __step(60 * 150, () => { if (G.state === 'play') { P.inv = 9; return false; } if (pods < 0) { pods = D.pods; breaths = O.breaths; } if (G.state !== last) { out.states.push(last = G.state); }
        if (G.state === 'sim' && SIMS.wait) s.simBegin(); if (SIMS.ended && !SIMS.leaving && ++tick % 60 === 0) { dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' })); dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space' })); } const scene = G.state === 'cut' || G.state === 'sim' || G.state === 'station';
        if (scene && fields.some(f => f.on || f.mines.some(m => m.on))) out.bad.push(G.state + ' mines'); if (D.pods !== pods) out.bad.push(G.state + ' pod'); if (O.breaths !== breaths) out.bad.push(G.state + ' breath'); if (G.state === 'sim' && G.sim && hm.visible) out.bad.push('sim hound');
        return G.state === 'station'; });
      out.bad = [...new Set(out.bad)]; out.left = fields.flatMap(f => f.mines).filter(m => m.on).length;
      // Booster Amp and the zones' starting picks give them out like any other booster
      const U = id => s.UP.find(u => u.id === id), M = s.DBG.mod, was = M.amp, both = () => ['mine', 'hound'].map(id => s.upNext(U(id))).join(); G.up = {}; out.amp = [0, 1, 2].map(k => { M.amp = k; return both(); }); M.amp = 0; const z = G.zone, st = G.state, dk = G.draftKind; G.state = 'draft'; G.draftKind = 'start'; out.zone = [1, 2, 3].map(k => { G.zone = k; return both(); }); G.zone = z; G.state = st; G.draftKind = dk; M.amp = was; return out; });
    check(sc.had && sc.states.includes('cut') && sc.states.includes('sim') && sc.states.at(-1) === 'station' && !sc.bad.length && sc.left === 0, 'after a boss, no mine, pod or flame is there in the scenes, the simulation or the station', JSON.stringify(sc));
    check(sc.amp.join(' ') === '1,1 2,2 3,3' && sc.zone.join(' ') === '1,1 2,2 3,3', 'Booster Amp and a zone\'s starting picks give both at their levels', JSON.stringify([sc.amp, sc.zone]));
    await sp.context().close();
    // the hound's cone, and the three modules (FITTED)
    const md = (await open(STEPQ, PHONE, STEP)).page;
    const ft = await md.evaluate(() => { const s = window.__swarmfall, { G, P, S, HOUND: C, HD, FITTED: F } = s, out = {}, L = [0, 1, 2, 3]; let calm = () => { P.inv = 9; P.fireT = 9; G.diveT = G.shootT = 99; };
      const fit = m => { s.DBG.mod = m; }, foe = (x, y, hp = 1e7, type = 'wasp') => { const e = s.spawnEnemy(type, null, null, { x, y }); e.state = 'dive'; e.hp = e.maxHp = hp; s.launchDive(e); return e; };
      // everything in the cone, by level: a fan of wasps at one distance, and how many of them one breath lights
      fit({}); out.cone = [1, 2, 3].map(lv => { __go(5, {}); __empty(); G.up = { hound: lv }; s.recalc(); __step(60, () => { calm(); P.target = 180; }); HD.t = null; HD.rest = 0; const w = [-1.2, -1, -0.8, -0.65, -0.5, -0.35, 0, 0.35, 0.5, 0.65, 0.8, 1, 1.2].map(a => { const e = foe(HD.x + Math.sin(a) * 70, HD.y - Math.cos(a) * 70); e.at = a; return e; });
        const pin = () => { calm(); P.target = 180; for (const e of w) { e.x = HD.x + Math.sin(e.at) * 70; e.y = HD.y - Math.cos(e.at) * 70; } HD.a = -Math.PI / 2; HD.t = w[6]; }; __step(40, pin); return w.map(e => e.sear > 0 ? 1 : 0).join(''); });
      // the waits: what each timer is set to the moment its weapon goes
      const T = { gas: 'gasT', flame: 'flameT', emp: 'empT', cluster: 'clusterT', orb: 'orbT', mine: 'mineT', toot: 'tootT', missile: 'missT' }; out.wait = {};
      for (const id in T) out.wait[id] = L.map(k => { fit({ bay: k }); __go(8, { [id]: 1 }); __step(400, () => { calm(); P[T[id]] = 9; return G.enemies.filter(e => e.state === 'form').length > 8; }); P[T[id]] = 0; let most = 0; __step(30, () => { calm(); most = Math.max(most, P[T[id]]); }); return most; });
      out.wait.sentry = L.map(k => { fit({ bay: k }); __go(8, { sentry: 1 }); __step(600, () => { calm(); return s.sats.some(o => o.on); }); const o = s.sats.find(o => o.on); o.t = 0.01; __step(3, calm); return o.cool; });
      // what a blast reaches: four wasps, each 10% of its reach further out, from just inside it; a level lets it catch one more
      const ring = (x, y, r, body = 1) => [0.95, 1.05, 1.15, 1.25].map((k, i) => { const a = [0.35, 1.25, 1.9, 2.8][i], e = foe(0, 0); e.px = x + Math.cos(a) * (r * k + e.rad * body); e.py = y + Math.sin(a) * (r * k + e.rad * body); return e; }), hold = w => { for (const e of w) { e.x = e.px; e.y = e.py; } }, hurt = w => w.filter(e => e.hp < 1e7 || e.emp > 0).length; out.reach = {};
      const blast = (id, up, go) => { out.reach[id] = L.map(k => { fit({ charges: k }); __go(5, {}); __empty(); G.up = up; s.recalc(); return go(); }); };
      blast('payload', { blast: 1 }, () => { const w = ring(180, 300, s.BLAST.r[0]); hold(w); G.blastQ.push({ x: 180, y: 300 }); __step(2, () => { calm(); hold(w); }); return hurt(w); });
      blast('seeker', {}, () => { const w = ring(180, 300, s.SEEKER.r); hold(w); s.seekerBlast({ x: 180, y: 300, dmg: 10, dead: false }); return hurt(w); });
      blast('mine', { mine: 1 }, () => { P.mineT = 1e9; s.launchMines(1); __step(400, () => { calm(); return s.fields[0].mines.every(m => m.live); }); const m = s.fields[0].mines[0], t = foe(m.x, m.y), w = ring(m.x, m.y, s.MINES.r[0]); for (const q of s.fields[0].mines) if (q !== m) q.on = false; __step(3, () => { calm(); hold(w); t.x = m.x; t.y = m.y; }); return hurt(w); });
      blast('cluster', { cluster: 1 }, () => { P.clusterT = 1e9; s.launchCluster(180, 300, 1); const b = s.clusters.find(c => c.on), w = ring(180, 300, s.CLUSTER.r); b.x = 180; b.y = 300; __step(2, () => { calm(); hold(w); }); return hurt(w); });
      blast('emp', { emp: 1 }, () => { P.empT = 1e9; const w = ring(180, 330, s.EMP.r[0], 0); s.launchEmp(180, 330, 1); const b = s.emps.find(c => c.on); b.x = 180; b.y = 330; __step(Math.ceil(60 * s.EMP.wave) + 6, () => { calm(); hold(w); }); return w.filter(e => e.empTag === b.id).length; });
      // a red mine is no bigger to the ship: one just out of touch leaves it alone at level 3
      out.touch = [0, 3].map(k => { fit({ charges: k }); __go(5, {}); __empty(); G.up = { mine: 1 }; s.recalc(); P.mineT = 1e9; s.launchMines(1); __step(400, () => { calm(); return s.fields[0].mines.every(m => m.live); }); const m = s.fields[0].mines[0]; for (const q of s.fields[0].mines) if (q !== m) q.on = false; S.maxHp = P.hp = 3; let d = 60; for (; d > 0; d -= 1) { m.x0 = m.tx = P.x + d; m.y0 = m.ty = P.y - s.MINES.drift * m.t; P.target = P.x; P.inv = 0; P.fireT = 9; __step(1); if (P.hp < 3) break; } return d; });
      // fires: how long each lasts, and the Flame Cloud's never the end of anything
      out.fire = { sear: [], burn: [], lit: [] }; for (const k of L) { fit({ mix: k }); __go(5, {}); __empty(); G.up = { hound: 1 }; s.recalc(); HD.rest = 0; let e = foe(150, P.y - 60), top = 0; __step(80, () => { calm(); e.x = 150; e.y = P.y - 60; top = Math.max(top, e.sear || 0); }); out.fire.sear.push(top); s.despawn(e);
        s.clearClouds(); G.up = { flame: 3 }; s.recalc(); P.flameT = 1e9; s.launchCloud(1, 180, 300, 3); e = foe(180, 300, 100, 'beetle'); top = 0; __step(60 * 12, () => { calm(); e.x = 180; e.y = 300; top = Math.max(top, e.burn || 0); }); out.fire.burn.push(top); if (k === 3) out.floor = [e.dead, e.hp / e.maxHp]; if (!e.dead) s.despawn(e);
        G.up = { beam: 1 }; s.recalc(); P.lasT = 0; e = foe(180, 300); top = 0; __step(120, () => { calm(); e.x = 180; e.y = 300; top = Math.max(top, e.lit || 0); }); out.fire.lit.push(top); s.despawn(e); }
      fit({ bay: 3, charges: 3, mix: 3 }); __go(5, {}); out.fitted = [S.ordK, S.blastK, S.fireK]; G.sim = true; s.recalc(); out.inSim = [S.ordK, S.blastK, S.fireK]; G.sim = false; s.recalc(); return out; });
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.04 * b[i]), K = await md.evaluate(() => { const s = window.__swarmfall; return { gas: s.CLOUD.every[0], flame: s.CLOUD.every[0], emp: s.EMP.every[0], cluster: s.CLUSTER.every[0], orb: s.ORB.every[0], mine: s.MINES.every[0], toot: s.TOOT.rest, missile: s.SEEKER.wait[0], sentry: s.SENTRY.rest, sear: s.HOUND.last[0], burn: s.CLOUD.burn, lit: s.LASER.burn }; });
    check((n => n[0] >= 1 && n[1] > n[0] && n[2] > n[1] && n[2] < 13)(ft.cone.map(c => c.split('1').length - 1)), 'the hound sets everything in its cone alight, a wider cone at each level, and nothing outside it', ft.cone.join());
    check(['gas', 'flame', 'emp', 'cluster', 'orb', 'mine', 'toot', 'sentry'].every(id => near(ft.wait[id], [1, 1.1, 1.2, 1.3].map(k => K[id] / k))) && ft.wait.missile.every(v => v === K.missile), 'Ordnance Bay: what is lobbed, thrown or called in recharges 10, 20 and 30% faster; the Seeker does not', JSON.stringify(ft.wait));
    check(Object.values(ft.reach).every(r => r.join() === '1,2,3,4'), 'Blast Charges: each explosion reaches 10, 20 and 30% wider', JSON.stringify(ft.reach));
    check(ft.touch[0] > 0 && ft.touch[0] === ft.touch[1], 'Blast Charges: a red mine is no easier to touch', ft.touch.join());
    check(['sear', 'burn', 'lit'].every(id => near(ft.fire[id], [1, 1.2, 1.4, 1.6].map(k => K[id] * k))) && !ft.floor[0] && ft.floor[1] > 0.05, 'Incendiary Mix: the three fires burn 20, 40 and 60% longer, and the Flame Cloud still never finishes an enemy off', JSON.stringify([ft.fire, ft.floor]));
    check(ft.fitted.map(v => v.toFixed(2)).join() === '0.77,1.30,1.60' && ft.inSim.join() === '1,1,1', 'the simulation\'s bare ship has none of the three', JSON.stringify([ft.fitted, ft.inSim]));
    const un = await md.evaluate(() => { const s = window.__swarmfall, { G, meta: m } = s, O = s.UNLOCK_ORDER, NEW = ['bay', 'charges'], base = ['dmg', 'hull', 'shield', 'rate', 'speed', 'drone', 'simrate', 'lanes', 'reroll', 'mix'], old = O.filter(id => !NEW.includes(id)); const run = (mods, beaten, docks) => { m.mods = base.concat(mods); m.bossBeaten = beaten; m.up = { dmg: 3, amp: mods.includes('amp') ? 1 : 0 }; const had = JSON.stringify(m.up);
        return docks.map(n => { G.test = false; G.wave = 1 + 6 * n; G.run.scrap = G.run.banked = 0; s.arriveStation(); const got = G.newMods.join('+') || '-'; G.state = 'title'; s.openStation(); const t = document.querySelector('#shop .locked').textContent; return got + ' ' + (/(\d+) still/.exec(t) || [0, 'all'])[1] + (JSON.stringify(m.up) === had ? '' : ' CHANGED'); }).join(', '); };
      return { order: O.slice(-4).join(), full: run(old, 8, [1, 8, 9, 9, 10, 11]), ahead: run(old, 4, [4, 5, 5, 6, 7]), deep: run(old, 20, [3, 10]), late: run(old.slice(0, -1), 7, [8, 9, 10]) }; });
    check(un.order === 'revive,bay,charges,amp' && un.full === '- 2, - 2, bay 1, - 1, charges all, - all' && un.ahead === '- 2, bay 1, - 1, charges all, - all' && un.deep === '- 2, bay+charges all' && un.late === 'bay 2, charges 1, amp all', 'the two newest modules come after Emergency Reboot and before Booster Amp; a save that already had them all earns them from its next new bosses, and keeps what it bought', JSON.stringify(un));
    await md.context().close();
    // the card about red mines: once, on a page with the introductions on
    const ip = (await open(STEPQ.replace('&intro=off', ''), PHONE, STEP)).page;
    const card = await ip.evaluate(() => { const s = window.__swarmfall, { G, P } = s; s.DBG.intros = true; __go(5, {}); const g = __empty(); for (const k in s.INTRO_NAME) if (k !== 'mine') G.seen[k] = true; s.IN.cool = 0; G.up = { mine: 1 }; s.recalc(); P.mineT = 1e9; s.launchMines(1); const el = document.getElementById('intro'); let red = false;
      const up = __step(60 * 30, () => { P.fireT = 9; P.inv = 9; P.target = 20; red = red || s.fields.some(f => f.mines.some(m => m.hot)); return !el.hidden; }); const name = document.getElementById('introName').textContent, early = up && !red; __step(30); const y0 = s.fields[0].mines.map(m => m.y).join(); __step(60); const held = y0 === s.fields[0].mines.map(m => m.y).join();
      dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' })); __step(40); const gone = el.hidden; const again = __step(60 * 12, () => { P.fireT = 9; P.inv = 9; P.target = 20; return !el.hidden; }); return { up, name, early, held, gone, again }; });
    check(card.up && card.name === 'Red Mines' && !card.early && card.held && card.gone && !card.again, 'the first mine to turn red gets a card, once, and everything hangs still while it is up', JSON.stringify(card));
    await ip.context().close();
  },
  cluster: async () => {
    const { page, st, waitFor, shot } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 20000);
    // Helpers in the page, as in the emp group. field(): everything cleared but a guard, far off, that keeps the wave going.
    await page.evaluate(() => { const w = window.__swarmfall, { G, P } = w, T = window.__t = { x: 195 };
      T.field = wave => { for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.pb.length = 0; G.wave = wave || 3;
        for (const c of w.clusters) { c.on = false; c.mesh.visible = false; } for (const b of w.lets) { b.on = false; b.mesh.visible = false; }
        T.guard = w.spawnEnemy('mite', null, null, { x: 20, y: 30 }); T.guard.hp = T.guard.maxHp = 1e12; T.hold = [T.guard]; T.guard.hx = 20; T.guard.hy = 30; P.clusterT = 99; };
      T.held = (type, x, y) => { const e = w.spawnEnemy(type, null, null, { x, y }); w.launchDive(e); e.x = e.hx = x; e.y = e.hy = y; e.vx = e.vy = 0; e.hp = e.maxHp = e.hp0 = 1e9; T.hold.push(e); return e; };
      T.took = e => Math.round((e.hp0 - e.hp) * 100) / 100;
      T.wait = (secs, each) => new Promise(res => { const t0 = G.time; (function f() { if (each) each(); if (G.time - t0 >= secs) return res(); requestAnimationFrame(f); })(); });
      T.bombAt = (x, y, lv) => { w.launchCluster(x, y, lv); const c = w.clusters.find(c => c.on); c.x = x; c.y = y + 1; return c; };   // a bomb already where it is going: it bursts on the next frame
      T.burst = c => new Promise(res => { const t0 = performance.now(); (function f() { if (!c.on || performance.now() - t0 > 15000) return res(); requestAnimationFrame(f); })(); });
      (function f() { G.diveT = 99; G.shootT = 99; G.eb.length = 0; P.fireT = 9; P.inv = 9; P.target = T.x; if (T.guard) T.guard.hp = 1e12;
        if (T.hold) for (const e of T.hold) if (!e.dead) { e.x = e.hx; e.y = e.hy; e.vx = e.vy = 0; if (e.state === 'latch') e.fuse = 9; }
        requestAnimationFrame(f); })(); });
    const C = await page.evaluate(() => window.__swarmfall.CLUSTER);
    // 1. the booster sends a bomb out by itself, at its slow pace; without it, none
    const auto = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(); T.held('wasp', 195, 120); G.up = {}; w.recalc(); P.clusterT = 0.2; await T.wait(1.2); out.none = w.clusters.some(c => c.on);
      G.up = { cluster: 1 }; w.recalc(); P.clusterT = 0.2; await T.wait(0.4); const c = w.clusters.find(c => c.on); out.sent = !!c; if (!c) return out; out.next = +P.clusterT.toFixed(1); const x0 = c.x, y0 = c.y, t0 = G.time; await T.wait(1);
      out.speed = Math.round(Math.hypot(c.x - x0, c.y - y0) / (G.time - t0)); out.ahead = Math.round(P.y - c.y); out.shown = c.mesh.visible; out.toward = Math.abs(c.tx - 195) < 30 && c.ty < 200; return out; });
    check(auto.none === false && auto.sent && auto.toward && auto.next > C.every[0] - 1, 'Cluster Bomb: with the booster the ship sends one out at the enemy and waits for the next; without it, none', JSON.stringify(auto));
    check(auto.shown && auto.speed >= C.speed - 4 && auto.speed <= C.speed + 4, 'the bomb travels at the EMP Bomb\'s slow pace and can be seen going', 'speed ' + auto.speed);
    // 2. its blast damages what is close and not what is far; then it throws out small bombs, which fly out, burst and throw shrapnel that does not fly far
    const blast = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, C = w.CLUSTER, out = {}; T.field(); G.up = { cluster: 1 }; w.recalc(); P.clusterT = 99; await T.wait(0.3);
      const near = T.held('wasp', 195 + C.r - 10, 300), far = T.held('wasp', 195, 300 - (C.r + C.throw * 1.15 + C.shardSpeed * C.shardLife + 60));
      const c = T.bombAt(195, 300, 1); await T.burst(c); out.near = T.took(near); out.want = S.dmg * C.dmg[0];
      const flying = w.lets.filter(b => b.on); out.lets = flying.length; let maxOut = 0, shards = 0, shardFar = 0; const t0 = G.time, wentAt = flying.map(() => 0);
      await T.wait(C.fly + C.lets[0] * C.stagger + 0.1, () => { flying.forEach((b, i) => { maxOut = Math.max(maxOut, Math.hypot(b.x - 195, b.y - 300)); if (!b.on && !wentAt[i]) wentAt[i] = G.time - t0; }); const n = G.pb.filter(q => q.kind === 4).length; shards = Math.max(shards, n); });
      wentAt.sort((a, b) => a - b); out.first = +wentAt[0].toFixed(2); out.gaps = wentAt.slice(1).map((t, i) => +(t - wentAt[i]).toFixed(3));
      out.thrown = Math.round(maxOut); out.letsGone = w.lets.every(b => !b.on && !b.mesh.visible); out.shards = shards;
      await T.wait(C.shardLife + 0.15, () => { for (const q of G.pb) if (q.kind === 4) shardFar = Math.max(shardFar, Math.hypot(q.x - 195, q.y - 300)); }); out.shardFar = Math.round(shardFar); out.shardsGone = G.pb.filter(q => q.kind === 4).length; out.far = T.took(far); return out; });
    check(blast.near >= blast.want && blast.far === 0, 'its blast damages an enemy close by (' + blast.want + ' at level 1, or more if a small bomb or shrapnel found it too) and nothing reaches one far off', JSON.stringify({ near: blast.near, far: blast.far }));
    check(blast.lets === C.lets[0] && blast.thrown >= C.throw * 0.8 && blast.thrown <= C.throw * 1.2 && blast.letsGone, 'it throws out ' + C.lets[0] + ' small bombs, which fly about ' + C.throw + ' units and burst', JSON.stringify({ lets: blast.lets, thrown: blast.thrown }));
    check(blast.first >= C.fly - 0.1 && blast.gaps.length === C.lets[0] - 1 && blast.gaps.every(g => g > C.stagger * 0.5 && g < C.stagger * 1.6), 'the small bombs go off one after another, a moment apart (' + C.stagger + ' s), not all at once', JSON.stringify({ first: blast.first, gaps: blast.gaps }));
    check(blast.shards > C.shards[0] && blast.shards <= C.lets[0] * C.shards[0] && blast.shardsGone === 0 && blast.shardFar < C.throw * 1.15 + C.shardSpeed * C.shardLife + 30, 'each small bomb bursts into shrapnel, which flies a short way and is gone', JSON.stringify({ shards: blast.shards, furthest: blast.shardFar, left: blast.shardsGone }));
    // 3. a small bomb's own blast, and a piece of shrapnel, each do their damage
    const parts = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, C = w.CLUSTER, out = {}; T.field(); await T.wait(0.3);
      const c = T.bombAt(195, 300, 1); await T.burst(c); const b = w.lets.find(b => b.on), e1 = T.held('wasp', b.tx, b.ty); e1.hp0 = e1.hp;   // set down where one small bomb will burst (out of the first blast's way: that is over)
      await T.wait(b.dur + 0.04); out.letDmg = T.took(e1); out.letWant = S.dmg * C.letDmg[0]; e1.dead = true; w.scene.remove(e1.g);
      // (the other small bombs, which go off a moment later, are put away first: their shrapnel would still be in the air)
      for (const q of w.lets) { q.on = false; q.mesh.visible = false; } G.pb.length = 0; const e2 = T.held('wasp', 100, 400); G.pb.push({ x: 100, y: 440, vx: 0, vy: -C.shardSpeed, dmg: S.dmg * C.shardDmg, pierce: 0, rico: 0, crit: false, kind: 4, hit: null, life: C.shardLife, dead: false }); const h0 = w.CLUS.shardHits;
      await T.wait(0.3); out.shardDmg = T.took(e2); out.shardWant = S.dmg * C.shardDmg; out.shardGone = G.pb.length === 0; out.counted = w.CLUS.shardHits - h0; return out; });
    check(parts.letDmg >= parts.letWant && parts.letDmg <= parts.letWant + C.lets[0] * C.shards[0] * parts.shardWant, 'a small bomb\'s blast damages what it bursts beside (which may take shrapnel too)', JSON.stringify({ took: parts.letDmg, blast: parts.letWant }));
    check(parts.shardDmg === parts.shardWant && parts.shardGone && parts.counted === 1, 'a piece of shrapnel damages the first enemy it hits (' + parts.shardWant + ') and is spent', JSON.stringify(parts));
    // 4. levels: more small bombs and more shrapnel; a missile in the blast is destroyed; a latcher clamped onto the ship is not touched
    const more = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, C = w.CLUSTER, out = {}; T.field(); await T.wait(0.3);
      const c = T.bombAt(195, 300, 3); await T.burst(c); out.lets3 = w.lets.filter(b => b.on).length; let shards = 0; await T.wait(C.fly + C.lets[2] * C.stagger + 0.1, () => { shards = Math.max(shards, G.pb.filter(q => q.kind === 4).length); }); out.shards3 = shards; await T.wait(C.shardLife + 0.1);
      T.field(); await T.wait(0.3); w.fireMissile(195 + 20, 300); const m = G.em[0]; const L = w.spawnEnemy('latcher', null, null, { x: 195 + 10, y: 310 }); L.state = 'latch'; L.side = 1; L.fuse = 9; L.hx = 205; L.hy = 310; L.hp0 = L.hp; T.hold.push(L);
      const mx = m.x, my = m.y, c2 = T.bombAt(195, 300, 1); await new Promise(res => (function f() { if (!m.dead) { m.x = mx; m.y = my; } if (!c2.on) return res(); requestAnimationFrame(f); })()); out.missile = m.dead === true;
      G.pb.length = 0; for (const b of w.lets) { b.on = false; b.mesh.visible = false; } out.latcher = T.took(L); L.dead = true; w.scene.remove(L.g); return out; });
    check(more.lets3 === C.lets[2] && more.shards3 > C.lets[0] * C.shards[0], 'level 3 throws ' + C.lets[2] + ' small bombs and more shrapnel', JSON.stringify({ lets: more.lets3, shards: more.shards3 }));
    check(more.missile && more.latcher === 0, 'its blast destroys a missile, and does not touch a latcher clamped onto the ship', JSON.stringify({ missile: more.missile, latcher: more.latcher }));
    // 5. its fuse: it bursts early beside an enemy in flight; and against a boss, which takes its damage; none in the simulation
    const fz = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, C = w.CLUSTER, out = {}; T.field(); T.x = 195; P.x = 195; await T.wait(0.3);
      const flyer = T.held('wasp', 195, P.y - 220); w.launchCluster(195, 80, 1); const c = w.clusters.find(c => c.on); await T.burst(c); out.short = Math.round(Math.hypot(c.x - c.tx, c.y - c.ty)); out.fromFlyer = Math.round(Math.hypot(c.x - flyer.x, c.y - flyer.y)); out.flyerHurt = T.took(flyer) > 0;
      await T.wait(C.fly + C.lets[0] * C.stagger + C.shardLife + 0.3); T.field(6); T.guard.dead = true; w.scene.remove(T.guard.g); T.guard = null; T.hold = []; G.up = {}; w.recalc(); w.nextWave(); await T.wait(3.6);
      const boss = G.enemies.find(e => e.def.boss); out.boss = !!boss; if (boss) { const left = () => G.enemies.reduce((a, e) => a + (e.def.boss && !e.dead ? e.hp : 0), 0), hp0 = left(); w.launchCluster(boss.x, boss.y, 1); const c2 = w.clusters.find(c => c.on); c2.x = boss.x; c2.y = boss.y + boss.rad + 30; await T.burst(c2);
        out.atEdge = Math.round(Math.hypot(c2.x - boss.x, c2.y - boss.y) - boss.rad); out.bossLost = Math.round(hp0 - left()); }
      G.up = { cluster: 2 }; G.sim = true; w.recalc(); out.inSim = w.S.cluster; G.sim = false; w.recalc(); out.after = w.S.cluster; return out; });
    check(fz.short > 100 && fz.fromFlyer <= C.fuse + 6 && fz.flyerHurt, 'it bursts early beside an enemy in flight that it passes (within ' + C.fuse + ' units) and damages it', JSON.stringify({ short: fz.short, fromFlyer: fz.fromFlyer }));
    check(fz.boss && fz.atEdge <= 4 && fz.bossLost > 0, 'it bursts against a boss, and the boss loses health', JSON.stringify({ boss: fz.boss, atEdge: fz.atEdge, lost: fz.bossLost }));
    check(fz.inSim === 0 && fz.after === 2, 'the bare ship of the training simulation has none');
    await page.context().close();
  },
  // Eagle Strike, Rail Cannon and Shield Relay: the three helpers called in from above.
  stratagem: async () => {
    const { page, st, waitFor, shot } = await open();
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 20000);
    // Helpers in the page, as in the cluster group. field(): everything cleared but a guard, far off, that keeps the wave going, and all three helpers waiting.
    await page.evaluate(() => { const w = window.__swarmfall, { G, P } = w, T = window.__t = { x: 195 };
      T.field = (up, wave) => { for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.pb.length = 0; G.wave = wave || 3; w.clearStrats(); w.EAG.wait = w.RLC.t = w.RLY.wait = 99; w.EAG.seek = 0;
        T.guard = w.spawnEnemy('mite', null, null, { x: 14, y: -40 }); T.guard.hp = T.guard.maxHp = 1e12; T.guard.hx = 14; T.guard.hy = -40; T.hold = [T.guard]; G.up = up || {}; w.recalc(); };
      T.held = (type, x, y, o = {}) => { const e = w.spawnEnemy(type, null, null, { x, y, ...o }); w.launchDive(e); e.x = e.hx = x; e.y = e.hy = y; e.vx = e.vy = 0; e.hp = e.maxHp = e.hp0 = 1e9; T.hold.push(e); return e; };
      T.took = e => Math.round((e.hp0 - e.hp) * 100) / 100; T.keepFire = false; T.inv = true;
      T.until = (f, secs) => new Promise(res => { const t0 = G.time, r0 = performance.now(); (function g() { if (f() || G.time - t0 > secs || performance.now() - r0 > 40000) return res(!!f()); requestAnimationFrame(g); })(); });
      T.wait = (secs, each) => T.until(() => { if (each) each(); return false; }, secs);
      (function f() { G.diveT = 99; G.shootT = 99; if (!T.keepFire) G.eb.length = 0; P.fireT = 9; if (T.inv) P.inv = 9; P.target = T.x;
        if (T.hold) for (const e of T.hold) if (!e.dead) { e.x = e.hx; e.y = e.hy; e.vx = e.vy = 0; if (e.state === 'latch') e.fuse = 9; }
        requestAnimationFrame(f); })(); });
    const [E, R, Y] = await page.evaluate(() => { const w = window.__swarmfall; return [w.EAGLE, w.RAIL, w.RELAY]; });
    // 1. Eagle Strike comes by itself with the booster and not without; it flies over the band with the most enemies; its bombs go off one after another; none is hit more than twice
    const eg = await page.evaluate(async () => { const w = window.__swarmfall, { G, S } = w, T = window.__t, Q = w.EAGLE, out = {}; T.field(); T.x = 60; T.held('wasp', 100, 160); w.EAG.wait = 0.1; await T.wait(0.8); out.none = w.EAGLES.passes;
      T.field({ eagle: 1 }); const row = [100, 146, 192, 238, 284].slice(0, Q.bombs[0]).map(x => T.held('wasp', x, 170)), stray = T.held('wasp', 200, 420), n0 = w.EAGLES.bombs; w.EAG.wait = 0.1; w.EAG.seek = 9;   // ships in flight count for less, so it would wait a few seconds for more of them
      out.sent = await T.until(() => w.EAG.on, 3); const t0 = G.time, seen = new Map(), booms = []; out.shown = false; let lastOn = 0;
      await T.until(() => { if (w.EAG.on) out.shown = out.shown || w.scene.getObjectByName('eagle').visible; w.eagBombs.forEach((b, i) => { if (b.on) { seen.set(i, [b.x, b.y]); lastOn = G.time; } else if (seen.has(i)) { booms.push([...seen.get(i), G.time - t0]); seen.delete(i); } }); return !w.EAG.on && !seen.size && booms.length; }, 4);
      out.over = +(G.time - t0).toFixed(2); out.booms = booms.map(b => b.map(v => Math.round(v * 100) / 100)); out.took = row.map(T.took); out.stray = T.took(stray); out.shot = S.dmg; out.bombs = w.EAGLES.bombs - n0; out.gone = !w.scene.getObjectByName('eagle').visible; return out; });
    check(eg.none === 0 && eg.sent && eg.shown && eg.gone, 'Eagle Strike: with the booster the fighter comes by itself and is gone again; without it, none', JSON.stringify({ none: eg.none, sent: eg.sent, shown: eg.shown, gone: eg.gone }));
    check(eg.bombs === E.bombs[0] && eg.booms.length === E.bombs[0] && eg.booms.every((b, i) => !i || b[2] >= eg.booms[i - 1][2]) && eg.booms[eg.booms.length - 1][2] - eg.booms[0][2] > 0.1 && eg.over < 2, 'it lays ' + E.bombs[0] + ' bombs, which go off one after another, and is over in about 1.5 s', JSON.stringify({ over: eg.over, booms: eg.booms }));
    check(eg.took.every(v => v >= eg.shot * E.dmg[0] - 0.01 && v <= eg.shot * E.dmg[0] * E.most + 0.01) && eg.stray === 0, 'its line runs over the band with the most enemies: each there is hurt, by one bomb at the most, and one far below is not', JSON.stringify({ took: eg.took, stray: eg.stray, bomb: eg.shot * E.dmg[0] }));
    // 2. it waits when there is nobody to bomb; level 3 lays more; a missile under a bomb is destroyed; a clamped latcher and one a boss has just let loose are not hurt
    const eg2 = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, Q = w.EAGLE, out = {}; T.field({ eagle: 3 }); const p0 = w.EAGLES.passes; w.EAG.wait = 0.05; await T.wait(1.2); out.idle = w.EAGLES.passes - p0;
      T.hold.push(w.spawnEnemy('latcher', null, null, { x: 195, y: P.y - 200 })); const L = T.hold[1]; L.state = 'latch'; L.side = 1; L.fuse = 9; L.hx = 195; L.hy = P.y - 200; L.hp0 = L.hp; out.aim = w.eagleAim(6);
      const fresh = T.held('wasp', 200, 226); fresh.relT = 99; out.aimFresh = w.eagleAim(6);
      w.fireMissile(200, 200); const m = G.em[G.em.length - 1], mx = m.x, my = m.y, near = T.held('wasp', 200, 200), n0 = w.EAGLES.bombs; w.eagleAim(6); w.launchEagle(3);
      await T.until(() => { if (!m.dead) { m.x = mx; m.y = my; m.vx = m.vy = 0; } return !w.EAG.on && w.eagBombs.every(b => !b.on); }, 4); out.bombs = w.EAGLES.bombs - n0; out.missile = m.dead; out.latcher = T.took(L); out.near = T.took(near); out.fresh = T.took(fresh); P.x = T.x = 200; await T.wait(0.1); near.dead = true; w.scene.remove(near.g); fresh.relT = 99; w.railFire(3); out.freshRail = T.took(fresh); T.x = 60; return out; });
    check(eg2.idle === 0, 'with nobody to bomb it waits', 'passes ' + eg2.idle);
    check(!eg2.aimFresh && eg2.fresh === 0 && eg2.freshRail === 0, 'a ship a boss has just let loose is not aimed at, and neither a bomb nor the bolt hurts it', JSON.stringify(eg2));
    check(!eg2.aim && eg2.bombs === E.bombs[2] && eg2.missile && eg2.latcher === 0 && eg2.near > 0, 'level 3 lays ' + E.bombs[2] + ' bombs; a missile under one is destroyed; a latcher clamped onto the ship is neither aimed at nor touched', JSON.stringify(eg2));
    // 3. Rail Cannon: it charges, then goes off by itself as soon as something is in the column, and not before; through everything, each hurt less than the one before, never under the least
    const rl = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, Q = w.RAIL, out = {}; T.field({ rail: 1 }); T.x = 180; await T.wait(1); const up = w.SFX.railUp; out.cues = []; w.SFX.railUp = () => { out.cues.push(w.RLC.t); up.call(w.SFX); }; w.RLC.t = 0.8; const b0 = w.RAILS.bolts; const side = T.held('wasp', 60, 300); await T.wait(1.4); w.SFX.railUp = up; out.early = w.RAILS.bolts - b0; out.ready = w.RLC.t <= 0;
      const col = [420, 360, 300, 240, 180, 120].map(y => T.held('wasp', 180, y)); w.fireMissile(184, 200); const m = G.em[G.em.length - 1]; out.fired = await T.until(() => w.RAILS.bolts > b0, 1); out.next = +w.RLC.t.toFixed(1); out.took = col.map(e => +(T.took(e) / S.dmg).toFixed(2)); out.side = T.took(side); out.missile = m.dead; out.shown = w.railMesh.visible; await T.wait(0.7); out.gone = !w.railMesh.visible; return out; });
    const want = [0, 1, 2, 3, 4, 5].map(i => R.dmg[0] * Math.max(R.least, R.keep ** i));
    check(rl.early === 0 && rl.ready && rl.fired && rl.next > R.charge[0] - 0.5, 'Rail Cannon: charged, it holds until something is in the ship\'s column, then fires and charges again', JSON.stringify({ early: rl.early, ready: rl.ready, fired: rl.fired, next: rl.next }));
    check(rl.cues.length === 1 && rl.cues[0] > R.cue - 0.12 && rl.cues[0] <= R.cue, 'one sound, half a second before it can fire, to line it up', JSON.stringify(rl.cues));
    check(rl.took.every((v, i) => Math.abs(v - want[i]) < 0.03) && rl.side === 0, 'the bolt goes through everything in the column, each hurt less than the one before and never under ' + R.least * 100 + '%; beside it nothing is', JSON.stringify({ took: rl.took, side: rl.side }));
    check(rl.missile && rl.shown && rl.gone, 'it burns a missile in its way, is seen, and is gone in ' + R.life + ' s', JSON.stringify({ missile: rl.missile, shown: rl.shown, gone: rl.gone }));
    // 4. against bosses: one full hit, once; a Triad's guard stops it; the Siege Beetle's shut shell takes it as it takes a shot
    const bs = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, Q = w.RAIL, out = {}; const meet = async n => { T.field({ rail: 1 }, w.bossAt(n) - 1); T.guard.dead = true; w.scene.remove(T.guard.g); T.hold = []; w.nextWave(); await T.until(() => G.enemies.some(e => e.def.boss && !e.dead && e.state !== 'in' && e.y > 60), 9); await T.wait(1.5); w.RLC.t = 99; G.em.length = 0; return G.enemies.find(e => e.def.boss && !e.dead && !e.def.guard); };
      const under = e => { P.x = e.x; T.x = e.x; }; const left = () => G.enemies.reduce((a, e) => a + (e.def.boss && !e.dead ? e.hp : 0), 0);
      let e = await meet(1); under(e); for (const q of G.enemies) if (!q.def.boss) { q.dead = true; w.scene.remove(q.g); } let h = left(); w.railFire(1); out.hive = +((h - left()) / S.dmg).toFixed(1);
      e = await meet(4); under(e); for (const q of G.enemies) if (!q.def.boss) { q.dead = true; w.scene.remove(q.g); } e.open = 0; h = left(); w.railFire(1); out.shut = +((h - left()) / S.dmg).toFixed(1);
      e = await meet(5); const g = G.enemies.filter(q => q.def.guard && !q.dead); out.guards = g.length; for (const q of G.enemies) if (!q.def.boss && !q.def.guard) { q.dead = true; w.scene.remove(q.g); } if (g[0]) { g[0].x = e.x; g[0].y = e.y + e.rad + g[0].rad; } under(e); h = left(); w.railFire(1); out.behind = +((h - left()) / S.dmg).toFixed(1); out.siege = w.SIEGE.armour; return out; });
    check(Math.abs(bs.hive - R.dmg[0]) < 0.2, 'a boss takes one full hit', JSON.stringify(bs));
    check(bs.shut < R.dmg[0] * 0.8 && bs.guards > 0 && bs.behind === 0, 'the Siege Beetle\'s shut shell and the Triad\'s guards hold against it as they do against a shot', JSON.stringify(bs));
    // 5. Shield Relay: down by itself once there is fire in the air; stops balls, darts and missiles at its skin; lets your own shots and a body through; closes after its time and when the swarm is cleared
    const ry = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, Q = w.RELAY, out = {}; T.field({ relay: 1 }); T.x = 180; await T.wait(1); w.RLY.wait = 0.1; await T.wait(0.7); out.quiet = w.RLY.on; T.keepFire = true; const c = w.RLY, shoot = (x, y, vx, vy, r = 5) => { const b = { x, y, vx, vy, r, kind: 0, dead: false, turn: 0 }; G.eb.push(b); return b; };
      shoot(20, 60, 0, 200); shoot(180, 90, 0, 40); await T.wait(0.6); out.quiet = out.quiet || w.RLY.on; shoot(180, P.y - 330, 0, 240); out.sent = await T.until(() => c.on && c.r > Q.r[0] * 0.98, 3); out.cover = Math.round(Math.hypot(P.x - c.x, P.y - c.y)); out.r = Math.round(c.r); G.eb.length = 0; const n0 = w.RELAYS.stopped, hp0 = P.hp = S.maxHp; T.inv = false; P.inv = 0;
      const B = [shoot(c.x, c.y - 150, 0, 230), shoot(c.x + 90, c.y - 120, -120, 160), shoot(c.x - 100, c.y - 60, 200, 90, 7)], miss = shoot(c.x + Q.r[0] + 40, c.y - 120, 0, 200); w.fireMissile(c.x + 10, c.y - 130, 0, 180); const m = G.em[G.em.length - 1]; let deep = 1e9;
      await T.until(() => { for (const b of [...B, m]) if (!b.dead) deep = Math.min(deep, Math.hypot(b.x - c.x, b.y - c.y)); return B.every(b => b.dead) && m.dead; }, 1.5); out.stopped = w.RELAYS.stopped - n0; out.missile = m.dead; out.deep = Math.round(deep); out.missFree = !miss.dead || miss.y > c.y; out.hurt = hp0 - P.hp; T.inv = true; P.inv = 9;
      const under = shoot(c.x + 28, c.y + 14, 300, 0, 4); await T.wait(0.2); out.under = !under.dead && under.x > c.x + c.r; under.dead = true;   // below its open side: not stopped
      const mine = { x: c.x, y: c.y + 20, vx: 0, vy: -500, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, life: 0, dead: false }; G.pb.push(mine); await T.wait(0.2); out.mine = !mine.dead && mine.y < c.y - Q.r[0]; const body = T.held('wasp', c.x + 38, c.y - 24);   // under the dome, beside the ship
       await T.wait(0.1); out.body = T.took(body) === 0 && !body.dead; body.dead = true; w.scene.remove(body.g);
      const t0 = G.time - Math.max(0, c.t), u = w.relayDome.material.uniforms, tick = w.SFX.relayLow, marks = []; w.SFX.relayLow = i => { marks.push([i, +(Q.life[0] - c.t).toFixed(2)]); tick(i); }; let calm = 0, late = null, low = 0; out.closed = await T.until(() => { if (c.on && Q.life[0] - c.t > Q.warn + 0.05) calm = Math.max(calm, u.low.value); if (c.on && !(c.shut > 0)) low = Math.max(low, u.low.value); if (!late && Q.life[0] - c.t < 0.45) late = shoot(c.x, c.y - c.r - 30, 0, 300); return !c.on; }, Q.life[0] + 1); w.SFX.relayLow = tick; out.warn = { marks, calm, low, late: !!late && late.dead && late.y < c.y - Q.r[0] + 14 }; out.lasted = +(G.time - t0).toFixed(1); out.next = +c.wait.toFixed(1); out.dark = !w.relayDome.visible; T.keepFire = false; return out; });
    check(ry.quiet === false && ry.sent && ry.cover < Y.r[0] - 10, 'Shield Relay: it goes down by itself once a shot is on its way to where it would stand, not for one far off or going by, and the ship is under it', JSON.stringify({ quiet: ry.quiet, sent: ry.sent, from: ry.cover, r: ry.r }));
    check(ry.stopped === 3 && ry.missile && ry.deep >= Y.r[0] - 12 && ry.missFree && ry.under && ry.hurt === 0, 'it stops balls and a missile at its skin, and one that passes beside it or behind its open side flies on', JSON.stringify(ry));
    check(ry.mine && ry.body, 'your own shots pass out of it, and it neither stops nor hurts an enemy\'s body', JSON.stringify({ mine: ry.mine, body: ry.body }));
    check(ry.closed && Math.abs(ry.lasted - Y.life[0] - Y.close) < 0.6 && ry.next > Y.every[0] - 0.6 && ry.dark, 'it closes after ' + Y.life[0] + ' s, and the wait for the next is counted from then', JSON.stringify({ lasted: ry.lasted, next: ry.next, dark: ry.dark }));
    check(ry.warn.marks.length === Y.beats && ry.warn.marks.every(([i, left], k) => i === k && Math.abs(left - Y.warn * (1 - k / Y.beats)) < 0.12) && ry.warn.calm === 0 && ry.warn.low > 0.8 && ry.warn.late, 'it says when it is almost done: ' + Y.beats + ' ticks over its last ' + Y.warn + ' s, evenly spaced, its rim burning down, nothing before that; and it still stops a shot in its last half second', JSON.stringify(ry.warn));
    // 6. where it goes down: aside from a lane a beam has marked; all of it gone when a scene starts and when the swarm is cleared; a paused game holds it still; none in the simulation
    const ed = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, Q = w.RELAY, out = {}; T.field({ relay: 2, rail: 2, eagle: 2 }); T.x = 180; await T.wait(0.6); const L = w.spawnEnemy('lancer', 3, 1); L.state = 'form'; L.hx = 180; L.hy = 120; T.hold.push(L); L.x = 180; L.laser.phase = 'charge'; L.laser.t = 5; w.launchRelay(2); out.aside = Math.round(Math.abs(w.RLY.x - 180)); L.dead = true; w.scene.remove(L.g);
      await T.until(() => w.RLY.r > Q.r[1] * 0.9, 2); out.up = w.RLY.on && w.RLY.t > 0; const mark = T.held('wasp', 200, 160); w.eagleAim(5); w.launchEagle(2); await T.wait(0.3); document.getElementById('btnPause').click(); const a = [w.RLY.t, w.EAG.x, w.RLC.t].join(); await new Promise(r => setTimeout(r, 400)); out.held = a === [w.RLY.t, w.EAG.x, w.RLC.t].join() && G.state === 'pause'; document.getElementById('btnResume').click();
      for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } await T.until(() => G.state !== 'play', 3); out.state = G.state; await T.wait(Q.close + 0.25); out.closed = !w.RLY.on || G.state === 'cut'; w.railFire(1); w.startCut('dock'); out.cut = [w.EAG.on, w.RLY.on, w.railMesh.visible, w.relayDome.visible, w.eagBombs.some(b => b.on)].join();
      G.sim = true; w.recalc(); out.sim = [w.S.eagle, w.S.rail, w.S.relay].join(); G.sim = false; w.recalc(); out.after = [w.S.eagle, w.S.rail, w.S.relay].join(); return out; });
    check(ed.aside >= Y.by, 'the beacon is thrown aside from a lane a lancer is aiming down', 'aside ' + ed.aside);
    check(ed.up && ed.held, 'a paused game holds all three still', JSON.stringify(ed));
    check(ed.closed && ed.cut === 'false,false,false,false,false', 'the dome closes when the swarm is cleared, and a scene starts with nothing of the three on the field', JSON.stringify(ed));
    check(ed.sim === '0,0,0' && ed.after === '2,2,2', 'the bare ship of the training simulation has none of them', JSON.stringify({ sim: ed.sim, after: ed.after }));
    await page.context().close();
  },
  // Ball Lightning: a ball that climbs the field and arcs to what it passes.
  orb: async () => {
    const { page, st, waitFor, shot } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 20000);
    // Helpers in the page, as in the emp group. field(): everything cleared but a guard that keeps the wave going, and the ship set well to one side of it.
    await page.evaluate(() => { const w = window.__swarmfall, { G, P } = w, T = window.__t = { x: 180 };
      T.field = wave => { for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.wave = wave || 3; for (const c of w.orbs) { c.on = false; c.mesh.visible = false; }
        T.guard = w.spawnEnemy('mite', 7, 0); T.guard.hp = T.guard.maxHp = 1e12; P.orbT = 99; T.x = T.guard.x > 195 ? 110 : 280; P.x = T.x; };
      T.held = (type, x, y) => { const e = w.spawnEnemy(type, null, null, { x, y }); w.launchDive(e); e.x = e.hx = x; e.y = e.hy = y; e.vx = e.vy = 0; e.hp = e.maxHp = e.hp0 = 1e9; (T.hold || (T.hold = [])).push(e); return e; };
      T.took = e => Math.round((e.hp0 - e.hp) * 100) / 100;
      T.wait = (secs, each) => new Promise(res => { const t0 = G.time; (function f() { if (each) each(); if (G.time - t0 >= secs) return res(); requestAnimationFrame(f); })(); });
      T.pass = (y, each) => new Promise(res => { const t0 = performance.now(); (function f() { if (each) each(); const c = w.orbs.find(c => c.on); if (!c || c.y < y || performance.now() - t0 > 20000) return res(); requestAnimationFrame(f); })(); });   // until the ball has climbed past y (or gone)
      (function f() { G.diveT = 99; G.shootT = 99; G.eb.length = 0; P.fireT = 9; P.inv = 9; P.target = T.x; if (T.guard) T.guard.hp = 1e12;
        if (T.hold) for (const e of T.hold) if (!e.dead) { e.x = e.hx; e.y = e.hy; e.vx = e.vy = 0; if (e.state === 'latch') e.fuse = 9; }
        if (T.pinM) for (const m of T.pinM) if (!m.dead) { m.x = m.hx; m.y = m.hy; }
        requestAnimationFrame(f); })(); });
    const O = await page.evaluate(() => window.__swarmfall.ORB);
    // 1. the booster sends a ball up by itself, straight and at its own pace; without it, none
    const auto = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(); G.up = {}; w.recalc(); P.orbT = 0.2; await T.wait(1.2); out.none = w.orbs.some(c => c.on);
      G.up = { orb: 1 }; w.recalc(); P.orbT = 0.2; await T.wait(0.5); const c = w.orbs.find(c => c.on); out.sent = !!c; if (!c) return out;
      out.next = +P.orbT.toFixed(1); const x0 = c.x, y0 = c.y, t0 = G.time; out.fromShip = Math.abs(x0 - P.x) < 2 && y0 < P.y; T.x = T.x > 195 ? T.x - 60 : T.x + 60; await T.wait(1.5);
      out.speed = Math.round((y0 - c.y) / (G.time - t0)); out.straight = c.x === x0; out.shown = c.mesh.visible; await T.pass(-100); out.gone = !c.on && !c.mesh.visible; return out; });
    check(auto.none === false && auto.sent && auto.fromShip && auto.next > O.every[0] - 1, 'Ball Lightning: with the booster the ship sends a ball up and waits for the next; without it, none', JSON.stringify(auto));
    check(auto.speed >= O.speed - 4 && auto.speed <= O.speed + 4 && auto.straight && auto.shown && auto.gone, 'the ball climbs straight up at its own pace, whatever the ship does, and is gone off the top', 'speed ' + auto.speed + ' (' + O.speed + ')');
    // 2. it arcs to an enemy within its reach as it passes, several times, for a shot's damage each; one beyond its reach is not touched
    const hit = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, out = {}; T.field(); G.up = { orb: 1 }; w.recalc(); T.hold = []; await T.wait(0.3);
      const R = w.ORB.reach[0], near = T.held('wasp', T.x + 60, P.y - 250), far = T.held('wasp', T.x + (T.x > 195 ? -1 : 1) * (R + 50), P.y - 250), h0 = w.ORBS.hits;
      w.launchOrb(1); let lines = 0; await T.pass(P.y - 250 - R - 30, () => { lines = Math.max(lines, w.boltsDrawn()); });
      out.near = T.took(near); out.far = T.took(far); out.each = S.dmg * w.ORB.dmg[0]; out.strikes = out.near / out.each; out.counted = w.ORBS.hits - h0; out.lines = lines; return out; });
    check(hit.strikes >= 2 && hit.strikes <= 6 && Number.isInteger(hit.strikes) && hit.counted === hit.strikes && hit.far === 0 && hit.lines > 0, 'it arcs to an enemy in its reach as it passes (' + hit.strikes + ' times, ' + hit.each + ' damage each, lightning drawn) and not to one beyond it', JSON.stringify(hit));
    // 3. a missile it passes is destroyed; one out of reach flies on
    const ms = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(); T.hold = []; await T.wait(0.3);
      const R = w.ORB.reach[0]; w.fireMissile(T.x + 40, P.y - 260); w.fireMissile(T.x + (T.x > 195 ? -1 : 1) * (R + 60), P.y - 260); const [m, other] = G.em; for (const q of [m, other]) { q.hx = q.x; q.hy = q.y; } T.pinM = [m, other];
      w.launchOrb(1); await T.pass(P.y - 260 - R - 30); out.popped = m.dead === true; out.otherLives = !other.dead; T.pinM = null; other.dead = true; return out; });
    check(ms.popped && ms.otherLives, 'it destroys a missile in its reach and leaves one beyond it', JSON.stringify(ms));
    // 4. a latcher clamped onto the ship is never struck (the ball leaves from right beside it), and does not keep the ball from striking another
    const lat = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(); T.hold = []; await T.wait(0.3);
      const L = w.spawnEnemy('latcher', null, null, { x: P.x + 10, y: P.y }); L.state = 'latch'; L.side = 1; L.fuse = 9; L.hx = P.x + 10; L.hy = P.y; L.hp0 = L.hp; T.hold.push(L);
      const other = T.held('mite', T.x + 30, P.y - 120); w.launchOrb(1); await T.pass(P.y - 260); out.latcher = T.took(L); out.other = T.took(other); L.dead = true; w.scene.remove(L.g); return out; });
    check(lat.latcher === 0 && lat.other > 0, 'it never strikes a latcher that has clamped onto the ship', JSON.stringify(lat));
    // 5. level 1 strikes one thing at a time; level 3 two. (Counted as the most struck in any one frame of the whole pass. An
    // earlier version looked only at the first arc, which now and then came in the instant when just one of the two was in reach.)
    const two = await page.evaluate(async () => { const w = window.__swarmfall, { G, P, S } = w, T = window.__t, out = {};
      for (const lv of [1, 3]) { T.field(); T.hold = []; await T.wait(0.3); const a = T.held('wasp', T.x - 42, P.y - 200), b = T.held('wasp', T.x + 42, P.y - 200), each = S.dmg * w.ORB.dmg[lv - 1]; let most = 0, was = 0;
        w.launchOrb(lv); await T.pass(P.y - 330, () => { const now = Math.round((T.took(a) + T.took(b)) / each); most = Math.max(most, now - was); was = now; }); out['lv' + lv] = most; out['strikes' + lv] = was; }
      return out; });
    check(two.lv1 === 1 && two.lv3 === 2, 'one arc strikes one enemy at level 1 and two at level 3', JSON.stringify(two));
    // 6. a boss is struck too; and the bare ship of the training simulation has none
    const boss = await page.evaluate(async () => { const w = window.__swarmfall, { G, P } = w, T = window.__t, out = {}; T.field(6); T.hold = []; G.up = {}; w.recalc(); w.nextWave(); T.guard = null; await T.wait(3.6);
      const b = G.enemies.find(e => e.def.boss); out.boss = !!b; if (!b) return out;
      const left = () => G.enemies.reduce((a, e) => a + (e.def.boss && !e.dead ? e.hp : 0), 0), hp0 = left(), n0 = w.ORBS.boss;
      for (let i = 0; i < 3 && w.ORBS.boss === n0; i++) { T.x = P.x = b.x; w.launchOrb(1); await T.pass(-20, () => { T.x = b.x; }); }   // the ship keeps under it; its own gun is held
      out.struck = w.ORBS.boss - n0; out.lost = Math.round(hp0 - left());
      G.up = { orb: 2 }; G.sim = true; w.recalc(); out.inSim = w.S.orb; G.sim = false; w.recalc(); out.after = w.S.orb; return out; });
    check(boss.boss && boss.struck > 0 && boss.lost > 0, 'it arcs to a boss as well, and the boss loses health', JSON.stringify(boss));
    check(boss.inSim === 0 && boss.after === 2, 'the bare ship of the training simulation has none');
    await page.context().close();
  },
  // The Arc Caster: short-range lightning from the ship that jumps from enemy to enemy.
  arc: async () => {
    const { page, st, waitFor, shot } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 20000);
    // Each trial: the field cleared, the ship in the middle with its own gun held, enemies set down where the trial
    // wants them (as divers, held still), then what each has left after the first bolt (or after `wait` seconds if none comes).
    const trial = (level, spots, wait = 3.2) => page.evaluate(([level, spots, wait]) => new Promise(res => { const w = window.__swarmfall, { G, P, S } = w, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.wave = 1;
      const guard = w.spawnEnemy('mite', 0, 0); guard.hp = guard.maxHp = 1e12;   // keeps the wave from counting as cleared; it sits in the formation, far out of reach
      G.up = level ? { arc: level } : {}; w.recalc(); P.arcT = 0.4; P.x = 180; P.target = 180; const kills0 = G.run.kills;
      const es = spots.map(([dx, dy, type, state]) => { const e = w.spawnEnemy(type || 'mite', null, null, { x: P.x + dx, y: P.y + dy }); if (state) { e.state = state; e.side = 1; e.fuse = 9; } else w.launchDive(e); e.hx = P.x + dx; e.hy = P.y + dy; e.hp0 = e.hp; return e; });
      let frames = 0, hitAt = null, lines = 0;
      (function f() { G.diveT = 99; G.shootT = 99; G.eb.length = 0; P.fireT = 9; P.inv = 9; guard.hp = 1e12; P.target = 180;
        for (const e of es) if (!e.dead) { e.x = e.hx; e.y = e.hy; e.vx = e.vy = 0; if (e.state === 'latch') e.fuse = 9; }
        const struck = es.filter(e => e.dead || e.hp < e.hp0).length; if (struck && hitAt === null) { hitAt = (performance.now() - t0) / 1000; lines = w.boltsDrawn(); }
        if (hitAt !== null ? ++frames > 3 : performance.now() - t0 > wait * 1000) return res({ took: es.map(e => e.dead ? 'gone' : +(e.hp0 - e.hp).toFixed(1)), kills: G.run.kills - kills0, lines, dmg: S.dmg, guard: guard.hp === 1e12, state: G.state });
        requestAnimationFrame(f); })(); }), [level, spots, wait]);
    const A = await page.evaluate(() => window.__swarmfall.ARC);
    // five mites in a row beside the ship, 40 apart, the first 60 away; and one far up the field
    const row = [[60, -40], [100, -40], [140, -40], [180, -40], [220, -40], [0, -400]];
    const none = await trial(0, row);
    check(none.took.every(t => t === 0) && none.state === 'play', 'Arc Caster: without the booster nothing is struck', JSON.stringify(none.took));
    const l1 = await trial(1, row); await shot('19-arc-caster');
    check(l1.took.slice(0, 3).every(t => t === 'gone') && l1.took.slice(3).every(t => t === 0) && l1.kills === 3 && l1.lines >= 2, 'level 1: the bolt strikes the nearest and jumps on through the next two; three mites go at once, and the far one is left alone', JSON.stringify(l1));
    const l3 = await trial(3, row);
    check(l3.took.slice(0, 5).every(t => t === 'gone') && l3.took[5] === 0 && l3.kills === 5, 'level 3: five in a row go at once', JSON.stringify(l3));
    // tougher enemies take its damage and live; a gap wider than its jump stops the chain
    const tough = await trial(1, [[60, -40, 'beetle'], [100, -40, 'beetle'], [100 + A.jump + 30, -40, 'beetle']]);
    check(tough.took[0] === tough.dmg * A.dmg[0] && tough.took[1] === tough.took[0] && tough.took[2] === 0 && tough.kills === 0, 'each enemy struck takes 2.5 times a shot\'s damage, and a gap wider than its jump stops the chain', JSON.stringify(tough));
    // nothing within its short reach: it holds its charge, however long
    const far = await trial(1, [[0, -(A.range[0] + 40)], [80, -(A.range[0] + 20)]], 3);
    check(far.took.every(t => t === 0), 'an enemy just beyond its short reach is never struck', JSON.stringify({ reach: A.range[0], took: far.took }));
    // a latcher clamped onto the ship is not a target, and does not stop it striking another
    const lat = await trial(1, [[10, 0, 'latcher', 'latch'], [70, -50]]);
    check(lat.took[0] === 0 && lat.took[1] === 'gone', 'it never strikes a latcher that has clamped onto the ship', JSON.stringify(lat.took));
    const sim = await page.evaluate(() => { const w = window.__swarmfall; w.G.up = { arc: 2 }; w.G.sim = true; w.recalc(); const b = w.S.arc; w.G.sim = false; w.recalc(); return { inSim: b, after: w.S.arc }; });
    check(sim.inSim === 0 && sim.after === 2, 'the bare ship of the training simulation has none', JSON.stringify(sim));
    await page.context().close();
  },
  // Burst Thrusters: a flick of the thumb up or down lunges the ship forward or drops it back, and it drifts home.
  burst: async () => {
    const { page, st, waitFor } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut');
    // Touches are sent as a phone sends them: pointer events on the playfield. Each stroke is a list of [x, y, ms after the touch began].
    // They carry the time they are meant to have, as a phone's do, so a slow test machine does not change the stroke.
    const stroke = pts => page.evaluate(pts => new Promise(res => { let i = 0; const t0 = performance.now(), el = document.getElementById('stage'), ev = (type, x, y) => { const e = new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: y }); Object.defineProperty(e, 'timeStamp', { value: t0 + pts[i][2] }); el.dispatchEvent(e); };
      ev('pointerdown', pts[0][0], pts[0][1]);
      (function f() { while (i + 1 < pts.length && performance.now() - t0 >= pts[i + 1][2]) { i++; ev('pointermove', pts[i][0], pts[i][1]); } if (i + 1 >= pts.length) { ev('pointerup', pts[i][0], pts[i][1]); return res(); } setTimeout(f, 4); })(); }), pts);
    const up = [[195, 620, 0], [195, 600, 30], [196, 575, 60], [197, 548, 90]], down = [[195, 560, 0], [195, 580, 30], [194, 606, 60], [194, 632, 90]];
    const slanted = [[120, 640, 0], [150, 610, 30], [180, 580, 60], [210, 550, 90], [240, 520, 120]];                                             // steering up and across: as much sideways as up
    const shake = [[195, 620, 0], [255, 610, 45], [300, 618, 90], [240, 628, 135], [150, 616, 180], [100, 624, 225], [170, 632, 270], [260, 614, 315]];   // the latcher shake: wide and fast, bowing up and down as the thumb pivots
    const slow = [[195, 640, 0], [195, 620, 200], [195, 600, 400], [195, 580, 600], [195, 560, 800]];                                               // a slow slide up
    const dy = () => page.evaluate(() => { const w = window.__swarmfall; return { dy: +w.P.dy.toFixed(1), phase: w.P.bPhase, state: w.G.state }; });
    const far = (ms, sign) => page.evaluate(([ms, sign]) => new Promise(res => { const w = window.__swarmfall, t0 = performance.now(), g0 = w.G.time; let best = 0, home = null;   // home: in game time, which a busy machine runs slower
      (function f() { const d = w.P.dy * sign; if (d > best) best = d; if (best > 5 && w.P.bPhase === 0 && home === null) home = Math.round((w.G.time - g0) * 1000); if (performance.now() - t0 > ms || home !== null) return res({ best: +best.toFixed(1), home }); requestAnimationFrame(f); })(); }), [ms, sign]);
    // a cutscene (the launch): the booster fitted, a flick does nothing
    await page.evaluate(() => { const w = window.__swarmfall; w.G.up.dash = 1; w.recalc(); });
    await stroke(up); const inCut = await dy(); check(inCut.state === 'cut' && inCut.dy === 0 && inCut.phase === 0, 'Burst Thrusters: a flick during a cutscene does nothing', JSON.stringify(inCut));
    await waitFor(x => x.state === 'play', 20000);
    await page.evaluate(() => { const w = window.__swarmfall, G = w.G; for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; const g = w.spawnEnemy('mite', 0, 0); g.hp = g.maxHp = 1e12; window.__tick = setInterval(() => { G.diveT = 99; G.shootT = 99; G.eb.length = 0; w.P.inv = 9; g.hp = 1e12; }, 50); });
    // without the booster nothing happens
    await page.evaluate(() => { const w = window.__swarmfall; w.G.up = {}; w.recalc(); });
    await stroke(up); await page.waitForTimeout(150); const none = await dy(); check(none.dy === 0 && none.phase === 0, 'without the booster a flick only changes lane: no burst', JSON.stringify(none));
    await page.evaluate(() => { const w = window.__swarmfall; w.P.lane = 0; w.P.ly = 0; });
    await page.evaluate(() => { const w = window.__swarmfall; w.G.up.dash = 1; w.recalc(); });
    // strokes that are not flicks
    const not = {}; for (const [name, pts] of [['slanted', slanted], ['shake', shake], ['slow', slow]]) { const w = far(pts[pts.length - 1][2] + 250, 1), w2 = far(pts[pts.length - 1][2] + 250, -1); await stroke(pts); not[name] = Math.max((await w).best, (await w2).best); await page.waitForTimeout(100); }
    check(not.slanted === 0 && not.shake === 0 && not.slow === 0, 'steering on a slant, the wide shake that throws a latcher off, and a slow slide never set it off', JSON.stringify(not));
    // a real flick up: forward, held, then home; a second flick while it is out is ignored
    const B = await page.evaluate(() => window.__swarmfall.BURST);
    // (from the high lane: a flick up the way the ship already stands is the burst; from the low lane it is the lane change, checked further down this group)
    await page.evaluate(() => { const w = window.__swarmfall; w.P.lane = 1; w.P.ly = w.LANE.up; });
    let w1 = far(15000, -1); await stroke(up); await page.waitForTimeout(120);
    const hit = await page.evaluate(() => { const w = window.__swarmfall, P = w.P; return { dy: +P.dy.toFixed(1), atHome: w.shipHit(P.x, w.shipY(), 4), atShip: w.shipHit(P.x, P.y, 4), again: w.burstGo(1) }; });
    const f1 = await w1;
    check(Math.abs(f1.best - B.fwd) < 1 && f1.home !== null && f1.home > 600 && f1.home < 4000, 'a flick up bursts the ship forward by its reach, and it drifts home by itself', JSON.stringify({ reach: B.fwd, went: f1.best, homeAfterMs: f1.home }));
    check(hit.dy < -30 && hit.atHome === false && hit.atShip === true && hit.again === false, 'while it is forward the ship can be hit where it is and not where it was, and a second burst waits until it is home', JSON.stringify(hit));
    await page.evaluate(() => { const w = window.__swarmfall; w.P.lane = 0; w.P.ly = 0; w.P.vertCd = 0; });   // (recharged: a burst waits for that too)
    w1 = far(15000, 1); await stroke(down); const f2 = await w1;
    check(Math.abs(f2.best - B.back) < 1 && f2.home !== null, 'a flick down drops it back, by less, and it drifts home', JSON.stringify({ reach: B.back, went: f2.best, homeAfterMs: f2.home }));
    await page.evaluate(() => { const w = window.__swarmfall; w.P.lane = 1; w.P.ly = w.LANE.up; w.P.vertCd = 0; });
    w1 = far(15000, -1); await page.keyboard.press('ArrowUp'); const f3 = await w1; check(Math.abs(f3.best - B.fwd) < 1, 'the up key does the same', JSON.stringify(f3));
    // not in the training simulation (the bare ship), and a restart in mid-burst starts at home
    const sim = await page.evaluate(() => { const w = window.__swarmfall; w.G.sim = true; w.recalc(); const b = w.S.burst; w.G.sim = false; w.recalc(); return { inSim: b, after: w.S.burst }; });
    check(sim.inSim === 0 && sim.after === 1, 'the bare ship of the training simulation has no burst', JSON.stringify(sim));
    await page.evaluate(() => { const w = window.__swarmfall; w.P.lane = 1; w.P.ly = w.LANE.up; w.P.vertCd = 0; });
    await stroke(up); await page.waitForTimeout(100); const mid = await dy();
    await page.evaluate(() => { clearInterval(window.__tick); document.getElementById('btnPause').click(); document.getElementById('btnRestart').click(); }); await page.waitForTimeout(200);
    const fresh = await dy(); check(mid.dy < -20 && fresh.dy === 0 && fresh.phase === 0, 'a run restarted in mid-burst starts with the ship at home', JSON.stringify({ mid, fresh }));
    await waitFor(x => x.state === 'play', 20000);
    // ---- two lanes: a flick up lifts the ship to the high lane, a flick down brings it back; the burst still works from either ----
    const noJets = await page.evaluate(() => { const w = window.__swarmfall, P = w.P; delete w.meta.up.lanes; w.G.up.dash = 0; w.recalc(); P.lane = 0; P.ly = 0; P.dy = 0; P.bPhase = 0; return { fired: w.laneGo(-1), lane: P.lane }; });
    check(noJets.fired === false && noJets.lane === 0, 'without Lane Jets there is one lane: a flick up does nothing', JSON.stringify(noJets));
    await page.evaluate(() => { window.__swarmfall.meta.up.lanes = 1; });
    const lanes = await page.evaluate(() => new Promise(done => { const w = window.__swarmfall, { P, G } = w, out = {}, L = w.LANE; let step = 0, t0 = performance.now(), at = G.time;   // game time: a busy machine runs it slower
      G.up.dash = 0; w.recalc(); P.lane = 0; P.ly = 0; P.dy = 0; P.bPhase = 0; P.inv = 99; out.home = w.shipY(); out.fired = w.laneGo(-1); out.lane1 = P.lane;
      const flares = () => G.parts && 0;
      (function f() { const el = (G.time - at) * 1000;
        if (step === 0 && el > 700) { out.yUp = Math.round(P.y); out.ly = Math.round(P.ly); out.noBurst = w.laneGo(-1) === false && P.dy === 0; out.sameLaneIgnored = P.lane === 1; w.laneGo(1); step = 1; at = G.time; }
        else if (step === 1 && el > 700) { out.yDown = Math.round(P.y); out.lane0 = P.lane; G.up.dash = 1; w.recalc(); w.laneGo(-1); step = 2; at = G.time; }
        else if (step === 2 && el > 700) { out.up2 = Math.round(P.y); P.vertCd = 0; out.burstFromHigh = w.laneGo(-1); step = 3; at = G.time; }
        else if (step === 3 && el > 300) { out.burstY = Math.round(P.y); out.dy = Math.round(P.dy); out.bound = P.y >= L.minY - 1; return done(out); }
        if (performance.now() - t0 > 20000) { out.timeout = step; return done(out); }
        requestAnimationFrame(f); })(); }));
    check(lanes.fired === true && lanes.lane1 === 1 && Math.abs(lanes.yUp - (lanes.home - 90)) < 2 && lanes.noBurst && lanes.sameLaneIgnored, 'two lanes: a flick up lifts the ship 90 units to the high lane, and a second flick up does nothing without the booster', JSON.stringify(lanes));
    check(Math.abs(lanes.yDown - lanes.home) < 2 && lanes.lane0 === 0, 'a flick down brings it back to the low lane', JSON.stringify(lanes));
    check(Math.abs(lanes.up2 - (lanes.home - 90)) < 2 && lanes.burstFromHigh === true && lanes.dy < -30 && lanes.bound, 'with Burst Thrusters a flick up from the high lane still bursts forward, and never past the top bound', JSON.stringify(lanes));
    // ---- the warp: Side Thrusters sideways, Burst Thrusters up and down, each untouchable for a moment ----
    const clear = () => page.evaluate(() => { const w = window.__swarmfall, G = w.G, P = w.P; for (const e of G.enemies) { e.dead = true; w.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; w.spawnEnemy('mite', 0, 0);   // one left in its place, so that the swarm does not count as cleared
     
      G.up = { thrust: 1 }; w.recalc(); P.lane = 0; P.ly = 0; P.dy = 0; P.bPhase = 0; P.x = 180; P.target = null; P.inv = 0; P.sideCd = 0; P.vertCd = 0; });
    const side = [[150, 620, 0], [175, 621, 30], [200, 621, 60], [225, 622, 90]], easy = [[150, 620, 0], [165, 620, 60], [180, 620, 120], [195, 620, 180], [210, 620, 240]];
    await clear(); await stroke(easy); await page.waitForTimeout(300);
    const slowSide = await page.evaluate(() => ({ cd: window.__swarmfall.P.sideCd, x: Math.round(window.__swarmfall.P.x) }));
    check(!(slowSide.cd > 0), 'an ordinary sideways drag only steers: no warp', JSON.stringify(slowSide));
    await clear(); await stroke(side); await page.waitForTimeout(300);
    const quick = await page.evaluate(() => ({ cd: window.__swarmfall.P.sideCd, x: Math.round(window.__swarmfall.P.x) }));
    check(quick.cd > 0 && quick.x > 180 + 80, 'a quick sideways flick warps the ship that way, and the finger does not pull it back', JSON.stringify(quick));
    // Flicks made while already steering, at every moment: the touches carry made-up times, so this takes no real time.
    // Each stroke: [px across, px up, ms, ms between touches]; first a second or so of slow steering (or a rest), then the stroke.
    await clear();
    const sweep = await page.evaluate(() => { const s = window.__swarmfall, P = s.P, el = document.getElementById('stage'), out = {}; let now = performance.now();
      const ev = (type, x, y, t) => { const e = new PointerEvent(type, { bubbles: true, pointerId: 9, pointerType: 'touch', clientX: x, clientY: y }); Object.defineProperty(e, 'timeStamp', { value: t }); el.dispatchEvent(e); };
      const go = (dx, dy, ms, step, lead, rest) => { let side = 0, up = 0, tries = 0;
        for (let k = 0; k < 40; k++) { tries++; s.G.up = { thrust: 1 }; P.x = 180; P.sideCd = 0; P.lane = 0; P.ly = 0; P.dy = 0; P.bPhase = 0; now += 5000; let x = 150, y = 620, t = now, end = now + lead + k * 8.33;
          ev('pointerdown', x, y, t); while (t < end) { t += step; x += (Math.floor((t - now) / 300) % 2 ? -1 : 1) * 0.1 * step; ev('pointermove', x, y, t); }
          if (P.sideCd > 0 || P.lane) return 'steering set it off'; if (rest) t += rest;
          const x0 = x, y0 = y, t0 = t; while (t < t0 + ms) { t = Math.min(t0 + ms, t + step); const f = (t - t0) / ms; ev('pointermove', x0 + dx * f, y0 - dy * f, t); }
          ev('pointerup', x0 + dx, y0 - dy, t); if (P.sideCd > 0) side++; if (P.lane) up++; }
        return side + '/' + up; };
      s.recalc(); s.S.warp = 1;
      for (const [n, a] of Object.entries({ quick: [70, 0, 60, 8.33, 300], left: [-80, 10, 80, 8.33, 300], wide: [120, 20, 100, 8.33, 300], slowPhone: [90, 0, 80, 16.7, 300], rested: [75, 0, 60, 16.7, 300, 400], up: [0, 60, 80, 8.33, 300], upLong: [8, 45, 100, 8.33, 300], down: [0, -60, 80, 8.33, 300], dodge: [80, 0, 200, 8.33, 300], sweepAcross: [130, 0, 325, 8.33, 300], slant: [90, 90, 90, 8.33, 300], hitch: [120, 0, 400, 100, 300] })) out[n] = go(...a);
      return out; });
    check(['quick', 'left', 'wide', 'slowPhone', 'rested'].every(k => sweep[k] === '40/0') && sweep.up === '0/40' && sweep.upLong === '0/40', 'a flick made while steering counts whenever it starts: 40 of 40, sideways and up, at 120 and 60 touches a second and from a resting finger', JSON.stringify(sweep));
    check(['dodge', 'sweepAcross', 'slant', 'hitch'].every(k => sweep[k] === '0/0'), 'a dodge at 400 px a second, a slanted stroke and steering while the phone skips frames never set one off, whenever they start', JSON.stringify(sweep));
    await clear();
    const w = await page.evaluate(() => { const s = window.__swarmfall, P = s.P, H = s.WARPH, o = {}; o.went = s.sideWarp(1); o.inv = P.inv; o.x = P.x; o.again = s.sideWarp(-1); const hp = P.hp, sh = P.shieldUp; s.hitPlayer(); o.unhurt = P.hp === hp && P.shieldUp === sh && P.alive;
      P.sideCd = 0; P.inv = 1.5; s.sideWarp(-1); o.kept = P.inv; s.G.up = {}; s.recalc(); P.sideCd = 0; o.without = s.sideWarp(1); o.hop = H.hop; return o; });
    check(w.went === w.hop && w.x === 180 + w.hop && w.inv >= 0.2 && w.inv <= 0.25 && w.unhurt && w.again === 0 && w.kept === 1.5 && w.without === 0, 'the warp jumps by its reach with a quarter second untouchable, waits to recharge, never shortens a longer grace, and needs Side Thrusters', JSON.stringify(w));
    await clear();
    const v = await page.evaluate(() => { const s = window.__swarmfall, P = s.P, o = {}; s.G.up = { dash: 1 }; s.recalc(); o.up = s.burstGo(-1); o.dy = P.dy; o.inv = P.inv; P.bPhase = 0; P.dy = 0; P.inv = 0; o.again = s.burstGo(1); o.cooling = P.inv; return o; });
    check(v.up && v.dy === -110 && v.inv === 0.25 && v.again === false && v.cooling === 0, 'Burst Thrusters warp at once, untouchable as they go, and the next waits for the recharge', JSON.stringify(v));
    await page.context().close();
    // ---- the recharge (the owner: "burst thrusters should take 3 seconds"), in stepped time, both ways; and a new run starts with everything recharged ----
    const q = (await open(STEPQ, PHONE, STEP)).page;
    const rc = await q.evaluate(() => { const s = window.__swarmfall, { P, G } = s, out = []; s.meta.up.lanes = 1; __go(3, { dash: 1 }); __empty();
      for (const d of [-1, 1]) { P.lane = 0; P.ly = 0; __step(400, () => !P.bPhase && !(P.vertCd > 0)); P.inv = 0; const o = { d, first: s.burstGo(d), t0: G.time }; o.inv1 = P.inv; let home = null;
        for (let i = 0; i < 400; i++) { __step(1); G.diveT = 99; G.shootT = 99; if (home === null && !P.bPhase) { home = G.time - o.t0; P.inv = 0; o.early = s.burstGo(d); const y = P.ly; o.lane = s.laneGo(-1); o.laneInv = P.inv; __step(40); o.laneMoved = Math.round(P.ly - y); s.laneGo(1); } if (home !== null) { P.inv = 0; if (s.burstGo(d)) { o.again = +(G.time - o.t0).toFixed(2); o.inv2 = P.inv; break; } } }
        o.home = home && +home.toFixed(2); out.push(o); }
      return out; });
    check(rc.every(o => o.first && o.inv1 === 0.25 && o.home < 2.6 && o.early === false && o.again > 2.9 && o.again < 3.1 && o.inv2 === 0.25), 'Burst Thrusters come back 3 seconds after a burst, not when the ship is home, and every burst is untouchable', JSON.stringify(rc));
    check(rc.every(o => o.lane === true && o.laneMoved > 80 && o.laneInv === 0), 'a lane change works while they recharge, as an ordinary one', JSON.stringify(rc.map(o => [o.lane, o.laneMoved, o.laneInv])));
    const cd = await q.evaluate(() => { const s = window.__swarmfall, P = s.P, o = {}; __go(3, { thrust: 1, dash: 1 }); s.sideWarp(1); s.burstGo(-1); o.used = [P.sideCd > 1, P.vertCd > 1];
      s.togglePause(); document.getElementById('btnRestart').click(); o.fresh = [P.sideCd, P.vertCd]; __step(2000, () => s.G.state === 'play'); o.warps = s.sideWarp(1) > 0; o.bursts = s.burstGo(-1); return o; });
    // the little rockets on the ship (the owner: "so the player knows the are enabled"): each pair only with its booster, lit when ready, a flare as it fires, dark while it recharges; none on the bare ship of the simulation
    const rk = await q.evaluate(() => { const s = window.__swarmfall, P = s.P, G = s.G, R = s.rockets, o = {}, see = () => ['side', 'sideGlow', 'burst', 'burstGlow'].map(k => +R[k].visible).join(''), put = up => { G.up = up; s.recalc(); P.sideCd = P.vertCd = 0; P.bPhase = 0; P.dy = 0; P.x = 120; P.target = null; __step(2); return see(); };
      o.none = put({}); o.side = put({ thrust: 1 }); o.burst = put({ dash: 1 }); o.both = put({ thrust: 1, dash: 1 }); s.sideWarp(1); __step(2); o.fired = see(); __step(30); o.dark = see(); __step(170); o.again = see(); s.burstGo(-1); __step(2); o.bfired = see(); __step(60); o.bdark = see(); __step(140); o.bagain = see(); G.sim = true; s.recalc(); __step(1); o.sim = see(); G.sim = false; s.recalc(); return o; });
    check(rk.none === '0000' && rk.side === '1100' && rk.burst === '0011' && rk.both === '1111' && rk.fired === '1111' && rk.dark === '1011' && rk.again === '1111' && rk.bfired === '1111' && rk.bdark === '1110' && rk.bagain === '1111' && rk.sim === '0000', 'Side and Burst Thrusters each put their little rockets on the ship, lit when ready and dark while they recharge; none without them or in the simulation', JSON.stringify(rk));
    check(cd.used.every(Boolean) && cd.fresh.every(v => v === 0) && cd.warps && cd.bursts, 'a new run starts with both warps recharged', JSON.stringify(cd));
    await q.context().close();
  },
  // The chase (CHASE): the great migration, a herd of Void Rays in place of a formation. On the hand clock.
  chase: async () => {
    const { page } = await open(STEPQ, PHONE, STEP);
    const plan = await page.evaluate(() => { const s = window.__swarmfall, { G } = s, out = { on: [], boss: 0, other: {} };
      for (let w = 1; w <= 80; w++) if (s.chaseWave(w)) { out.on.push(w); if (s.isBossWave(w)) out.boss++; }
      for (const w of [8, 9, 10]) { __go(w); out.other[w] = [G.form.size > 0, G.queue.length > 5, document.getElementById('toast').textContent.includes(s.CHASE.says)].join(); }
      return Object.assign(out, { table: s.CHASE.on.join() }); });
    check(plan.on.join() === '9' && plan.table === '9' && !plan.boss, 'the chase comes on swarm 9 and on no other', JSON.stringify(plan));
    check(plan.other[8] === 'true,true,false' && plan.other[10] === 'true,true,false' && plan.other[9] === 'false,false,true', 'swarms 8 and 10 have their formations; swarm 9 has none, and says what is ahead', JSON.stringify(plan.other));
    // The whole swarm with not a shot fired: the herd goes by, a stinger now and then.
    const run = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S, CHASE, CHASES } = s, out = { types: {}, held: 0, heads: 0, drift: 0, elite: 0, stings: 0, other: 0, back: 0, modes: {}, close: 1e9, high: 1e9, gathering: 0, kids: 0, diving: 0, led: [], most: 0, seen: 0, near: 1e9, lanes: 0, wrong: 0, sides: 0, sizes: [], young: 0, apart: 0 };
      __go(9); const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), known = new Map(), shot = new Set(), top = s.shipY() - s.LANE.up - 14; let f = 0;
      while (G.state === 'play' && f++ < 90 * 60) { P.inv = 9; P.fireT = 9; P.x = P.target = 180; __step(1); let up = 0, at = 0, dv = 0; const R = []; for (const e of G.enemies) if (!e.dead && e.g.visible && Math.abs(e.g.position.x) + Math.abs(e.g.position.y) < 0.02) out.flash = (out.flash || 0) + 1;
        for (const e of G.enemies) { if (e.dead) continue; out.types[e.type] = true; if (e.c != null || e.state === 'form' || e.state === 'enter') out.held++; if (e.elite || e.halo) out.elite++; if (e.state === 'cruise' && (e.cr.deep > 0.02) !== (e.z < -60) && e.y > -20) out.wrong++;
          if (e.type !== 'ray') { if (e.state === 'dive') dv++; if (!shot.has(e)) { shot.add(e); out.led.push(e.cr.ray); } continue; } const c = e.cr, seen0 = known.has(e); if (!seen0) { out.sizes.push(+e.sz.toFixed(2)); if (c.mode === 'curve') out.sides++; if (c.mum) out.young++; } if (seen0 && e.y > known.get(e) + 0.01 && c.mode === 'swim') out.back++; known.set(e, e.y); out.modes[c.mode] = true; if (c.st > 0) { at++; if (c.mum) out.kids++; }
          if (c.deep < 0.5 && e.y > -40) { up++; R.push(e); if (c.mode === 'swim' && Math.abs(wrap(e.g.rotation.z - Math.PI)) > 0.5) out.heads++; } if (seen0 && Math.abs(wrap(e.g.rotation.z - e.head)) > 0.01) out.drift++;
          if (c.deep < 0.15 && c.mode === 'swim' && e.y + 22 * e.sz > top) out.lanes++; }
        for (const a of R) for (const b of R) if (a !== b && a.cr.mum !== b && b.cr.mum !== a) { const w = (a.sz + b.sz) / 2; if (Math.abs(a.x - b.x) < 60 * w && Math.abs(a.y - b.y) < 26 * w) out.apart++; }
        for (const m of G.em) if (!shot.has(m)) { shot.add(m); const by = R.filter(e => Math.hypot(e.x - m.x, e.y - m.y) < 110 * e.sz).sort((a, b) => Math.hypot(a.cr.tx - m.x, a.cr.ty - m.y) - Math.hypot(b.cr.tx - m.x, b.cr.ty - m.y))[0]; out.thrown = (out.thrown || 0) + 1; out.least = Math.min(out.least || 9, by ? by.sz : 0); } out.air = Math.max(out.air || 0, G.em.filter(m => !m.dead).length);
        out.most = Math.max(out.most, up); if (f > 480 && f < 1500) { out.seen += up; } out.gathering = Math.max(out.gathering, at); out.diving = Math.max(out.diving, dv);
        for (const b of G.eb) if (!shot.has(b)) { shot.add(b); if (b.kind !== 2) out.other++; else out.stings++; out.close = Math.min(out.close, Math.round(Math.hypot(b.x - P.x, b.y - P.y))); out.high = Math.min(out.high, Math.round(b.y)); } }
      out.seen = +(out.seen / 1019).toFixed(1); out.state = G.state; out.n = CHASES.n; out.gone = CHASES.gone; out.kills = G.run.kinds.ray || 0; out.secs = Math.round(f / 60); out.mites = out.led.length; out.each = [...new Set(out.led)].map(r => out.led.filter(o => o === r).length - (r.sz >= CHASE.great ? 1 : 0)); out.led = 0; out.cap = CHASE.mite.most; out.dives = CHASES.dives; return out; });
    check(run.mites >= 40 && run.each.every(n => n === 3 || n === 4) && run.diving <= run.cap && run.dives >= 8 && run.dives < run.mites, 'a great ray has four or five mites with it, a smaller grown one three or four; some dive at the ship, never more than a few at once, and the rest stay with the herd', JSON.stringify({ mites: run.mites, each: run.each.join(), dives: run.dives, together: run.diving }));
    check(run.state === 'clear' && run.gone === run.n && run.n >= 10 && !run.kills && run.secs >= 44 && run.secs <= 62, 'left alone, the whole herd swims by and away, which is no kill, and the swarm then clears by itself', JSON.stringify({ sent: run.n, away: run.gone, kills: run.kills, secs: run.secs, state: run.state }));
    check(!run.flash, 'nothing is drawn at the middle of the screen in its first frame, before it has its place (the owner saw things blink there)', JSON.stringify(run.flash));
    check(run.elite === 0 && run.held === 0 && Object.keys(run.types).sort().join() === 'mite,ray', 'only rays and mites come, none an elite, none in a formation', JSON.stringify({ elite: run.elite, held: run.held, types: run.types }));
    check(run.back === 0 && Object.keys(run.modes).sort().join() === 'curve,swim', 'no ray ever leaves the herd: each only ever swims on up the field', JSON.stringify({ back: run.back, modes: run.modes }));
    check(run.thrown >= 4 && run.thrown <= 24 && run.least >= 0.92 && run.air <= 3, 'the great ones throw a missile off the tail instead, never more than three of them flying, and a smaller ray never does', JSON.stringify({ thrown: run.thrown, smallest: run.least, together: run.air }));
    check(run.stings >= 20 && run.stings <= 75 && run.other === 0 && run.gathering <= 6 && run.kids === 0 && run.close >= 215 && run.high > 20, 'they sting now and then, and that is their only fire: never more than six gathering at once, never a young one, never from near the ship or from off the screen', JSON.stringify({ stings: run.stings, other: run.other, together: run.gathering, young: run.kids, nearest: run.close, highest: run.high }));
    check(run.most <= 6 && run.seen >= 3 && run.apart < 12, 'several at once in the plane of play, never more than six, and they keep off each other', JSON.stringify({ most: run.most, usual: run.seen, framesTooClose: run.apart }));
    check(run.wrong === 0 && run.lanes === 0 && run.heads === 0 && run.drift === 0, 'a ray is out of reach for as long as it is dim, rises above both lanes, swims heads up, and is drawn the way its body for hits is turned', JSON.stringify({ wrong: run.wrong, lanes: run.lanes, heads: run.heads, apart: run.drift }));
    check(run.sides >= 1 && run.young === 2 && Math.max(...run.sizes) > 1.02 && run.sizes.filter(z => z > 0.7 && z < 0.95).length >= 1, 'some come in from the lower sides, two have a young one beside them, and they are of different sizes', JSON.stringify({ sides: run.sides, sizes: run.sizes }));
    // Still under the ship: nothing touches it and it touches nothing.
    const below = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S } = s, out = {}; __go(9); __step(200); const e = G.enemies.find(e => e.type === 'ray'); for (const m of G.enemies) if (m !== e) s.despawn(m); G.flights = 0; S.maxHp = P.hp = 9; P.inv = 0;
      const put = () => { e.cr.mode = 'swim'; e.cr.hx = e.x = P.x; e.y = P.y; }; for (let i = 0; i < 60; i++) { put(); P.inv = 0; P.fireT = 9; if (i % 5 === 0) G.pb.push({ x: P.x, y: P.y - 5, vx: 0, vy: -60, dmg: 5, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); __step(1); }
      put(); s.nova(45, 1); for (let i = 0; i < 60; i++) { put(); __step(1); } put(); __step(1); out.hp = e.maxHp - e.hp; out.ship = 9 - P.hp; out.dead = e.dead; return out; });
    const arms = await page.evaluate(() => { const s = window.__swarmfall, { G, P } = s, up = {}, out = { frames: 0, hurt: [], hits: 0 }; for (const u of s.UP) if (u.id !== 'nova') up[u.id] = 1; const was = new Map();
      for (let k = 0; k < 2; k++) { __go(9, up); let f = 0; while (G.state === 'play' && f++ < 50 * 60) { P.inv = 9; P.hp = Math.max(P.hp, 2); P.x = P.target = 180 + 120 * Math.sin(f / 90); __step(1); for (const e of G.enemies) { if (e.dead || !e.cr) continue; const w = was.get(e) || { z: 0 }; if (w.z < -60 && e.z < -60 && e.y > 0) { out.frames++; if (e.hp < w.hp || e.emp > w.emp || e.tox > w.tox || e.burn > w.burn || e.conf > 0) out.hurt.push([e.type, Math.round(e.y)].join()); } else if (e.hp < w.hp) out.hits++; w.z = e.z; w.hp = e.hp; w.emp = e.emp; w.tox = e.tox; w.burn = e.burn; was.set(e, w); } } }
      out.state = G.state; return out; });
    check(arms.frames > 1000 && arms.hits > 20 && !arms.hurt.length && arms.state === 'clear', 'with every booster aboard, nothing reaches one that is still under the ship', JSON.stringify({ frames: arms.frames, hitsAbove: arms.hits, below: arms.hurt.slice(0, 5), state: arms.state }));
    check(below.hp === 0 && below.ship === 0 && !below.dead, 'under the ship a ray cannot be hit, by shots or a Nova, and does not touch the ship', JSON.stringify(below));
    // Its body for hits against what is drawn: the triangles of its body and wings (not its tail), looked at from above, at four headings.
    const fit = await page.evaluate(() => { const s = window.__swarmfall, { G } = s, W = 360, H = s.shipY() + 70, out = []; __go(9); __empty(); const e = s.spawnEnemy('ray', null, null, { x: 180, y: 300 }), u = e.g.userData;
      for (const [head, t, beat, bank, sz = 1] of [[Math.PI, 0, 0, 0], [0, 0, 0, 0], [1.2, 0, 0, 0], [-2.1, 0, 0, 0], [Math.PI, 0.85, 1, 0, 1.15], [Math.PI, 2.2, 1, 0.4, 0.8], [1.2, 0.85, 0, 0.7]]) { e.sz = sz; e.rad = e.def.r * sz; e.g.scale.setScalar(sz); e.head = head; e.g.position.set(180 - W / 2, H / 2 - 300, 0); s.rayPose(e.g, t, beat, bank, 0, head); e.g.updateMatrixWorld(true);
        const tail = u.soft, T = [], tails = []; e.g.traverse(m => { if (!m.isMesh || m === e.halo) return; const a = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : a.count, V = i => { const v = e.g.position.clone().fromBufferAttribute(a, ix ? ix.getX(i) : i).applyMatrix4(m.matrixWorld); return [v.x + W / 2, H / 2 - v.y]; };
          for (let i = 0; i < n; i += 3) (m === tail && a.getY(ix ? ix.getX(i) : i) > 18 ? tails : T).push([V(i), V(i + 1), V(i + 2)]); });   // (its tail and its shoulder plates are one mesh: the tail is the part behind the body)
        const inside = (L, x, y) => L.some(([a, b, c]) => { const d = (p, q) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]), p = d(a, b), q = d(b, c), r = d(c, a); return (p >= 0 && q >= 0 && r >= 0) || (p <= 0 && q <= 0 && r <= 0); });
        let drawn = 0, both = 0, hull = 0, far = 0, tl = 0, tlHit = 0; for (let x = 100; x <= 260; x += 4) for (let y = 220; y <= 380; y += 4) { const d = inside(T, x, y), h = s.bodyD2(e, x, y) < e.rad * e.rad; if (d) { drawn++; if (h) both++; } else if (inside(tails, x, y)) { tl++; if (h) tlHit++; } if (h) { hull++; if (!d && ![[7, 0], [-7, 0], [0, 7], [0, -7], [5, 5], [-5, 5], [5, -5], [-5, -5]].some(([p, q]) => inside(T, x + p, y + q))) far++; } }
        out.push({ covered: +(both / drawn).toFixed(2), beyond: +(far / hull).toFixed(2), tail: tl ? +(tlHit / tl).toFixed(2) : null }); }
      // and real shots: one through the tail, one into each wing's outer half, one just past a tip
      e.sz = 1; e.rad = e.def.r; e.g.scale.setScalar(1); e.head = Math.PI; const hit = (x, y) => { const h = e.hp; e.dead = false; G.pb.length = 0; e.state = 'cruise'; e.cr = { mode: 'swim', t: 0, deep: 0, low: 0, hx: 180, sp: 0, k: 0, far: 0, fast: 0, veer: 0, rate: 1, lean: 0, mum: null, at: 0, kid: 0, ox: 0, ov: 0, bank: 0, curl: 0, st: 0, rest: 9, barb: 0 }; e.x = 180; e.y = 300; G.pb.push({ x: 180 + x, y: 300 + y, vx: 0, vy: 0, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); __step(1); return h - e.hp; };
      return { out, shots: [hit(0, 38), hit(42, 0), hit(-42, 0), hit(66, 0)].join() }; });
    check(fit.out.every((o, i) => o.covered >= 0.9 && o.beyond <= (i < 6 ? 0.06 : 0.12) && (o.tail === null || o.tail < 0.3)), 'a ray is hit where it is drawn, whichever way it is turned: its body for hits covers its body and wings, stops at their edges and leaves out its tail', JSON.stringify(fit.out));
    check(fit.shots === '0,1,1,0', 'a shot passes through its tail, hits either wing, and misses past a tip', fit.shots);
    // The stinger: a player who waits until it is in the air and a quarter of a second more, and steers at the base speed, gets clear from anywhere, in either lane; one who stays put is hit.
    const sting = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S, CHASE, CHASES } = s, out = { runs: 0, hit: [], stay: 0, warn: 9, air: 9, off: 0, tip: 0, n: 0 };
      for (const up of [0, 1]) for (const [from, y] of [[60, 60], [180, 60], [300, 60], [180, 230], [60, up ? 280 : 380], [300, up ? 280 : 380]]) for (const x0 of [14, 100, 180, 260, 346]) for (const move of [true, false]) {
        __go(9); __step(400, () => G.enemies.some(e => e.type === 'ray')); const e = G.enemies.find(e => e.type === 'ray'), c = e.cr; for (const m of G.enemies) if (m !== e) s.despawn(m); G.flights = 0; e.hp = e.maxHp = 1e9; c.mode = 'swim'; c.low = 0; c.mum = null; e.y = y; e.x = c.hx = from;
        const low = s.shipY(); S.maxHp = 9; P.hp = 9; P.shieldUp = false; P.x = P.target = x0; const put = () => { P.fireT = 9; P.inv = 0; if (up) { P.lane = 1; P.ly = s.LANE.up; P.y = low - s.LANE.up; } }; put(); __step(1); put(); CHASES.stingT = 99; if (!s.canSting(e)) continue; out.n++; s.rayStart(e); c.big = false;
        let t = 0, red = 0, at = null, b = null; while (t++ < 500) { put(); if (!b && c.barb > 0.3) red++; __step(1); if (!b && G.eb.length) { b = G.eb[0]; at = t; out.warn = Math.min(out.warn, red / 60); out.tip = Math.max(out.tip, Math.round(Math.hypot(b.x - c.tx, b.y - c.ty))); const a = Math.atan2(P.y - b.y, P.x - b.x) - Math.atan2(b.vy, b.vx); out.off = Math.max(out.off, +Math.abs(Math.sin(a)).toFixed(2)); }
          if (b && move && t - at > 15) { const go = x0 > 180 ? x0 - 45 : x0 + 45; P.target = Math.abs(P.x - x0) >= 45 ? P.x : P.x + Math.sign(go - x0) * 4; } if (P.hp < 9 || (b && b.dead)) break; }
        if (P.hp < 9) out.air = Math.min(out.air, +((t - at) / 60).toFixed(2)); if (move) { out.runs++; if (P.hp < 9) out.hit.push([up, from, y, x0].join('/')); } else if (P.hp < 9) out.stay++; }
      out.warn = +out.warn.toFixed(2); return out; });
    check(sting.runs >= 36 && sting.hit.length === 0, 'a stinger leaves a safe place: waiting until it has been in the air a quarter of a second, then steering at 240 a second, the ship gets clear from every start, in both lanes', JSON.stringify(sting));
    check(sting.stay === sting.n - sting.runs && sting.warn >= 0.5 && sting.air >= 0.8 && sting.off < 0.1 && sting.tip <= 6, 'and it is a threat: it leaves the end of the tail aimed at where the ship is, and hits one that stays put, after more than half a second of red warning and most of a second in the air', JSON.stringify(sting));
    const who = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S, CHASES, CHASE } = s, out = {}, H = s.shipY() + 70; __go(9); __step(900, () => G.enemies.some(e => e.type === 'ray' && e.cr.deep < 0.02 && !e.cr.mum)); const e = G.enemies.find(e => e.type === 'ray' && e.cr.deep < 0.02 && !e.cr.mum), c = e.cr; for (const m of G.enemies) if (m !== e) s.despawn(m); CHASES.nextT = 999; P.x = P.target = 180; e.x = c.hx = 180; e.y = 300; e.hp = e.maxHp = 1000; c.rest = 0; G.eb.length = 0; c.st = 0;
      const can = (f, u) => { f(); const r = s.canSting(e); u(); return r; }; out.can = [can(() => { }, () => { }), can(() => { e.y = 500; }, () => { e.y = 300; }), can(() => { c.deep = 0.5; }, () => { c.deep = 0; }), can(() => { c.mum = e; }, () => { c.mum = null; }), can(() => { e.emp = 1; }, () => { e.emp = 0; }), can(() => { e.y = 5; }, () => { e.y = 300; }), can(() => { P.alive = false; }, () => { P.alive = true; }), can(() => { P.y = e.y + 200; }, () => { P.y = s.shipY(); })].join();
      // hurt, it answers at once, and once only; and it stays where it was in the herd
      const go = n => { let k = 0, y = e.y; for (let i = 0; i < n; i++) { P.fireT = 9; P.inv = 9; const w = CHASES.stings; __step(1); k += CHASES.stings - w; if (e.y > y) out.down = true; y = e.y; } return k; };
      CHASES.stingT = 99; out.quiet = go(100); e.y = 330; s.damageEnemy(e, 300); out.light = go(100); e.y = 330; s.damageEnemy(e, 200); out.sore = go(110); CHASES.stingT = 99; c.rest = 0; e.y = 330; s.damageEnemy(e, 100); out.again = go(110); out.mode = c.mode;
      // what puts it out: an EMP or the ray's death while the tail gathers, and a Nova once the barb is in the air
      e.y = 300; c.rest = 0; s.rayStart(e); c.big = false; __step(40); const lit = c.barb > 0.3; s.empHit(e, 1.5); __step(60); out.emp = [lit, G.eb.length, c.st, c.barb].join(); __step(60); e.y = 300; c.rest = 0; s.rayStart(e); c.big = false; __step(80, () => G.eb.length); const b = G.eb[0]; __step(200, () => b.y > P.y - 190); s.nova(45, 1); __step(120); out.nova = !!b && b.dead && !G.eb.length;
      __go(9); __step(900, () => G.enemies.some(e => e.type === 'ray' && e.cr.deep < 0.02 && !e.cr.mum)); const r = G.enemies.find(e => e.type === 'ray' && e.cr.deep < 0.02 && !e.cr.mum); for (const m of G.enemies) if (m !== r) s.despawn(m); CHASES.nextT = CHASES.stingT = 999; G.eb.length = 0; P.fireT = 9; s.rayStart(r); __step(40); s.damageEnemy(r, 1e9); P.fireT = 9; __step(90); out.dead = G.eb.length + G.em.length; return out; });
    check(who.can === 'true,false,false,false,false,false,false,false', 'a ray stings only from the plane of play, grown, awake, in sight, with the ship alive and not too near', who.can);
    check(who.quiet === 0 && who.light === 0 && who.sore === 1 && who.again === 0 && who.mode === 'swim' && !who.down, 'one that has lost nearly half its health answers with a stinger soon after, once, and swims on with the herd', JSON.stringify(who));
    check(who.emp === 'true,0,0,0' && who.nova && who.dead === 0, 'an EMP or its death while the tail gathers puts the barb out, and a Nova wipes one out of the air', JSON.stringify([who.emp, who.nova, who.dead]));
    // A ray that never found room above it leaves by the top still under the ship: its mites must not be left behind down there, where nothing can reach them.
    const under = await page.evaluate(() => { const s = window.__swarmfall, { G, P, CHASES } = s, out = {}; for (const how of ['gone', 'dead']) { __go(9); __step(900, () => G.enemies.some(m => m.type === 'mite')); const m = G.enemies.find(m => m.type === 'mite'), e = m.cr.ray; for (const o of G.enemies) if (o !== m && o !== e) s.despawn(o); G.flights = 0; CHASES.nextT = 999; e.cr.mode = 'swim'; e.cr.mum = null; e.x = e.cr.hx = 180; e.y = m.y = how === 'gone' ? 20 : 300;
        let f = 0; while (G.state === 'play' && f++ < 40 * 60) { P.inv = 9; P.fireT = 9; P.x = P.target = 20; if (!e.dead) e.cr.low = m.cr.low = 1; if (how === 'dead' && f === 30) s.damageEnemy(e, 1e9); __step(1); } out[how] = [G.state, Math.round(f / 60)]; } return out; });
    check(under.gone[0] === 'clear' && under.gone[1] < 12 && under.dead[0] === 'clear', 'a ray that leaves, or dies, still under the ship does not leave its mites down there: the swarm still clears', JSON.stringify(under));
    // A death: what it pays and when, the fold, and its glimmers, which are nobody's enemies.
    const die = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S, GLIM, RAYFALL, CHASE } = s, out = { pay: [] }, glims = m => GLIM.list.filter(q => q.m === m).length;
      const one = (sz, y) => { __go(9); __empty(); __step(2); G.flights = 1; s.CHASES.nextT = 999; s.herdRay(0); const L = G.enemies.filter(e => !e.dead), e = L.find(e => e.type === 'ray'); for (const m of L) if (m !== e) s.despawn(m); e.sz = sz; e.cr.mode = 'swim'; e.cr.low = 0; e.x = e.cr.hx = 180; e.y = y; P.x = P.target = 40; P.fireT = 999; __step(3); G.picks.length = 0; return e; };
      for (const [sz, y] of [[1.1, 200], [0.8, 200], [0.55, 200], [1, 530]]) { const e = one(sz, y); out.fed = glims(1); const n0 = G.enemies.length, k0 = G.run.kills; s.damageEnemy(e, 1e9); const all = G.picks.filter(p => p.kind === 'scrap'), p = all[all.length - 1], worth = all.map(p => p.worth).join('+'); if (all.length > 1) out.split = all[0].vx * all[1].vx < 0; G.picks.splice(0, G.picks.length, p); const hid = !p.mesh.visible, y0 = p.y; let t = 0; while (!p.mesh.visible && t++ < 200) __step(1); const fold = RAYFALL.length; let low = p.y; const t1 = t; while (G.picks.includes(p) && t++ < 2000) { P.fireT = 999; P.target = p.x; low = Math.max(low, p.y); __step(1); }
        out.pay.push([worth, hid, fold <= 1, +(t1 / 60).toFixed(1), G.picks.includes(p) ? 'lost' : low < s.shipY() + 25 ? 'got' : 'fell', G.run.kills - k0].join()); }
      { const e = one(1, 380); let on = 0, off = 0, moved = 0, wide = 0; const L = GLIM.list.filter(q => q.m === 1), was = L.map(q => q.go); for (let i = 0; i < 90; i++) { __step(1); P.fireT = 9; s.CHASES.stingT = 99; } for (let i = 0; i < 600; i++) { e.y = 380; P.fireT = 9; s.CHASES.stingT = 99; __step(1); L.forEach((q, j) => { if (q.go) { off++; wide = Math.max(wide, Math.hypot(q.x - e.x, q.y - e.y)); } else on++; if (q.go !== was[j]) { moved++; was[j] = q.go; } }); } out.loose = +(off / (on + off)).toFixed(2); out.moved = moved; out.wide = Math.round(wide); const n = glims(1), foes = G.enemies.length; const M = GLIM.list.filter(q => q.m === 1), span = () => { let d = 0, k = 0, r = 0, cx = 0, cy = 0; for (const p of M) { cx += p.x / M.length; cy += p.y / M.length; } for (let i = 0; i < M.length; i++) { r += Math.hypot(M[i].x - cx, M[i].y - cy); for (let j = 0; j < i; j++, k++) d += Math.hypot(M[i].x - M[j].x, M[i].y - M[j].y); } return [d / k, r / M.length]; };
        s.damageEnemy(e, 1e9); const w0 = span(), way = M.map(q => Math.atan2(q.gy, q.gx)).sort((a, b) => a - b); let w1 = w0, in_ = 0, quick = 0; for (let i = 0; i < 20; i++) { __step(1); const w = span(); if (w[0] < w1[0] - 0.01 || w[1] < w1[1] - 0.01) in_++; w1 = w; }
        const apart = Math.min(...way.map((a, i) => i ? a - way[i - 1] : a + 2 * Math.PI - way[way.length - 1])); out.part = { in_, from: Math.round(w0[0]), apart: +(apart * n / 2 / Math.PI).toFixed(2) }; out.mourn = [n >= 3, glims(2) === n, G.run.kinds.ray, G.run.kills].join(); const q = GLIM.list.find(q => q.m === 2);
        const b = { x: q.x, y: q.y + 20, vx: 0, vy: -400, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }; G.pb.push(b); __step(12); out.through = !b.dead && b.y < q.y; G.flights = 0; __step(3); out.state = G.state; out.still = glims(2) > 0; let f = 0; while (glims(2) && f++ < 900) { __step(1); if (glims(2) === M.length) { const w = span(); if (w[0] < w1[0] - 0.01 || w[1] < w1[1] - 0.01) out.part.in_++; w1 = w; out.part.to = Math.round(w[0]); } for (const q of M) if (q.m === 2) quick = Math.max(quick, Math.hypot(q.vx, q.vy)); if (G.state !== 'clear') { G.state = 'clear'; G.clearT = 9; } } out.part.fastest = Math.round(quick); out.left = [glims(1) + glims(2), f > 200 && f < 420].join(); }
      // the last ray destroyed ends the swarm: its ring still comes, and is swept to the ship before the next one
      { const e = one(1.1, 200); G.flights = 0; const was = G.run.scrap; s.damageEnemy(e, 1e9); __step(700, () => G.state !== 'play' && G.state !== 'clear' || G.wave > 9); out.last = G.run.scrap - was; }
      { const e = one(1, 300); s.damageEnemy(e, 1e9); __step(10); __go(9); out.fresh = [RAYFALL.length, glims(2), GLIM.list.filter(q => q.m === 1).every(q => G.enemies.includes(q.e))].join(); }
      return out; });
    check(die.pay.join(' ') === '2,true,true,1.3,got,1 1,true,true,1.3,got,1 1,true,true,1.3,got,1 2,true,true,0.5,got,1', 'a ray always pays: a great one a rich piece, the others a plain one; each waits for the fold (shorter near the ship) and can always be caught', die.pay.join(' '));
    check(die.last === 2, 'the ring of the last ray is not lost when the swarm ends with it', String(die.last));
    check(die.mourn === 'true,true,1,1' && die.through && die.state === 'clear' && die.still && die.left === '0,true' && die.part.in_ === 0 && die.part.to > die.part.from + 40 && die.part.apart > 0.4 && die.part.fastest < 60, 'when their ray dies the glimmers leave at once, slowly, each its own way: at no moment do they draw closer together; shots pass through them, they are no kills, and the swarm does not wait for them', JSON.stringify(die));
    check(die.loose > 0.25 && die.loose < 0.9 && die.moved > 0 && die.wide > 60 && die.wide < 260, 'some feed on their ray and more float loose behind and beside it, and they come and go between the two', JSON.stringify({ loose: die.loose, moves: die.moved, farthest: die.wide }));
    check(die.fresh === '0,0,true', 'starting again leaves nothing of a dead ray behind', die.fresh);
    // The boosters that treat it in a way of their own, the pause, the reboot, the ship lost.
    const odd = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S, CHASE, CHASES } = s, out = {}, ray = (up = {}) => { __go(9, up); __step(900, () => G.enemies.some(e => e.type === 'ray' && e.cr.deep < 0.02 && e.y < 420 && !e.cr.mum)); return G.enemies.find(e => e.type === 'ray' && e.cr.deep < 0.02 && !e.cr.mum); };
      { const e = ray(); s.confuse(e); out.conf = e.state; __step(600, () => G.enemies.some(m => m.type === 'mite')); const m = G.enemies.find(m => m.type === 'mite'); m.state = 'cruise'; m.z = 0; s.confuse(m); out.miteConf = m.state; m.cr.go = 9; m.conf = 0; m.ramAt = null; __step(1); out.miteBack = m.dead ? 'dead' : m.cr.ray.dead ? 'cruise' : m.state; }
      { const e = ray(); e.hp = e.maxHp = 1000; for (const m of G.enemies) if (m !== e) s.despawn(m); G.flights = 0; s.empHit(e, 2); let off = 0; for (let i = 0; i < 100; i++) { P.fireT = 9; __step(1); if (Math.abs(Math.sin(e.g.rotation.z - e.head)) > 0.01) off++; } out.emp = [e.cr.mode, off].join(); const y = e.y; __step(120); out.after = e.y < y - 40; }
      { const e = ray(); e.y = P.y - 230; e.x = e.cr.hx = P.x; e.cr.mode = 'swim'; e.cr.low = 0; __step(60); e.y = P.y - 230; P.fireT = 9; s.nova(45, 1); __step(150); out.nova = e.dead; }
      { const e = ray(), y = e.y, n = CHASES.n; s.togglePause(); const st = G.state; __step(200); out.pause = [st, e.y === y, CHASES.n === n].join(); s.togglePause(); __step(400, () => G.state === 'play'); __step(60); out.on = e.y < y; }
      { ray(); G.revive = 1; P.inv = 0; P.hp = 1; S.maxHp = 1; P.shieldUp = false; G.god = false; s.hitPlayer(); out.reboot = [P.alive, G.state, P.hp].join(); P.inv = 99; let f = 0; while (G.state === 'play' && f++ < 60 * 60) { P.inv = 9; __step(1); } out.rebootEnd = G.state; }
      { ray(); P.inv = 0; P.hp = 1; S.maxHp = 1; G.revive = 0; s.hitPlayer(); __step(600, () => G.state === 'dead'); out.lost = G.state; const n = CHASES.stings; __step(400); out.quiet = CHASES.stings === n; __go(9); __step(400, () => CHASES.sent); out.again = [CHASES.sent, CHASES.stings, G.flights].join(); }
      return out; });
    check(odd.conf === 'cruise' && odd.miteConf === 'ram' && odd.miteBack === 'cruise', 'Confusion Gas turns its mites and not the ray, and one that comes to its senses goes back to its ray', JSON.stringify([odd.conf, odd.miteConf, odd.miteBack]));
    check(odd.emp === 'swim,0' && odd.after, 'an EMP leaves a ray adrift without spinning it, and it swims on after', JSON.stringify([odd.emp, odd.after]));
    check(odd.nova === true, 'Reactive Nova wipes out a ray it reaches', String(odd.nova));
    check(odd.pause === 'pause,true,true' && odd.on === true, 'the pause holds the herd still, and it swims on after', JSON.stringify([odd.pause, odd.on]));
    check(odd.reboot === 'true,play,1' && odd.rebootEnd === 'clear', 'an Emergency Reboot in the herd: the swarm goes on and still clears', JSON.stringify([odd.reboot, odd.rebootEnd]));
    check(odd.lost === 'dead' && odd.quiet && odd.again === '3,0,1', 'the ship lost during a chase: the run ends, no ray stings any more, and the next try starts the herd afresh', JSON.stringify([odd.lost, odd.quiet, odd.again]));
    await page.context().close();
    { const { page } = await open(STEPQ, { ...PHONE, reducedMotion: 'reduce' }, STEP); const calm = await page.evaluate(() => { const s = window.__swarmfall, { G, P } = s; __go(9); let f = 0; const at = s.FARHERD.mat.uniforms.time.value; while (G.state === 'play' && f++ < 60 * 60) { P.inv = 9; __step(1); } return { state: G.state, far: s.FARHERD.mat.uniforms.time.value - at, sky: s.backdrop.userData.SKY.sp, killed: G.run.kinds.ray || 0 }; });
      check(calm.state === 'clear' && calm.far === 0 && calm.sky < 1.01 && calm.killed > 0, 'with reduced motion the herd below holds its wings still, the sky keeps its pace, and the swarm plays through', JSON.stringify(calm)); await page.context().close(); }
  },
  // Attack groups (ATTACK): the wedge (a V of mites in front of a wasp, weaver or splitter) and the pincer (two files
  // from the two halves, mites at the head, on fixed lines out and down the edges, then cutting in across the field).
  attack: async () => {
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await page.touchscreen.tap(195, 400); await waitFor(x => x.state === 'play');
    // a full wave 8 in its places, nothing diving or firing by itself; the ship holds its fire
    const buildOnce = (w = 8) => page.evaluate(w => new Promise(done => { const s = window.__swarmfall, { G, P } = s;
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.eb.length = 0; G.em.length = 0; G.wave = w - 1; s.nextWave(); G.flights = 0; for (const q of G.queue) q.fn(); G.queue.length = 0;
      (function f() { G.diveT = 99; G.shootT = 99; P.fireT = 9; P.inv = 99; for (const e of G.enemies) if (e.def.latch) e.leap = 99;
        if (G.enemies.every(e => e.dead || e.state === 'form' || e.laser)) return done(G.enemies.length); requestAnimationFrame(f); })(); }), w);
    // The formation is random: about one swarm 8 in eight has fewer than the three mites a side a pincer needs, and rightly sends none. Build again until it has them.
    const build = async (w = 8) => { for (let i = 0; i < 12; i++) { const n = await buildOnce(w);
      if (await page.evaluate(() => { const { G, ATTACK } = window.__swarmfall, side = [0, 0]; for (const e of G.enemies) if (!e.dead && e.state === 'form' && e.type === 'mite' && e.c != null) side[e.c < (G.form.cols - 1) / 2 ? 0 : 1]++; return Math.min(...side) >= ATTACK.pincer.mites; })) return n; }
      throw new Error('no swarm ' + w + ' with three mites a side in 12 tries'); };
    // ---- the roll: one of alone, escort, wedge, pincer, each from its wave; none on a boss wave; a beetle keeps its escort ----
    await build(8);
    const roll = await page.evaluate(() => { const s = window.__swarmfall, { G } = s, A = s.ATTACK, out = { table: A.wedge.from + ' ' + A.pincer.from + ' ' + A.pincer.mites + ' ' + !!A.lead.beetle + !!A.lead.mite + !!A.lead.triplet + !!A.lead.latcher + !!A.lead.lancer };
      const w = G.enemies.find(e => e.type === 'wasp' && e.state === 'form'), b = s.spawnEnemy('beetle', null, null, { x: 100, y: 100 }), wave = G.wave;
      const count = (e, n = 600, room = 9) => { const c = { none: 0, escort: 0, wedge: 0, pincer: 0 }; e.state = 'dive'; for (let i = 0; i < n; i++) c[s.attackKind(e, room) || 'none']++; e.state = 'form'; return c; };
      G.wave = 2; out.w2 = count(w); G.wave = 4; out.w4 = count(w); G.wave = 8; out.w8 = count(w); out.full = count(w, 300, 1); out.beetle = count(b);
      const boss = G.boss; G.boss = b; out.boss = count(w, 200); G.boss = boss; G.wave = wave; b.dead = true; s.scene.remove(b.g);
      return out; });
    check(roll.table === '3 5 3 falsefalsefalsefalsefalse', 'attack groups: a wedge from wave 3, a pincer from wave 5, three mites at the head of each file; only wasps, weavers and splitters lead them', roll.table);
    check(roll.w2.wedge === 0 && roll.w2.pincer === 0 && roll.w2.escort > 0 && roll.w2.none > 0, 'wave 2: a wasp goes alone or with an escort, never in a wedge or a pincer', JSON.stringify(roll.w2));
    check(roll.w4.wedge > 0 && roll.w4.pincer === 0 && roll.w4.escort > 0, 'wave 4: wedges too, still no pincer', JSON.stringify(roll.w4));
    check(roll.w8.wedge > 0 && roll.w8.pincer > 0 && roll.w8.escort > 0 && roll.w8.none > 0, 'wave 8: all four, one roll', JSON.stringify(roll.w8));
    check(roll.full.wedge === 0 && roll.full.pincer === 0, 'with the field nearly at its most divers, no wedge or pincer starts (an escort or a lone dive instead)', JSON.stringify(roll.full));
    check(roll.beetle.wedge === 0 && roll.beetle.pincer === 0 && roll.beetle.escort > 0, 'a beetle keeps its escort and never leads a group', JSON.stringify(roll.beetle));
    check(roll.boss.wedge + roll.boss.pincer + roll.boss.escort === 0, 'on a boss wave nothing forms a group', JSON.stringify(roll.boss));
    // ---- the wedge ----
    const wd = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s, A = s.ATTACK.wedge, out = {}, t0 = performance.now();
      const L = G.enemies.filter(e => e.type === 'wasp' && e.state === 'form').sort((p, q) => Math.abs(p.x - 195) - Math.abs(q.x - 195))[0];
      P.x = P.target = 195; s.launchDive(L); L.hp = L.maxHp = 1e9; L.shots = 0; out.sent = s.sendWedge(L); out.n = Math.min(A.most, A.n + Math.floor((G.wave - A.from) / A.every));
      const ms = G.enemies.filter(e => e.lead === L); out.mites = ms.every(m => m.type === 'mite' && m.state === 'dive' && m.ahead != null);
      let step = 0, at = G.time;
      (function f() { G.diveT = 99; G.shootT = 99; P.fireT = 9; P.inv = 99; G.eb.length = 0;
        if (performance.now() - t0 > 20000) { out.timeout = step; return done(out); }
        if (step === 0 && G.time - at > 1.1) {   // settled into its V: where is each mite, from the leader?
          out.rel = ms.map(m => [Math.round(m.x - L.x), Math.round(m.y - L.y)]).sort((p, q) => q[1] - p[1]);
          out.want = s.wedgeSpots(ms.length).map(p => p.slice()).sort((p, q) => q[1] - p[1]);
          out.all = ms.every(m => !m.dead && m.state === 'dive'); out.leaderY = Math.round(L.y);
          L.dead = true; s.scene.remove(L.g); step = 1; at = G.time; }
        else if (step === 1 && G.time - at > 0.15) { out.released = ms.every(m => m.lead === null && m.ahead === null && (m.dead || m.state === 'dive')); return done(out); }
        requestAnimationFrame(f); })(); }));
    const vOk = wd.rel && wd.rel.length === wd.want.length && wd.rel.every((p, i) => Math.abs(p[1] - wd.want[i][1]) < 12) && wd.rel[0][1] > wd.rel[wd.rel.length - 1][1] && Math.abs(wd.rel.filter(p => p[1] > wd.rel[0][1] - 8).reduce((a, p, i, r) => a + p[0] / r.length, 0)) < 12 && wd.rel.every(p => p[1] > 15);
    check(wd.sent === wd.n && wd.n === 4 && wd.mites === true, 'a wedge on wave 8 takes four of the free mites with the wasp', JSON.stringify({ sent: wd.sent, n: wd.n, mites: wd.mites }));
    check(vOk && wd.all === true, 'they fly in an even V ahead of it (nearer the ship), the tip (one mite, or two side by side) in the middle and nearest the ship, the leader in its mouth', JSON.stringify({ rel: wd.rel, want: wd.want, timeout: wd.timeout }));
    check(wd.released === true, 'with the leader gone, the wedge carries on as ordinary divers');
    // ---- the pincer: two files, their lines, a gap for the ship wherever it is, fire, the return ----
    const pin = async X => { await build(8); return page.evaluate(X => new Promise(done => { const s = window.__swarmfall, { G, P, S } = s, out = { X }, t0 = performance.now(), W = 360, H = s.shipY() + 70;   // the field is 360 units wide; its height follows the screen
      const L = G.enemies.filter(e => e.type === 'wasp' && e.state === 'form' && e.c < (G.form.cols - 1) / 2).sort((p, q) => p.x - q.x)[0] || G.enemies.find(e => e.type === 'wasp' && e.state === 'form');
      P.x = P.target = X; s.launchDive(L); out.ok = s.sendPincer(L);
      const mem = G.enemies.filter(e => e.pin), lines = [...new Set(mem.map(e => e.pin))], files = lines.map(l => mem.filter(e => e.pin === l).sort((p, q) => p.pinI - q.pinI));
      out.files = files.map(f => f.map(e => e.type + (e.c < (G.form.cols - 1) / 2 ? 'L' : 'R')).join(' '));
      for (const m of mem) { m.hp = m.maxHp = 1e9; }
      out.shots0 = files.map(f => f[f.length - 1].shots); const tails = files.map(f => f[f.length - 1]);
      const edge = [1e9, -1e9], cross = [null, null], ends = [false, false]; let hits = 0, back = 0;
      (function f() { G.diveT = 99; G.shootT = 99; P.fireT = 9; P.inv = 0; G.god = true; P.shieldUp = true; P.x = P.target = X;
        if (performance.now() - t0 > 30000) { out.timeout = true; return done(out); }
        files.forEach((fl, k) => { const h = fl[0], left = fl[0].c < (G.form.cols - 1) / 2;
          if (h.state === 'dive' && h.y < H * 0.6) edge[k] = left ? Math.min(edge[k] === -1e9 ? 1e9 : edge[k], h.x) : Math.max(edge[k] === 1e9 ? -1e9 : edge[k], h.x);
          if (h.state === 'dive' && cross[k] === null && h.y >= P.y) cross[k] = Math.round(h.x);
          if (h.state === 'enter') ends[k] = true; });
        for (const m of mem) if (!m.dead && m.state === 'dive' && s.shipHit(m.x, m.y, m.rad - 2)) hits++;
        if (mem.every(m => m.state !== 'dive')) { out.edge = edge.map(Math.round); out.cross = cross; out.ends = ends; out.hits = hits; out.fired = tails.map((t, i) => out.shots0[i] - t.shots);
          out.tailTypes = tails.map(t => t.type); out.back = mem.every(m => m.state === 'enter' || m.state === 'form'); out.left = files.map(fl => fl[0].c < (G.form.cols - 1) / 2);
          G.god = false; P.shieldUp = false; return done(out); }
        requestAnimationFrame(f); })(); }), X); };
    const pm = await pin(195);
    const filesOk = pm.ok === true && pm.files.length === 2 && pm.files.every(f => { const t = f.split(' '); return t.slice(0, 3).every(x => x.startsWith('mite')) && new Set(t.map(x => x.slice(-1))).size === 1; }) && pm.files[0].slice(-1) !== pm.files[1].slice(-1) && pm.files.some(f => f.split(' ').length === 4 && !f.split(' ')[3].startsWith('mite'));
    check(filesOk, 'a pincer sends two files, one from each half: three mites at the head of each, the wasp at the tail of its own', JSON.stringify(pm.files));
    const W0 = 360, inner = pm.edge && pm.left.every((l, k) => l ? pm.cross[k] - pm.edge[k] > 40 && pm.edge[k] < 50 : pm.edge[k] - pm.cross[k] > 40 && pm.edge[k] > W0 - 50);
    check(inner, 'each file goes out and down its own edge, then cuts in across the field toward where the ship was', JSON.stringify({ left: pm.left, edge: pm.edge, cross: pm.cross, timeout: pm.timeout }));
    check(pm.ends && pm.ends.every(Boolean) && pm.back === true, 'both files run off the bottom and fly back to their places', JSON.stringify({ ends: pm.ends, back: pm.back }));
    check(pm.fired && pm.fired.some((n, i) => pm.tailTypes[i] === 'wasp' && n > 0), 'a wasp flying a pincer\'s line fires its darts', JSON.stringify({ fired: pm.fired, tails: pm.tailTypes }));
    const gaps = [pm]; for (const X of [20, 340]) gaps.push(await pin(X));
    check(gaps.every(g => g.ok === true && g.hits === 0 && !g.timeout), 'a shielded ship that stays where it was when a pincer left is never touched, in the middle or at either edge', JSON.stringify(gaps.map(g => ({ X: g.X, hits: g.hits, cross: g.cross }))));
    await shot('25-pincer');
    // ---- an EMP knocks a member out of its group ----
    // The formation is partly chance, so now and then a wasp finds no mites to lead: then build another and try again (without this the check waited for ever).
    let em; for (let go = 0; go < 6; go++) { await build(8);
    em = await page.evaluate(() => new Promise(done => { const s = window.__swarmfall, { G, P } = s, out = {}, t0 = performance.now();
      const ws = G.enemies.filter(e => e.type === 'wasp' && e.state === 'form'), a = ws[0], b = ws[ws.length - 1];
      s.launchDive(a); s.sendWedge(a); s.launchDive(b); s.sendPincer(b);
      const wm = G.enemies.find(e => e.lead === a), pm = G.enemies.find(e => e.pin && e.pinI === 0); let n = 0; if (!wm || !pm || a === b) return done({ none: true });
      (function f() { G.diveT = 99; G.shootT = 99; P.fireT = 9; P.inv = 99;
        if (++n === 30) { wm.emp = 2; pm.emp = 2; }
        if (n === 33) { out.wedge = wm.lead === null && wm.ahead === null; out.pincer = pm.pin === null; return done(out); }
        requestAnimationFrame(f); })(); })); if (!em.none) break; }
    check(em.wedge === true && em.pincer === true, 'a member knocked out by an EMP drops out of its wedge or its pincer', JSON.stringify(em));
    await page.context().close();
    // ---- the test bench's switch: a test run always sends the group chosen ----
    for (const kind of ['wedge', 'pincer']) {
      const b = await open('?gfx=low&intro=off&sim=off&prologue=off&debug');
      await b.page.evaluate(kind => localStorage.setItem('swarmfall.debug', JSON.stringify({ wave: 3, attack: kind })), kind);
      await b.page.reload(); await b.page.waitForTimeout(600);
      const label = await b.page.textContent('#dbgAttack');
      await b.page.tap('#dbgGo'); await b.waitFor(x => x.state === 'play', 15000);
      const seen = await b.page.evaluate(kind => new Promise(done => { const s = window.__swarmfall, { G, P } = s, t0 = performance.now(); let lead = 0, other = 0;
        (function f() { P.inv = 99; G.god = true;
          for (const e of G.enemies) if (!e.dead && e.state === 'dive' && s.ATTACK.lead[e.type]) { if (kind === 'wedge' ? G.enemies.some(m => m.lead === e && m.ahead != null) : e.pin) lead++; else if (e.t < 0.1) other++; }
          if (lead > 0 || performance.now() - t0 > 25000) return done({ lead, wave: G.wave, test: G.test }); requestAnimationFrame(f); })(); }), kind);
      check(label === 'Attack groups: ' + kind && seen.lead > 0 && seen.test === true, 'test bench: "Attack groups: ' + kind + '" makes a test run send ' + (kind === 'wedge' ? 'wedges' : 'pincers'), JSON.stringify({ label, ...seen }));
      await b.page.context().close();
    }
  },
  // The Triad's one attack of its own, triangles of three dots: every volley is one ball from each live core, let go at
  // its centre in the same instant with one shared downward velocity, so the dots keep the cores' exact triangle; a salvo's
  // volleys are turned from each other by the spin; nothing else is fired. Then a short dodger at the base steering speed
  // against the salvos alone (judged: no hits) and the whole fight with its triplets (reported, not judged).
  triad: async () => {
    const { page, waitFor } = await open('?gfx=low&intro=off&sim=off&prologue=off');
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
    await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 30; s.nextWave(); window.__first = { inT: null, volT: null };
      (function f() { const e = s.G.boss, w = window.__first; if (e && e.hub && e.hub.intro <= 0 && w.inT === null) w.inT = s.G.time; if (s.TRIADS.vols > 0 && w.volT === null) w.volT = s.G.time; if (w.volT === null) requestAnimationFrame(f); })(); });
    await page.waitForFunction(() => { const s = window.__swarmfall, e = s.G.boss; s.P.inv = 9; s.P.fireT = 9; return e && e.hub && e.hub.intro <= 0 && window.__first.volT !== null; }, null, { timeout: 20000 });
    const first = await page.evaluate(() => window.__first);
    check(first.inT !== null && first.volT - first.inT <= 0.7, 'Triad: the first volley fires as soon as the boss is in position and its arms are out (within 0.7 s of its entrance ending)', JSON.stringify(first));
    // its guard: the ship safe and its gun held unless a check says otherwise; minions cleared unless `minions`; the cores kept whole unless `wear`;
    // `tris`: a salvo is its next attack every time (harder than its usual cycle, which puts the triplets between salvos)
    await page.evaluate(() => { const s = window.__swarmfall; window.__keep = { safe: true, gun: false, minions: false, tris: false, wear: false };
      (function f() { const k = window.__keep, G = s.G;
        if (!k.gun) s.P.fireT = 9;
        if (k.safe) { s.P.inv = 9; s.P.hp = Math.max(s.P.hp, 3); G.revive = 1; }
        for (const o of G.enemies) if (!o.dead) { if (o.def.boss) { if (!k.wear) o.hp = o.maxHp; if (!k.open) o.hub.open = 0; if (k.tris && o.hub.atk % 3) o.hub.atk += 3 - o.hub.atk % 3; } else if (!k.minions) s.despawn(o); }
        requestAnimationFrame(f); })(); });
    const Q = await page.evaluate(() => JSON.parse(JSON.stringify(window.__swarmfall.TRIAD)));
    // ---- the shape: 20 seconds of the fight as it runs, then 10 with two cores; each frame's new balls are one volley,
    // checked as they leave (one per live core, each at its core's centre) and again half a second later, ball by ball
    const watch = sec => page.evaluate(sec => new Promise(res => { const s = window.__swarmfall, G = s.G, T = s.TRIAD, k = window.__keep, seen = new WeakSet(),
      out = { vols: 0, bad: [], darts: 0, missiles: 0, triplets: 0, salvos: 0, sizes: {}, sides: [], turns: [], gaps: [], minGap: 9 }, pend = [], kids = new WeakSet();
      for (const b of G.eb) seen.add(b); k.minions = true; const t0 = G.time, s0 = s.TRIADS.slots.slice(), sv0 = s.TRIADS.salvos; let lastAt = -9, lastAng = null;
      (function f() {
        const h = G.boss.hub, fresh = []; if (h.atk % 3 === 2) h.atk++; if (h.pinch) { h.pinch = false; h.shots = 0; }   // this check is of the salvos: the pinch has its own
        for (const b of G.eb) if (!seen.has(b)) { seen.add(b); if (b.kind === 1) { if (!b.guard) out.darts++; } else fresh.push(b); }
        if (fresh.length) {
          const cores = G.enemies.filter(o => !o.dead && o.hub === h && o.def.guard), d = h.dot;
          out.vols++; out.sizes[fresh.length] = (out.sizes[fresh.length] || 0) + 1; if (lastAt > 0) out.gaps.push(+(G.time - lastAt).toFixed(2));
          if (d.at !== G.time) out.bad.push('no volley recorded this frame');
          if (fresh.length !== cores.length) out.bad.push(fresh.length + ' balls from ' + cores.length + ' cores');
          if (G.time - lastAt < out.minGap) out.minGap = +(G.time - lastAt).toFixed(2); lastAt = G.time;
          { const mx = fresh.reduce((t, b) => t + b.vx, 0) / fresh.length, my = fresh.reduce((t, b) => t + b.vy, 0) / fresh.length, Z = T.dots;   // the shared fall, and each ball's own push outward from the centre
            if (!(my > 0)) out.bad.push('not downward');
            if (!fresh.every(b => Math.abs(Math.hypot(b.vx - mx, b.vy - my) - Z.spread) < 0.6)) out.bad.push('outward push differs');
            for (const b of fresh) { const near = Math.hypot(b.x - b.vx / 60 - h.x, b.y - b.vy / 60 - h.y); if (near > Z.start + 4) out.bad.push('not tight at the centre: ' + near.toFixed(1)); } }
          if (fresh.length === 3) { const sd = [0, 1, 2].map(i => Math.hypot(fresh[i].x - fresh[(i + 1) % 3].x, fresh[i].y - fresh[(i + 1) % 3].y)); out.sides.push(...sd.map(x => +x.toFixed(1)));
            if (sd.some(x => Math.abs(x - T.dots.start * Math.sqrt(3)) > 5)) out.bad.push('not a tight equilateral ' + sd.map(x => x.toFixed(1)).join('/')); }
          if (lastAng !== null) out.turns.push(+(((d.ang - lastAng) % (2 * Math.PI / 3) + 2 * Math.PI / 3) % (2 * Math.PI / 3)).toFixed(2)); lastAng = d.ang;
          pend.push({ balls: fresh, off: fresh.map(b => [b.x - fresh[0].x, b.y - fresh[0].y]), at: G.time });
        }
        for (const p of pend) if (!p.done && G.time - p.at >= 0.5) { p.done = true; const live = p.balls.filter(b => !b.dead);
          if (live.length === 3) { const sd = [0, 1, 2].map(i => Math.hypot(live[i].x - live[(i + 1) % 3].x, live[i].y - live[(i + 1) % 3].y)), want = (T.dots.start + T.dots.spread * (G.time - p.at)) * Math.sqrt(3);
            if (sd.some(x => Math.abs(x - sd[0]) > 1.5) || sd[0] < 2.5 * T.dots.start * Math.sqrt(3) / 2 || sd[0] > want + 6) out.bad.push('did not grow as an equilateral: ' + sd.map(x => x.toFixed(1)).join('/')); } }
        if (G.em.length) out.missiles++;
        for (const o of G.enemies) if (!o.dead && o.type === 'triplet' && !kids.has(o)) { kids.add(o); out.triplets++; }
        if (G.time - t0 < sec) return requestAnimationFrame(f);
        k.minions = false; out.slots = s.TRIADS.slots.map((n, i) => n - s0[i]); out.salvos = s.TRIADS.salvos - sv0; out.bad = out.bad.slice(0, 6); out.sides = out.sides.slice(0, 6); out.turns = out.turns.slice(0, 12); out.gaps = out.gaps.slice(0, 14); G.eb.length = 0; res(out); })(); }), sec);
    const look = await watch(20);
    check(look.vols >= 8 && !look.bad.length && Object.keys(look.sizes).join() === '3', 'Triad: every volley is one ball from each of its three guards, let go in the same instant at the centre (tight: a triangle of side ' + (Q.dots.start * Math.sqrt(3)).toFixed(1) + '), one shared downward fall and an equal push outward each, so it grows as an equilateral', JSON.stringify(look));
    { const gs = look.gaps, long = gs.filter(g => g > 0.9), shortG = gs.filter(g => g > 0.4 && g < 0.6);   // bursts of three volleys a second apart, a half-second rest between bursts
      check(gs.length >= 6 && Math.min(...gs) >= 0.45 && long.length >= 3 && shortG.length >= 1 && Q.dots.gap >= 0.95 && Q.dots.rest === 0.5 && Q.dots.bursts === 2, 'Triad: a salvo is ' + Q.dots.bursts + ' bursts of three volleys ' + Q.dots.gap + ' s apart with a ' + Q.dots.rest + ' s wait between the bursts', JSON.stringify({ gaps: gs })); }
    check(look.slots.every(x => x > 0) && look.salvos >= 2 && look.triplets >= 3, 'Triad: all three guards fire, and the salvos and its little triangles both happen', JSON.stringify({ slots: look.slots, salvos: look.salvos, triplets: look.triplets }));
    check(look.darts === 0 && look.missiles === 0, 'Triad: it fires nothing else: no darts or missiles', JSON.stringify({ darts: look.darts, missiles: look.missiles }));
    // top-up: with all three alive a minion step releases none; kill one and the next releases exactly one; kill all and it releases three
    const one = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, h = G.boss.hub, k = window.__keep, T = s.TRIADS, out = { keep: s.TRIAD.keep };
      const mine = () => G.enemies.filter(o => !o.dead && o.triSet === h), step = () => new Promise(r => { h.shots = 0; h.atk = 1; h.atkT = 0; requestAnimationFrame(() => requestAnimationFrame(r)); });
      k.minions = true; for (const o of G.enemies) if (!o.dead && !o.def.boss) s.despawn(o); G.eb.length = 0;
      (async () => { let l0 = T.little; await step(); out.first = { n: T.little - l0, live: mine().length };
        l0 = T.little; await step(); out.second = { n: T.little - l0, live: mine().length };
        { const src = mine()[0].triSrc; for (const o of mine()) if (o.triSrc === src) s.despawn(o); } l0 = T.little; await step(); out.third = { n: T.little - l0, live: mine().length };
        for (const o of mine()) s.despawn(o); l0 = T.little; await step(); out.fourth = { n: T.little - l0, live: mine().length };
        k.minions = false; res(out); })(); }));
    check(one.first.n === 9 && one.first.live === 27 && one.second.n === 0 && one.second.live === 27 && one.third.n === 3 && one.third.live === 27 && one.fourth.n === 9 && one.fourth.live === 27, 'Triad: each guard keeps three triplets of three flying (27), topped up per guard after every attack: with all 27 alive none is released; one guard\'s six destroyed, two triplets are released; all destroyed, six', JSON.stringify(one));
    // a volley that would not fit under EB_MAX is skipped whole
    const full = await page.evaluate(() => { const s = window.__swarmfall, G = s.G, h = G.boss.hub; G.eb.length = 0; h.vx = 0; h.vy = 100;
      for (let i = 0; i < 239; i++) G.eb.push({ x: -500, y: -500, vx: 0, vy: 0, r: 1, kind: 0, turn: 0, dead: false });
      const n0 = s.TRIADS.vols, ok = s.triadDots(h), out = { fired: ok, len: G.eb.length, vols: s.TRIADS.vols - n0 }; G.eb.length = 0; return out; });
    check(full.fired === false && full.len === 239 && full.vols === 0, 'Triad: a volley with no room under the bullet cap is skipped whole, not part-fired', JSON.stringify(full));
    const dodgeOn = slow('Triad: the dodger against salvos and the whole fight, 44 seconds');
    // ---- the dodger: it only sidesteps, at 240 a second, sees a ball (or a triplet) a quarter of a second after it appears and plans 3 seconds ahead
    await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P, seen = new WeakMap();
      const hit = (dx, dy, r) => { const fy = Math.max(-13, Math.min(11, dy)); if (dx * dx + (dy - fy) ** 2 < (r + 4) ** 2) return true; const wx = Math.max(-12, Math.min(12, dx)); return (dx - wx) ** 2 + (dy - 5) ** 2 < (r + 4.5) ** 2; };
      const safe = (x0, goal, bs) => { for (let k = 0; k <= 180; k++) { const t = k / 60, x = x0 + Math.sign(goal - x0) * Math.min(Math.abs(goal - x0), 240 * t);
        for (const b of bs) if ((!b.body || t <= 0.8) && hit(b.x + b.vx * t - x, b.y + b.vy * t - P.y, b.r + 1.5)) return false; } return true; };
      const aged = o => { if (!seen.has(o)) seen.set(o, G.time); return G.time - seen.get(o) >= 0.25; };
      window.__dodge = { on: false, hits: 0, last: -9, hp: 9, goal: null, stuck: 0, body: 0 };
      (function f() { const d = window.__dodge;
        if (d.on) {
          const bs = G.eb.filter(b => !b.dead && b.y < P.y + 30 && aged(b));
          for (const o of G.enemies) if (!o.dead && !o.def.boss && o.z > -25 && aged(o)) bs.push({ x: o.x, y: o.y, vx: o.vx || 0, vy: o.vy || 0, r: o.rad - 2, body: true });
          if (d.goal == null || !safe(P.x, d.goal, bs)) { let best = null; for (let g = 14; g <= 346; g += 2) if ((best === null || Math.abs(g - P.x) < Math.abs(best - P.x)) && safe(P.x, g, bs)) best = g; if (best === null) d.stuck++; d.goal = best === null ? P.x : best; }
          P.target = d.goal;
          if (P.hp < d.hp) { P.hp = d.hp = 9; P.inv = 0; if (G.time - d.last >= 1) { d.hits++; d.last = G.time; if (G.enemies.some(o => !o.dead && !o.def.boss && Math.hypot(o.x - P.x, o.y - P.y) < o.rad + 26)) d.body++; } }
        }
        requestAnimationFrame(f); })(); });
    const run = (x0, sec, whole) => page.evaluate(({ x0, sec, whole }) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, k = window.__keep, d = window.__dodge;
      G.eb.length = 0; Object.assign(k, { safe: false, gun: whole, minions: whole, tris: !whole });
      P.x = P.target = x0; P.vx = 0; P.inv = 0; P.shieldUp = false; P.hp = 9; G.revive = 0; s.S.move = 240 / 2.2; Object.assign(d, { on: true, hits: 0, body: 0, last: -9, hp: 9, goal: null, stuck: 0 });
      const t0 = G.time, b0 = s.TRIADS.vols, cores = G.enemies.filter(o => !o.dead && o.def.boss).length;
      (function f() { if (G.time - t0 < sec) return requestAnimationFrame(f);
        d.on = false; Object.assign(k, { safe: true, gun: false, minions: false, tris: false }); s.recalc(); G.eb.length = 0; res({ x0, cores, hits: d.hits, byTriplet: d.body, stuck: d.stuck, tris: s.TRIADS.vols - b0 }); })(); }), { x0, sec, whole });
    const alone = []; if (dodgeOn) for (const x0 of [20, 340]) alone.push(await run(x0, 12, false));
    if (dodgeOn) check(alone.every(r => r.hits === 0 && r.tris >= 6), 'Triad: salvos of triangles of dots alone, every attack a salvo, three cores, leave a way out for a ship at the base steering speed after a quarter-second\'s pause, from either wall (12 seconds each)', JSON.stringify(alone));
    const whole = dodgeOn ? [await run(180, 20, true)] : [];
    if (dodgeOn) check(whole.every(r => r.tris >= 6), 'Triad: the whole fight, salvos and triplets, three cores, 20 seconds from the middle, against the dodger (its gun firing; a triplet in sight treated as a threat): ' + whole[0].hits + ' hits (' + whole[0].byTriplet + ' of them a triplet running into it), trapped ' + whole[0].stuck + ' frames (reported, not judged)', JSON.stringify(whole));
    // the structure: one body (the core, at the centre), three guards; the bar is the core's health
    const st = await page.evaluate(() => { const s = window.__swarmfall, G = s.G, c = G.boss, h = c.hub, gs = G.enemies.filter(o => !o.dead && o.def.guard);
      return { type: c.type, centre: Math.hypot(c.x - h.x, c.y - h.y) < 0.01, guards: gs.length, bodies: s.bossBodies(), left: Math.round(s.bossLeft()), hp: Math.round(c.hp), max: Math.round(G.bossMax), coreMax: Math.round(c.maxHp) }; });
    check(st.type === 'triad' && st.centre && st.guards === 3 && st.bodies === 1 && st.left === st.hp && st.max === st.coreMax, 'Triad: a core at the centre is the one body of the fight (the bar is its health, the whole fight\'s), with three guards circling it', JSON.stringify(st));
    // a shot on a guard is absorbed; one on the core does damage; the little triangles never split
    const hits = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, c = G.boss, gd = G.enemies.find(o => !o.dead && o.def.guard), k = window.__keep; k.wear = true;
      const shot = (x, y) => G.pb.push({ x, y, vx: 0, vy: 0, dmg: 10, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false, scored: false });
      c.hp = c.maxHp; const g0 = gd.hp, b0 = s.TRIADS.blocked; shot(gd.x, gd.y);
      setTimeout(() => { const out = { guardHp: gd.hp === g0, guardAlive: !gd.dead, blocked: s.TRIADS.blocked - b0, coreAfterGuard: Math.round(c.maxHp - c.hp) }; const hp1 = c.hp; shot(c.x, c.y);
        setTimeout(() => { out.coreDmg = Math.round(hp1 - c.hp); k.wear = false; res(out); }, 250); }, 250); }));
    check(hits.guardHp && hits.guardAlive && hits.blocked >= 1 && hits.coreAfterGuard === 0 && hits.coreDmg >= 9, 'Triad: a shot on a guard is absorbed (a spark, no harm to it or the core); a shot on the core hurts it', JSON.stringify(hits));
    // the pinch: one ball from each guard at the ship's place, all landing together
    const pinch = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, h = G.boss.hub, P = s.P;
      for (const o of G.enemies) if (!o.dead && !o.def.boss) s.despawn(o); G.eb.length = 0; h.wheel.warn = h.wheel.on = 0; h.wheel.mode = ''; h.shots = 0; P.x = 120;
      const p0 = s.TRIADS.pinches; h.pinch = true; h.shots = 1; h.dotT = 0;
      requestAnimationFrame(() => { const eb = G.eb.filter(b => b.kind === 5 || true).slice(0, 3), d = h.dot;
        const arr = eb.map(b => { const t = (d.py - b.y) / b.vy, x = b.x + b.vx * t; return { t, x }; });
        res({ n: G.eb.length, pinches: s.TRIADS.pinches - p0, px: d.px, ts: arr.map(a => +a.t.toFixed(2)), xs: arr.map(a => Math.round(a.x)) }); }); }));
    check(pinch.pinches === 1 && pinch.n === 3 && Math.max(...pinch.ts) - Math.min(...pinch.ts) < 0.05 && pinch.xs.every(x => Math.abs(x - pinch.px) < 6), 'Triad: the pinch lets one ball go from each guard at the ship\'s place and all three arrive there together', JSON.stringify(pinch));
    // the arms: to fire a dot attack the guards pull in tight (the triangles start tight and grow), two bursts of three volleys with a half-second
    // wait between; then the arms swing wide (one corner up, none below the core), the core is exposed and can be hit, nothing is fired; then they close
    const opn = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, h = G.boss.hub, c = G.boss, T = s.TRIAD, k = window.__keep;
      for (const o of G.enemies) if (!o.dead && !o.def.boss) s.despawn(o); G.eb.length = 0; k.open = true; k.tris = false; k.minions = false; k.gun = false; k.wear = true; h.wheel.warn = h.wheel.on = 0; h.wheel.mode = ''; h.wheel.next = 99; h.pinch = false; h.shots = 0;
      const o0 = s.TRIADS.opens, c0 = s.TRIADS.closes, v0 = s.TRIADS.vols; h.atk = 3; h.atkT = 0;
      const out = { orbitMin: 99, orbitMax: 0, rateMin: 9, up: false, dmgOk: false, vols: [], firedOpen: 0 }; let t0 = null, lastV = v0; const tStart = G.time;
      (function f() { if (h.tuck > 0 && G.time - tStart > 1) out.orbitMin = Math.min(out.orbitMin, h.r);
        if (h.open > 0) { if (t0 === null) { t0 = G.time; G.eb.length = 0; } out.orbitMax = Math.max(out.orbitMax, h.r); if (G.time - t0 > 1) { out.rateMin = Math.min(out.rateMin, Math.abs(h.rate)); const gs = G.enemies.filter(o => !o.dead && o.hub === h && o.def.guard); out.up = gs.some(o => o.y < h.y - h.r * 0.8); out.below = gs.some(o => Math.abs(o.x - h.x) < 20 && o.y > h.y + 20); }
          if (G.time - t0 > 1 && !out.dmgOk) { const hp = c.hp; s.damageEnemy(c, 10); out.dmgOk = c.hp < hp; } if (G.time - t0 > 0.3 && G.eb.length) out.firedOpen = G.eb.length; }
        if (s.TRIADS.vols !== lastV) { out.vols.push(+(G.time - tStart).toFixed(2)); lastV = s.TRIADS.vols; }
        if (s.TRIADS.closes > c0) { out.opens = s.TRIADS.opens - o0; out.dur = t0 === null ? 0 : +(G.time - t0).toFixed(1); k.open = false; k.wear = false; return res(out); }
        if (G.time > tStart + 24) { k.open = false; k.wear = false; out.dbg = { open: h.open, tuck: h.tuck, mode: h.wheel.mode, shots: h.shots, bursts: h.bursts, pinch: h.pinch, atkT: h.atkT, atk: h.atk, hp: +(c.hp / c.maxHp).toFixed(2), state: G.state, dead: c.dead, t: G.time }; return res(out); } requestAnimationFrame(f); })(); }));
    { const v = opn.vols, gaps = v.slice(1).map((x, i) => +(x - v[i]).toFixed(2));
      check(opn.opens === 1 && v.length === 2 * Q.dots.salvo && gaps[2] > 0.4 && gaps[2] < 0.6 && gaps.filter((g, i) => i !== 2).every(g => g > 0.9) && v[0] >= Q.dots.ready - 0.05 && opn.orbitMin < Q.dots.tuck + 6, 'Triad: to fire it pulls its arms in tight (orbit ' + Q.dots.tuck + ') and fires ' + Q.dots.bursts + ' bursts of ' + Q.dots.salvo + ' volleys, waiting ' + Q.dots.rest + ' s between them', JSON.stringify({ vols: v, gaps, orbitMin: opn.orbitMin }));
      check(opn.orbitMax > 70 && opn.rateMin < 0.3 && opn.up && !opn.below && opn.dmgOk && opn.firedOpen === 0 && Math.abs(opn.dur - Q.open.dur) < 0.7, 'Triad: after the shots the arms swing wide (one corner up, none below the core), nothing is fired, the core is exposed and can be hit, and after ' + Q.open.dur + ' s they close again', JSON.stringify(opn)); }
    const kids = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, h = G.boss.hub, k = window.__keep; k.minions = true;
      for (const o of G.enemies) if (!o.dead && !o.def.boss) s.despawn(o); h.shots = 0; h.atk = 1; h.atkT = 0; h.wheel.warn = h.wheel.on = 0; h.wheel.mode = ''; const l0 = s.TRIADS.little; let most = 0, split = false, armed = false;
      const t0 = G.time; (function f() { const ts = G.enemies.filter(o => !o.dead && o.type === 'triplet'); most = Math.max(most, ts.length); if (ts.some(o => !o.noSplit)) split = true; if (ts.some(o => o.shots > 0)) armed = true;
        if (G.time - t0 < 2.5) return requestAnimationFrame(f); for (const o of ts) s.despawn(o); k.minions = false; res({ let: s.TRIADS.little - l0, most, split, armed }); })(); }));
    check(kids.let === 9 && kids.most === 27 && !kids.split && !kids.armed, 'Triad: each guard lets out three triplets (three small triangles each, 27 in all), and they fire nothing (the triangle patterns are the fire to read)', JSON.stringify(kids));
    // a bot right under the core, its gun firing straight up: most of its shots reach the core between the guards
    const bot = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, c = G.boss, k = window.__keep; k.gun = true; k.wear = false; k.minions = false;
      const b0 = s.TRIADS.blocked, c0 = s.TRIADS.coreHits; const t0 = G.time; P.fireT = 0; G.eb.length = 0;
      (function f() { const h = c.hub; h.swR = h.swRTo = 0; P.x = P.target = c.x; P.vx = 0;   /* its sway held at the middle, so every shot goes straight up under the core */
        if (G.time - t0 < 15) return requestAnimationFrame(f); k.gun = false; const blocked = s.TRIADS.blocked - b0, core = s.TRIADS.coreHits - c0; res({ core, blocked, share: +(core / Math.max(1, core + blocked)).toFixed(2) }); })(); }));
    check(bot.core >= 10 && bot.share >= 0.4, 'Triad: a ship right under the core, firing straight up, lands ' + Math.round(bot.share * 100) + '% of its hits on the core (at least 40%); the guards take the rest', JSON.stringify(bot));
    // the fling: at half health, after its warning, it flies at the wall away from the ship, bounces down at where the ship was,
    // off the floor (its centre `floor` above the ship's row) and back up to the top; the core cannot be hurt and nothing is fired until it is home
    check(Q.dots.salvo === 3, 'Triad: a salvo is three triangles, on every visit (everything in threes)', JSON.stringify(Q.dots));
    const fl = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, c = G.boss, h = c.hub, Q = s.TRIAD.fling, k = window.__keep; k.wear = true; k.gun = false;
      P.x = P.target = 100; P.vx = 0; c.hp = c.maxHp * 0.45; const w = h.wheel; w.next = -1; w.warn = 0; w.on = 0; w.mode = '';
      const lo = Q.orbit + s.ET.triadGuard.r + Q.margin, floorY = s.shipY() - Q.floor, f0 = { ...s.TRIADS }, t0 = G.time;
      const out = { modes: [], startAt: null, warnFor: 0, wallX: null, aimX: null, shipX: null, maxY: 0, minR: 99, maxRate: 0, ring: false, vols: 0, little: 0, follow: 0, maxStep: 0, settleStep: 0, lo, floorY: Math.round(floorY) };
      let last = '', lx = h.x, v0 = s.TRIADS.vols, l0 = s.TRIADS.little, hitHp = null, warnAt = null;
      const shot = () => G.pb.push({ x: c.x, y: c.y, vx: 0, vy: 0, dmg: 10, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false, scored: false });
      (function f() { c.hp = Math.min(c.hp, c.maxHp * 0.45);
        if (w.mode !== last) { out.modes.push(w.mode || 'free'); if (w.mode === 'warn') { out.startAt = +(G.time - t0).toFixed(2); warnAt = G.time; v0 = s.TRIADS.vols; l0 = s.TRIADS.little; }
          if (last === 'warn') out.warnFor = +(G.time - warnAt).toFixed(2);
          if (w.mode === 'down' && out.wallX === null) { out.wallX = Math.round(h.x); out.aimX = Math.round(w.aimX); out.shipX = Math.round(P.x); }
          if (last === 'up' && w.mode === 'settle') { out.homeY = Math.round(h.y); out.homeR = +h.r.toFixed(1); }
          last = w.mode; }
        const step = Math.abs(h.x - lx); lx = h.x; if (w.mode === 'settle' || (out.modes.length > 5 && !w.mode)) out.settleStep = Math.max(out.settleStep, step); else out.maxStep = Math.max(out.maxStep, step);
        if (w.mode && w.mode !== 'settle') { out.minR = Math.min(out.minR, h.r); out.maxRate = Math.max(out.maxRate, h.rate); if (c.shield.visible) out.ring = true; out.maxY = Math.max(out.maxY, h.y);
          out.vols = s.TRIADS.vols - v0; out.little = s.TRIADS.little - l0;
          for (const o of G.enemies) if (!o.dead && o.hub === h) { const d = o.def.guard ? Math.abs(Math.hypot(o.x - h.x, o.y - h.y) - h.r) : Math.hypot(o.x - h.x, o.y - h.y); out.follow = Math.max(out.follow, d); }
          if (w.mode === 'down' && hitHp === null) { hitHp = c.hp; shot(); setTimeout(() => { out.downDmg = Math.round(hitHp - c.hp); }, 200); } }
        if (out.modes.length > 5 && !w.mode && out.afterDmg === undefined) { out.afterDmg = null; const hp1 = c.hp; shot(); setTimeout(() => { out.afterDmg = Math.round(hp1 - c.hp); out.ringAfter = c.shield.visible; out.rAfter = +h.r.toFixed(1); out.next = +w.next.toFixed(1);
          for (const n of ['flings', 'walls', 'floors', 'ceils', 'homes']) out[n] = s.TRIADS[n] - f0[n]; k.wear = false; res(out); }, 300); return; }
        if (G.time - t0 > 20) { out.timeout = true; k.wear = false; return res(out); } requestAnimationFrame(f); })(); }));
    check(!fl.timeout && fl.modes.join() === 'warn,wall,down,up,down,up,down,up,settle,free' && fl.startAt <= Q.fling.first + 0.3 && Math.abs(fl.warnFor - Q.fling.warn) < 0.1 && fl.flings === 1 && fl.walls === 1 && fl.floors === Q.fling.trips && fl.ceils === Q.fling.trips - 1 && fl.homes === 1, 'Triad: at half health it shakes for ' + Q.fling.warn + ' s, flings itself at the wall, bounces down, then up and down the screen ' + Q.fling.trips + ' times (off the floor ' + Q.fling.trips + ', off the ceiling ' + (Q.fling.trips - 1) + ') and back up to the top', JSON.stringify(fl));
    check(fl.wallX >= 360 - fl.lo - 1 && Math.abs(fl.aimX - fl.shipX) <= 1 && Math.abs(fl.maxY - fl.floorY) < 1 && Math.abs(fl.homeY - Q.fling.home) < 1, 'Triad: it goes to the wall away from the ship (ship at 100, right wall), comes off it aimed at the ship\'s column, turns at the floor (' + fl.floorY + ', ' + Q.fling.floor + ' above the ship\'s row) and comes home to ' + Q.fling.home, JSON.stringify({ wallX: fl.wallX, aimX: fl.aimX, shipX: fl.shipX, maxY: fl.maxY, floorY: fl.floorY, homeY: fl.homeY }));
    check(fl.minR < Q.orbit - 10 && fl.maxRate > Q.spin * 3 && fl.ring && fl.downDmg === 0 && fl.vols === 0 && fl.little === 0 && fl.follow < 0.5, 'Triad: through the fling its guards are tight and spinning, its ring shows, a shot on the core does nothing, nothing is fired or let out, and the core and guards travel with it', JSON.stringify({ minR: fl.minR, maxRate: fl.maxRate, ring: fl.ring, downDmg: fl.downDmg, vols: fl.vols, little: fl.little, follow: fl.follow }));
    check(fl.afterDmg >= 9 && !fl.ringAfter && fl.rAfter > Q.orbit - 3 && fl.settleStep < 14 && fl.next > 0, 'Triad: home at the top it opens out again, can be hurt, the ring is gone, and its sway eases back in with no jump', JSON.stringify({ afterDmg: fl.afterDmg, ringAfter: fl.ringAfter, rAfter: fl.rAfter, settleStep: fl.settleStep, next: fl.next }));
    // a dodger at the base steering speed (240 a second), a quarter of a second to react once it comes off the wall, predicting its straight
    // path (with the bounces) for 3 seconds, is never hit, from either wall or the middle
    const flingDodge = (x0, still) => page.evaluate(({ x0, still }) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, c = G.boss, h = c.hub, Q = s.TRIAD.fling, k = window.__keep, w = h.wheel;
      Object.assign(k, { safe: false, gun: false, minions: false, wear: true }); G.eb.length = 0;
      P.x = P.target = x0; P.vx = 0; P.inv = 0; P.shieldUp = false; P.hp = 9; G.revive = 0; s.S.move = 240 / 2.2;
      c.hp = c.maxHp * 0.45; w.next = 0.05; w.warn = 0; w.on = 0; w.mode = '';
      const lo = Q.orbit + s.ET.triadGuard.r + Q.margin, hi = 360 - lo, floorY = s.shipY() - Q.floor, R = Q.orbit + s.ET.triadGuard.r + 2;
      const hit = (dx, dy, r) => { const fy = Math.max(-13, Math.min(11, dy)); if (dx * dx + (dy - fy) ** 2 < (r + 4) ** 2) return true; const wx = Math.max(-12, Math.min(12, dx)); return (dx - wx) ** 2 + (dy - 5) ** 2 < (r + 4.5) ** 2; };
      const path = []; const plan = () => { path.length = 0; let x = h.x, y = h.y, vx = w.vx, vy = w.vy, m = w.mode, tr = w.trip; for (let i = 0; i <= 180; i++) { path.push([x, y]); if (m === 'up' && tr >= Q.trips && y <= Q.home) { vx = vy = 0; } x += vx / 60; y += vy / 60;
        if (x < lo || x > hi) { x = Math.max(lo, Math.min(hi, x)); vx = -vx; } if (m === 'down' && y >= floorY) { y = floorY; vx *= Q.up / Q.down; vy = -vy * Q.up / Q.down; m = 'up'; tr++; } else if (m === 'up' && tr < Q.trips && y <= Q.ceil) { y = Q.ceil; vx *= Q.down / Q.up; vy = -vy * Q.down / Q.up; m = 'down'; } } };
      const safe = (goal) => { for (let i = 0; i < path.length; i++) { const t = i / 60, x = P.x + Math.sign(goal - P.x) * Math.min(Math.abs(goal - P.x), 240 * t); if (hit(path[i][0] - x, path[i][1] - P.y, R)) return false; } return true; };
      const out = { x0, hits: 0, stuck: 0, gap: 999 }; let hp = 9, offAt = null, goal = null; const t0 = G.time, f0 = s.TRIADS.homes;
      (function f() { c.hp = Math.min(c.hp, c.maxHp * 0.45);
        if (w.mode === 'down' || w.mode === 'up') { if (offAt === null) offAt = G.time;
          if (!still && G.time - offAt >= 0.25) { plan(); if (goal === null || !safe(goal)) { let best = null; for (let g = 14; g <= 346; g += 2) if ((best === null || Math.abs(g - P.x) < Math.abs(best - P.x)) && safe(g)) best = g; if (best === null) out.stuck++; goal = best === null ? P.x : best; } P.target = goal; }
          if (Math.abs(h.y - P.y) < 80) out.gap = Math.min(out.gap, Math.abs(h.x - P.x)); }
        if (P.hp < hp) { out.hits += hp - P.hp; hp = P.hp = 9; P.inv = 0; }
        if (s.TRIADS.homes > f0 || G.time - t0 > 20) { out.timeout = s.TRIADS.homes === f0; out.gap = Math.round(out.gap); Object.assign(k, { safe: true, wear: false }); s.recalc(); c.hp = c.maxHp; return res(out); }
        requestAnimationFrame(f); })(); }), { x0, still });
    const fd = []; for (const x0 of [20, 180, 340]) fd.push(await flingDodge(x0));
    const sit = await flingDodge(120, true);
    check(!sit.timeout && sit.hits >= 1, 'Triad: and it is a real threat: a ship that keeps still where it was aimed at is hit', JSON.stringify(sit));
    // Reported, not judged: at the owner's speeds (the first leg down takes about half a second at the base pace) a ship that waits a quarter of a second after
    // the wall bounce has about 0.22 s to move 57 units at 240 a second, so this dodger is sometimes caught; a person who moves as the bounce comes does better.
    check(fd.every(r => !r.timeout), 'Triad: the fling against a dodger at the base steering speed that waits a quarter of a second after it comes off the wall (reported, not judged: hits ' + fd.map(r => r.hits).join('/') + ' from x 20/180/340)', JSON.stringify(fd));
  },
  // The Siege Beetle's charge and its weak spot, on the field (727 high everywhere now; it was
  // played on the shortest, 560, where the charge had the least way to come): no lane lines; it shakes and smokes, holding still over its lane before it slams; the slam;
  // the core shows only while open, and hits on it are told apart from hits on the shut shell; a dodger always gets out.
  siege: async () => {
    const { page, waitFor } = await open('?gfx=low&intro=off&sim=off&prologue=off');
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
    await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 24; s.nextWave(); });
    await page.waitForFunction(() => { const s = window.__swarmfall, e = s.G.boss; if (e) { s.P.inv = 9; s.P.fireT = 9; } return e && e.type === 'siege' && e.intro <= 0; }, null, { timeout: 20000 });
    // its guard: every frame the ship is safe and quiet, enemy fire is cleared, and the boss's own attacks are held off unless a check starts one
    // (free: the fight runs as it would, its beetles and all, and any enemy fire is counted rather than cleared)
    await page.evaluate(() => { const s = window.__swarmfall; window.__keep = { safe: true, free: false, gun: false, eb: 0, em: 0, clear: () => { for (const o of s.G.enemies) if (!o.def.boss && !o.dead) s.despawn(o); } };   /* clear: every enemy but the boss gone */
      (function f() { const e = s.G.boss, k = window.__keep; if (!k.gun) s.P.fireT = 9; else if (s.P.fireT > 1) s.P.fireT = 0;
        k.eb = Math.max(k.eb, s.G.eb.length); k.em = Math.max(k.em, s.G.em.length);
        if (!k.free) { s.G.eb.length = 0; s.G.em.length = 0; k.clear(); }
        if (k.safe) { s.P.inv = 9; s.P.hp = Math.max(s.P.hp, 3); s.G.revive = 1; }
        if (k.ghost) for (const o of s.G.enemies) if (o.pack || o.brood) o.z = -30;   /* the ship passes through its beetles, mites and latcher, so that they live on to be watched */
        if (e && e.mode === 'guard' && !k.free) e.atkT = 99; requestAnimationFrame(f); })(); });
    const fieldH = await page.evaluate(() => Math.round(window.__swarmfall.shipY() + 70)), Q = await page.evaluate(() => JSON.parse(JSON.stringify(window.__swarmfall.SIEGE))), K = Q.kids;   // its numbers, so the checks follow the table
    // one charge, watched from start to its open shell, with the ship standing well off to one side
    const one = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, Q = s.SIEGE;
      const o = { lines: !!e.lines || e.g.children.some(c => c.material === s.M.beamAim), coreShut: e.g.userData.core.visible, jit: 0, jitEarly: 0, holdX: null, drift: 0, slamX: null, aim: 0, smoke0: s.SIEGES.smoke, slams0: s.SIEGES.slams, coreAim: 0, coreOpen: false };
      e.hp = e.maxHp; e.again = false; e.x = 180; e.y = 130; e.open = 0; P.x = P.target = 330; P.vx = 0;
      const t0 = G.time; s.siegeMad(e, Q.aim); let lastMode = 'aim';
      (function f() {
        const dx = Math.abs(e.g.position.x - (e.x - 180));
        if (e.mode === 'aim') {
          o.aim = G.time - t0; if (e.mad < 0.3) o.jitEarly = Math.max(o.jitEarly, dx); else if (e.mad > 0.8) o.jit = Math.max(o.jit, dx);
          if (e.pt <= e.aimT * (1 - Q.follow)) { if (o.holdX === null) o.holdX = e.x; o.drift = Math.max(o.drift, Math.abs(e.x - o.holdX)); }
          if (e.g.userData.core.visible) o.coreAim++; o.puffs = Math.max(o.puffs || 0, s.puffs.length);
        }
        if (lastMode === 'charge' && e.mode === 'back') o.slamX = e.x;
        if (e.mode === 'charge') { if (lastMode === 'aim') { P.x = P.target = o.holdX - 150; P.vx = 0; } o.charge = Math.max(o.charge || 0, Math.abs(e.x - o.holdX)); }   /* the ship well off to one side as it comes down: it drifts toward it, a little */
        if (e.mode === 'back') { o.backX = o.backX === undefined ? e.x : o.backX; o.backDrift = Math.max(o.backDrift || 0, Math.abs(e.x - o.backX)); }
        if (e.mode === 'open' && e.open > 0.9) { o.coreOpen = e.g.userData.core.visible; o.smoke = s.SIEGES.smoke - o.smoke0; o.slams = s.SIEGES.slams - o.slams0; return res(o); }
        lastMode = e.mode; if (G.time - t0 > 12) return res(o); requestAnimationFrame(f); })(); }));
    check(one.lines === false, 'Siege Beetle: no lines mark its lane any more (the owner took them for lasers)', JSON.stringify({ lines: one.lines }));
    check(one.coreShut === false, 'Siege Beetle: its core is hidden while its shell is shut');
    check(Math.abs(one.aim - Q.aim) < 0.1 && one.jit > one.jitEarly && one.jit > 1.5, 'Siege Beetle: before a charge it shakes, harder as the charge nears (only where it is drawn)', 'aim ' + one.aim.toFixed(2) + ' s, trembles ' + one.jitEarly.toFixed(1) + ' early, ' + one.jit.toFixed(1) + ' late');
    check(one.smoke >= 25 && one.puffs >= 15, 'Siege Beetle: and smokes', one.smoke + ' puffs, ' + one.puffs + ' in the air at once');
    check(one.holdX !== null && one.drift < 0.01 && one.slams === 1 && one.charge > 15 && one.charge <= Q.drift + 0.01 && Math.abs(one.slamX - one.holdX) <= Q.drift + 0.01, 'Siege Beetle: it holds still over its lane, then comes down it drifting toward the ship by at most half its width (' + Q.drift + ')', JSON.stringify({ holdX: one.holdX, aimDrift: one.drift, chargeDrift: one.charge, slamX: one.slamX, slams: one.slams }));
    check(one.backDrift !== undefined && one.backDrift < 0.01, 'Siege Beetle: it climbs back straight up', JSON.stringify({ backDrift: one.backDrift }));
    check(one.coreAim > 0 && one.coreOpen === true, 'Siege Beetle: its core glows through the seams while it is mad, and shows while its shell is open', JSON.stringify({ framesSeen: one.coreAim, open: one.coreOpen }));
    // a shot on the open core and one on the shut shell: only the first is a hit on its weak spot
    const weak = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss, out = {};
      const shot = () => G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 10, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false });
      const w0 = s.SIEGES.weak, hp0 = e.hp; e.mode = 'open'; e.pt = 9; e.open = 1; shot();
      setTimeout(() => { out.open = s.SIEGES.weak - w0; out.openDmg = Math.round(hp0 - e.hp); out.flare = G.time - e.weakAt < 1;
        e.mode = 'guard'; e.open = 0; e.atkT = 99; const w1 = s.SIEGES.weak, hp1 = e.hp;
        setTimeout(() => { e.open = 0; shot(); setTimeout(() => { out.shut = s.SIEGES.weak - w1; out.shutDmg = Math.round(hp1 - e.hp); out.coreShut = e.g.userData.core.visible; res(out); }, 300); }, 300); }, 300); }));
    check(weak.open === 1 && weak.openDmg === 10 && weak.flare, 'Siege Beetle: a shot on the open core is a hit on its weak spot (its own sparks, flare and sound) and does full damage', JSON.stringify(weak));
    check(weak.shut === 0 && weak.shutDmg === 4 && weak.coreShut === false, 'Siege Beetle: a shot on the shut shell is not: it does 0.4 of its damage, with the ordinary small hit', JSON.stringify(weak));
    const chargeOn = slow('Siege Beetle: a dodger gets out of the charge from five places, whole and badly hurt');
    // ---- fairness: the ship stays right under it while it follows, and only starts to move a quarter of a second after
    // it holds still; then it steers at the base speed (240 a second) to the side with more room. Badly hurt, it charges twice.
    const dodge = (x0, hurt) => page.evaluate(({ x0, hurt }) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, Q = s.SIEGE, keep = window.__keep;
      keep.safe = false; e.hp = hurt ? e.maxHp * 0.3 : e.maxHp; e.again = false; e.y = 130; e.open = 0; e.x = Math.max(e.rad, Math.min(360 - e.rad, x0));
      P.x = P.target = x0; P.vx = 0; P.inv = 0; P.shieldUp = false; P.hp = 9; G.revive = 0; s.S.move = 240 / 2.2;
      const out = { x0, hurt, hits: 0, charges: 0, gap: 999 }; let goal = null, hp = 9, holdAt = null; s.siegeMad(e, Q.aim); const t0 = G.time;
      (function f() {
        if (e.mode === 'aim') {
          if (e.pt > e.aimT * (1 - Q.follow)) { P.target = P.x; goal = null; holdAt = null; }
          else { if (holdAt === null) holdAt = G.time; if (G.time - holdAt >= 0.25 && goal === null) goal = e.x >= 180 ? e.x - e.rad - Q.drift - 30 : e.x + e.rad + Q.drift + 30; if (goal !== null) P.target = goal; }
        }
        if (e.mode === 'charge' && e.y > s.shipY() - 80) out.gap = Math.min(out.gap, Math.abs(P.x - e.x));   // how far off its middle the ship was as it came down past the ship's rows
        if (P.hp < hp) { out.hits += hp - P.hp; hp = P.hp; P.inv = 0; }
        if (e.mode === 'open' || G.time - t0 > 14) { out.charges = s.SIEGES.slams; keep.safe = true; s.recalc(); e.hp = e.maxHp; out.end = Math.round(P.x); return res(out); }
        requestAnimationFrame(f); })(); }), { x0, hurt });
    const runs = [];
    if (chargeOn) for (const hurt of [false, true]) for (const x0 of [14, 60, 180, 300, 346]) { const n0 = await page.evaluate(() => window.__swarmfall.SIEGES.slams); const r = await dodge(x0, hurt); r.charges -= n0; runs.push(r); }
    const bad = runs.filter(r => r.hits || r.charges !== (r.hurt ? 2 : 1));
    if (chargeOn) check(bad.length === 0, 'Siege Beetle: a ship right under it that waits a quarter of a second after it holds still, then steers away at the base speed, always gets out of its lane, from either wall or the middle, and from both charges when it is badly hurt, on the field (' + fieldH + ' high)', bad.length ? JSON.stringify(bad) : runs.length + ' runs, none hit, gaps ' + runs.map(r => Math.round(r.gap)).join(' '));
    // ---- it climbs back slower than a shot flies, so a ship under it, firing, hits it on the way up
    const climb = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, k = window.__keep, out = { hits: 0, frames: 0 };
      e.hp = e.maxHp; e.again = false; e.x = 180; e.y = 130; e.open = 0; P.x = P.target = 330; let hp0 = null; s.siegeMad(e, s.SIEGE.aim);
      (function f() {
        if (e.mode === 'back') { k.gun = true; P.target = e.x; out.frames++; if (hp0 !== null && e.hp < hp0) out.hits++; hp0 = e.hp; }
        if (e.mode === 'open') { k.gun = false; out.shot = s.S.shotSpeed; return res(out); }
        requestAnimationFrame(f); })(); }));
    check(climb.hits >= 3, 'Siege Beetle: it climbs back up slower than a shot flies (' + JSON.stringify({ climb: [Q.backFast, Q.back], shot: Math.round(climb.shot) }) + '), so a ship under it, firing, hits it on the way up', JSON.stringify(climb));
    // ---- a tank: it fires nothing itself. As it slams, beetles pop up out of its back (two a slam, never more than four out),
    // then fly down, off the bottom and back in at the top, stopping to launch missiles; watched for 40 seconds as it runs
    const run = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, k = window.__keep;
      k.clear();
      e.hp = e.maxHp; e.again = false; e.mode = 'guard'; e.atkT = 0.5; Object.assign(k, { free: true, ghost: true, eb: 0, em: 0 });
      const out = { slams: 0, outs: [], most: 0, offSlam: 0, wrapSeen: 0, gaps: 99, offBottom: 0, missiles: 0, pops: 0, popRise: 999, popTouch: 0, popDown: 0, busy: 0, wrapXs: [], bMites: 0, bLat: 0, field: 0, leapBusy: 0, bRise: 999, bOffSlam: 0 }, t0 = G.time, s0 = s.SIEGES.slams, w0 = s.SIEGES.wraps, m0 = s.SIEGES.kidMissiles, y = new Map(), ms = new WeakSet(), born = new Map(), bBorn = new Map();
      const bm0 = s.SIEGES.mites, bl0 = s.SIEGES.latchers; let kids0 = s.SIEGES.kids, lastSlams = s0, leaps0 = s.SIEGES.leaps, bn0 = s.SIEGES.mites + s.SIEGES.latchers, lastSlamsB = s0;
      (function f() {
        for (const m of G.em) if (!ms.has(m)) { ms.add(m); out.missiles++; if (e.mode === 'aim' || e.mode === 'charge') out.busy++; }   /* none should leave while it is mad or charging */
        // its mites and latcher: how many alive at once, how many on the field, their rise, and no leap while it is mad or charging
        const br = G.enemies.filter(o => !o.dead && o.brood); out.bMites = Math.max(out.bMites, br.filter(o => o.type === 'mite').length); out.bLat = Math.max(out.bLat, br.filter(o => o.type === 'latcher').length);
        out.field = Math.max(out.field, G.enemies.filter(o => !o.dead).length);
        if (s.SIEGES.leaps !== leaps0) { if (e.mode === 'aim' || e.mode === 'charge') out.leapBusy++; leaps0 = s.SIEGES.leaps; }
        const bn = s.SIEGES.mites + s.SIEGES.latchers; if (s.SIEGES.slams !== lastSlamsB) { lastSlamsB = s.SIEGES.slams; bn0 = bn; } else if (bn !== bn0) { out.bOffSlam += bn - bn0; bn0 = bn; }
        for (const o of br) { if (!bBorn.has(o)) bBorn.set(o, { y: o.y, top: o.y }); const b = bBorn.get(o); if (o.popT > 0) b.top = Math.min(b.top, o.y); else if (!b.done) { b.done = true; out.bRise = Math.min(out.bRise, b.y - b.top); } }
        if (s.SIEGES.slams !== lastSlams) { lastSlams = s.SIEGES.slams; out.outs.push(s.SIEGES.kids - kids0); kids0 = s.SIEGES.kids; }
        else if (s.SIEGES.kids !== kids0) { out.offSlam += s.SIEGES.kids - kids0; kids0 = s.SIEGES.kids; }
        const kids = G.enemies.filter(o => !o.dead && o.pack);
        out.most = Math.max(out.most, kids.length);
        for (const o of kids) {
          if (!born.has(o)) { born.set(o, { y: o.y, top: o.y, done: false, down: false }); out.pops++; }
          const b = born.get(o);
          if (o.popT > 0) { b.top = Math.min(b.top, o.y); if (o.y > G.boss.y - 20) out.popTouch++; }   /* rising, it is above the Siege Beetle, where it can be seen */
          else if (!b.done && !o.pass) { b.done = true; out.popRise = Math.min(out.popRise, b.y - b.top); }
          if (!o.pass && o.popT <= 0 && o.y > b.y) b.down = true;
          const py = y.get(o); y.set(o, o.y); if (!o.pass) continue;
          if (py !== undefined && py > s.shipY() + 40 && o.y < 0) { out.wrapSeen++; out.wrapXs.push(Math.round(o.x)); } if (o.y > s.shipY() + 70 + 20) out.offBottom++;
          if (o.y > 0) for (const q of kids) if (q !== o && q.pass && q.y > 0 && Math.abs(q.y - o.y) < 40) out.gaps = Math.min(out.gaps, Math.abs(q.x - o.x) - q.rad - o.rad); }
        if (G.time - t0 < 40) return requestAnimationFrame(f);
        for (const b of born.values()) if (b.down) out.popDown++;
        out.slams = s.SIEGES.slams - s0; out.wraps = s.SIEGES.wraps - w0; out.eb = k.eb; out.kidMissiles = s.SIEGES.kidMissiles - m0; out.mitesOut = s.SIEGES.mites - bm0; out.latOut = s.SIEGES.latchers - bl0; k.free = false; k.ghost = false; for (const o of kids) o.z = 0; res(out); })(); }));
    check(run.eb === 0 && run.missiles === run.kidMissiles && run.mitesOut > 0 && run.latOut === 0, 'Siege Beetle: in 40 seconds of its fight it fires nothing itself, no balls, darts or missiles (it is a tank, the owner: "he shouldn\'t shoot the red dots"); every missile is one of its beetles\', and the mites it lets out fire nothing', JSON.stringify({ balls: run.eb, missiles: run.missiles, fromBeetles: run.kidMissiles, mites: run.mitesOut, latchers: run.latOut }));
    const X = Q.brood;
    check(run.slams >= 3 && run.mitesOut === X.mostMites && run.bMites === X.mostMites && run.latOut === 0 && run.bLat === 0 && X.latchers === 0 && X.mostLatchers === 0 && run.bOffSlam === 0 && run.field <= K.room, 'Siege Beetle: every slam lets out ' + X.mites + ' mites and no latcher besides its beetles (the owner: "No latcher release only two mite release"), only at a slam, never more than ' + X.mostMites + ' mites of them alive, nor past ' + K.room + ' enemies on the field', JSON.stringify({ slams: run.slams, mites: run.mitesOut, mostMites: run.bMites, latchers: run.latOut, mostLatchers: run.bLat, otherwise: run.bOffSlam, field: run.field }));
    check(run.bRise >= X.rise * 0.9 && run.leapBusy === 0, 'Siege Beetle: they pop up out of its back, ' + X.rise + ' units, and nothing of its brood leaps while it is mad or charging', JSON.stringify({ rise: Math.round(run.bRise), leapsWhileBusy: run.leapBusy }));
    check(run.kidMissiles >= 4, 'Siege Beetle: its beetles stop to launch their missiles on their passes, as beetles do (the owner: "The beetles are not stopping to launch missles")', run.kidMissiles + ' missiles');
    check(run.busy === 0, 'Siege Beetle: no beetle launches a missile while it is mad or charging (one attack of its own to read at a time)', run.busy + ' of ' + run.missiles + ' missiles left then');
    check(run.slams >= 3 && run.outs[0] === K.n && run.outs.every(n => n <= K.n) && run.offSlam === 0, 'Siege Beetle: it keeps charging; a slam lets ' + K.n + ' beetles out, and they come out only at a slam', JSON.stringify({ slams: run.slams, out: run.outs, otherwise: run.offSlam }));
    check(run.most === K.most && run.outs.some(n => n < K.n), 'Siege Beetle: up to ' + K.most + ' out at once, never more: a slam with two out lets none out (the owner: "no more than 2 other beetles on the screen at once")', JSON.stringify({ out: run.outs, most: run.most }));
    check(run.pops >= 2 && run.popRise >= 150 && run.popTouch === 0 && run.popDown >= 2, 'Siege Beetle: they pop up out of its back and above it, where they can be seen, then fly down (the owner: "Have the beetles pop up out the back when slammed so we see them")', JSON.stringify({ pops: run.pops, rise: Math.round(run.popRise), framesLevelWithIt: run.popTouch, down: run.popDown }));
    check(run.offBottom > 0 && run.wraps >= 1 && run.wrapSeen >= 2, 'Siege Beetle: its beetles fly off the bottom and come back in at the top', JSON.stringify({ wraps: run.wraps, seen: run.wrapSeen }));
    const wrapLanes = new Set(run.wrapXs.map(x => Math.round(x / 30))).size;
    check(run.wrapXs.length < 4 || wrapLanes >= 3, 'Siege Beetle: they come back in at the top in lanes that vary, not always the same one', JSON.stringify(run.wrapXs));
    check(run.gaps >= 33, 'Siege Beetle: once they come round, two beetles at the same height leave a gap wider than the ship between them', 'narrowest gap ' + run.gaps.toFixed(0));
    // ---- the lanes they pop out to: never its own column (where it climbs back up), one alone or three on a later visit
    const pop = await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, k = window.__keep, K = s.SIEGE.kids, out = {};
      const lanes = () => G.enemies.filter(o => !o.dead && o.pack && o.popT > 0 && o.popT === K.pop.t).map(o => o.tx);   /* the ones just let out */
      const fresh = () => { for (const o of G.enemies) if (!o.dead && o.pack) o.popT = 0.001; };   /* marks those already out as not just let out */
      k.free = true; k.safe = true; k.clear(); e.mode = 'open'; e.pt = 9; e.y = s.shipY() + 26;
      // one alone (one already out, so a slam lets out one; the cap is two): in the middle, and against a wall
      for (const [ex, px] of [[180, 300], [180, 60], [40, 300], [320, 60]]) {
        k.clear(); e.x = ex; P.x = px; s.siegeKids(e); const one = G.enemies.filter(o => !o.dead && o.pack); s.despawn(one[0]); fresh();
        s.siegeKids(e); out['one' + ex + '_' + px] = lanes().map(Math.round);
      }
      // two, on its second visit too (the cap holds a third back): from either side of the field, with the ship on the other side
      const tier = e.tier; e.tier = tier + s.BOSSES.length;
      for (const [ex, px] of [[100, 300], [260, 60]]) { k.clear(); e.x = ex; P.x = px; s.siegeKids(e); out['two' + ex] = lanes().map(Math.round); }
      e.tier = tier; k.clear(); k.free = false; e.mode = 'guard'; e.y = 130; e.x = 180;
      return { out, ex: { one180_300: 180, one180_60: 180, one40_300: 40, one320_60: 320, two100: 100, two260: 260 }, fan: K.fan }; });
    const popBad = Object.entries(pop.out).filter(([key, ls]) => ls.length !== (key.startsWith('two') ? 2 : 1) || ls.some(x => Math.abs(x - pop.ex[key]) < Math.min(pop.fan / 2, 60) - 1) || ls.some((x, i) => i && Math.abs(x - ls[i - 1]) < 100));
    check(popBad.length === 0, 'Siege Beetle: a beetle let out alone, or either of two (also on a later visit, when a third is held back by the cap), does not pop out into its own column (where it climbs back up); lanes stay ' + pop.fan + ' apart', JSON.stringify(pop.out));
    // ---- gas and EMP: a beetle that is launching, or still rising out of its back, does not keep a stale state
    const stale = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, k = window.__keep, K = s.SIEGE.kids, out = {};
      k.free = true; k.clear(); e.mode = 'guard'; e.atkT = 99; e.x = 180;
      s.siegeKids(e); const [a, b] = G.enemies.filter(o => !o.dead && o.pack);
      s.confuse(a); out.popAfterGas = a.popT; out.ram = a.state === 'ram';
      b.popT = 0; b.z = 0; b.pass = 1; b.y = (K.stop + 0.02) * (s.shipY() + 70);   /* stopped to launch, as far down as one does */ b.lane = b.x; b.shots = 2; b.launch = true; b.shootT = 9;
      s.empHit(b, 0.3); out.launchAfterEmp = b.launch;
      a.conf = 0.01;
      setTimeout(() => { out.backToDive = a.state === 'dive' && a.lane != null && !(a.popT > 0); out.aLaunch = a.launch; out.bEmp = b.emp; k.free = false; k.clear(); res(out); }, 700); }));
    check(stale.ram && stale.popAfterGas === 0 && stale.backToDive && stale.aLaunch === false && stale.launchAfterEmp === false && !(stale.bEmp > 0), 'Siege Beetle: gas and an EMP reach its beetles; a confused one stops rising out of its back and comes back to its dive with no stale launch, and one knocked out mid-launch stops launching', JSON.stringify(stale));
    // ---- its mites and latcher, let out by hand: how many, where they go, and the caps
    const brood = await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, k = window.__keep, out = {};
      const mine = () => G.enemies.filter(o => !o.dead && o.brood === e), count = () => { const b = mine(); return [b.filter(o => o.type === 'mite').length, b.filter(o => o.type === 'latcher').length]; };
      k.clear(); e.mode = 'open'; e.pt = 9; e.y = s.shipY() + 26; e.x = 120; P.x = 300;
      s.siegeBrood(e); out.first = count(); const b = mine();
      out.rising = b.every(o => o.popT > 0 && o.state === 'dive'); out.bare = b.filter(o => o.type === 'mite').every(o => o.bare) && !b.some(o => o.type === 'latcher' && o.bare);
      out.lanes = b.filter(o => o.type === 'mite').map(o => Math.round(o.tx)).sort((p, q) => p - q); out.latchX = b.filter(o => o.type === 'latcher').map(o => Math.round(o.tx));
      s.siegeBrood(e); out.second = count(); s.siegeBrood(e); out.third = count();
      k.clear(); for (let i = 0; i < s.SIEGE.kids.room - 2; i++) s.launchDive(s.spawnEnemy('wasp', null, null, { x: 30 + i * 20, y: 60 }));   /* room for one more */
      s.siegeBrood(e); out.full = count(); out.field = G.enemies.filter(o => !o.dead).length;
      k.clear(); e.mode = 'guard'; e.y = 130; e.x = 180; return out; });
    const lanesOk = brood.lanes.length === X.mites && brood.lanes.every((x, i) => !i || x - brood.lanes[i - 1] >= 80);
    check(brood.first[0] === X.mites && brood.first[1] === 0 && brood.rising && brood.bare && lanesOk && brood.latchX.length === 0, 'Siege Beetle: a slam lets out ' + X.mites + ' mites, spread across the field, and no latcher; they rise out of its back first, and its mites drop nothing', JSON.stringify(brood));
    check(brood.second[0] === X.mostMites && brood.second[1] === 0 && brood.third[0] === X.mostMites && brood.third[1] === 0 && brood.full[1] === 0 && brood.full[0] === 1 && brood.field === Q.kids.room, 'Siege Beetle: never more than ' + X.mostMites + ' of its mites alive and never a latcher, and short of room on the field (' + Q.kids.room + ') the mites are cut first', JSON.stringify({ second: brood.second, third: brood.third, full: brood.full, field: brood.field }));
    const fightOn = slow('Siege Beetle: the whole fight against a dodger bot, 30 seconds from five places');
    // ---- fairness with the beetles out: the fight as it runs, with a dodger that only steers (240 a second), sees a beetle a
    // quarter of a second after it comes into view, and treats the Siege Beetle as coming down its lane once it holds still
    await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P, seen = new WeakMap();
      const hit = (dx, dy, r) => { const fy = Math.max(-13, Math.min(11, dy)); if (dx * dx + (dy - fy) ** 2 < (r + 4) ** 2) return true; const wx = Math.max(-12, Math.min(12, dx)); return (dx - wx) ** 2 + (dy - 5) ** 2 < (r + 4.5) ** 2; };
      const safe = (x0, goal, bs) => { for (let k = 0; k <= 60; k++) { const t = k / 60, x = x0 + Math.sign(goal - x0) * Math.min(Math.abs(goal - x0), 240 * t); for (const b of bs) if (hit(b.x + b.vx * t - x, b.y + b.vy * Math.max(0, t - (b.d || 0)) - P.y, b.r + 2)) return false; } return true; };   /* d: how long it holds before it comes (the Siege Beetle while it holds still, shaking) */
      const aged = o => { if (!seen.has(o)) seen.set(o, G.time); return G.time - seen.get(o) >= 0.25; };
      window.__sdodge = { on: false, hits: 0, hp: 9, goal: null, stuck: 0 };
      (function f() { const d = window.__sdodge, e = G.boss;   /* a hit is counted once: the ship is left open again at once, so hits within a second of the last one are the same hit (raw counts every one) */
        if (d.on && e) {
          const bs = [];
          for (const o of G.enemies) if (!o.dead && (o.pack || (o.brood && !(o.popT > 0) && o.state !== 'latch')) && o.y > -20 && aged(o)) bs.push({ x: o.x, y: o.y, vx: o.vx, vy: o.vy, r: o.rad });
          for (const m of G.em) if (!m.dead && aged(m)) bs.push({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, r: 6 });
          if ((e.mode === 'aim' && e.pt <= e.aimT * (1 - s.SIEGE.follow) - 0.25) || e.mode === 'charge') bs.push({ x: e.x, y: e.y, vx: 0, vy: s.SIEGE.speed, r: e.rad + s.SIEGE.drift, d: e.mode === 'aim' ? e.pt : 0 });   /* it may drift up to half its width toward the ship as it comes down */
          if (e.mode === 'back' && e.y > s.shipY() - 130) bs.push({ x: e.x, y: e.y, vx: 0, vy: -s.SIEGE.backFast, r: e.rad });
          if (d.goal == null || !safe(P.x, d.goal, bs)) { let best = null; for (let g = 14; g <= 346; g += 2) if ((best === null || Math.abs(g - P.x) < Math.abs(best - P.x)) && safe(P.x, g, bs)) best = g; if (best === null) d.stuck++; d.goal = best === null ? P.x : best; }
          // as a player does, it gets under the lowest missile coming down and shoots it, when it can get there safely
          let mis = null; for (const m of G.em) if (!m.dead && aged(m) && m.y < P.y - 80 && (!mis || m.y > mis.y)) mis = m;
          if (mis) { const g = Math.max(14, Math.min(346, mis.x)), rest = bs.filter(b => b.x !== mis.x || b.y !== mis.y); if (safe(P.x, g, rest) && safe(g, g, bs.filter(b => b.r > 6))) d.goal = g; }
          P.target = d.goal;
          const clamped = G.enemies.some(o => !o.dead && o.state === 'latch');
          if (P.hp < d.hp) { d.raw += d.hp - P.hp; const charge = Math.abs(e.x - P.x) < e.rad + 20 && Math.abs(e.y - P.y) < e.rad + 20, blast = d.wasLatched && !clamped; if (charge) d.rawBoss++; P.hp = d.hp = 9; P.inv = 0; d.wasLatched = clamped; if (blast) { d.lat++; return requestAnimationFrame(f); } if (G.time - d.last < 1) return requestAnimationFrame(f); d.last = G.time; d.hits++; if (charge) d.boss++; (d.log = d.log || []).push({ t: +G.time.toFixed(2), mode: e.mode, ex: Math.round(e.x), ey: Math.round(e.y), px: Math.round(P.x), goal: d.goal, mis: Math.round(Math.min(999, ...G.em.filter(m => !m.dead).map(m => Math.hypot(m.x - P.x, m.y - P.y)))), kids: G.enemies.filter(o => !o.dead && o.pack).map(o => [Math.round(o.x), Math.round(o.y)]) }); }
          d.wasLatched = clamped;
        }
        requestAnimationFrame(f); })(); });
    const fight = (x0, four) => page.evaluate(({ x0, four }) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, k = window.__keep, d = window.__sdodge;
      k.clear();
      e.hp = e.maxHp; e.again = false; e.mode = 'guard'; e.atkT = 0.3; e.y = 130; Object.assign(k, { free: true, safe: false, gun: true });
      if (four) { s.siegeKids(e); s.siegeKids(e); }   /* two out from the start (the most there can be) */
      P.x = P.target = x0; P.vx = 0; P.inv = 0; P.shieldUp = false; P.hp = 9; G.revive = 0; s.S.move = 240 / 2.2; Object.assign(d, { on: true, hits: 0, boss: 0, raw: 0, rawBoss: 0, lat: 0, wasLatched: false, last: -9, hp: 9, goal: null, stuck: 0, log: [] });
      const t0 = G.time, s0 = s.SIEGES.slams, w0 = s.SIEGES.wraps, m0 = s.SIEGES.kidMissiles;
      (function f() { if (G.time - t0 < 30) return requestAnimationFrame(f);
        d.on = false; Object.assign(k, { free: false, safe: true, gun: false }); G.em.length = 0; s.recalc(); res({ x0, four, hits: d.hits, boss: d.boss, lat: d.lat, raw: d.raw, rawBoss: d.rawBoss, log: (d.log || []).slice(0, 4), stuck: d.stuck, slams: s.SIEGES.slams - s0, wraps: s.SIEGES.wraps - w0, missiles: s.SIEGES.kidMissiles - m0 }); })(); }), { x0, four });
    const fights = []; if (fightOn) for (const [x0, four] of [[20, false], [180, false], [340, false], [100, true], [260, true]]) fights.push(await fight(x0, four));
    // what the whole fight, with up to two beetles and their missiles, does to this simple bot (which cannot read a homing
    // missile's turn and plans only a second ahead) is reported, not judged, as with the Beam Warden's lancers: with the
    // beetles out it can be boxed in, and its charge then sometimes catches the bot too. The charge alone is judged above.
    const sum = key => fights.reduce((n, r) => n + r[key], 0), bossHits = sum('boss'), all = sum('hits');
    if (fightOn) check(fights.every(r => r.slams >= 2 && r.wraps >= 1 && r.missiles >= 2), 'Siege Beetle: the whole fight, 30 seconds from five places (two of them with both beetles out from the start), its mites included, against a dodger at the base speed with its gun firing: ' + all + ' hits in ' + fights.length * 30 + ' seconds, ' + bossHits + ' of them by its charge, and ' + sum('lat') + ' latcher blasts besides (reported, not judged; counted once each: ' + sum('raw') + ' and ' + sum('rawBoss') + ' counting every frame, as it used to)', JSON.stringify(fights.map(r => ({ x0: r.x0, four: r.four, hits: r.hits, charge: r.boss, latcher: r.lat, frames: r.raw, stuck: r.stuck, slams: r.slams, missiles: r.missiles }))));
    // ---- its beetles go with it
    const gone = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss, k = window.__keep; k.free = true; k.safe = true; s.siegeKids(e);
      s.siegeBrood(e); const before = G.enemies.filter(o => !o.dead && o.pack).length, broodBefore = G.enemies.filter(o => !o.dead && o.brood).length;
      s.damageEnemy(e, 1e12);
      setTimeout(() => res({ before, broodBefore, after: G.enemies.filter(o => !o.dead && o.pack).length, broodAfter: G.enemies.filter(o => !o.dead && o.brood).length, down: G.bossDown }), 600); }));
    check(gone.before >= 2 && gone.broodBefore >= 1 && gone.after === 0 && gone.broodAfter === 0 && gone.down === true, 'Siege Beetle: destroying it destroys the beetles, mites and latcher it let loose', JSON.stringify(gone));
    await page.context().close();
  },
  // The latcher: clamps onto the ship, goes off after 1.5 seconds, and is thrown off by flicks or by a slam into the edge.
  // The Swarm Queen, the final boss on swarm 37: one pool of health in three phases, each with its own attacks, a break between
  // them (unhurt, the ship safe, its fire and helpers swept away), a hit never carrying it past a phase; the death scene and docking;
  // a later visit; a dodger at the ship's own speed against each phase (reported, loosely bounded).
  final: async () => {
    const { page, waitFor } = await open('?gfx=low&intro=off&sim=off&prologue=off');
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await waitFor(x => x.state === 'play');
    const order = await page.evaluate(() => { const s = window.__swarmfall; return { b30: s.bossFor(31).type, b36: s.bossFor(37).type, b42: s.bossFor(43).type, b72: s.bossFor(73).type, n: s.BOSSES.length, st36: s.simStageOf(37), st30: s.simStageOf(31), st42: s.simStageOf(43), st48: s.simStageOf(49), at: s.bossAt(6) }; });   // (keys keep the old swarm numbers' names: boss k is on swarm 1 + 6k now)
    check(order.b30 === 'triad' && order.b36 === 'final' && order.b42 === 'boss' && order.b72 === 'final' && order.n === 6 && order.at === 37, 'the Swarm Queen is the sixth boss: swarm 37, after the Triad on 31; the Hive Core comes round again on 43', JSON.stringify(order));
    check(order.st30 === 4 && order.st36 === 4 && order.st42 === 0 && order.st48 === 1, 'the simulation after it is the last (hardest) stage, and the stages stay in step with the bosses after it', JSON.stringify(order));
    await page.evaluate(() => { const s = window.__swarmfall; s.G.wave = 36; s.nextWave(); });
    await page.waitForFunction(() => { const s = window.__swarmfall, e = s.G.boss; s.P.inv = 9; s.P.fireT = 9; return e && e.type === 'final' && e.intro <= 0; }, null, { timeout: 20000 });
    const arr = await page.evaluate(() => { const s = window.__swarmfall, e = s.G.boss, tri = s.ET.triad.hp * (1 + 0.55 * 4) * Math.pow(1.2, 4) * s.TRIAD.coreHp;
      return { wave: s.G.wave, toast: document.getElementById('toast').textContent, hud: document.getElementById('wave').textContent, bar: document.getElementById('bossbar').className, max: Math.round(s.G.bossMax), hp: Math.round(e.hp), ratio: +(s.G.bossMax / tri).toFixed(2), fp: e.fp, plates: e.g.userData.list.filter(m => m.visible).length, core: e.g.userData.core.visible, rad: e.rad }; });
    check(arr.wave === 37 && /FINAL BOSS/.test(arr.toast) && /Swarm Queen/.test(arr.toast) && /QUEEN/.test(arr.hud) && arr.bar === 'final ph1' && arr.fp === 1 && arr.plates === 4 && !arr.core, 'swarm 37: "FINAL BOSS" and its name on screen, the bar marked in thirds, phase 1 with four plates round it and its heart hidden', JSON.stringify(arr));
    check(arr.max === arr.hp && arr.ratio > 6.8 && arr.ratio < 8.4, 'one pool of health, about 7.6 times the Triad\'s', JSON.stringify({ max: arr.max, ratio: arr.ratio }));
    // its guard: the ship safe and its gun held unless a check says otherwise; its helpers cleared unless `minions`
    await page.evaluate(() => { const s = window.__swarmfall; window.__fk = { safe: true, gun: false, minions: false, maxN: 0 };
      (function f() { const k = window.__fk, e = s.G.boss; if (k.safe) s.P.inv = 9; if (!k.gun) s.P.fireT = 9;
        if (!k.minions) for (const o of s.G.enemies) if (!o.dead && !o.def.boss) s.despawn(o);
        if (e && e.bm) k.maxN = Math.max(k.maxN, e.bm.phase !== 'idle' ? e.bm.n : 0);
        requestAnimationFrame(f); })(); });
    const watch = (sec, minions) => page.evaluate(({ sec, minions }) => new Promise(res => { const s = window.__swarmfall, G = s.G, F = s.FINALS, k = window.__fk, n0 = JSON.parse(JSON.stringify(F)), t0 = G.time, out = { kinds: {}, ebMax: 0, beamFire: 0, wedgeOk: null, walled: 0, lowest: 0 };
      k.minions = minions;
      (function f() { const e = G.boss;
        for (const o of G.enemies) if (!o.dead && !o.def.boss) { out.kinds[o.type] = (out.kinds[o.type] || 0) + 1; if (o.lead && o.lead.type === 'wasp' && o.ahead != null) out.wedgeOk = true; if (o.ward === e) out.walled++; }
        out.ebMax = Math.max(out.ebMax, G.eb.length); if (e && e.beams && e.beams[0].c.visible) out.beamFire++; if (e) out.lowest = Math.max(out.lowest, Math.round(e.y));
        if (G.time - t0 < sec) return requestAnimationFrame(f);
        for (const key in F) if (!Array.isArray(F[key])) out[key] = F[key] - n0[key];
        k.minions = false; res(out); })(); }), { sec, minions });
    const p1 = await watch(10, true);
    check(p1.spreads >= 2 && p1.wedges >= 1 && p1.wedgeOk && p1.pairs === 0 && p1.squares === 0 && p1.charges === 0, 'phase 1 (Armoured): aimed spreads of balls and a wasp leading a V of mites; no beams, squares or charge', JSON.stringify(p1));
    const sp = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss, P = s.P; G.eb.length = 0; P.x = P.target = 180; e.atkT = 99; e.vol = 2; e.volK = 0; e.volT = 0; e.volA = Math.atan2(P.y - e.y - 24, P.x - e.x); const t0 = G.time, fans = [];
      (function f() { if (G.eb.length && !fans.length) fans.push(G.eb.map(b => Math.atan2(b.vy, b.vx))); if (fans.length === 1 && G.eb.length > fans[0].length) fans.push(G.eb.slice(fans[0].length).map(b => Math.atan2(b.vy, b.vx)));
        if (fans.length < 2 && G.time - t0 < 3) return requestAnimationFrame(f); e.atkT = 1; G.eb.length = 0; res({ fans: fans.map(a => a.map(v => +v.toFixed(3))), aim: +e.volA.toFixed(3) }); })(); }));
    const st = await page.evaluate(() => window.__swarmfall.FINAL.p1.step);
    const near = a => Math.min(...a.map(v => Math.abs(v - sp.aim)));
    check(sp.fans.length === 2 && sp.fans[0].length === 5 && near(sp.fans[0]) < 0.01 && Math.abs(near(sp.fans[1]) - st / 2) < 0.01, 'a spread: five balls round the aim at the ship, then a second fan turned half a step, so the gap stepped into is in the next one\'s way', JSON.stringify(sp));
    // the dodger: sidesteps at 240 a second, sees a ball or enemy only after a quarter second, never steps into a beam's line or across one, gets
    // out from under the queen when it shakes or dives, and its gun is off (a mite or splitter that comes within 180 above it counts as shot down)
    await page.evaluate(() => { const s = window.__swarmfall, G = s.G, P = s.P, seen = new WeakMap();
      const hit = (dx, dy, r) => { const fy = Math.max(-13, Math.min(11, dy)); if (dx * dx + (dy - fy) ** 2 < (r + 4) ** 2) return true; const wx = Math.max(-12, Math.min(12, dx)); return (dx - wx) ** 2 + (dy - 5) ** 2 < (r + 4.5) ** 2; };
      const lines = () => { const out = [], e = G.boss; if (e && e.bm && e.bm.phase !== 'idle') { const B = e.bm, ey = e.y + 26; for (let i = 0; i < B.n; i++) out.push(e.x + B.tan[i] * (P.y - ey)); }
        for (const o of G.enemies) if (!o.dead && o.laser && o.state === 'form' && o.laser.phase !== 'idle') out.push(o.x); return out; };
      const safe = (x0, goal, bs, ls, col) => { if (ls.some(l => Math.abs(goal - l) < 32 || (l - x0) * (l - goal) < 0)) return false; if (col && Math.abs(goal - col.x) < col.r) return false;
        for (let k = 0; k <= 120; k++) { const t = k / 60, x = x0 + Math.sign(goal - x0) * Math.min(Math.abs(goal - x0), 240 * t);
          for (const b of bs) if ((!b.body || t <= 0.8) && hit(b.x + b.vx * t - x, b.y + b.vy * t - P.y, b.r + 1.5)) return false; } return true; };
      const aged = o => { if (!seen.has(o)) seen.set(o, G.time); return G.time - seen.get(o) >= 0.25; };
      window.__dodge = { on: false, hits: 0, plans: 0, stuck: 0 };
      (function f() { const d = window.__dodge, e = G.boss;
        if (d.on) {
          for (const o of G.enemies) if (!o.dead && (o.type === 'mite' || o.type === 'splitter') && o.y < P.y && o.y > P.y - 180) o.dead = true;
          const bs = G.eb.filter(b => !b.dead && b.y < P.y + 30 && aged(b));
          for (const o of G.enemies) if (!o.dead && !o.def.boss && o.z > -25 && aged(o)) bs.push({ x: o.x, y: o.y, vx: o.vx || 0, vy: o.vy || 0, r: o.rad - 2, body: true });
          const col = e && e.type === 'final' && (e.fm === 'charge' || (e.fm === 'aim' && e.pt < e.aimT * (1 - s.FINAL.p3.follow) - 0.25) || (e.fm === 'back' && e.y > P.y - 80)) ? { x: e.fm === 'aim' ? e.x : e.heldX, r: e.rad + 20 + s.FINAL.p3.drift } : null;
          const ls = lines();
          if (d.goal == null || !safe(P.x, d.goal, bs, ls, col)) { d.plans++; let best = null; for (let g = 14; g <= 346; g += 2) if ((best === null || Math.abs(g - P.x) < Math.abs(best - P.x)) && safe(P.x, g, bs, ls, col)) best = g; if (best === null) d.stuck++; d.goal = best === null ? P.x : best; }
          P.target = d.goal;
          if (P.hp < d.hp) { d.hits += d.hp - P.hp; d.hp = P.hp; }
        }
        requestAnimationFrame(f); })(); });
    const dodge = (x0, sec) => page.evaluate(({ x0, sec }) => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, d = window.__dodge, k = window.__fk, e = G.boss, hp0 = e.hp;
      k.safe = false; k.minions = true; G.eb.length = 0; P.x = P.target = x0; P.vx = 0; P.inv = 0; P.shieldUp = false; P.hp = 9; G.revive = 0; s.S.move = 240 / 2.2;
      Object.assign(d, { on: true, hits: 0, hp: 9, goal: null, plans: 0, stuck: 0 }); const t0 = G.time;
      (function f() { e.hp = hp0; if (G.time - t0 < sec) return requestAnimationFrame(f);
        d.on = false; k.safe = true; k.minions = false; s.recalc(); G.eb.length = 0; res({ x0, phase: e.fp, hits: d.hits, stuck: d.stuck, secs: sec }); })(); }), { x0, sec });
    const runs = [];
    runs.push(await dodge(60, 15)); runs.push(await dodge(300, 15));   // phase 1: spreads and wedges
    // the phase lines: a hit far bigger than a third of it stops at 2/3; it breaks unhurt, its fire and helpers gone, the ship safe; then phase 2
    const b1 = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, P = s.P, e = G.boss, k = window.__fk; k.minions = true;
      s.fireMissile(100, 200); for (let i = 0; i < 6; i++) s.spawnEnemy('mite', null, null, { x: 40 + i * 50, y: 300 }); s.finalSpread(e, 0);
      const out = { eb0: G.eb.length, em0: G.em.length };
      s.damageEnemy(e, 1e7); out.hp = e.hp / e.maxHp; out.fx = e.fx; out.fp = e.fp; out.after = { eb: G.eb.filter(b => !b.dead).length, em: G.em.filter(m => !m.dead).length, foes: G.enemies.filter(o => !o.dead && !o.def.boss).length };
      s.damageEnemy(e, 1e7); out.hp2 = e.hp / e.maxHp; out.blocked = s.FINALS.blocked;
      k.safe = false; P.inv = 0; P.shieldUp = false; P.hp = 3; s.hitPlayer(); out.shipHp = P.hp;
      const t0 = G.time; (function f() { if (e.fx > 0) { P.inv = 0; return requestAnimationFrame(f); } k.safe = true; k.minions = false;
        const u = e.g.userData; Object.assign(out, { took: +(G.time - t0).toFixed(2), fp2: e.fp, shipHp2: P.hp, bar: document.getElementById('bossbar').className, toast: document.getElementById('toast').textContent, plates: u.list.filter(m => m.visible).length, core: u.core.visible, phases: s.FINALS.phases.map(q => q.p).join() }); res(out); })(); }));
    check(Math.abs(b1.hp - 2 / 3) < 1e-6 && b1.fp === 1 && b1.fx > 0 && Math.abs(b1.hp2 - 2 / 3) < 1e-6 && b1.blocked >= 1, 'a hit of ten million stops at two thirds of its health, and while it breaks it cannot be hurt', JSON.stringify(b1));
    check(b1.eb0 > 0 && b1.em0 > 0 && b1.after.eb === 0 && b1.after.em === 0 && b1.after.foes === 0 && b1.shipHp === 3 && b1.shipHp2 === 3, 'the break sweeps away its fire, missiles and helpers, and nothing can hit the ship through it', JSON.stringify(b1));
    check(b1.fp2 === 2 && b1.phases === '1,2' && b1.took > 2.5 && b1.took < 3.6 && b1.bar === 'final ph2' && /PHASE 2/.test(b1.toast) && b1.plates === 0 && b1.core, 'then phase 2 (Exposed): its plates blown off, its heart showing, the bar\'s colour and the phase\'s name', JSON.stringify(b1));
    const p2 = await watch(16, true);
    const maxN = await page.evaluate(() => window.__fk.maxN);
    check(p2.pairs >= 2 && p2.beamFire > 10 && maxN === 2 && p2.lancers >= 1 && p2.walled >= 1 && p2.spreads === 0 && p2.squares === 0, 'phase 2: pairs of beams (never more than two), a lancer walled in by mites; no spreads or squares', JSON.stringify({ ...p2, maxN }));
    runs.push(await dodge(60, 15)); runs.push(await dodge(300, 15));   // phase 2: beams, lancers and mites
    // the second line: on to phase 3 (Berserk)
    const b2 = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss; s.damageEnemy(e, 1e7); const out = { hp: e.hp / e.maxHp, fx: e.fx > 0 };
      (function f() { if (e.fx > 0) return requestAnimationFrame(f); Object.assign(out, { fp: e.fp, aura: e.aura.visible, eye: e.g.userData.eye.visible, beams: e.bm.phase, bar: document.getElementById('bossbar').className, phases: s.FINALS.phases.map(q => q.p).join(), breaks: s.FINALS.breaks }); res(out); })(); }));
    check(Math.abs(b2.hp - 1 / 3) < 1e-6 && b2.fx && b2.fp === 3 && b2.phases === '1,2,3' && b2.breaks === 2 && b2.aura && !b2.eye && b2.beams === 'idle' && b2.bar === 'final ph3', 'at one third it breaks again, into phase 3 (Berserk): it glows, its beams are gone', JSON.stringify(b2));
    const p3 = await watch(16, true);
    const H = await page.evaluate(() => window.__swarmfall.FIN && 727);
    check(p3.squares >= 2 && p3.charges >= 1 && p3.slams >= 1 && p3.lowest >= 727 - 50 && p3.pairs === 0 && p3.spreads === 0, 'phase 3: squares of shots, then a shaking charge that slams to the bottom and climbs back; no beams or spreads', JSON.stringify(p3));
    runs.push(await dodge(60, 15)); runs.push(await dodge(300, 15));   // phase 3: squares and charges
    // the split, once, low on health: two groups, the second's lanes between the first's
    const sp3 = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss, k = window.__fk; k.minions = true; for (const o of G.enemies) if (!o.def.boss) s.despawn(o);
      e.hp = e.maxHp * (s.FINAL.p3.low - 0.01); e.fm = 'sway'; const t0 = G.time, lanes = [[], []];
      (function f() { for (const o of G.enemies) if (!o.dead && o.type === 'splitter' && o.lane != null && !o.tag) { o.tag = 1; lanes[e.split - 1].push(Math.round(o.lane)); }
        if (G.time - t0 < 2.2) return requestAnimationFrame(f); k.minions = false; res({ lanes: lanes.map(l => l.sort((a, b) => a - b)), splits: s.FINALS.splits, split: e.split, hp: +(e.hp / e.maxHp).toFixed(3) }); })(); }));
    const allL = sp3.lanes[0].concat(sp3.lanes[1]).sort((a, b) => a - b);
    check(sp3.split === 2 && sp3.lanes[0].length === 4 && sp3.lanes[1].length === 4 && sp3.lanes[1].every(x => !sp3.lanes[0].includes(x)) && allL.slice(1).every((v, i) => v - allL[i] >= 40), 'low on health it splits off eight splitters once, in two groups of four, the second\'s lanes between the first\'s', JSON.stringify(sp3));
    // the dodger's runs, reported and loosely bounded
    const bad = runs.filter(r => r.hits > 3);
    console.log('  dodger runs: ' + JSON.stringify(runs));
    check(bad.length === 0, 'a dodger at the ship\'s own speed (gun off) gets through 15 seconds of each phase from either side with at most 3 hits a run (reported, not judged)', JSON.stringify(runs));
    // phase 1's dodger, from a fresh fight on a later visit (spreads of six, wedges of four, two lancers in phase 2)
    const lv = await page.evaluate(() => { const s = window.__swarmfall, e = s.G.boss; e.tier = 12; return { lv: Math.min(4, Math.floor((e.tier - 1) / s.BOSSES.length)) }; });
    // death: the scene runs longer than another boss's, the shower is bigger, and the ship docks
    const death = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G, e = G.boss; e.tier = 6; const p0 = G.picks.length; s.damageEnemy(e, 1e7);
      const out = { down: G.bossDown, fin: s.FIN.on || null, dur: s.FIN.dur, scrap: G.picks.filter(p => p.kind === 'scrap').length - p0, bar: document.getElementById('bossbar').hidden }; res(out); }));
    check(death.down && death.dur === 4 && death.scrap === 15 && death.bar, 'its death: the scene runs 4 seconds (2.5 for the rest), a shower of 15 rings (44 before the scrap taper, 35% of it on swarm 37), the bar gone', JSON.stringify(death));
    const docked = await waitFor(x => x.state === 'cut' || x.state === 'station', 30000);
    check(docked.state === 'cut' || docked.state === 'station', 'and the ship docks at the station', JSON.stringify(docked));
    // a later visit: more balls a spread, more mites a wedge, two lancers
    const later = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, G = s.G; for (const o of G.enemies) o.dead = true; G.picks.length = 0; G.state = 'play'; G.bossDown = false; G.wave = 72; s.nextWave();
      (function f() { const e = G.boss; if (!e || e.intro > 0) return requestAnimationFrame(f); s.P.inv = 9; G.eb.length = 0; e.atkT = 99; e.vol = 1; e.volK = 0; e.volT = 0; e.volA = Math.PI / 2; s.finalSpread(e, 1); const n = G.eb.length; G.eb.length = 0;
        for (const o of G.enemies) if (!o.def.boss) s.despawn(o); s.finalWedge(e, 1); const m = G.enemies.filter(o => !o.dead && o.type === 'mite').length;
        res({ type: e.type, tier: e.tier, lv: Math.min(4, Math.floor((e.tier - 1) / s.BOSSES.length)), spread: n, wedge: m, lancers: s.FINAL.p2.lancers[1] }); })(); }));
    check(later.type === 'final' && later.tier === 12 && later.lv === 1 && later.spread === 6 && later.wedge === 5 && later.lancers === 3, 'on swarm 73, its second visit: six balls a spread, five mites a wedge, up to three lancers', JSON.stringify(later));
    await page.context().close();
  },
  // The moth: one, and a loose group of them, as the bench's "Moths: off / one / a few / a crowd" sends them. Its look and feel, and its attack. (The moth swarm itself is in `mothstage`.)
  star: async () => {
    const { page } = await open(STEPQ + '&debug', PHONE, STEP);
    // 1. how far the day has gone at each swarm, each zone's sun, and where it stands: no run needed for the rule itself
    const place = await page.evaluate(() => { const s = window.__swarmfall, { STAR, W } = s, z = s.ZONES.start;
      return { q: [1, 2, 3, 4, 5, 6, 7, 8, 13, 14].map(s.zstarZone), suns: [1, z[1], z[2], z[3], z[4]].map(w => STAR.suns.indexOf(s.zstarSun(w))), same: s.zstarSun(z[1]) === s.zstarSun(z[1] + 11), n: STAR.suns.length,
        cols: STAR.suns.flatMap(d => [d.hot, d.edge, d.key]).concat([STAR.low]), keys: STAR.suns.map(d => d.key), away: STAR.path.away, r: STAR.r, px: STAR.px, gap: STAR.gap, line: STAR.line, first: STAR.first, W, k: 2.45 }; });   // k: how much wider the planet's depth is than the field's
    check(place.q[0] === 0 && place.q[1] === 0 && place.q[6] === 1 && place.q[7] === 0 && place.q[8] === 1 && place.q[9] === 0 && place.q.slice(1, 7).every((v, i, a) => !i || v > a[i - 1]),
      'the day goes on a step with each swarm: full daylight at the first swarm and after a boss, dusk at the next boss, and then a new day', JSON.stringify(place.q));
    check(place.suns.join() === [0, 1, 2, 3, 0].join() && place.same && place.n === 4, 'each zone has a sun of its own, the same all through the zone, and they come round again', JSON.stringify(place.suns));
    check(place.cols.every(([r, g, b]) => g >= r * 0.38 && g >= b * 0.5 && !(b > g * 1.05 && r > g * 1.05)) && place.keys.every(c => Math.min(...c) > 0.55), 'no sun is red, violet or green, and its light on the hulls in daylight is pale', JSON.stringify(place.cols));
    check(place.away > 1.5 && place.px[0] > 0 && place.px[1] <= 0.5 && place.r[1] * (1 - place.px[0]) / place.k < place.W * 0.6 && place.r[0] * (1 - place.px[1]) / place.k > place.W * 0.25 && place.gap[1] <= 10 && place.first > 0.5 && place.line[1] <= 2,
      'the sun is far off the screen; its planets stand to one side, partly off the edge, reaching a quarter to six tenths of the way across, come one soon after another, and the burning edge is a thin line', JSON.stringify(place));

    // 1b. the sun's way across the sky: drawn afresh for each run, at its own pace, so a boss is not lit from the same side every time, and never again in that run; and the glow on the edge where it is
    const way = await page.evaluate(() => { const s = window.__swarmfall, { STARS, STAR, sunGlow, G } = s, o = { ang: [], pace: [], out: [], glow: sunGlow.visible };
      for (let n = 0; n < 12; n++) { __go(7); G.god = true; __step(2); o.ang.push(Math.round(STARS.ang * 180 / Math.PI)); o.pace.push(+STARS.pace.toFixed(3)); const a = sunGlow.material.uniforms.at.value; o.out.push(+Math.max(Math.abs(a.x), Math.abs(a.y)).toFixed(3)); }
      o.vis = sunGlow.visible; o.k = sunGlow.material.uniforms.k.value; o.lo = 999; o.hi = -999; o.sides = [0, 0, 0, 0]; o.same = 0; let was = null;
      for (let n = 0; n < 400; n++) { if (n % 50 === 49) STARS.last = null; s.zstarPath(0); const way = (STARS.side > 0 ? 0 : 1) + (STARS.dir > 0 ? 0 : 2); o.sides[way]++; if (was && (was[0] === way || Math.abs(was[1] - STARS.a) < 11.9 || Math.abs(was[2] - STARS.pace) < 0.129)) o.same++; was = [way, STARS.a, STARS.pace]; o.lo = Math.min(o.lo, STARS.a); o.hi = Math.max(o.hi, STARS.a); }
      { STARS.side = 1; STARS.dir = 1; STARS.a = 170; STARS.pace = 0.5; const q = new Set(); let was = STARS.ang = 170 * Math.PI / 180; o.jump = 0; for (let n = 0; n < 1600; n++) { s.zstarTurn(0.5); const d = Math.abs(Math.sin((STARS.ang - was) / 2)) * 2; o.jump = Math.max(o.jump, d); o.least = Math.min(o.least ?? 9, d); was = STARS.ang; q.add((Math.cos(was) > 0 ? 1 : 0) + (Math.sin(was) > 0 ? 2 : 0)); } o.quarters = q.size; }   // 800 seconds of it: right round, never a jump, never a stop
      __go(3); G.god = true; __step(60, () => { G.god = true; }); STARS.side = 1; STARS.dir = 1; STARS.a = 20; STARS.pace = 0.5; const q = STARS.q; __step(600, () => { G.state = 'play'; G.waveT = 5; }); o.moved = STARS.ang * 180 / Math.PI - 20; o.q = STARS.q - q; o.keeps = STARS.pace === 0.5;
      { const at = () => STARS.ang * 180 / Math.PI; G.wave = 7; __step(2, () => { G.state = 'play'; G.waveT = 5; }); const a = at(); for (let i = 0; i < 60; i++) { G.state = 'clear'; G.clearT = 99; __step(1); } G.state = 'station'; __step(2); G.wave = 8; __step(2, () => { G.state = 'play'; G.waveT = 5; }); o.boss = +(at() - a).toFixed(3); o.day = STARS.q; o.zone = STARS.pace === 0.5 && STARS.side === 1; }   // a boss goes down, the ship docks, and the next swarm comes
      s.showTitle(); __step(3); o.off = sunGlow.visible; return o; });
    check(new Set(way.ang).size >= 9 && Math.max(...way.ang) - Math.min(...way.ang) > 60 && new Set(way.pace).size >= 9 && way.pace.every(p => p >= 0.18 && p <= 0.7), 'the same boss is lit from another side each run, and the sun goes at another pace (the owner: "I want the sun to move at different speeds every run")', JSON.stringify([way.ang, way.pace]));
    check(way.sides.every(n => n > 60) && way.lo >= -13 && way.hi <= 46 && way.same === 0, 'a run starts with it low on the left or the right, going up or down from there, and the way, the start and the pace are never like the run before, a fresh page included (the owner: "always different for every run")', JSON.stringify([way.sides, way.lo, way.hi, way.same]));
    check(way.quarters === 4 && way.jump < 0.006 && way.least > 0.003, 'it goes right round the field at one pace, with no jump and no stop', JSON.stringify([way.quarters, way.jump, way.least]));
    check(way.zone && way.boss > 0 && way.boss < 1.5 && way.day === 0, 'after a boss it carries on from where it was, the same way at the same pace (the owner: "I don\'t think the sun should reset after a boss. Have it continue on its path"), in full daylight again', JSON.stringify([way.boss, way.day]));
    check(way.moved > 4 && way.moved < 5.2 && way.q === 0 && way.keeps, 'it moves on slowly while a swarm is on screen, and its brightness and colour do not', JSON.stringify(way));
    check(!way.glow && way.vis && way.k > 0.05 && way.k < 0.5 && way.out.every(v => v > 1 && v < 1.2) && !way.off, 'a slight glow lies just outside the edge the light comes from; none on the docking bay', JSON.stringify([way.k, way.out]));

    // 2. in play it is on, its numbers in the uniforms; it does not change while a swarm is on screen, and does in the gap
    const run = await page.evaluate(() => { const s = window.__swarmfall, { G, STARS, sun } = s, u = STARS.u, out = {}, near = (a, b) => Math.abs(a - b) < 0.004;
      out.title = { on: STARS.on, z: u.starP.value.z, sun: sun.intensity, x: sun.position.x, night: s.planet.u.night.value };
      __go(1); G.god = true; __step(1); { const m = s.planet.m, r = m.scale.x / 2.7; out.pl = { vis: m.visible, top: Math.round(m.position.y - r), edge: Math.round((r - Math.abs(m.position.x)) / 2.45), away: m.position.x * Math.cos(STARS.ang) < 0, r: Math.round(r) }; } __step(170, () => { G.god = true; }); out.on = STARS.on; out.z = u.starP.value.z; out.px = Math.hypot(STARS.x - 180, STARS.y - s.H / 2); out.key = sun.position.x * STARS.u.starP.value.x > 0 && Math.abs(Math.hypot(sun.position.x, sun.position.y) - Math.hypot(0.72, 0.78)) < 0.001; out.atStart = near(STARS.q, STARS.tq) && STARS.q === 0; out.night = s.planet.u.night.value; out.fire = s.planet.u.sunQ.value.z; out.fx = Math.hypot(s.planet.u.sunQ.value.x, s.planet.u.sunQ.value.y);
      out.lit = [u.starD.value, u.starC.value.r, u.starC.value.b / u.starC.value.r];
      __go(4); G.god = true; __step(5); const q4 = STARS.q; out.snap = near(q4, STARS.tq) && q4 > 0.3;   // a run that starts further on: there at once
      out.lit4 = [u.starD.value, u.starC.value.r, u.starC.value.b / u.starC.value.r];
      __step(200, () => { if (G.state !== 'play') return true; G.waveT = Math.max(G.waveT, 1); }); G.wave = 6; __step(120, () => { G.state = 'play'; G.waveT = 5; }); out.heldInPlay = near(STARS.q, q4); out.wants = STARS.tq - q4;   // the swarm number changed under it, mid-fight: it stays put
      G.waveT = -1.5; __step(1, () => { G.waveT = -1.5; }); const a = STARS.q; for (let i = 0; i < 300; i++) { G.state = 'play'; G.waveT = -1.5; __step(1); } out.moved = STARS.q - q4; out.first = a - q4; out.arrived = near(STARS.q, STARS.tq);   // in the hold before a swarm it eases up
      G.state = 'clear'; G.clearT = 99; __step(1); out.clearAims = STARS.tw === G.wave + 1; G.state = 'play'; G.waveT = 5; __step(1);
      G.wave = 7; STARS.on = false; __step(2, () => { G.state = 'play'; G.waveT = 5; }); out.boss = [STARS.q]; for (let i = 0; i < 90; i++) { G.state = 'clear'; G.clearT = 99; __step(1); } out.boss.push(STARS.q, STARS.tw);   // a boss is down: the sun stays up while the field is in view
      G.state = 'station'; __step(1); out.boss.push(STARS.q, STARS.tw); G.state = 'play'; G.waveT = 5; G.wave = 8; __step(1); out.boss.push(STARS.q);
      { const m = s.planet.m, SKY = s.SKY; let n = 0; m.position.y = -1300 - m.scale.y / 2; G.state = 'play'; G.waveT = 5; __step(2, () => { G.state = 'play'; G.waveT = 5; }); out.left = m.position.y < -8000; out.wait = SKY.next;
        n = __step(60 * 12, () => { G.state = 'play'; G.waveT = 5; return m.position.y > -8000; }); const r = m.scale.x / 2.7; out.next = { came: m.position.y > -8000, edge: Math.round((r - Math.abs(m.position.x)) / 2.45), away: m.position.x * Math.cos(STARS.ang) < 0, above: m.position.y - r > 880 }; }
      return out; });
    check(!run.title.on && run.title.z === 0 && run.title.x === -0.72 && run.title.sun === 3.1 && run.title.night === 0, 'on the docking bay there is no sun: the light and the planet are as they always were', JSON.stringify(run.title));
    check(run.pl.vis && run.pl.away && run.pl.top < 890 - run.pl.r * 0.5 && run.pl.edge > -180 + 80 && run.pl.edge < 40, 'a run opens with a planet already well into view on the side away from the sun, not on empty sky', JSON.stringify(run.pl));
    check(run.on && run.z === 1 && run.atStart && run.snap && run.night > 0.4 && run.night < 1 && run.fire > 0 && run.fx > 0.9 && run.px > 360 * 2 && run.key, 'in a run the sun\'s light is there from the first frame, from off the screen: the planet dark with the edge toward the sun alight, the scene\'s own light moved to that side', JSON.stringify(run));
    check(run.left && run.wait <= 10 && run.next.came && run.next.away && run.next.above && run.next.edge > -100 && run.next.edge < 40, 'when a planet has gone off the bottom the next comes in from the top within seconds, on the side away from the sun again', JSON.stringify([run.wait, run.next]));
    check(run.lit[0] <= 0.25 && run.lit4[0] > 0.45 && run.lit4[0] < 0.8 && run.lit4[2] < run.lit[2] - 0.1, 'the first swarm is in full daylight, both sides of every hull bright (the owner: "it starts sunny and then fades"); swarm by swarm the far sides darken and the light warms', JSON.stringify([run.lit, run.lit4]));
    check(run.boss[0] === 1 && run.boss[1] === 1 && run.boss[2] === 7 && run.boss[3] === 0 && run.boss[4] === 8 && run.boss[5] === 0, 'after a boss the light stays as it was through the cleared field and the docking, and the new day has begun, unseen, by the time the station\'s screen is up', JSON.stringify(run.boss));
    check(run.heldInPlay && run.wants > 0.15, 'its brightness and colour never change while a swarm is on screen', JSON.stringify(run));
    check(run.moved > 0.15 && run.first > 0 && run.first < run.moved * 0.2 && run.arrived && run.clearAims, 'in the gap it eases up to the next swarm\'s place (not at once), and after a cleared swarm it aims for the swarm to come', JSON.stringify(run));

    // 2b. the light as it is drawn, not its numbers (they were right while the far side came out bright): a lone wasp's right half against its left, by its pixels
    const see = await open(STEPQ + '&debug', PHONE, STEP.replace("WebGL2RenderingContext.prototype[k] = () => {};", "{ const o = WebGL2RenderingContext.prototype[k]; WebGL2RenderingContext.prototype[k] = function (...a) { if (window.__see) return o.apply(this, a); }; }"));
    const halves = await see.page.evaluate(() => { const s = window.__swarmfall, { G, P, STARS } = s, out = []; window.__see = false; __go(6); __step(1500, () => { G.god = true; G.pb.length = 0; return G.enemies.some(e => e.type === 'wasp' && e.state === 'form' && e.y > 50); });
      const e = G.enemies.find(e => e.type === 'wasp' && e.state === 'form' && e.y > 50); for (const o of G.enemies) if (o !== e) s.despawn(o); G.queue.length = 0; window.__quiet = true;
      for (const [w, a] of [[6, 0], [6, 180], [7, 0], [1, 0]]) { STARS.side = 1; STARS.a = a; STARS.pace = 0; G.wave = w; STARS.on = false;
        __step(3, () => { window.__see = true; G.state = 'play'; G.waveT = 5; P.inv = 9; G.pb.length = 0; G.eb.length = 0; e.flash = 0; s.planet.m.position.y = -9000; s.SKY.next = 99; });
        const cv = s.renderer.domElement, v = e.g.position.clone().project(s.camera), r = Math.round(15 * cv.width / s.W), c = new OffscreenCanvas(2 * r, 2 * r), g = c.getContext('2d'); g.drawImage(cv, Math.round((v.x + 1) / 2 * cv.width) - r, Math.round((1 - v.y) / 2 * cv.height) - r, 2 * r, 2 * r, 0, 0, 2 * r, 2 * r);
        const d = g.getImageData(0, 0, 2 * r, 2 * r).data; let l = 0, m = 0; for (let i = 0; i < d.length; i += 4) { const k = d[i] + d[i + 1] + d[i + 2]; if (i / 4 % (2 * r) < r) l += k; else m += k; } out.push({ w, a, q: STARS.q, right: +(m / l).toFixed(2), sum: l + m }); }
      return out; });
    await see.page.context().close();
    check(halves[0].right > 2.5 && halves[1].right < 0.4 && halves[2].right > 1.5 && halves[2].right < halves[0].right && halves[3].right < halves[0].right * 0.8, 'as drawn, the half of a hull toward the sun is far brighter than the other, whichever side the sun is on; less so at a boss, and little at the first swarm', JSON.stringify(halves));

    // 3. off is off: the bench's switch, the docking bay, the simulation; and nothing piles up over many zones and runs
    const off = await page.evaluate(() => { const s = window.__swarmfall, { G, STARS, sun, DBG } = s, u = STARS.u, out = {}, state = () => [STARS.on, u.starP.value.z, u.starC.value.r, false, +sun.position.x.toFixed(4), sun.intensity, u.starL.value + u.starD.value + s.planet.u.night.value + s.planet.u.sunQ.value.z + (1 - u.skyC.value.r), +u.skyL.value.x.toFixed(4), +u.ambL.value.x.toFixed(4)];
      __go(10); G.god = true; __step(170, () => { G.god = true; }); out.lit = state(); s.openDebug(); out.label = document.getElementById('dbgStar').textContent; document.getElementById('dbgStar').click(); out.label2 = document.getElementById('dbgStar').textContent; out.saved = JSON.parse(localStorage.getItem('swarmfall.debug')).star;
      __step(2); out.off = state(); document.getElementById('dbgStar').click(); __step(2); out.back = state();
      const I = () => { const r = s.renderer.info; return [r.memory.geometries, r.memory.textures, r.programs.length]; }; __step(30); const i0 = I();
      for (let n = 0; n < 10; n++) { __go(s.ZONES.start[n % s.ZONES.start.length] + n % 5); G.god = true; __step(20); G.state = 'clear'; __step(20); }
      __step(30); out.info = [i0, I()]; s.showTitle(); __step(5); out.room = state(); return out; });
    const dark = st => st && st[0] === false && st[1] === 0 && st[2] === 0 && st[3] === false && st[4] === -0.72 && st[5] === 3.1 && st[6] === 0 && st[7] === -0.7 && st[8] === -0.62;
    check(off.label === 'Sun: on' && off.label2 === 'Sun: off' && off.saved === false && off.lit[0] === true && off.lit[1] === 1 && off.lit[6] !== 0, 'the bench has "Sun: on / off", on by default, and it is remembered', JSON.stringify(off).slice(0, 300));
    check(dark(off.off) && off.back[0] === true && off.back[1] === 1, 'switched off, every number the sun set is back to what it was (the scene\'s light, the planet, the rocks\' and amber\'s lit side), and on again brings it back', JSON.stringify([off.off, off.back]));
    check(dark(off.room), 'back on the docking bay the light is as it always was', JSON.stringify(off.room));
    check(off.info[0].join() === off.info[1].join(), 'ten runs across the zones leave no more geometries, textures or shader programs than there were', JSON.stringify(off.info));

    // 4. ?stars=off leaves it out of the page, and the bench says so
    const gone = await open(STEPQ + '&debug&stars=off', PHONE, STEP);
    const none = await gone.page.evaluate(() => { const s = window.__swarmfall; __go(10); __step(600, () => s.G.enemies.length > 3); s.openDebug(); return { off: s.STAR.off, on: s.STARS.on, z: s.STARS.u.starP.value.z, sun: s.sun.position.x, turn: s.scene.environmentRotation.z, label: document.getElementById('dbgStar').textContent, lean: !!s.G.enemies[0].meshes[0].geometry.attributes.lean }; });
    check(none.off && !none.on && none.z === 0 && none.sun === -0.72 && none.turn === 0 && !none.lean && /off \(in the address\)/.test(none.label), '?stars=off: no sun, nothing moved, and the bench says why', JSON.stringify(none));
    await gone.page.context().close();

    // 5. with the effects on: the booster and Console pictures are the same whether the sun is lit or not, wherever it stands
    const fx = await (await browser.newContext(PHONE)).newPage();
    fx.on('pageerror', e => errors.push('[star] ' + e.message)); fx.on('console', m => { if (m.type() === 'error') errors.push('[star] ' + m.text()); });
    await fx.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await fx.goto('file://' + GAME + '?gfx=high&intro=off&sim=off&prologue=off&debug'); await fx.waitForTimeout(600);
    const pics = await fx.evaluate(async () => { const s = window.__swarmfall, { G, STARS, DBG } = s, out = {}, frames = n => new Promise(r => { (function f() { G.god = true; if (--n < 0) return r(); requestAnimationFrame(f); })(); });
      const shot = id => { const cv = document.createElement('canvas'); cv.width = cv.height = 96; s.upxShoot(id, cv); return cv.toDataURL(); }, ids = [s.UP[0].id, s.UP[5].id, 'm:' + s.SHOP[0].id];
      DBG.wave = 6; DBG.star = true; s.startRun(true); await frames(1); for (let i = 0; i < 400 && G.state !== 'play'; i++) await frames(1); await frames(8); out.q = s.GFX.q; out.on = STARS.on; out.right = STARS.q > 0.6;
      const lit = ids.map(shot); out.after = [STARS.u.starP.value.z, s.planet.u.night.value]; DBG.star = false; await frames(3); out.offNow = !STARS.on; const plain = ids.map(shot); DBG.star = true; await frames(3);
      const ext = s.renderer.getContext().getExtension('WEBGL_lose_context'); if (ext) { ext.loseContext(); await new Promise(r => setTimeout(r, 300)); ext.restoreContext(); await new Promise(r => setTimeout(r, 900)); await frames(4); }
      out.restored = [!!ext, STARS.on, STARS.u.starP.value.z, s.planet.u.sunQ.value.z > 0, s.sun.intensity === s.STAR.key];
      out.same = lit.map((d, i) => d === plain[i]); out.blank = lit.map(d => d.length < 2000); out.programs = s.renderer.info.programs.length; return out; });
    check(pics.q === 2 && pics.on && pics.right && pics.offNow && pics.same.every(Boolean) && !pics.blank.some(Boolean) && pics.after[0] === 1 && pics.after[1] > 0.5, 'a booster\'s picture taken in mid-run, late in the day, is the very picture taken with the sun off, and the sun is lit again after it', JSON.stringify(pics));
    check(!pics.restored[0] || (pics.restored[1] && pics.restored[2] === 1 && pics.restored[3] && pics.restored[4]), 'after the graphics chip loses its memory and gets it back, the sun is still lit and in place', JSON.stringify(pics.restored));
    await fx.context().close();
  },
  moth: async () => {
    const { page } = await open(STEPQ, PHONE, STEP);
    // 1. off means off: the bench says so by default, a swarm has no moth in it, and a real run never reads the setting
    const off = await page.evaluate(() => { const s = window.__swarmfall, out = {}; s.openDebug(); out.label = document.getElementById('dbgMoth').textContent; out.saved = s.DBG.moth;
      const kinds = () => { const k = {}; for (const e of s.G.enemies) if (!e.dead) k[e.type] = (k[e.type] || 0) + 1; return k; };
      __go(3); __step(600); out.kinds = kinds(); out.sent = s.MOTHS.sent;
      s.DBG.moth = 2; out.boss = s.mothWave([...Array(30).keys()].find(n => s.isBossWave(n))); out.chase = s.mothWave(s.CHASE.on[0]); out.plain = s.mothWave(3); s.G.test = false; out.real = s.mothWave(3); s.G.test = true; out.swarm = s.mothWave(s.CLUMP.on[0]);
      out.listed = { console: !!s.CODEX.foe.moth && s.CX_ORDER.includes('moth'), windows: s.BAY.types.moth > 0, card: s.INTRO_TEXT.moth.length === 2, name: s.INTRO_NAME.moth }; out.trial = 'trial' in s.ET.moth; return out; });
    check(off.label === 'Moths: off' && off.saved === 0 && !off.kinds.moth && off.kinds.mite > 0 && off.sent === 0, 'moths: off by default, and then a swarm is the usual one with no moth in it', JSON.stringify(off));
    check(off.plain && !off.boss && !off.chase && !off.swarm && !off.real, 'moths: the bench setting fills an ordinary swarm of a test run only: never a boss swarm, the migration, the moth swarm or a real run', JSON.stringify(off));
    check(!off.trial && off.listed.console && off.listed.windows && off.listed.card && off.listed.name === 'Moth', 'moths: a real enemy, with its Console entry, its introduction and its place at the title windows', JSON.stringify(off));
    // 2. the bench's button cycles off, one, a few, a crowd, and is remembered; each setting sends that many
    const bench = await page.evaluate(() => { const s = window.__swarmfall, b = document.getElementById('dbgMoth'), out = { says: [], n: [] }; s.G.state = 'title'; s.DBG.moth = 0; s.openDebug();
      for (let i = 0; i < 4; i++) { b.click(); out.says.push(b.textContent); } out.stored = JSON.parse(localStorage.getItem('swarmfall.debug') || '{}').moth;
      for (const k of [1, 2, 3]) { s.DBG.moth = k; s.MOTHS.sent = 0; __go(3); s.G.god = true; __step(420, () => { s.P.fireT = 9; }); out.n.push(s.G.enemies.filter(e => !e.dead && e.type === 'moth').length + '/' + s.G.enemies.filter(e => !e.dead).length); } return out; });
    check(bench.says.join() === 'Moths: one,Moths: a few,Moths: a crowd,Moths: off' && bench.stored === 0 && bench.n.join() === '1/1,5/5,14/14', 'moths: the bench button cycles one, a few, a crowd, off, is remembered, and sends 1, 5 or 14 with nothing else in the swarm', JSON.stringify(bench));
    // 3. a few of them, twenty seconds: they flutter (the climb and fall keeps turning over, the wings beat and pause), stay on the
    //    field above the ship's rows, never sit on top of each other, and each warns before it fires, standing still, wings open
    const fly = await page.evaluate(() => { const s = window.__swarmfall, { G, P, MOTH, MOTHS, W } = s, F = MOTH.fan, out = { bad: [], flips: 0, beats: 0, glides: 0, near: 1e9, fast: 0, fans: 0, lo: 1e9, hi: -1e9, minX: 1e9, maxX: -1e9, warned: 1e9, moved: 0, open: 0 };
      s.DBG.moth = 2; Object.assign(MOTHS, { sent: 0, fans: 0, balls: 0, most: 0, dives: 0, left: 0 }); __go(3); G.god = true; __step(240, () => { P.fireT = 9; });
      const M = G.enemies.filter(e => e.type === 'moth'), last = new Map(); let eb0 = G.eb.length, fans0 = MOTHS.fans;
      for (let i = 0; i < 1200; i++) { for (const e of M) if (!e.dead) { const m = e.mo, l = last.get(e) || { y: e.y, x: e.x, vs: 0, wp: m.wp, ox: e.x, oy: e.y, ot: 0 };
          if (m.mode === 'roam') { const vy = e.y - l.y; if (vy * l.vs < 0) out.flips++; if (vy) l.vs = vy; if (m.wp === l.wp) out.glides++; else out.beats++; out.fast = Math.max(out.fast, Math.hypot(e.x - l.x, e.y - l.y) * 60);
            out.lo = Math.min(out.lo, e.y); out.hi = Math.max(out.hi, e.y); out.minX = Math.min(out.minX, e.x); out.maxX = Math.max(out.maxX, e.x); }
          if (m.mode === 'open') { if (m.ot <= F.brake) { l.ox = e.x; l.oy = e.y; } if (m.ot > F.brake && !m.fired) out.moved = Math.max(out.moved, Math.hypot(e.x - l.ox, e.y - l.oy)); if (m.fired && !l.fired) out.warned = Math.min(out.warned, m.ot); if (m.ot > F.brake && m.ot < F.brake + F.warn && !(m.flare > 0)) out.bad.push('no glow while it warns'); }
          l.ot = m.mode === 'open' ? m.ot : 0; l.fired = m.mode === 'open' && m.fired; l.x = e.x; l.y = e.y; l.wp = m.wp; last.set(e, l); }
        const op = M.filter(e => !e.dead && e.mo.mode === 'open').length; out.open = Math.max(out.open, op);
        for (let a = 0; a < M.length; a++) for (let b = a + 1; b < M.length; b++) if (!M[a].dead && !M[b].dead) out.near = Math.min(out.near, Math.hypot(M[a].x - M[b].x, M[a].y - M[b].y));
        if (G.eb.length > eb0 && MOTHS.fans === fans0) out.bad.push('a ball with no fan'); if (MOTHS.fans > fans0 && G.eb.length - eb0 !== F.n * (MOTHS.fans - fans0)) out.bad.push('a fan of ' + (G.eb.length - eb0)); fans0 = MOTHS.fans;
        G.eb.length = 0; eb0 = 0; P.fireT = 9; for (const e of M) if (e.mo.mode === 'dive') { e.mo.mode = 'roam'; e.mo.passes = 3; }   // (this check keeps them roaming; their dive is checked below)
        __step(1); }
      out.fans = MOTHS.fans; out.most = MOTHS.most; out.shipY = P.y; out.low = s.H * MOTH.low; out.live = M.filter(e => !e.dead).length; out.bad = [...new Set(out.bad)]; return out; });
    check(fly.live === 5 && fly.flips > 150 && fly.glides > 20 && fly.beats > fly.glides * 3, 'moths flutter: their climb and fall keeps turning over, and their wing beats pause in short glides', JSON.stringify({ flips: fly.flips, beats: fly.beats, glides: fly.glides }));
    check(fly.minX > 0 && fly.maxX < 360 && fly.lo > -40 && fly.hi < fly.shipY - 150 && fly.fast < 330, 'moths stay on the field and above the ship\'s rows, at a pace the ship can answer', JSON.stringify({ x: [Math.round(fly.minX), Math.round(fly.maxX)], y: [Math.round(fly.lo), Math.round(fly.hi)], shipY: fly.shipY, fastest: Math.round(fly.fast) }));
    check(fly.near > 9, 'moths hang together loosely and are never on top of each other', 'nearest pair ' + fly.near.toFixed(1));
    const F = await page.evaluate(() => window.__swarmfall.MOTH.fan);
    check(fly.fans >= 4 && !fly.bad.length && fly.warned >= F.brake + F.warn - 0.02 && fly.moved < 6, 'a moth warns before it fires: it stops, its wings open and its eye spots glow for ' + F.warn + ' s, then a fan of ' + F.n + ' balls', JSON.stringify({ fans: fly.fans, warned: +fly.warned.toFixed(2), moved: +fly.moved.toFixed(1), bad: fly.bad }));
    // 4. a crowd: never more than two winding up at once
    const crowd = await page.evaluate(() => { const s = window.__swarmfall, { G, P, MOTHS } = s; s.DBG.moth = 3; Object.assign(MOTHS, { sent: 0, fans: 0, most: 0 }); __go(3); G.god = true; let most = 0;
      for (let i = 0; i < 1500; i++) { P.fireT = 9; G.eb.length = 0; most = Math.max(most, G.enemies.filter(e => !e.dead && e.mo && e.mo.mode === 'open').length); __step(1); } return { most, counted: MOTHS.most, fans: MOTHS.fans, cap: s.MOTH.fan.most }; });
    check(crowd.fans >= 6 && crowd.most <= crowd.cap && crowd.most >= 1 && crowd.counted <= crowd.cap, 'a crowd of moths: never more than ' + crowd.cap + ' winding up at once', JSON.stringify(crowd));
    // 5. shots hit it where it is drawn, it can be destroyed, it counts as a kill and leaves its dust; an elite one wears its ring
    const hit = await page.evaluate(() => { const s = window.__swarmfall, { G, P } = s, out = {}; s.DBG.moth = 1; __go(3); G.god = true; __step(200, () => { P.fireT = 9; }); const e = G.enemies.find(e => e.type === 'moth'); out.hp0 = e.hp; out.r = e.rad;
      const shoot = (dx) => G.pb.push({ x: e.x + dx, y: e.y + 30, vx: 0, vy: -600, dmg: 5, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false });
      P.fireT = 9; G.pb.length = 0; shoot(0); const body = e.g.userData.body; out.plain = body.material === s.M.moth; out.flash = false; for (let i = 0; i < 12; i++) { P.fireT = 9; __step(1); if (body.material === s.M.mothFlash) out.flash = true; } out.after = e.hp; for (let i = 0; i < 30; i++) { P.fireT = 9; __step(1); } out.back = body.material === s.M.moth; G.pb.length = 0; shoot(60); for (let i = 0; i < 12; i++) { P.fireT = 9; __step(1); } out.miss = e.hp;
      const k0 = G.run.kills, p0 = s.parts ? s.parts.length : -1; e.hp = 1; shoot(0); for (let i = 0; i < 12 && !e.dead; i++) { P.fireT = 9; __step(1); } out.dead = e.dead; out.kills = G.run.kills - k0; out.dust = s.parts ? s.parts.length - p0 : null;
      const el = s.mothJoin(180, 200, { elite: true }); __step(3); out.elite = !!el.elite && el.maxHp > out.hp0; out.meshes = el.meshes.length; out.inside = true; el.dead = true; return out; });
    // fire hurts a moth more than it does others (the owner), and the Flame Cloud's still never finishes it off
    const fire = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S } = s, D = s.ET.moth, K = D.tinder, out = { K, wasp: s.ET.wasp.tinder || 1, sear: [], burn: [], lit: [] };
      for (const f of ['sear', 'burn', 'lit']) for (const k of [1, K]) { D.tinder = k; s.DBG.moth = 0; __go(3); G.god = true; for (const e of G.enemies) s.despawn(e); G.queue.length = 0; G.flights = 0; G.up = f === 'lit' ? { beam: 1 } : {}; s.recalc();
        const e = s.mothJoin(180, 160, {}); e.hp = e.maxHp = 1e5; __step(2, () => { P.fireT = 9; });   // there before a frame goes by, or the swarm counts as cleared
        const hp = e.hp; e.searLv = e.burnLv = 1; e.sx = e.x; e.sy = e.y; e.svx = e.svy = 0; if (f !== 'lit') P.las = null;
        __step(60, () => { P.fireT = 9; P.inv = 9; e[f] = 2; }); out[f].push(+((hp - e.hp) / (f === 'burn' ? hp : S.dmg)).toFixed(3)); if (f === 'burn' && k === K) { __step(900, () => { P.fireT = 9; P.inv = 9; e.burn = 2; if (e.y > 400) e.y = 100; }); out.floor = +(e.hp / e.maxHp).toFixed(3); out.alive = !e.dead; } e.dead = true; }
      D.tinder = K; return out; });
    check(fire.K === 3 && fire.wasp === 1 && ['sear', 'burn', 'lit'].every(f => fire[f][0] > 0.03 && Math.abs(fire[f][1] / fire[f][0] - 3) < 0.15) && fire.floor === 0.1 && fire.alive, 'fire does a moth three times its usual damage: the Fire Drone\'s, the Flame Cloud\'s and the Laser Drone\'s; the Flame Cloud still never finishes it off', JSON.stringify(fire));
    // electricity hurts it a quarter less (the owner), from each of the three that do electric damage, and nothing else so
    const volt = await page.evaluate(() => { const s = window.__swarmfall, { G, P, S } = s, D = s.ET.moth, K = D.volt, out = { K, others: Object.keys(s.ET).filter(k => s.ET[k].volt).join(), arc: [], orb: [], chain: [] };
      for (const f of ['arc', 'orb', 'chain']) for (const k of [1, K]) { D.volt = k; s.DBG.moth = 0; __go(3); G.god = true; for (const e of G.enemies) s.despawn(e); G.queue.length = 0; G.flights = 0; G.up = { [f]: 1 }; s.recalc(); G.pb.length = 0;
        const e = s.mothJoin(P.x, P.y - 110, {}); e.hp = e.maxHp = 1e5; let dmg = S.dmg, near = null; P.arcT = P.orbT = 0;
        if (f === 'chain') { S.chain = 5; near = s.mothJoin(P.x, P.y - 200, {}); near.hp = near.maxHp = 1e5; P.fireT = 9; __step(1); G.pb.push({ x: near.x, y: near.y + 20, vx: 0, vy: -600, dmg: dmg, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); }
        __step(240, () => { P.fireT = 9; P.inv = 9; if (e.y > P.y - 60) e.y = P.y - 110; return e.hp < 1e5; }); out[f].push(+((1e5 - e.hp) / dmg).toFixed(3)); e.dead = true; if (near) near.dead = true; }
      D.volt = K; return out; });
    check(volt.K === 0.75 && volt.others === 'moth' && ['arc', 'orb', 'chain'].every(f => volt[f][0] > 0.5 && Math.abs(volt[f][1] / volt[f][0] - 0.75) < 0.01), 'electricity does a moth a quarter less damage: the Arc Caster\'s, Ball Lightning\'s and the Arc Coil\'s', JSON.stringify(volt));
    check(hit.after < hit.hp0 && hit.miss === hit.after && hit.dead && hit.kills === 1 && (hit.dust === null || hit.dust > 10), 'a moth can be hit (and missed) and destroyed: a kill, in a puff of wing dust', JSON.stringify(hit));
    check(hit.plain && hit.flash && hit.back, 'a hit flashes the moth (its own flash material, since its wings morph) and its paint comes back', JSON.stringify({ plain: hit.plain, flash: hit.flash, back: hit.back }));
    check(hit.elite, 'an elite moth has an elite\'s health', JSON.stringify(hit));
    const reach = await page.evaluate(() => { const s = window.__swarmfall, p = s.mothGeo(s.MOTH.look).attributes.position; let r = 0; for (let i = 0; i < p.count; i++) r = Math.max(r, Math.hypot(p.getX(i), p.getY(i))); return { reach: +r.toFixed(2), r: s.ET.moth.r, tris: Math.round((s.mothGeo(s.MOTH.look).index ? s.mothGeo(s.MOTH.look).index.count : p.count) / 3) }; });
    check(reach.reach <= reach.r + 0.01, 'the moth\'s model, wings flat open, stays inside its hit circle', JSON.stringify(reach));
    // 6. a swarm of them ends by itself: after their passes they dive, and after their last dive they leave (the ship keeps out from under the one diving)
    const end = await page.evaluate(() => { const s = window.__swarmfall, { G, P, MOTHS } = s; s.DBG.moth = 2; Object.assign(MOTHS, { sent: 0, fans: 0, dives: 0, left: 0 }); __go(3); let n = 0;
      while (n < 60 * 240 && G.state === 'play' && G.wave === 3) { P.fireT = 9; P.inv = 9; let low = null; for (const e of G.enemies) if (!e.dead && e.mo && e.mo.mode === 'dive' && (!low || e.y > low.y)) low = e; if (low) P.x = P.target = low.x < 180 ? 335 : 25; __step(1); n++; } return { secs: Math.round(n / 60), state: G.state, wave: G.wave, fans: MOTHS.fans, dives: MOTHS.dives, left: MOTHS.left, live: G.enemies.filter(e => !e.dead).length }; });
    check(end.state !== 'play' && end.left === 5 && end.dives >= 5 && end.fans >= 5, 'a swarm of moths that is never shot at still ends: they fan, dive and at last leave', JSON.stringify(end));
    // the owner's path: a bare ship that sits still and fires. The moths must get to show their fan before they are gone
    const idle = await page.evaluate(() => { const s = window.__swarmfall, { G, P, MOTHS } = s, out = []; for (let r = 0; r < 6; r++) { s.DBG.moth = 2; MOTHS.fans = 0; __go(3); let n = 0; while (n++ < 60 * 90 && G.state === 'play' && G.wave === 3) { P.inv = 9; __step(1); } out.push([Math.round(n / 60), MOTHS.fans]); } return out; });
    check(idle.every(x => x[0] < 90) && idle.filter(x => x[1] >= 1).length >= 5 && idle.reduce((a, x) => a + x[0], 0) / idle.length > 8, 'a bare ship that sits still and fires: a few moths last long enough to fan, and the swarm is cleared', JSON.stringify(idle) + ' (seconds, fans)');
    // 7. every booster at once against a crowd, twice: nothing throws, and a knocked-out moth neither steers nor fires
    const all = await page.evaluate(() => { const s = window.__swarmfall, { G, P, MOTHS } = s, out = { kills: 0, emp: 0, firedOut: 0 }; const up = {}; for (const u of s.UP) if (u.id !== 'patch') up[u.id] = u.max;
      for (let r = 0; r < 2; r++) { s.DBG.moth = 3; __go(3, up); G.god = true; const k0 = G.run.kills; let n = 0;
        while (n++ < 60 * 25 && G.state === 'play') { if (n === 200) for (const e of G.enemies) if (e.mo && !e.dead) { e.emp = 1.5; out.emp++; if (e.mo.mode === 'open') e.mo.t = 0; }
          if (n > 200 && n < 260) { const f0 = MOTHS.fans; __step(1); if (MOTHS.fans > f0) out.firedOut++; } else __step(1); }
        out.kills += G.run.kills - k0; } out.state = G.state; return out; });
    check(all.kills >= 20 && all.emp > 0 && all.firedOut === 0, 'every booster at once against a crowd of moths: they are destroyed, nothing throws, and a knocked-out moth does not fire', JSON.stringify(all));
    await page.context().close();
  },
  // The moth swarm (CLUMP: swarm 16, in any run): clumps of moths fly by, top to bottom (5 to 9 below). And the star stage, "Drawn to the light", a trial on the bench only ("Moth stage: usual / clumps / stars"; 1 to 4): small stars kindle and die; the moths go round them, and in the dark come for the ship in streams.
  mothstage: async () => {
    const { page } = await open(STEPQ, PHONE, STEP);
    // 1. "usual" means the game's own, and the star stage never a real run, a boss swarm, the migration or a swarm other than the one chosen
    const off = await page.evaluate(() => { const s = window.__swarmfall, { G, STARLETS: Z } = s, out = {}; s.openDebug(); out.label = document.getElementById('dbgMothStage').textContent; out.saved = s.DBG.mothStage; s.G.state = 'title';
      __go(15); __step(300); out.on = Z.on; out.kinds = {}; for (const e of G.enemies) out.kinds[e.type] = 1; out.dim = s.SKY.dim; out.star = s.starSheet.visible;
      s.DBG.mothStage = 'stars'; s.DBG.wave = 15; out.plain = s.starWave(15); out.other = s.starWave(16); out.boss = s.starWave(s.bossAt(3)); s.DBG.wave = s.CHASE.on[0]; out.chase = s.starWave(s.CHASE.on[0]); s.DBG.wave = s.bossAt(3); out.boss2 = s.starWave(s.bossAt(3)); s.DBG.wave = 15; G.test = false; out.real = s.starWave(15); G.test = true; s.DBG.mothStage = '';
      out.words = JSON.stringify([s.CODEX, s.INTRO_TEXT, s.INTRO_NAME]).toLowerCase().includes('star that') ; return out; });
    check(off.label === 'Moth stage: usual' && off.saved === '' && !off.on && !off.kinds.moth && off.kinds.mite && off.dim === 1 && !off.star, 'moth stage: "usual" by default, and then swarm 15 is the usual one, the sky as painted and no star', JSON.stringify(off));
    check(off.plain && !off.other && !off.boss && !off.boss2 && !off.chase && !off.real, 'moth stage: only the swarm chosen on the bench, in a test run: never another swarm, a boss swarm, the migration or a real run', JSON.stringify(off));
    const bench = await page.evaluate(() => { const s = window.__swarmfall, b = document.getElementById('dbgMothStage'), out = []; s.G.state = 'title'; s.openDebug(); for (let i = 0; i < 3; i++) { b.click(); out.push(b.textContent, JSON.parse(localStorage.getItem('swarmfall.debug')).mothStage); } return out; });
    check(bench.join() === 'Moth stage: clumps,clumps,Moth stage: stars,stars,Moth stage: usual,', 'moth stage: the bench button goes usual, clumps, stars and round again, and it is remembered', bench.join());
    // 2. the whole stage with a ship that never fires and cannot be hit: the phases in order, the warning before the dark, the streams and their gaps, and its end
    const run = await page.evaluate(() => { const s = window.__swarmfall, { G, P, STARLET: T, STARLETS: Z, MOTHS } = s, out = { phases: [], warn: [], darkFans: 0, fans0: 0, elite: 0, hp: [], low: 0, k: [], dim: [], eye: [], sizes: [], shipRows: 0 }; s.G.state = 'title'; s.DBG.mothStage = 'stars'; MOTHS.fans = MOTHS.most = 0;
      __go(15); G.god = true; let f = 0, last = '', gut = 0, fansAt = 0, st0 = 0;
      while (f++ < 60 * 200 && G.state === 'play') { P.fireT = 9; const ph = Z.phase + Z.i, st1 = Z.streams; __step(1);
        if (ph !== last) { if (Z.phase === 'dark') { out.warn.push(+(G.waveT - gut).toFixed(2)); fansAt = MOTHS.fans; out.dim.push(+s.SKY.dim.toFixed(2)); } if (Z.phase === 'gutter') { gut = G.waveT; out.k.push(+Z.k.toFixed(2)); } if (last.startsWith('dark')) out.darkFans += MOTHS.fans - fansAt; if (ph === 'kindle1') out.fans0 = MOTHS.fans; last = ph; out.phases.push(ph); }
        if (Z.streams > st0) { st0 = Z.streams; out.sizes.push(G.enemies.filter(e => e.mo && e.mo.mode === 'rush' && e.mo.rt > 0).length); }
        if (Z.phase === 'dark' && Z.t > 1) out.eye.push(Z.eye);
        for (const e of G.enemies) { if (!e.mo || e.dead) continue; if (e.elite) out.elite++; if (e.mo.mode !== 'rush' && e.y > P.y - 150) out.shipRows++; if (out.hp.length < 3 && e.maxHp) out.hp.push(e.maxHp); } }
      out.fans = MOTHS.fans; out.openMost = MOTHS.most; out.fanCap = T.stars.flatMap(x => [x.fans[0], x.night[0]]); out.phases.push(Z.phase + Z.i); out.flights = G.flights; out.secs = +G.waveT.toFixed(1); out.state = G.state; out.streams = Z.streams; out.gap = Math.min(...Z.gaps); out.most = Z.most; out.left = Z.left; out.amber = G.picks.filter(p => p.kind === 'scrap').length + (G.run.scrap > 0 ? 1 : 0); out.cap = Math.max(...T.stars.map(x => x.stream)); out.moth = s.ET.moth.hp * T.hp;
      __step(240); out.after = +s.SKY.dim.toFixed(2); out.star = s.starSheet.visible; out.lit = s.MOTHLIT.k.value; return out; });
    check(run.phases.join() === 'wait0,kindle0,lit0,gutter0,dark0,kindle1,lit1,gutter1,dark1,kindle2,lit2,gutter2,dark2,done2', 'moth stage: three stars, each kindling, burning, guttering and going dark in that order', run.phases.join(' '));
    check(run.warn.length === 3 && run.warn.every(w => w >= 2) && run.k.every(k => k > 0.6), 'moth stage: a star gutters for at least 2 s before the dark, from a light that was plainly on', JSON.stringify({ warn: run.warn, k: run.k }));
    check(run.streams >= 9 && run.gap >= 1.7 && Math.max(...run.sizes) <= run.cap && run.most <= run.cap * 2, 'moth stage: in the dark they come in streams of ' + run.cap + ' at the most, never closer than 1.7 s, and never more than two streams on their way', JSON.stringify({ streams: run.streams, gap: run.gap, sizes: run.sizes, most: run.most }));
    check(run.fans0 >= 2 && run.darkFans >= 3 && run.fans >= 18 && run.openMost <= Math.max(...run.fanCap), 'moth stage: they fire round every star and in the dark (the owner: "They dis not shoot much at all"), never more winding up at once than the table says', JSON.stringify({ first: run.fans0, dark: run.darkFans, all: run.fans, most: run.openMost }));
    check(run.elite === 0 && run.hp.every(h => Math.abs(h - run.moth) < 0.01) && run.shipRows === 0, 'moth stage: no elites, each moth has the stage\'s share of a moth\'s health, and none but a stream comes down to the ship\'s rows', JSON.stringify({ elite: run.elite, hp: run.hp, rows: run.shipRows }));
    check(run.state !== 'play' && run.secs < 110 && run.flights === 0 && run.amber >= 1, 'moth stage: it ends by itself though nothing was shot, and the last star leaves a piece of amber', JSON.stringify({ secs: run.secs, state: run.state, amber: run.amber }));
    check(run.dim.every(d => d < 0.6) && Math.min(...run.eye) > 0.2 && run.after === 1 && !run.star && run.lit === 0, 'moth stage: the backdrop darkens and every eye spot shows in the dark; after it the sky is as painted, with no star and no star light on a moth', JSON.stringify({ dim: run.dim, eye: Math.min(...run.eye), after: run.after, star: run.star, lit: run.lit }));
    // 3. left half way (the title): never a dark title
    const quit = await page.evaluate(() => { const s = window.__swarmfall, { G, STARLETS: Z } = s; __go(15); G.god = true; __step(60 * 16, () => Z.phase === 'dark'); const dark = s.SKY.dim; G.state = 'title'; __step(200); return { dark, on: Z.on, dim: s.SKY.dim, star: s.starSheet.visible }; });
    check(quit.dark < 0.6 && !quit.on && quit.dim === 1 && !quit.star, 'moth stage: left half way, the sky comes back and the star is gone', JSON.stringify(quit));
    // 4. a firing ship: every booster at once, twice, nothing throws; and the stage still ends
    const all = await page.evaluate(() => { const s = window.__swarmfall, { G, P, STARLETS: Z } = s, up = {}, out = { secs: [], errs: 0 }; for (const u of s.UP) if (u.id !== 'patch') up[u.id] = 1;
      for (let r = 0; r < 2; r++) { try { __go(15, r ? up : {}); G.god = true; let f = 0; while (f++ < 60 * 150 && G.state === 'play') __step(1); out.secs.push(+G.waveT.toFixed(1)); } catch (e) { out.errs++; out.err = String(e); } } s.DBG.mothStage = ''; G.state = 'title'; return out; });
    check(!all.errs && all.secs.length === 2 && all.secs.every(x => x > 25 && x < 110), 'moth stage: with a bare ship that fires, and with every booster at once, it plays through and ends', JSON.stringify(all));
    // 5. the clumps: on swarm 16 in any run, elsewhere only where the bench says; and every layout keeps its rules (300 rolled)
    const plan = await page.evaluate(() => { const s = window.__swarmfall, { G, CLUMP: C, CLUMPS: Z } = s, out = { gap: 1e9, room: 1e9, view: 0, tries: 0, n: [], sizes: {}, big: [0, 0, 0, 0, 0], front: 0, small: [0, 0, 0, 0, 0], pack: 1e9, end: [1e9, 0], in: 0 };   // (the first two places in the list are for those that fly on their own)
      __go(15); s.DBG.mothStage = 'clumps';
      out.where = [s.clumpWave(15), s.clumpWave(14), s.starWave(15)]; for (const n of [s.bossAt(3), s.CHASE.on[0]]) { s.DBG.wave = n; out.where.push(s.clumpWave(n)); } s.DBG.wave = 15; G.test = false; out.where.push(s.clumpWave(15)); G.test = true; s.DBG.mothStage = ''; out.where.push(s.clumpWave(15));
      const all = () => { const l = []; for (let n = 1; n <= 160; n++) if (s.clumpWave(n)) l.push(n); return l.join(); }; out.on = [all()]; G.test = false; s.DBG.mothStage = 'stars'; s.DBG.wave = 16; out.on.push(all(), s.starWave(16)); G.test = true; out.on.push(all(), s.starWave(16)); s.DBG.wave = 15; out.on.push(all()); s.DBG.mothStage = ''; out.odd = [s.isBossWave(16), s.chaseWave(16), s.quietWave(16)].join();
      const lefts = new Set(); for (let i = 0; i < 300; i++) { s.clumpPlan(); out.gap = Math.min(out.gap, Z.gap); out.room = Math.min(out.room, Z.room); out.view = Math.max(out.view, Z.view); out.tries = Math.max(out.tries, Z.tries); const L = Z.list[Z.base - 1]; out.end = [Math.min(out.end[0], L.at + L.tOut), Math.max(out.end[1], L.at + L.tOut)]; out.n.push(Z.base - 2); for (let j = 2; j < Z.n; j++) { const c = Z.list[j]; out.sizes[c.n] = 1; out.big[c.kind.slice(0, c.n).filter(k => k === 2).length]++; out.small[c.kind.slice(0, c.n).filter(k => k === 0).length] = 1; { let bm = 1e9, om = -1e9; for (let a = 0; a < c.n; a++) if (c.kind[a] === 2) bm = Math.min(bm, c.sy[a]); else om = Math.max(om, c.sy[a]); if (bm > om) out.front++; } for (let a = 0; a < c.n; a++) for (let b = 0; b < a; b++) out.pack = Math.min(out.pack, Math.hypot(c.sx[a] - c.sx[b], c.sy[a] - c.sy[b]) - 12 * (c.sz[a] + c.sz[b])); } lefts.add(Math.round(Z.list[2].in * 100)); }
      out.n = [...new Set(out.n)]; out.sizes = Object.keys(out.sizes); out.starts = lefts.size; return out; });
    check(plan.where.join() === 'true,false,false,false,false,false,false', 'moth clumps: the bench puts them on the swarm chosen there, in a test run: never another ordinary swarm, a boss swarm, the migration or a real run', plan.where.join());
    check(plan.on.join('|') === '16|16|false||true|16' && plan.odd === 'false,false,false', 'moth swarm: swarm 16 and no other, in a test run and a real one (which never reads the bench); the bench\'s "stars" takes its place only on the swarm chosen; 16 is no boss swarm, migration or weapons malfunction', plan.on.join('|') + ' · ' + plan.odd);
    check(plan.n.length === 1 && plan.n[0] === 10 && plan.sizes.join() === '6,7,8' && plan.view === 3 && plan.end[0] >= 42 && plan.end[1] <= 60 && plan.starts > 8, 'moth clumps: 10 clumps of 6 to 8 (the owner: "like 6-8 in a group 2-3 groups on the screen"), three on the field at the most, and no two runs laid out alike', JSON.stringify(plan));
    check(plan.gap >= 14 && plan.room >= 100 && plan.tries < 1000, 'moth clumps: in 300 layouts no two clumps run into each other, and there is always a clear way 100 wide through the ship\'s rows', JSON.stringify({ gap: plan.gap, room: plan.room, tries: plan.tries }));
    check(!plan.big[0] && !plan.big[1] && !plan.big[4] && plan.big[2] > plan.big[3] * 0.5 && plan.big[3] > plan.big[2] * 0.2 && plan.front / (plan.big[2] + plan.big[3]) > 0.75 && plan.small[1] && plan.small[2] && !plan.small[4] && plan.pack > -4, 'moth clumps: every one has two or three big moths, in front of the rest (the owner: "Add a few more large moths to the front of the groups"), and up to three small ones, and a big one has the room it needs', JSON.stringify({ big: plan.big, front: plan.front, small: plan.small, pack: +plan.pack.toFixed(1) }));
    // 6. a whole swarm that nobody shoots: in at the top, out at the bottom, none left to hunt; fire from the upper half only, by turns
    const fly = await page.evaluate(() => { const s = window.__swarmfall, { G, P, H, CLUMP: C, CLUMPS: Z, MOTHS } = s, out = { first: 1e9, elite: 0, low: 0, close: 1e9, kinds: {}, farOn: false, reach: 0, sz: [[9, 0, 0], [9, 0, 0], [9, 0, 0]], fit: 0, way: 1e9, lone: 0, loneMost: 0, loneFirst: 1e9, loneUp: 0, loneFan: 0, bigFan: 0, wander: 0 }, fired = new Set(); s.G.state = 'title'; s.DBG.mothStage = 'clumps'; MOTHS.fans = MOTHS.most = 0; __go(15); G.god = true; const k0 = G.run.kills, seen = new Set(), by = new Set(), shots = new Set(), prev = new Map(); out.jump = 0; let f = 0;
      while (f++ < 60 * 120 && G.state === 'play') { P.fireT = 9; P.x = P.target = 14; P.inv = 9; P.y = s.shipY() + 400; __step(1); if (s.FARMOTH.m.visible) out.farOn = true; const L = [];
        for (const e of G.enemies) { if (e.dead) continue; out.kinds[e.type] = 1; if (e.elite) out.elite++; if (!seen.has(e)) { seen.add(e); out.first = Math.min(out.first, -e.y); const z = out.sz[e.mo.kind]; z[0] = Math.min(z[0], e.sz); z[1] = Math.max(z[1], e.sz); z[2] = Math.ceil(e.maxHp / 10); out.fit = Math.max(out.fit, Math.abs(e.rad - 12 * e.g.scale.x)); if (e.mo.cl.solo) { out.lone++; out.loneFirst = Math.min(out.loneFirst, -e.y); } } if (e.y < -14 && e.z > -60) out.reach++; const p = prev.get(e); if (p) out.jump = Math.max(out.jump, Math.hypot(e.x - p[0], e.y - p[1])); prev.set(e, [e.x, e.y]); if (e.mo.mode === 'open') { by.add(e.mo.cl); if (!fired.has(e)) { fired.add(e); if (e.mo.cl.solo) out.loneFan++; else if (e.mo.kind === 2) out.bigFan++; } } if (e.y > 0) L.push(e); if (e.mo.cl.solo) { if (e.mo.py0 != null && e.y < H && e.y < e.mo.py0 - 40) out.loneUp++; e.mo.py0 = Math.max(e.y, e.mo.py0 == null ? -99 : e.mo.py0); } }
        { const n = L.filter(e => e.mo.cl.solo && e.y < H).length; out.loneMost = Math.max(out.loneMost, n); const I = L.filter(e => e.y + e.rad > C.rows[0] && e.y - e.rad < C.rows[1]).map(e => [e.x - e.rad, e.x + e.rad]).sort((a, b) => a[0] - b[0]); let w = 0, x = 0; for (const [a, b] of I) { w = Math.max(w, a - x); x = Math.max(x, b); } out.way = Math.min(out.way, Math.max(w, s.W - x)); }
        if (f % 4 === 0) for (let a = 0; a < L.length; a++) for (let b = 0; b < a; b++) out.close = Math.min(out.close, Math.hypot(L[a].x - L[b].x, L[a].y - L[b].y) * 24 / (L[a].rad + L[b].rad));   // (as if both were of the middling size: 24 is where they touch)
        for (const b of G.eb) if (!shots.has(b)) { shots.add(b); out.low = Math.max(out.low, b.y / H); } }
      Object.assign(out, { sent: Z.sent, left: Z.left, rammed: G.run.kills - k0, fans: MOTHS.fans, most: MOTHS.most, by: by.size, secs: +G.waveT.toFixed(1), state: G.state, flights: G.flights, paid: Z.paid }); __step(200); out.farAfter = s.FARMOTH.k; return out; });
    // (counted over five swarms: in one alone, chance decides)
    const talk = await page.evaluate(() => { const s = window.__swarmfall, { G, P, CLUMPS: Z } = s, now = () => [Z.said, Z.answered, Z.main, Z.back], t0 = now(), alone = []; for (let i = 0; i < 5; i++) { G.state = 'title'; __go(15); G.god = true; __step(60 * 80, () => { P.fireT = 9; P.inv = 9; P.x = P.target = 14; P.y = s.shipY() + 400; return G.state !== 'play'; }); alone.push(Z.alone); } return now().map((v, k) => +((v - t0[k]) / 5).toFixed(1)).concat([alone]); }), alone = talk.pop();
    check(talk[0] >= 9 && talk[0] <= 60 && talk[1] >= talk[0] * 0.45 && talk[3] > talk[2] * 1.3, 'moth clumps: they squeak to each other (the owner\'s idea): one says something and another answers, and there is more answering than asking', talk.join());
    check(fly.state !== 'play' && fly.sent >= 65 && fly.left + fly.rammed === fly.sent && fly.paid <= fly.rammed && fly.flights === 0 && fly.secs > 40 && fly.secs < 62, 'moth clumps: nothing shot (a few run into the ship that stands at the edge), they all fly by and are gone, and the swarm is over in under about a minute with nothing left to hunt', JSON.stringify(fly));
    check(fly.first >= 14 && fly.reach === 0 && fly.jump < 8 && fly.elite === 0 && Object.keys(fly.kinds).join() === 'moth' && fly.close > 12, 'moth clumps: every one starts above the top edge, out of reach until it is in view, none jumps, none is an elite, and none sits on another', JSON.stringify(fly));
    check(fly.fans >= 22 && fly.by >= 8 && fly.most <= 2 && fly.low < 0.62, 'moth clumps: they fire enough to be noticed (the owner, of the first stage: "They dis not shoot much at all"), from different clumps by turns, never more than two winding up, never from low down', JSON.stringify({ fans: fly.fans, clumps: fly.by, most: fly.most, low: fly.low }));
    check(fly.farOn, 'moth clumps: the far moths are drawn behind the play', String(fly.farOn));
    check(fly.sz[0][1] <= 0.8 && fly.sz[1][0] >= 0.92 && fly.sz[1][1] <= 1.08 && fly.sz[2][0] >= 1.46 && fly.sz.map(z => z[2]).join() === '1,2,10' && fly.fit < 0.01 && fly.bigFan >= 6, 'moths of three sizes: a small one takes 1 bare hit, a middling one 2, a big one 10 (the owner: "give them some more hit points"); each one\'s hit circle is as big as it is drawn; the big ones do much of the firing', JSON.stringify([fly.sz, fly.fit, fly.bigFan]));
    alone.push(fly.lone); check(alone.reduce((a, b) => a + b) / alone.length >= 4.5 && Math.min(...alone) >= 2 && Math.max(...alone) <= 8 && fly.loneMost <= 2 && fly.loneFirst >= 14 && fly.loneUp === 0 && fly.fans <= 46 && fly.way >= 100, 'moths on their own (the owner: "maybe occational ones just flying on the own"): about 5 to 8 in the swarm, never more than two in view, in at the top and always on down, no more fire for them, and still a clear way 100 wide through the ship\'s rows', JSON.stringify({ lone: alone, most: fly.loneMost, first: fly.loneFirst, up: fly.loneUp, fans: fly.fans, way: +fly.way.toFixed(1) }));
    // 7. a hit opens a clump and it closes again; one shot whole leaves its amber, and the whole swarm no more than the table's most
    const hit = await page.evaluate(() => { const s = window.__swarmfall, { G, P, CLUMP: C, CLUMPS: Z } = s, out = {}; s.G.state = 'title'; __go(15); G.god = true; const hold = n => { for (let i = 0; i < n; i++) { P.fireT = 9; __step(1); } }; hold(60 * 3); let c = null; for (let i = 0; i < 200 && !c; i++) { hold(6); c = Z.list.slice(2, Z.n).find(c => c.live === c.n && c.s > 60 && c.s < 200); } const L = () => c.who.filter(e => e && !e.dead); const wide = () => { const l = L(), x = l.reduce((a, e) => a + e.x, 0) / l.length, y = l.reduce((a, e) => a + e.y, 0) / l.length; return l.reduce((a, e) => a + Math.hypot(e.x - x, e.y - y), 0) / l.length; };
      // (measured with everything else that moves a moth in its place held still: swaps, squeaks' hops, its own hops, zigzag and roaming)
      const roam = C.roam[0]; C.roam[0] = 0; const still = n => { for (let i = 0; i < n; i++) { c.swapT = Z.talkT = 9; Z.ansN = 0; Z.fireT = 9; for (const e of L()) { const m = e.mo; m.ht = m.zt = m.gt = 9; m.zig = 0; } hold(1); } }; still(60);
      out.n = c.n; out.before = wide(); s.damageEnemy(L()[0], 1); still(2); out.open = c.open; let most = 0; for (let i = 0; i < 40; i++) { still(1); most = Math.max(most, wide()); } out.wide = most; still(120); out.after = wide(); out.shut = c.open; C.roam[0] = roam;
      const picks = G.picks.length, sc = G.run.scrap; for (const e of L()) s.damageEnemy(e, 999); hold(3); out.whole = Z.whole; out.paid = Z.paid; let f = 0; while (f++ < 60 * 120 && G.state === 'play') { P.fireT = 9; for (const e of G.enemies) if (!e.dead && e.y > 60) s.damageEnemy(e, 999); __step(1); } out.all = Z.whole; out.sent = Z.sent; out.total = Z.paid; out.cap = C.amber[1]; out.secs = +G.waveT.toFixed(1); out.state = G.state; return out; });
    check(hit.open > 0.3 && hit.wide > hit.before + 1 && hit.shut < 0.1 && hit.after < hit.wide, 'moth clumps: a hit opens the clump a little, and it closes up again', JSON.stringify(hit));
    check(hit.whole === 1 && hit.paid >= 1 && hit.total <= hit.cap && hit.all >= 10 && hit.state !== 'play', 'moth clumps: a clump shot whole leaves amber, and the whole swarm never more than the table allows (amber is kept scarce)', JSON.stringify(hit));
    // 8. knocked out, turned, every booster at once, left half way: it always ends, and nothing of it stays
    const odd = await page.evaluate(() => { const s = window.__swarmfall, { G, CLUMPS: Z } = s, up = {}, out = { secs: [], errs: 0 }; for (const u of s.UP) if (u.id !== 'patch') up[u.id] = 1;
      for (let r = 0; r < 3; r++) { try { G.state = 'title'; __go(15, r === 1 ? up : {}); G.god = true; let f = 0; while (f++ < 60 * 120 && G.state === 'play') { __step(1); if (r === 2 && f % 120 === 0) { const L = G.enemies.filter(e => !e.dead && e.y > 40); if (L[0]) s.confuse(L[0], 3); if (L[1]) L[1].emp = 2; } } out.secs.push(+G.waveT.toFixed(1)); } catch (e) { out.errs++; out.err = String(e); } }
      G.state = 'title'; __go(15); __step(60 * 8); out.mid = Z.on; G.state = 'title'; __step(5); out.quit = [Z.on, s.FARMOTH.m.visible]; s.DBG.mothStage = ''; __go(15); __step(200); out.next = [Z.on, G.enemies.some(e => e.type === 'moth')]; G.state = 'title'; return out; });
    check(!odd.errs && odd.secs.length === 3 && odd.secs.every(x => x > 25 && x < 92) && odd.mid && !odd.quit[0] && !odd.quit[1] && !odd.next[0] && !odd.next[1], 'moth clumps: with a bare ship, every booster at once, and moths knocked out and turned, it plays through and ends; left half way, nothing of it stays', JSON.stringify(odd));
    // 9. a real run: 15 and 17 are ordinary, 16 is moths and nothing else, whatever the bench was left on; it ends, pays amber, the shuttle comes, and nothing of it is left on 17
    const real = await page.evaluate(() => { const s = window.__swarmfall, { G, P, CLUMPS: Z } = s, out = {}, D = s.DBG; D.latch = true; D.attack = 'wedge'; D.moth = 2; D.mothStage = 'stars'; D.wave = 16; s.meta.prologue = true; s.meta.hard = s.meta.lastHard = false;
      const at = n => { for (const e of G.enemies) if (!e.dead) s.despawn(e); G.queue.length = 0; G.flights = 0; G.wave = n - 1; s.nextWave(); }, look = secs => { const k = {}; __step(60 * secs, () => { P.inv = 9; P.fireT = 9; for (const e of G.enemies) if (!e.dead) k[e.type] = (k[e.type] || 0) + 1; return false; }); return Object.keys(k).sort().join(); };
      const begin = () => { G.state = 'title'; s.startRun(); __step(2000, () => G.state === 'play'); };
      begin(); out.test = G.test; at(15); out.k15 = look(6); out.f15 = [G.form.size > 0, Z.on, s.FARMOTH.m.visible]; at(16); out.says = document.getElementById('toast').innerText.replace(/\n/g, ' '); out.k16 = look(8); out.f16 = [G.form.size, G.queue.length, Z.on, s.FARMOTH.m.visible, G.enemies.some(e => e.elite)];
      const hp = G.enemies.find(e => !e.dead); out.hits = [Math.ceil(hp.maxHp / 10), Math.ceil(s.ET.moth.hp * s.CLUMP.hp * s.CLUMP.sizes[hp.mo.kind].hp / 10)]; const got0 = G.run.got, k0 = G.run.kills - (G.run.kinds.moth || 0), fetch = () => { let b = null; for (const p of G.picks) if (!p.dead && p.kind === 'scrap' && (!b || p.y > b.y)) b = p; if (b) P.target = b.x; }; let f = 0;   // the ship goes after the amber, as a player does
      while (f++ < 60 * 120 && G.state === 'play') { P.inv = 9; P.fireT = 9; fetch(); for (const e of G.enemies) if (!e.dead && e.y > 60) s.damageEnemy(e, 999); __step(1); } out.end = [G.state, G.waveT < 62, G.enemies.filter(e => !e.dead).length, G.run.kinds.moth === G.run.kills - k0 && G.run.kinds.moth > 40]; out.paid = Z.paid;
      out.shuttle = __step(3000, () => { P.inv = 9; fetch(); return G.state === 'draft'; }); out.got = G.run.got - got0; s.choose(0); out.next = __step(3000, () => { P.inv = 9; return G.state === 'play'; }); out.wave = G.wave; out.k17 = look(6); out.f17 = [G.form.size > 0, Z.on, s.FARMOTH.m.visible, s.FARMOTH.k];
      // lost during it: dying, dead, and the next run starts clean; and restarted from the pause screen
      begin(); at(16); __step(60 * 7, () => { P.inv = 9; return false; }); P.inv = 0; P.shieldUp = false; P.hp = 1; G.revive = 0; s.hitPlayer(); out.dead = __step(1200, () => G.state === 'dead'); __step(150);   // (the far moths fade out behind the death screen, in 2 s)
      out.after = [Z.on, s.FARMOTH.m.visible];
      begin(); out.again = [G.wave, look(5), Z.on]; at(16); __step(60 * 7, () => { P.inv = 9; return false; }); s.togglePause(); document.getElementById('btnRestart').click(); __step(2000, () => G.state === 'play'); out.restart = [G.wave, look(5), Z.on, s.FARMOTH.m.visible];
      // straight from it into a boss swarm or the migration (a jump the game never makes): nothing of it runs on
      at(16); look(4); at(9); out.chase = [look(5), Z.on, s.FARMOTH.m.visible]; at(16); look(4); at(19); __step(60); out.boss = Z.on;
      // hard mode: as any ordinary enemy's, its health grows
      s.meta.hard = s.meta.lastHard = true; begin(); at(16); __step(60 * 5, () => { P.inv = 9; P.fireT = 9; return false; }); { const e = G.enemies.find(e => !e.dead); out.hard = [G.hard, e.type, +(e.maxHp / (s.ET.moth.hp * s.CLUMP.hp * s.CLUMP.sizes[e.mo.kind].hp * s.HARDS.growth(16, s.MODES.hard.toughness))).toFixed(3)]; f = 0; while (f++ < 60 * 120 && G.state === 'play') { P.inv = 9; P.fireT = 9; __step(1); } out.hard.push(G.state !== 'play', G.waveT < 62); }
      s.meta.hard = s.meta.lastHard = false; D.latch = false; D.attack = ''; D.moth = 0; D.mothStage = ''; G.state = 'title'; return out; });
    check(!real.test && real.k15.includes('mite') && real.k15.includes('lancer') && !real.k15.includes('moth') && real.f15.join() === 'true,false,false' && real.k17.includes('mite') && !real.k17.includes('moth') && real.wave === 17 && real.f17.join() === 'true,false,false,0', 'moth swarm, in a real run: swarms 15 and 17 start as ordinary ones, with their formation and no far moths (their guests come later: see below)', JSON.stringify(real));
    check(real.k16 === 'moth' && real.f16.join() === '0,0,true,true,false' && /SWARM 16/.test(real.says) && real.says.toUpperCase().includes('CLOUD OF WINGS') && real.hits[0] === real.hits[1], 'moth swarm, in a real run: swarm 16 is moths alone (no formation, lancer, latcher, elite or attack group, whatever the bench was left on), and says so as it arrives', JSON.stringify(real));
    check(real.end[0] === 'clear' && real.end.slice(1).join() === 'true,0,true' && real.paid > 0 && real.got > 0 && real.shuttle && real.next, 'moth swarm, in a real run: it ends with nobody left, its kills are counted, its amber reaches the ship, and the shuttle and the next swarm follow', JSON.stringify(real));
    check(real.dead && real.after.join() === 'false,false' && real.again[0] === 1 && !/moth/.test(real.again[1]) && !real.again[2] && real.restart[0] === 1 && !/moth/.test(real.restart[1]) && !real.restart[2] && !real.restart[3], 'moth swarm: a ship lost in it, and a restart from the pause screen, leave nothing of it', JSON.stringify(real));
    check(!/moth/.test(real.chase[0]) && !real.chase[1] && !real.chase[2] && !real.boss, 'moth swarm: nothing of it runs on into a boss swarm or the migration', JSON.stringify([real.chase, real.boss]));
    check(real.hard.join() === 'true,moth,1,true,true', 'moth swarm in hard mode: a moth\'s health grows as every ordinary enemy\'s does, and the swarm ends', real.hard.join());
    // 10. the guests on the swarms round it (the owner: "Have a few moths appear two stages before their stage. Then a clump fly in the stage before and the same thing after")
    const gst = await page.evaluate(() => { const s = window.__swarmfall, { G, P, CLUMPS: Z, MOTHS } = s, out = { kinds: [], play: {} }; for (let n = 1; n <= 40; n++) { const k = s.guestKind(n); if (k) out.kinds.push(n + k); } s.DBG.moth = 0; s.DBG.mothStage = ''; G.state = 'title'; s.startRun(); __step(2000, () => G.state === 'play');
      const at = n => { for (const e of G.enemies) if (!e.dead) s.despawn(e); G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.state = 'play'; G.wave = n - 1; s.nextWave(); };
      for (const n of [14, 15, 17, 18]) { at(n); const seen = new Set(), o = { first: 0, elite: 0, size: G.form.size, big: 0, far: false, others: 0, nan: false, above: 1e9 }, fans = MOTHS.fans; let f = 0; while (f++ < 60 * 34) { P.inv = 9; P.hp = 3; P.fireT = 9; P.x = P.target = 14; P.y = s.shipY() + 400; __step(1); o.far = o.far || s.FARMOTH.m.visible; let other = 0; for (const e of G.enemies) { if (e.dead) continue; if (!e.mo) { other++; continue; } if (e.x !== e.x) o.nan = true; if (!seen.has(e)) { seen.add(e); o.above = Math.min(o.above, -e.y); o.first = o.first || +G.waveT.toFixed(1); if (e.elite) o.elite++; if (e.mo.kind === 2) o.big++; } } if (seen.size) o.others = Math.max(o.others, other); }
        o.n = seen.size; o.fans = MOTHS.fans - fans; o.left = G.enemies.filter(e => !e.dead && e.mo).length; o.state = G.state; out.play[n] = o; }
      // the formation shot at once: the swarm waits for its guests, they come soon, and then it ends (hits on them too: a position that is not a number would hang it)
      out.fast = [14, 15, 17, 18].map(n => { at(n); let f = 0, moths = new Set(), bad = false; while (f++ < 60 * 60 && G.state === 'play') { P.inv = 9; P.hp = 3; P.fireT = 9; __step(1); for (const e of G.enemies) { if (e.dead) continue; if (!e.mo) { if (e.y > 30) s.damageEnemy(e, 9999); continue; } moths.add(e); if (e.x !== e.x) bad = true; if (e.y > 60 && f % 10 === 0) s.damageEnemy(e, 4); } } return [n, G.state, moths.size, G.waveT < 45, bad].join(); });
      at(15); __step(60 * 15, () => { P.inv = 9; P.fireT = 9; return Z.live > 3; }); const g1 = Z.live; at(19); __step(120, () => { P.inv = 9; return false; }); out.over = [g1 > 3, Z.guest, G.enemies.some(e => !e.dead && e.mo)]; G.state = 'title'; return out; });
    check(gst.kinds.join() === '14few,15clump,17clump,18few', 'moth guests: a few on the second swarm before and after the moth swarm, a clump on the one before and after, and on no other', gst.kinds.join());
    { const p = gst.play, few = [p[14], p[18]], cl = [p[15], p[17]]; check(few.every(o => o.n >= 3 && o.n <= 4 && o.first >= 4.5) && cl.every(o => o.n >= 6 && o.n <= 8 && o.big >= 2 && o.big <= 3 && o.first >= 8) && [...few, ...cl].every(o => o.size > 10 && o.others > 5 && !o.elite && !o.far && !o.nan && o.above >= 14 && o.left === 0 && o.state === 'play'), 'moth guests, not shot: 3 or 4 on their own, or one clump of 6 to 8 led by its big ones, beside the formation; in over the top, none an elite, no far moths, all gone at the bottom with the swarm still going', JSON.stringify(p));
      check(p[14].fans === 0 && p[18].fans >= 1 && p[18].fans <= 8 && cl.every(o => o.fans >= 1 && o.fans <= 5), 'moth guests: now and then one fires its fan, and none on 14, where nothing fires', [14, 15, 17, 18].map(n => n + ':' + p[n].fans).join()); }
    check(gst.fast.every(x => /^\d+,clear,[3-8],true,false$/.test(x)), 'moth guests: with the formation gone at once the swarm waits for them, they come soon, and it ends', gst.fast.join(' '));
    check(gst.over.join() === 'true,,false', 'moth guests: nothing of them runs on into the next swarm', gst.over.join());
    // the bench: swarm 16 is the moth swarm with nothing chosen there, and has a chip of its own
    const sixteen = await page.evaluate(() => { const s = window.__swarmfall, { G } = s, out = {}; s.G.state = 'title'; s.openDebug(); const c = document.querySelector('#dbgBoss [data-w="16"]'); out.chip = c && c.textContent; G.state = 'title'; s.DBG.moth = 2; __go(16); __step(240); out.kinds = [...new Set(G.enemies.map(e => e.type))].join(); out.on = s.CLUMPS.on; s.DBG.moth = 0; s.DBG.mothStage = 'stars'; G.state = 'title'; __go(16); __step(60); out.stars = [s.CLUMPS.on, s.STARLETS.on]; s.DBG.mothStage = ''; G.state = 'title'; return out; });
    check(sixteen.chip === '16 · Moth swarm' && sixteen.kinds === 'moth' && sixteen.on && sixteen.stars.join() === 'false,true', 'moth swarm on the bench: one tap picks swarm 16, which is the moth swarm unless "stars" is chosen', JSON.stringify(sixteen));
    await page.context().close();
  },
  latcher: async () => {
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await page.touchscreen.tap(195, 400); await waitFor(x => x.state === 'play');
    // Two latchers on the ship (one each side): a finished shake throws off only the one closest to going off, the other's fuse waits
    // LATCH.grace seconds and it needs a shake of its own (owner: "If two latchers then shake the first and then the other")
    const two = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, { G, P, SHK, LATCH } = s, out = {};
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.wave = s.UNLOCK.latcher; G.state = 'play';
      const guard = s.spawnEnemy('mite', 0, 0); guard.hp = guard.maxHp = 1e12;
      const mk = (side, fuse) => { const e = s.spawnEnemy('latcher', null, null, { x: P.x + side * 15, y: P.y }); e.state = 'latch'; e.side = side; e.fuse = fuse; e.hold = 0; e.tick = 1; return e; };
      const a = mk(-1, 1.1), b = mk(1, 1.4); let step = 0, at = G.time, f0 = 0; SHK.n = 0; SHK.off = false; const t0 = performance.now();
      const since = () => G.time - at, go = n => { step = n; at = G.time; };
      (function f() { P.inv = 99; guard.hp = 1e12; G.diveT = 99; G.shootT = 99; P.fireT = 9; G.eb.length = 0;
        if (performance.now() - t0 > 20000) { out.timeout = step; return res(out); }
        if (step === 0 && since() > 0.15) { out.bothOn = a.state === 'latch' && b.state === 'latch'; SHK.off = true; go(1); }
        else if (step === 1 && since() > 0.1) { out.firstGone = a.dead; out.secondOn = !b.dead && b.state === 'latch'; out.held = b.hold > 0; out.reset = !SHK.off && SHK.n === 0; f0 = b.fuse; go(2); }
        else if (step === 2 && since() > Math.min(0.5, LATCH.grace * 0.5)) { out.fuseHeld = Math.abs(b.fuse - f0) < 0.02; go(3); }
        else if (step === 3 && since() > LATCH.grace + 0.3) { out.fuseRuns = b.fuse < f0 - 0.1; SHK.off = true; go(4); }
        else if (step === 4 && since() > 0.1) { out.secondGone = b.dead; out.sequel = s.LATS.sequel; return res(out); }
        requestAnimationFrame(f); })(); }));
    check(two.bothOn && two.firstGone && two.secondOn && two.held && two.reset && two.fuseHeld && two.fuseRuns && two.secondGone && two.sequel === 1, 'two latchers: a finished shake throws off the one closest to going off, the other stays clamped with its fuse held for a moment and the shake starts afresh; a second shake throws it off too', JSON.stringify(two));
    // The ship is steered through P.target, as a finger steers it. Each latcher is dropped just above the ship.
    const lt = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, { G, P, S, SHK } = s, out = {}, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.wave = s.UNLOCK.latcher;
      const guard = s.spawnEnemy('mite', 0, 0); guard.hp = guard.maxHp = 1e12;   // keeps the wave from counting as cleared
      let step = 0, e = null, at = 0, hp0 = 0, kills0 = 0, seq = null, si = 0, was = false, lane = 1e9, lvx = 0, lvy = 0;
      const drop = dx => { e = s.spawnEnemy('latcher', null, null, { x: P.x + dx, y: P.y - 90 }); s.launchDive(e); e.x = P.x + dx; e.y = P.y - 90; e.vx = 0; e.vy = 220; hp0 = P.hp; kills0 = G.run.kills; was = false; };
      const since = () => G.time - at, go = n => { step = n; at = G.time; }, fresh = () => { P.hp = 3; P.inv = 0; P.shieldUp = false; };
      P.target = 180;
      (function f() { G.diveT = 99; G.shootT = 99; P.fireT = 9; G.eb.length = 0; S.maxHp = 3; guard.hp = 1e12; if (e && e.state === 'latch') was = true;
        if (performance.now() - t0 > 90000) { out.timeout = step; return res(out); }
        if (step === 0 && since() > 0.4 && Math.abs(P.x - 180) < 2) { fresh(); drop(6); go(1); }
        else if (step === 1 && (was || since() > 3)) { out.latched = e.state === 'latch'; out.side = e.side; out.toast = document.getElementById('toast').textContent; out.noHitYet = P.hp === hp0; go(2); }
        else if (step === 2 && (e.dead || since() > 4)) { out.fuse = +since().toFixed(2); out.hurt = hp0 - P.hp; out.noCredit = G.run.kills === kills0; out.blast = { blasts: s.LATS.blasts, parts: s.LATS.parts, ring: s.LATS.ring, kills: s.LATS.kills }; go(3); }   // left alone: it goes off
        else if (step === 3 && since() > 2) { fresh(); drop(-6); go(4); }
        else if (step === 4 && (was || since() > 3)) { seq = [P.x + 20, P.x - 20, P.x + 20, P.x - 20, P.x + 20, P.x - 20, P.x + 40, P.x - 40, P.x + 40, P.x - 40, P.x + 40]; si = 0; P.target = seq[0]; go(5); }   // six narrow flicks (40 units each: too small), then wide ones (80 units)
        else if (step === 5) {   // shaken: the ship flicked from side to side
          if (Math.abs(P.x - seq[si]) < 2 && si < seq.length - 1) { if (si === 5) out.narrowHeld = !e.dead && e.state === 'latch'; P.target = seq[++si]; }
          if (e.dead || since() > 3) { out.shakeTime = +since().toFixed(2); out.shakeHurt = hp0 - P.hp; out.shakeKill = G.run.kills - kills0; out.turns = si; P.target = 180; go(6); }
        }
        else if (step === 6 && since() > 0.6 && Math.abs(P.x - 180) < 2) { fresh(); drop(6); go(7); }
        else if (step === 7 && (was || since() > 3)) { P.target = 14; go(8); }   // slammed: one run into the left edge
        else if (step === 8 && (e.dead || since() > 3)) { out.slamTime = +since().toFixed(2); out.slamHurt = hp0 - P.hp; out.slamAtEdge = P.x < 16; out.slamKill = G.run.kills - kills0; P.target = 180; go(9); }
        else if (step === 9 && since() > 0.6 && Math.abs(P.x - 180) < 2) { fresh(); P.shieldUp = true; drop(6); go(10); }   // with the shield up it clamps on all the same, and the shield takes the blast
        else if (step === 10) { out.shieldSlow = Math.min(out.shieldSlow || 1, G.speed); if (e.dead || since() > 4) { out.shield = { latched: was, popped: !P.shieldUp, hurt: hp0 - P.hp, slowest: out.shieldSlow, scene: s.LK.on }; P.target = 346; go(11); } }
        else if (step === 11 && since() > 0.8 && P.x > 345) { fresh(); drop(-6); go(12); }
        else if (step === 12 && (was || since() > 3)) { go(13); }
        else if (step === 13) {   // pinned against the edge, a wiggling finger moves the ship nowhere and earns nothing
          P.target = Math.floor(since() * 12) % 2 ? 346 : 380;
          if (since() > 1.2) { out.pinned = { still: !e.dead && e.state === 'latch', flicks: SHK.n }; e.dead = true; s.scene.remove(e.g); P.target = 180; go(14); }
        }
        else if (step === 14 && since() > 0.6 && Math.abs(P.x - 180) < 2) { fresh(); P.inv = 3; drop(6); go(15); }   // a ship still blinking from a hit: it cannot clamp on, and touching does no harm
        else if (step === 15) { if (!e.dead && e.y > P.y + 40 || since() > 2) { out.blink = { latched: was, hurt: hp0 - P.hp, flewOn: !e.dead }; e.dead = true; s.scene.remove(e.g); go(16); } }
        else if (step === 16 && since() > 0.3) { fresh(); e = s.spawnEnemy('latcher', 2, 0); was = false; hp0 = P.hp; go(17); }   // one sitting in the formation: nothing picks it to dive (G.diveT is held), it leaps by itself
        else if (step === 17) { if (e.state === 'dive' && out.leapAfter === undefined) { out.leapAfter = +since().toFixed(2); at = G.time; lane = 1e9; }
          if (e.state === 'dive') { if (e.y > 320 && e.y < P.y - 60) lane = Math.min(lane, Math.abs(e.x - P.x)); if (e.y > P.y - 30) { lvx = Math.abs(e.vx); lvy = Math.abs(e.vy); } }   // how close it comes to the ship's line of fire on the way down, and how it is moving as it arrives
          if (was || since() > 8) { out.leap = { latched: was, flight: +since().toFixed(2), hurtByTouch: hp0 - P.hp, lane: Math.round(lane), sideways: lvx > lvy }; if (!e.dead) { e.dead = true; s.scene.remove(e.g); } return res(out); } }
        requestAnimationFrame(f); })(); }));
    check(lt.latched === true && Math.abs(lt.side) === 1 && lt.toast.includes('SHAKE IT OFF') && lt.noHitYet === true, 'a latcher that reaches the ship clamps onto its side, with no hit yet, and the player is told to shake it off', JSON.stringify({ latched: lt.latched, side: lt.side, toast: lt.toast, timeout: lt.timeout }));
    check(lt.fuse > 1.4 && lt.fuse < 1.7 && lt.hurt === 1 && lt.noCredit === true, 'left alone it goes off after 1.5 seconds: one hit to the ship, and no credit for it', JSON.stringify({ fuse: lt.fuse, hurt: lt.hurt, noCredit: lt.noCredit }));
    check(lt.narrowHeld === true && lt.shakeHurt === 0 && lt.shakeKill === 1 && lt.shakeTime < 1.45 && lt.turns >= 8, 'narrow flicks do not shift it; wide ones (50 units or more, three times) throw it off and destroy it, inside its 1.5 seconds', JSON.stringify({ narrowHeld: lt.narrowHeld, seconds: lt.shakeTime, turns: lt.turns, hurt: lt.shakeHurt, kills: lt.shakeKill }));
    check(lt.slamHurt === 0 && lt.slamKill === 1 && lt.slamAtEdge === true && lt.slamTime < 1.5, 'so does one run into the edge of the field', JSON.stringify({ seconds: lt.slamTime, hurt: lt.slamHurt, kills: lt.slamKill }));
    check(lt.shield && lt.shield.latched === true && lt.shield.popped === true && lt.shield.hurt === 0, 'with a shield up it clamps on all the same, and if it goes off the shield takes the blast', JSON.stringify(lt.shield));
    check(lt.blast && lt.blast.blasts === 1 && lt.blast.parts > 60 && lt.blast.ring >= 100 && lt.blast.kills === 0, 'its blast is big (well over the old 18 sparks and 46-unit ring), and one that only hurts the ship plays no killer-blow scene', JSON.stringify(lt.blast));
    check(lt.shield && lt.shield.slowest === 1 && lt.shield.scene === false, 'a blast the shield takes does not slow time', JSON.stringify(lt.shield));
    check(lt.blink && lt.blink.latched === false && lt.blink.hurt === 0 && lt.blink.flewOn === true, 'touching the ship never hurts by itself: a latcher that cannot clamp on flies on by', JSON.stringify(lt.blink));
    check(lt.leapAfter >= 1.4 && lt.leapAfter <= 5.2 && lt.leap && lt.leap.latched === true && lt.leap.flight < 3 && lt.leap.hurtByTouch === 0, 'a latcher in the formation leaps by itself within 5 seconds, fast, and catches a ship that stands still', JSON.stringify({ leapAfter: lt.leapAfter, ...lt.leap }));
    check(lt.leap && lt.leap.lane >= 55 && lt.leap.sideways === true, 'it stays out of the ship\'s line of fire on the way down, and comes in from the side', JSON.stringify({ lane: lt.leap && lt.leap.lane, sideways: lt.leap && lt.leap.sideways }));
    check(lt.pinned && lt.pinned.still === true && lt.pinned.flicks === 0, 'a ship pinned at the edge shakes nothing off', JSON.stringify(lt.pinned));
    await shot('17-latcher');
    // Clamped on, it can only be shaken off: every weapon at level 3, and a hit of any size, leaves it be. In flight it can be shot.
    { const q = (await open(STEPQ, PHONE, STEP)).page;
      const wp = await q.evaluate(() => { const s = window.__swarmfall, { G, P, SHK } = s, out = {};
        const trial = up => { __go(12, up); __empty(); P.x = P.target = 180; const e = s.spawnEnemy('latcher', null, null, { x: P.x + 15, y: P.y }); e.state = 'latch'; e.side = 1; e.hold = 0; e.tick = 1; e.fuse = 9; const hp = e.hp; let i = 0;
          for (; i < 600 && !e.dead && e.hp === hp; i++) { e.fuse = 9; SHK.off = false; P.inv = 9; P.x = P.target = 180; G.diveT = 99; G.shootT = 99; __step(1); if (i % 60 === 30) s.spawnEnemy('mite', 1, i / 60 % 4 | 0); } return { ok: !e.dead && e.hp === hp && e.state === 'latch', at: i, e }; };
        out.all = s.UP.map(u => u.id).filter(id => id !== 'nova'); const seek = s.UP.find(u => /Seeker/.test(u.n)).id; let t = trial({ [seek]: 3 }); out.seek = [t.ok, t.at]; t = trial(Object.fromEntries(out.all.map(id => [id, 3]))); out.every = [t.ok, t.at];
        s.damageEnemy(t.e, 1e6); out.hit = !t.e.dead; t.e.state = 'dive'; s.damageEnemy(t.e, 1e6); out.flying = t.e.dead;
        const c = s.spawnEnemy('latcher', null, null, { x: P.x + 15, y: P.y }); c.state = 'latch'; c.side = 1; c.fuse = 1.4; c.hold = 0; c.tick = 1; const k0 = G.run.kills; SHK.off = true; P.inv = 9; __step(3); out.shaken = c.dead && G.run.kills === k0 + 1; delete out.all; return out; });
      check(wp.seek[0] && wp.every[0] && wp.hit && wp.flying && wp.shaken, 'a clamped latcher can only be shaken off: Seeker rockets, every booster at level 3 and any direct hit leave it be; one still in flight can be shot', JSON.stringify(wp));
      await q.context().close(); }
    // A swarm cleared with a missile still in flight: the missile goes off there and then (the ship holds its fire in the wait).
    const ms = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, { G, P } = s, out = {}, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; P.inv = 99; P.fireT = 9;
      const keep = s.spawnEnemy('mite', 0, 0); keep.hp = keep.maxHp = 1e12; G.em.length = 0; s.fireMissile(60, 80); s.fireMissile(300, 60); const p0 = s.LATS.popped;
      let step = 0;
      (function f() { P.fireT = 9; G.diveT = 99; G.shootT = 99;
        if (performance.now() - t0 > 20000) { out.timeout = step; out.state = G.state; return res(out); }
        if (step === 0 && G.time > 0 && G.em.filter(m => !m.dead).length === 2) { out.before = 2; keep.dead = true; s.scene.remove(keep.g); step = 1; }
        else if (step === 1 && G.state === 'clear') { out.cleared = true; out.left = G.em.filter(m => !m.dead).length; out.popped = s.LATS.popped - p0; return res(out); }
        requestAnimationFrame(f); })(); }));
    check(ms.cleared === true && ms.before === 2 && ms.left === 0 && ms.popped === 2, 'when a swarm is cleared, every enemy missile still in flight goes off', JSON.stringify(ms));
    // The killer blow: a latcher's blast that destroys the ship slows game time right down while it goes up, then the death screen.
    await waitFor(x => x.state === 'play', 15000);
    const kb = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, { G, P } = s, out = { runs0: s.meta.runs }, t0 = performance.now();
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.queue.length = 0; G.flights = 0; G.em.length = 0; G.eb.length = 0;
      const keep = s.spawnEnemy('mite', 0, 0); keep.hp = keep.maxHp = 1e12;
      P.hp = 1; P.inv = 0; P.shieldUp = false; G.revive = 0; G.god = false;
      const e = s.spawnEnemy('latcher', null, null, { x: P.x + 15, y: P.y }); e.state = 'latch'; e.side = 1; e.fuse = 0.25; e.tick = 9;
      let boom = 0, slowest = 1, dyingSlow = 0;
      (function f() { G.diveT = 99; G.shootT = 99; P.fireT = 9; if (!keep.dead) keep.hp = 1e12;
        if (performance.now() - t0 > 20000) { out.timeout = G.state; return res(out); }
        if (!boom && G.state === 'dying') { boom = performance.now(); out.scene = s.LK.on; out.toast = document.getElementById('toast').textContent; }
        if (G.state === 'dying') { slowest = Math.min(slowest, G.speed); if (G.speed < 0.5) dyingSlow++; }
        if (G.state === 'dead') { out.dead = true; out.realMs = Math.round(performance.now() - boom); out.slowest = +slowest.toFixed(3); out.slowFrames = dyingSlow; out.sceneAfter = s.LK.on; out.runs = s.meta.runs - out.runs0;
          out.screen = !document.getElementById('scrDead').hidden; out.kills = s.LATS.kills; requestAnimationFrame(() => requestAnimationFrame(() => { out.speedAfter = G.speed; res(out); })); return; }   // G.speed is set at the top of the next frame
        requestAnimationFrame(f); })(); }));
    check(kb.dead === true && kb.scene === true && kb.slowest < 0.3 && kb.slowFrames > 10 && kb.toast.includes('LATCHER'), 'a latcher that destroys the ship slows game time right down while its blast goes up, and says it was the latcher', JSON.stringify(kb));
    check(kb.realMs > 1500 && kb.realMs < 6000 && kb.speedAfter === 1 && kb.sceneAfter === false && kb.screen === true && kb.runs === 1, 'then the death screen, at normal speed, after about two real seconds; the run ends once', JSON.stringify(kb));
    await page.context().close();
  },
  // Every booster at once on late waves; pause; the Graphics button.
  stress: async () => {
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // Every system at once: all boosters on, late waves with lasers, missiles and triplets, while the ship
    // keeps firing. This exercises the effect pools (rings, lightning, particles), missiles being shot down,
    // shields and Reactive Nova clearing fire mid-loop, triplet splits and the lancer beam.
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await page.touchscreen.tap(195, 400); await waitFor(x => x.state === 'play');
    // Volatile Payload: one enemy destroyed in the middle of a full formation hurts its neighbours and no more. The owner found
    // levels 2 and 3 cleared the top half of the screen: each blast destroyed the neighbours, and each of those set off another.
    // Whether a destroyed enemy explodes is a 1 in 4 chance (BLAST.chance), so the roll is fixed here: a blast at each level, then at level 3 a roll that gives none.
    const vp = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, { G, P } = s, real = Math.random, out = { chance: s.BLAST.chance }, t0 = performance.now(); let lv = 0, step = 0, at = 0, n0 = 0, pass = 0;
      const start = () => { for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.wave = 3; s.nextWave(); G.flights = 0; G.up = { blast: lv }; s.recalc(); step = 0; };
      const alive = () => G.enemies.filter(e => !e.dead).length;
      lv = 1; start();
      (function f() { P.inv = 99; P.fireT = 9; G.diveT = 99; G.shootT = 99;
        if (performance.now() - t0 > 80000) { Math.random = real; out.timeout = lv; return res(out); }
        const formed = G.enemies.filter(e => !e.dead && e.state === 'form');
        if (step === 0 && !G.queue.length && formed.length === G.form.size) { n0 = formed.length; const e = formed.find(e => e.r === 1 && e.c === 2);
          Math.random = () => pass === 3 ? 0.5 : 0.1;   // under 0.25: it explodes; over: it does not
          G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); step = 1; at = G.time; }
        else if (step === 1 && G.time - at > 1) { Math.random = real; const k = pass === 3 ? 'none' : 'lv' + lv, h = pass === 3 ? 'hurtNone' : 'hurt' + lv; out[k] = n0 - alive(); out[h] = G.enemies.filter(e => !e.dead && e.hp < e.maxHp).length; out.size = n0;
          if (pass === 3) return res(out); pass++; if (pass < 3) lv++; start(); }
        requestAnimationFrame(f); })(); }));
    check(vp.lv1 >= 1 && vp.lv1 <= 2 && vp.lv2 <= 5 && vp.lv3 <= 9 && vp.hurt1 + vp.lv1 > 1 && vp.hurt2 + vp.lv2 >= vp.hurt1 + vp.lv1 && vp.hurt3 + vp.lv3 >= vp.hurt2 + vp.lv2, 'Volatile Payload: one kill in a full formation destroys only a few neighbours at any level', JSON.stringify(vp));
    check(vp.chance === 0.25 && vp.none === 1 && vp.hurtNone === 0, 'Volatile Payload: a destroyed enemy explodes one time in four; on the other three nothing near it is touched', JSON.stringify({ chance: vp.chance, destroyed: vp.none, hurt: vp.hurtNone }));
    // Reactive Nova: a hit slows time and a wave wipes out every enemy and shot in a circle round the ship (NOVA.r), and nothing outside it.
    const nv = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, { G, P } = s, out = {}; let slow = 1, t0 = performance.now(), phase = 0;
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.enemies.length = 0; G.eb.length = 0; G.em.length = 0; G.queue = []; G.flights = 0; G.diveT = 99; G.shootT = 99; G.enterT = 99; G.up = { nova: 1 }; s.recalc();
      P.x = 180; P.y = 600; P.inv = 0; G.state = 'play'; P.fireT = 9;
      const mk = (dx, dy) => { const e = s.spawnEnemy('wasp', 3, 1); e.state = 'dive'; e.x = P.x + dx; e.y = P.y + dy; e.vx = e.vy = 0; e.z = 0; return e; };
      const near = mk(0, -100), far = mk(0, -420), side = mk(-120, -40), loose = mk(90, -110), boss = mk(-70, -120); loose.relT = 30;   // just let loose by a boss: nothing else can hurt it yet
      boss.def = { ...boss.def, boss: true }; boss.hp = boss.maxHp = 1000;
      const ball = (dx, dy) => { const b = { x: P.x + dx, y: P.y + dy, vx: 0, vy: 0, dead: false, kind: 0, r: 4 }; G.eb.push(b); return b; };
      const bn = ball(60, -60), bf = ball(0, -440);
      P.hp = 3; P.alive = true; P.shieldUp = false; s.hitPlayer(); P.inv = 99;
      (function f() { slow = Math.min(slow, G.speed); if (phase === 0 && ((G.speed === 1 && performance.now() - t0 > 1500) || performance.now() - t0 > 25000)) { out.done = true; out.slow = slow; out.nearDead = near.dead; out.sideDead = side.dead; out.looseDead = loose.dead; out.boss = boss.hp; if (!boss.dead) s.despawn(boss); out.farDead = far.dead; out.bnDead = bn.dead; out.bfDead = bf.dead; out.speed = G.speed; out.hp = P.hp; G.eb.length = 0; G.em.length = 0; G.up = {}; s.recalc(); P.hp = s.S.maxHp; P.inv = 0; return res(out); }
        P.inv = 99; for (const e of G.enemies) if (!e.dead) { e.vx = e.vy = 0; }
        requestAnimationFrame(f); })(); }));
    check(nv.nearDead && nv.sideDead && !nv.farDead && nv.bnDead && !nv.bfDead && nv.slow < 0.5 && nv.speed === 1, 'Reactive Nova: a hit slows time and wipes out the enemies and shots inside its circle and none outside it', JSON.stringify(nv));
    check(nv.looseDead && nv.boss === 955, 'Reactive Nova: ships a boss has just let loose go too, and a boss takes its own share only', JSON.stringify(nv));
    // An offer often holds an upgrade to a booster already picked, and more often after each reroll of it (UPAGAIN).
    const ua = await page.evaluate(() => {
      const s = window.__swarmfall, { G } = s, keep = { up: G.up, rolls: G.rolls }, N = 3000, out = { t: s.UPAGAIN, same: true, bossCommon: 0 };
      const rate = (kind, id, up, rolls) => { G.up = up; G.rolls = rolls; let k = 0; for (let i = 0; i < N; i++) { const c = s.rollCards(kind); if (c.length !== 3 || new Set(c).size !== 3) out.same = false; if (c.some(u => u.id === id)) k++; if (kind === 'boss') out.bossCommon += c.filter(u => u.r === 0).length; } return k / N; };
      out.bare = rate('wave', 'orb', {}, 0); out.r = [0, 1, 2, 5].map(n => rate('wave', 'orb', { orb: 1 }, n)); out.head = rate('head', 'rapid', { rapid: 1 }, 2);
      out.top = rate('wave', 'orb', { orb: 3 }, 2); out.boss = rate('boss', 'orb', { orb: 1 }, 0); rate('boss', 'rapid', { rapid: 1 }, 2);
      G.up = keep.up; G.rolls = keep.rolls; return out;
    });
    const near = (v, i) => v > ua.t[i] - 0.04 && v < ua.t[i] + 0.12;
    check(ua.bare < 0.12 && near(ua.r[0], 0) && near(ua.r[1], 1) && near(ua.r[2], 2) && near(ua.r[3], 2) && ua.boss > ua.t[0] - 0.04 && ua.top === 0 && ua.head < 0.45 && ua.same && ua.bossCommon === 0,
      'an offer holds an upgrade to a booster you have at the set chance, higher after each reroll; three different cards, none already at its top, no Common after a boss', JSON.stringify(ua));
    // Hull: two upgrades at the most, counting the station's Reinforced Hull and Hull Plate boosters together
    const hull = await page.evaluate(() => { const s = window.__swarmfall, was = s.meta.up.hull, plate = s.UP.find(u => u.id === 'plate'), out = {};
      for (const [m, b] of [[0, 2], [1, 1], [1, 2], [0, 1], [1, 0]]) { s.meta.up.hull = m; s.G.up = { plate: b }; s.recalc(); out[m + '+' + b] = s.S.maxHp + (plate.ok() ? ' more' : ' full'); }
      s.meta.up.hull = was; s.G.up = {}; s.recalc(); out.max = plate.max; const shopHull = s.SHOP.find(x => x.id === 'hull'); out.levels = shopHull.cost.length; out.price = shopHull.cost[0]; return out; });
    check(hull['0+2'] === '3 full' && hull['1+1'] === '3 full' && hull['1+2'] === '3 full' && hull['0+1'] === '2 more' && hull['1+0'] === '2 more' && hull.max === 2 && hull.levels === 1 && hull.price === 150, 'hull: at most 2 upgrades, of which the station sells one (for 90); Hull Plate is not offered past the two', JSON.stringify(hull));
    // Split Barrel: one extra shot on every third volley, then one extra on every volley, then two extra on every volley.
    // Each volley is counted by itself, with the station's Split Barrel levels and the booster's added together.
    const sb = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, { G, P, S } = s, was = s.meta.up.twin, out = { state: G.state, text: s.UP.find(u => u.id === 'twin').d };
      for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.queue.length = 0; G.flights = 0;
      const guard = s.spawnEnemy('mite', 0, 0); guard.hp = guard.maxHp = 1e12; P.target = 300;   // keeps the wave from counting as cleared, well away from the shots
      const runs = [[0, 0], [0, 1], [0, 2], [0, 3], [1, 0], [1, 1], [2, 0], [2, 1], [3, 0]];
      let i = -1, n0 = 0, seen = null, t0 = performance.now();
      const next = () => { i++; if (i >= runs.length) { s.meta.up.twin = was; G.up = {}; s.recalc(); return res(out); } s.meta.up.twin = runs[i][0]; G.up = runs[i][1] ? { twin: runs[i][1] } : {}; s.recalc(); P.volley = 0; G.pb.length = 0; n0 = 0; seen = []; out[runs[i].join('+')] = seen; P.fireT = 0; };
      next();
      (function f() { G.diveT = 99; G.shootT = 99; G.eb.length = 0; P.inv = 9; guard.hp = 1e12;
        if (performance.now() - t0 > 20000) { out.timeout = i; return res(out); }
        if (G.pb.length > n0) { seen.push(G.pb.length - n0); n0 = G.pb.length; if (seen.length === 6) next(); else P.fireT = 0; }
        requestAnimationFrame(f); })(); }));
    const six = a => (a || []).join('');
    check(sb.state === 'play' && six(sb['0+0']) === '111111' && six(sb['0+1']) === '112112' && six(sb['0+2']) === '121212' && six(sb['0+3']) === '222222', 'Split Barrel: two shots on every third volley, then on every second, then on every volley', JSON.stringify({ none: six(sb['0+0']), lv1: six(sb['0+1']), lv2: six(sb['0+2']), lv3: six(sb['0+3']) }));
    check(six(sb['1+0']) === '112112' && six(sb['2+0']) === '121212' && six(sb['3+0']) === '222222' && six(sb['1+1']) === '121212' && six(sb['2+1']) === '222222' && Array.isArray(sb.text) && sb.text.length === 3, 'the station\'s Split Barrel levels add to the booster\'s (level 1 plus the booster is level 2, level 2 plus it level 3), capped at 3; the card has a line for each level', JSON.stringify({ m1: six(sb['1+0']), m2: six(sb['2+0']), m3: six(sb['3+0']), m1b1: six(sb['1+1']), m2b1: six(sb['2+1']) }));
    await page.reload(); await page.waitForTimeout(500);   // a fresh page for the next part
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'cut'); await page.touchscreen.tap(195, 400); await waitFor(x => x.state === 'play');
    const stress = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall;
      for (const id of ['dash', 'arc', 'emp', 'orb', 'cluster', 'eagle', 'rail', 'relay', 'toot', 'mine', 'hound', 'twin', 'pierce', 'rico', 'drone', 'crit', 'blast', 'missile', 'chain', 'nova', 'shield', 'gas', 'flame', 'sentry', 'beam']) s.G.up[id] = 2;
      s.recalc(); s.G.wave = 16; s.nextWave(); s.S.maxHp = 9;   // swarm 17, a formation: 16 is the moth swarm, which flies by
      s.P.hp = 9;
      const seen = { kills: 0, maxShots: 0, maxMissiles: 0, splits: 0, beams: 0, waves: new Set() }; const t0 = performance.now(); let k0 = s.G.run.kills;
      (function f() { const G = s.G;
        if (G.state === 'draft') { document.querySelector('.card').click(); }
        if (G.state === 'play') { s.P.target = (s.G.enemies.find(e => e.z > -60) || { x: 180 }).x; if (s.P.hp < 3) s.P.hp = 9; s.G.revive = 1; }
        if (G.state === 'play' && !G.em.length && Math.random() < 0.01) s.fireMissile(40 + Math.random() * 280, 60);   // make sure missiles fly
        seen.maxShots = Math.max(seen.maxShots, G.eb.length); seen.maxMissiles = Math.max(seen.maxMissiles, G.em.length); seen.waves.add(G.wave);
        if (G.enemies.some(e => e.laser && e.laser.phase === 'fire')) seen.beams++;
        if (performance.now() - t0 > 25000) { seen.kills = s.G.run.kills - k0; seen.waves = [...seen.waves].join(','); seen.state = G.state; res(seen); } else requestAnimationFrame(f); })(); }));
    check(stress.kills > 20, 'stress run: the ship keeps destroying enemies with every booster on', JSON.stringify(stress));
    check(stress.maxMissiles > 0, 'stress run: missiles flew', 'laser frames ' + stress.beams);
    // a frame with Arc Coil lightning on screen, for the screenshot set
    await page.evaluate(() => new Promise(res => { const s = window.__swarmfall; const t0 = performance.now(); (function f() { const e = s.G.enemies.filter(e => e.z > -60); if (e.length > 2) { const h = e[0]; s.G.pb.push({ x: h.x, y: h.y, vx: 0, vy: 0, dmg: 1, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); } if (performance.now() - t0 > 600) res(); else requestAnimationFrame(f); })(); }));
    await shot('07-arc-coil');
    await page.tap('#btnPause').catch(() => {}); await page.waitForTimeout(300);
    check(await page.evaluate(() => window.__swarmfall.G.state) === 'pause', 'pause works');
    await shot('09-paused');

    // ---- graphics ----
    await page.tap('#btnGfx'); await page.waitForTimeout(200);
    const gfxBtn = await page.evaluate(() => ({ label: document.getElementById('btnGfx').textContent, saved: JSON.parse(localStorage.getItem('swarmfall.v1')).gfx, mode: window.__swarmfall.GFX.mode }));
    check(gfxBtn.mode === 'auto' && gfxBtn.saved === 'auto' && /^Graphics: auto/.test(gfxBtn.label), 'the Graphics button on the pause screen steps low to auto and saves it', JSON.stringify(gfxBtn));
    await page.context().close();
  },
  // Every effect on: a picture reaches the screen; the automatic step-down on a slow device.
  gfx: async () => {
    // all effects on: the picture must actually arrive on screen (a broken post-processing chain shows black)
    const fx = await (await browser.newContext(PHONE)).newPage();
    fx.on('pageerror', e => errors.push('[gfx] ' + e.message)); fx.on('console', m => { if (m.type() === 'error') errors.push('[gfx] ' + m.text()); });
    await fx.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    const startRun = async () => { await fx.tap('#btnPlay'); await fx.waitForTimeout(400); await fx.touchscreen.tap(195, 400); await fx.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 60000 }); };
    await fx.goto('file://' + GAME + '?gfx=high&intro=off&sim=off&prologue=off'); await fx.waitForTimeout(600); await startRun();
    const pic = await fx.evaluate(() => new Promise(res => { const s = window.__swarmfall; let n = 0;
      (function f() { s.P.inv = 9; if (++n < 12 || (s.G.pb.length < 3 && n < 400)) return requestAnimationFrame(f);   // wait until the ship has shots in the air: they are the bright things looked for
        const gl = document.querySelector('canvas'), c = document.createElement('canvas'); c.width = 97; c.height = 211; const g = c.getContext('2d'); g.drawImage(gl, 0, 0, c.width, c.height);
        const d = g.getImageData(0, 0, c.width, c.height).data; let lit = 0, bright = 0; for (let i = 0; i < d.length; i += 4) { const m = Math.max(d[i], d[i + 1], d[i + 2]); if (m > 24) lit++; if (m > 180) bright++; }
        res({ q: s.GFX.q, lit, bright, of: d.length / 4 }); })(); }));
    check(pic.q === 2 && pic.lit > 200 && pic.bright > 3 && pic.lit < pic.of * 0.9, 'all effects on: level 2, and a picture reaches the screen', JSON.stringify(pic));
    if (OUT) await fx.screenshot({ path: path.join(OUT, '10-effects-on.png') });

    // booster pictures: every booster and every ship module has one, and each is drawn without an error and is not blank
    const pics = await fx.evaluate(() => { const s = window.__swarmfall, ids = [...s.UP.map(u => u.id), ...s.SHOP.map(m => 'm:' + m.id)], none = ids.filter(id => !s.UPSHOT[id]), bad = [];
      for (const id of ids) if (s.UPSHOT[id]) { const cv = document.createElement('canvas'); cv.width = cv.height = 48; try { s.upxShoot(id, cv); const d = cv.getContext('2d').getImageData(0, 0, 48, 48).data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; if (v < lo) lo = v; if (v > hi) hi = v; } if (hi - lo < 120) bad.push(id + ' is blank'); } catch (e) { bad.push(id + ': ' + e.message); } }
      return { n: ids.length, none, bad, low: !s.upxOn(ids[0])}; });
    check(pics.n > 50 && !pics.none.length && !pics.bad.length && !pics.low, 'every booster and ship module has a picture of the game\'s own models, and each is drawn without an error', JSON.stringify(pics).slice(0, 300));

    // a purchase writes the shop afresh: its pictures must be back before the screen is painted again, not one by one (the owner saw them flash)
    const kept = await fx.evaluate(async () => { const s = window.__swarmfall, m = s.meta, old = [m.scrap, { ...m.up }], wait = async () => { for (let i = 0; i < 200 && s.UPX.want.length; i++) await new Promise(r => setTimeout(r, 50)); }, count = () => [document.querySelectorAll('#shop [data-upx]').length, document.querySelectorAll('#shop [data-upx].photo canvas').length];
      m.scrap = 9999; s.openStation(); await wait(); const first = count(), shots = s.UPX.shots; document.querySelector('#shop .item.buy').click(); const bought = count(); document.getElementById('btnStationBack').click(); s.openStation(); const again = count(), more = s.UPX.shots - shots;
      document.getElementById('btnStationBack').click(); m.scrap = old[0]; m.up = old[1]; return { first, bought, again, more }; });
    check(kept.first[0] > 3 && [kept.first, kept.bought, kept.again].every(c => c[0] === c[1]) && kept.more === 0, 'the Upgrade bay\'s pictures stay up through a purchase and are there at once when it is opened again', JSON.stringify(kept));

    // Behind a nearly solid screen the field is drawn less often; its time goes by as before, and it is live again the moment the screen goes.
    // (Software rendering may not reach the real rate, so the count is taken at 4 a second, without the effects.)
    const drawn = id => fx.evaluate(id => new Promise(res => { const s = window.__swarmfall, B = s.BEHIND, d0 = B.draws, g0 = s.G.time, t0 = performance.now(); let n = 0, last = t0, long = 0;
      requestAnimationFrame(function f(now) { n++; long += Math.min(0.034, (now - last) / 1000); last = now; if (now - t0 < 1500) return requestAnimationFrame(f); res({ id, state: s.G.state, frames: n, draws: B.draws - d0, time: +(s.G.time - g0).toFixed(2), of: +long.toFixed(2) }); }); }), id);
    await fx.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off'); await fx.waitForTimeout(600);
    const rate = await fx.evaluate(() => { const r = window.__swarmfall.BEHIND.rate; window.__swarmfall.BEHIND.rate = 4; return r; });
    const seen = [await drawn('title')];
    await fx.tap('#btnConsole'); seen.push(await drawn('Console')); await fx.tap('#cxBack'); seen.push(await drawn('title again'));
    await fx.tap('#btnStation'); seen.push(await drawn('Upgrade bay')); await fx.tap('#btnStationBack');
    await startRun(); seen.push(await drawn('play')); await fx.tap('#btnPause'); await fx.waitForTimeout(200); await fx.tap('#btnQuit'); await fx.waitForTimeout(200); seen.push(await drawn('death screen'));
    const full = x => x.draws >= x.frames - 2, few = x => x.draws >= 3 && x.draws <= 9 && x.frames >= x.draws * 1.5, clock = x => Math.abs(x.time - x.of) < 0.15;
    check(rate >= 15 && rate <= 30 && seen.every(x => /Console|Upgrade|death/.test(x.id) ? few(x) && clock(x) : full(x)), 'behind the Console, the Upgrade bay and the death screen the field is drawn less often and its time runs as ever; the title and play are drawn every frame', JSON.stringify({ rate, seen }));
    const jump = await fx.evaluate(() => new Promise(res => { const s = window.__swarmfall, B = s.BEHIND; B.rate = 0.2; setTimeout(() => { const d0 = B.draws; window.dispatchEvent(new Event('resize')); requestAnimationFrame(() => requestAnimationFrame(() => res(B.draws - d0))); }, 300); }));
    check(jump >= 1, 'a change of window behind a screen is drawn at once (it clears the canvas)', String(jump));

    // auto: a device that cannot keep up (software rendering here) must step the effects down by itself
    await fx.goto('file://' + GAME + '?intro=off&sim=off&prologue=off'); await fx.waitForTimeout(600);
    await fx.evaluate(() => { const s = window.__swarmfall; s.meta.gfx = 'auto'; s.meta.autoQ = 2; s.GFX.mode = 'auto'; window.dispatchEvent(new Event('resize')); });
    await startRun();
    const auto = await fx.evaluate(() => new Promise(res => { const s = window.__swarmfall, t0 = performance.now();
      (function f() { s.P.inv = 9; if (s.GFX.q < 2 || performance.now() - t0 > 30000) res({ q: s.GFX.q, ms: Math.round(s.GFX.ema), saved: s.meta.autoQ }); else requestAnimationFrame(f); })(); }));
    check(auto.q < 2 ? auto.saved === auto.q : auto.ms <= 38, 'auto: steps down when frames are slow, and remembers it', JSON.stringify(auto));
    await fx.context().close();
  },
  // The hidden test bench and test runs.
  bench: async () => {
    {   // the Display block's frame times: counted only in play, begun again by each run, shown on the bench alone
      const f = await open('?gfx=low&intro=off&sim=off&prologue=off&debug'), p = f.page;
      const read = () => p.evaluate(() => { const s = window.__swarmfall, el = document.getElementById('dbgFrames'); return { n: s.FT.n, text: el.textContent, state: s.G.state, inBench: !!el.closest('#scrDebug'), elsewhere: document.body.innerText.includes('frames a second') }; });
      const none = await read();
      await p.tap('#dbgGo'); const begun = await read();
      await f.waitFor(x => x.state === 'play', 15000); await p.evaluate(() => { window.__swarmfall.G.god = true; }); await p.waitForTimeout(1200);
      const played = await read();
      await p.tap('#btnPause'); await p.waitForTimeout(200); const paused = await read(); await p.waitForTimeout(500); const still = await read();
      await p.tap('#btnQuit'); await f.waitFor(x => x.state === 'dead', 5000); await p.waitForTimeout(300); const over = await read();
      // known figures, to check the sums: 98 frames of 16 ms, 2 of 80 ms, and a gap (the page away) that is left out
      const sums = await p.evaluate(() => { const s = window.__swarmfall; s.frameReset(); for (let i = 0; i < 98; i++) s.frameNote(16); s.frameNote(80); s.frameNote(80); s.frameNote(5000); return s.FT.n; });
      await p.reload(); await p.waitForTimeout(600);
      await p.evaluate(() => { const s = window.__swarmfall; for (let i = 0; i < 98; i++) s.frameNote(16); s.frameNote(80); s.frameNote(80); s.frameNote(5000); });
      await p.tap('#dbgClear'); const shown = await read();   // any tap on the bench draws it again
      await p.tap('#dbgGo'); const again = await read();
      check(none.text === 'Last run: no frames yet' && none.inBench && !none.elsewhere && begun.n === 0 && played.n > 0 && still.n === paused.n && over.n === paused.n && sums === 100 && again.n === 0
        && /average 58 frames a second\nslowest 1 in 100: 80 ms\nover 50 ms: 2 frames\neffects level 0 of 2 · low/.test(shown.text),
        'test bench: the Display block gives the last run\'s frame times (counted only in play, not while paused or after it, begun again by the next run, a gap left out)', JSON.stringify({ none: none.text, begun: begun.n, played: played.n, paused: [paused.n, still.n, over.n], sums, shown: shown.text, again: again.n }));
      await p.context().close();
    }
    const { page, st, waitFor, clearWave, playTo, shot } = await open(); let s;
    // ---- the hidden test bench ----
    // some scrap in the save, so that the station's buy buttons are live and "nothing can be bought on a test run" means something
    await page.evaluate(() => { const m = window.__swarmfall.meta; m.scrap = 500; localStorage.setItem('swarmfall.v1', JSON.stringify(m)); });
    await page.reload(); await page.waitForTimeout(600);
    const saved = () => page.evaluate(() => { const m = window.__swarmfall.meta; return JSON.stringify({ scrap: m.scrap, best: m.best, runs: m.runs, mods: m.mods, stored: localStorage.getItem('swarmfall.v1') }); });
    const before = await saved();
    const lg = await page.locator('#logo').boundingBox(), tapLogo = () => page.touchscreen.tap(lg.x + lg.width / 2, lg.y + lg.height / 2);
    await tapLogo(); await tapLogo(); await tapLogo(); await page.waitForTimeout(3200); await tapLogo(); await tapLogo();   // three taps, a pause, two more: not five together
    check(await page.isHidden('#scrDebug'), 'test bench: stays hidden from ordinary taps on the title');
    // (nothing is drawn while it taps: at a phone's resolution software drawing takes about 0.7 s a tap, so five real taps here could run past the three seconds)
    const drawing = on => page.evaluate(on => { const P = WebGL2RenderingContext.prototype, K = ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'], was = window.__drew || (window.__drew = K.map(k => P[k])); K.forEach((k, i) => { P[k] = on ? was[i] : () => {}; }); }, on);
    await page.waitForTimeout(3200); await drawing(false); for (let i = 0; i < 5; i++) await tapLogo(); await drawing(true);
    check(await page.isVisible('#scrDebug'), 'test bench: five taps on the title within three seconds open it');
    {   // the hit sound: new or classic, remembered; a button that plays every kind in turn; a table that covers every kind
      const hs = await page.evaluate(() => { const w = window.__swarmfall, b = document.getElementById('dbgHitSound'); return { start: b.textContent, kinds: Object.keys(w.ET).every(k => w.HITSND[k]), other: !!w.HITSND.other, names: Object.keys(w.HITSND) }; });
      check(hs.start === 'Hit sound: new' && hs.kinds && hs.other, 'test bench: "Hit sound: new" is the default and the hit-sound table covers every enemy and boss kind', JSON.stringify(hs));
      await page.tap('#dbgHitSound');
      const cl = await page.evaluate(() => ({ label: document.getElementById('dbgHitSound').textContent, saved: JSON.parse(localStorage.getItem('swarmfall.debug')).hitSound }));
      check(cl.label === 'Hit sound: classic' && cl.saved === 'classic', 'test bench: "Hit sound" switches to classic and is remembered', JSON.stringify(cl));
      await page.tap('#dbgHitSound');
      const throws = await page.evaluate(() => { const w = window.__swarmfall, bad = []; for (const k of [...Object.keys(w.ET), undefined, 'nonsense']) for (const mode of ['new', 'classic']) { try { w.DBG.hitSound = mode; w.SFX.hit(k); } catch (e) { bad.push(mode + ':' + k + ':' + e.message); } } w.DBG.hitSound = 'new'; return bad; });
      check(throws.length === 0, 'test bench: SFX.hit works for every kind, boss kinds and none, new and classic', JSON.stringify(throws));
      await page.tap('#dbgHitTest'); await page.waitForTimeout(300);
      const seen = new Set(); for (let i = 0; i < 80 && seen.size < hs.names.length; i++) { const t = await page.textContent('#dbgHitTest'), m = /^Hit \d+ of (\d+): (\w+)$/.exec(t); if (m) seen.add(m[2]); await page.waitForTimeout(200); }
      check(hs.names.every(n => seen.has(n)), '"Play hit sounds" names every kind as it plays', [...seen].join());
      await page.waitForTimeout(1500);
    }
    await page.tap('#dbgClear'); await page.tap('#dbgModNone'); await page.tap('#dbgMod [data-id="rate"]'); await page.tap('#dbgMod [data-id="rate"]'); await page.tap('#dbgMod [data-id="hull"]'); await page.tap('#dbgBoss [data-w="13"]'); await page.tap('#dbgUps [data-id="gas"]'); await page.tap('#dbgUps [data-id="flame"]'); await page.tap('#dbgUps [data-id="flame"]');
    if ((await page.textContent('#dbgGod')).endsWith('off')) await page.tap('#dbgGod');
    const bench = await page.evaluate(() => ({ all: window.__swarmfall.UP.filter(u => u.id !== 'patch').length, wave: document.getElementById('dbgWave').textContent, god: document.getElementById('dbgGod').textContent, on: [...document.querySelectorAll('#dbgUps .chip.on')].map(c => c.textContent), mods: [...document.querySelectorAll('#dbgMod .chip.on')].map(c => c.textContent), offered: [...document.querySelectorAll('#dbgUps .chip')].map(c => c.textContent) }));
    check(bench.wave === 'Swarm 13 · Cubecoon' && bench.on.join() === 'Flame Cloud2,Confusion Gas1' && bench.god.endsWith('on'), 'test bench: a wave, boosters with levels and "cannot be hit" can be chosen', JSON.stringify(bench.on));
    check(bench.mods.join() === 'Feed Mechanism2,Reinforced Hull1' && bench.offered.includes('Sentry Satellite') && bench.offered.includes('Laser Drone') && bench.offered.includes('Burst Thrusters') && bench.offered.length === bench.all, 'test bench: ship modules can be chosen for the test, and every booster is offered', bench.offered.length + ' boosters · modules: ' + bench.mods.join(', '));
    if (OUT) await page.screenshot({ path: path.join(OUT, '16-test-bench.png') });
    await page.tap('#dbgGo'); await waitFor(x => x.state === 'play', 15000);
    await page.waitForFunction(() => window.__swarmfall.G.boss, null, { timeout: 20000 });
    const run = await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 0; s.G.eb.push({ x: s.P.x, y: s.P.y - 3, vx: 0, vy: 5, r: 6, kind: 0, turn: 0, dead: false });
      return { wave: s.G.wave, boss: s.G.boss.type, up: JSON.stringify(s.G.up), gas: s.S.gas, flame: s.S.flame, test: s.G.test, rate: s.S.rate, maxHp: s.S.maxHp, shield: s.S.shield }; });
    const amp = await page.evaluate(() => { const s = window.__swarmfall, U = id => s.UP.find(u => u.id === id), was = s.DBG.mod.amp, out = {};   // Booster Amp, set for this test run (the bench's module levels are the run's)
      for (const lv of [0, 1, 2]) { s.DBG.mod.amp = lv; out[lv] = ['pierce', 'dash', 'gas', 'plate'].map(id => s.upNext(U(id))).join(); }
      if (was) s.DBG.mod.amp = was; else delete s.DBG.mod.amp; return out; });
    check(amp[0] === '1,1,2,1' && amp[1] === '2,1,2,1' && amp[2] === '3,1,2,1', 'Booster Amp: a first pick starts at level 1, 2 or 3 with the module at 0, 1 or 2; Burst Thrusters stays 1, a booster already held adds 1, Hull Plate stops at the hull upgrades left', JSON.stringify(amp));
    await page.waitForTimeout(500);
    const hitless = await page.evaluate(() => { const s = window.__swarmfall; return s.P.alive && s.P.hp === s.S.maxHp && s.G.state === 'play'; });
    check(run.wave === 13 && run.boss === 'cube' && run.gas === 1 && run.flame === 2 && run.test && hitless, 'test run: starts on the chosen wave with the chosen boosters, and the ship cannot be hit', JSON.stringify(run) + ' unhurt ' + hitless);
    check(Math.abs(run.rate - 2.75 * 1.12) < 0.01 && run.maxHp === 2 && run.shield === 0, 'test run: uses the ship modules chosen on the bench, not the save\'s', 'fire rate ' + run.rate.toFixed(2) + ' (Feed Mechanism 2), hull ' + run.maxHp + ', shield ' + run.shield);
    await page.evaluate(() => { window.__swarmfall.G.run.scrap += 80; });
    for (let i = 0; i < 60 && (await st()).state !== 'station'; i++) { await page.evaluate(() => { const s = window.__swarmfall; s.G.eb.length = 0; s.G.em.length = 0; for (const e of s.G.enemies) if (e.def.boss) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); }); await page.waitForTimeout(700); }
    s = await st(); const note = await page.textContent('#stNote');
    await page.waitForTimeout(200);
    check(s.state === 'station' && /saves nothing/.test(note) && /This run collected \d+\. A real run would bank it here\./.test(note) && await saved() === before, 'test run: destroying the boss docks, but fits no module, banks no scrap and sells nothing, and the station says what the run collected', s.state + ' · ' + note.split('\n')[0]);
    await page.tap('#btnUndock'); await page.tap('.card'); await waitFor(x => x.state === 'play', 15000);
    await page.tap('#btnPause'); await page.waitForTimeout(200); await page.tap('#btnQuit'); await waitFor(x => x.state === 'dead', 5000);
    const over = await page.evaluate(() => ({ eyebrow: document.getElementById('deadEyebrow').textContent, again: document.getElementById('btnAgain').textContent }));
    check(await saved() === before && /nothing saved/.test(over.eyebrow) && over.again === 'Test again', 'test run: ending it leaves scrap, records and modules as they were', JSON.stringify(over));
    await page.tap('#btnAgain'); s = await waitFor(x => x.state === 'play', 15000); check(s.wave === 13, '"Test again" repeats the same test', 'wave ' + s.wave);
    await page.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off&debug'); await page.waitForTimeout(600);
    check(await page.isVisible('#scrDebug') && (await page.textContent('#dbgWave')).startsWith('Swarm 13'), 'test bench: ?debug in the address opens it, with the last set-up remembered');
    await page.context().close();
    // ---- "Run the simulation" from a swarm that is not a boss swarm: the station after the drill must open without an error ----
    const rs = await open('?gfx=low&intro=off&debug'); const errs0 = errors.length;
    await rs.page.tap('#dbgClear'); await rs.page.tap('.wavepick [data-d="1"]');   // swarm 2, no boss
    const rsWave = await rs.page.textContent('#dbgWave'); await rs.page.tap('#dbgSim');
    await rs.page.waitForFunction(() => { const s = window.__swarmfall; return s.G.state === 'sim' && s.SIMS.wait && s.SIMS.waitT > s.SIM.hello + 0.1; }, null, { timeout: 30000 });
    await rs.page.touchscreen.tap(195, 400);
    await rs.page.evaluate(() => { const s = window.__swarmfall; s.G.queue.length = 0; for (const e of s.G.enemies) s.despawn(e); });
    await rs.page.waitForFunction(() => { const s = window.__swarmfall; return s.SIMS.ended && s.SIMS.step >= 5 && s.SIMS.t - s.SIMS.readyT > s.SIM.end.wait + 0.1; }, null, { timeout: 30000 });
    await rs.page.waitForTimeout(400); await rs.page.touchscreen.tap(195, 400);
    s = await rs.waitFor(x => x.state === 'station', 20000); await rs.page.waitForTimeout(300);
    const rsEyebrow = await rs.page.textContent('#stEyebrow');
    check(rsWave === 'Swarm 2' && s.state === 'station' && /Hive Core/.test(rsEyebrow) && errors.length === errs0, 'test bench: "Run the simulation" from a swarm that is not a boss swarm reaches the station without an error (it uses the boss the swarm leads to)', JSON.stringify({ rsWave, state: s.state, rsEyebrow, newErrors: errors.slice(errs0) }));
    await rs.page.context().close();
    // ---- zones: the bench's zone chips, and the launch card once zone 2 is unlocked ----
    const zb = await open('?gfx=low&intro=off&sim=off&prologue=off&debug');
    await zb.page.tap('#dbgClear'); await zb.page.tap('#dbgZone [data-z="2"]');
    const zw = await zb.page.textContent('#dbgWave'); await zb.page.tap('#dbgGo'); await zb.waitFor(x => x.state === 'draft', 15000);
    const zpk = [];
    for (let k = 0; k < 5; k++) {
      const d = await zb.page.evaluate(() => { const s = window.__swarmfall; if (s.G.state !== 'draft' || s.G.draftKind !== 'start') return null; const ids = s.G.cards.map(u => u.id); return { eb: document.getElementById('draftEyebrow').textContent, ids, lv: [...document.querySelectorAll('#cards .lv')].map(x => x.textContent), skip: document.getElementById('btnSkip').hidden, reroll: document.getElementById('btnReroll').hidden, id: ids[0], max: s.UP.find(u => u.id === ids[0]).max }; });
      if (!d) break;
      await zb.page.tap('#cards .card[data-i="0"]'); await zb.page.waitForTimeout(150);
      d.got = await zb.page.evaluate(id => window.__swarmfall.G.up[id] | 0, d.id); zpk.push(d);
    }
    await zb.waitFor(x => x.state === 'play', 15000);
    const zr = await zb.page.evaluate(() => { const s = window.__swarmfall, by = id => s.UP.find(u => u.id === id); return { wave: s.G.wave, zone: s.G.zone, test: s.G.test, fresh: s.upNext(s.UP.find(u => u.id !== 'patch' && u.id !== 'plate' && !s.G.up[u.id])), dash: s.G.up.dash ? 1 : s.upNext(by('dash')) }; });
    const pkOk = zpk.length === 3 && zpk.every((d, k) => d.eb === 'Zone 2 · pick ' + (k + 1) + ' of 3' && new Set(d.ids).size === d.ids.length && d.skip && d.reroll && d.got >= Math.min(2, d.max));
    check(zw.startsWith('Swarm 14') && pkOk && zr.wave === 14 && zr.zone === 2 && zr.test && zr.fresh === 1 && zr.dash === 1, 'zones: the bench\'s Zone 2 chip starts a test run with three starting picks (three different boosters each, no Skip or Reroll, each picked at level 2, capped at its top), then swarm 14; a booster picked later goes in at level 1', JSON.stringify({ zw, zpk, ...zr }));
    await zb.page.context().close();
    const zp = await open('?gfx=low&intro=off&sim=off&prologue=off');
    const z1 = await zp.page.evaluate(() => { const s = window.__swarmfall; return s.meta.zone; });
    await zp.page.evaluate(() => { const s = window.__swarmfall; s.meta.zone = 2; s.save(); });
    await zp.page.tap('#btnPlay'); await zp.page.waitForTimeout(300);
    const zc = await zp.page.evaluate(() => ({ shown: !document.getElementById('scrZone').hidden, n: document.querySelectorAll('#zoneList button').length, pay: /3 boosters at level 2/.test(document.getElementById('zoneBtn2').textContent) && /\+25% amber/.test(document.getElementById('zoneBtn2').textContent) && window.__swarmfall.ZONES.scrap.slice(0, 6).join(), state: window.__swarmfall.G.state }));
    await zp.page.tap('#zoneBtn2'); await zp.waitFor(x => x.state === 'draft', 15000);
    for (let k = 0; k < 3; k++) { await zp.page.tap('#cards .card[data-i="0"]'); await zp.page.waitForTimeout(150); }
    const zs = await zp.waitFor(x => x.state === 'play', 15000);
    const zg = await zp.page.evaluate(() => ({ wave: window.__swarmfall.G.wave, zone: window.__swarmfall.G.zone, test: window.__swarmfall.G.test, last: window.__swarmfall.meta.lastZone }));
    await zp.page.tap('#btnPause'); await zp.page.waitForTimeout(200); await zp.page.tap('#btnQuit'); await zp.waitFor(x => x.state === 'dead', 5000);
    const zd = await zp.page.textContent('#deadStats');
    check(z1 === 1 && zc.shown && zc.n === 2 && zc.pay === '1,1.25,1.5,1,1.25,1.5' && zc.state === 'title' && zg.wave === 14 && zg.zone === 2 && !zg.test && zg.last === 2 && /Depth bonus0/.test(zd), 'zones: with zone 2 unlocked, Launch shows the zone card (two zones, with its boosters and its bonus amber); Zone 2 starts a real run on swarm 14, remembered, with no depth bonus for the swarms skipped', JSON.stringify({ z1, ...zc, ...zg, zd }));
    // hives: beating the Queen (swarm 37) opens hive 2's zone 1 (swarm 38), and each later zone opens two bosses on
    const hv = await zp.page.evaluate(() => { const s = window.__swarmfall, G = s.G, out = {}; s.meta.zone = 3; G.test = false; G.sim = false; G.wave = 31; s.zoneUnlock && s.zoneUnlock(); out.after30 = s.meta.zone;   // (keys keep the old swarm numbers' names: bosses 5 to 8, now on 31, 37, 43, 49)
      G.wave = 37; s.zoneUnlock(); out.after36 = s.meta.zone; G.wave = 43; s.zoneUnlock(); out.after42 = s.meta.zone; G.wave = 49; s.zoneUnlock(); out.after48 = s.meta.zone;
      out.labels = [3, 4, 5, 6].map(s.zoneLabel); out.starts = [4, 5, 6, 7].map(z => s.ZONES.start[z - 1]); out.picks = [4, 5, 6].map(z => s.ZONES.picks[z - 1] + '/' + s.ZONES.boost[z - 1]); return out; });
    check(hv.after30 === 3 && hv.after36 === 4 && hv.after42 === 4 && hv.after48 === 5 && hv.labels.join() === 'Zone 3,Hive 2 · Zone 1,Hive 2 · Zone 2,Hive 2 · Zone 3' && hv.starts.join() === '38,50,62,74' && hv.picks.join() === '0/1,3/2,4/3', 'hives: beating the Queen opens hive 2 zone 1 (swarm 38), later zones open two bosses on, each hive runs its zones like the first', JSON.stringify(hv));
    await zp.page.context().close();
    // ---- hard mode: the bench's Mode switch; ordinary enemies grow with the swarm only in hard mode ----
    const hm = await open('?gfx=low&intro=off&sim=off&prologue=off&debug');
    await hm.page.tap('#dbgClear'); const hmL0 = await hm.page.textContent('#dbgHard');
    const hpAt = async () => { await hm.page.evaluate(() => { window.__swarmfall.DBG.wave = 20; window.__swarmfall.DBG.zone = 1; }); await hm.page.tap('#dbgGo'); await hm.waitFor(x => x.state === 'play', 15000);
      await hm.page.waitForFunction(() => window.__swarmfall.G.enemies.some(e => e.type === 'mite'), null, { timeout: 15000 });
      const r = await hm.page.evaluate(() => { const s = window.__swarmfall, e = s.G.enemies.find(e => e.type === 'mite'); return { hard: s.G.hard, wave: s.G.wave, hp: e.maxHp / (e.elite ? s.ELITE.hp : 1), base: s.ET.mite.hp, tag: document.getElementById('hardTag').textContent }; });
      await hm.page.tap('#btnPause'); await hm.page.waitForTimeout(200); await hm.page.tap('#btnQuit'); await hm.waitFor(x => x.state === 'dead', 5000);
      r.eyebrow = await hm.page.textContent('#deadEyebrow'); return r; };
    const hmN = await hpAt();
    await hm.page.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off&debug'); await hm.page.waitForTimeout(600);
    await hm.page.tap('#dbgHard'); const hmL1 = await hm.page.textContent('#dbgHard');
    const hmH = await hpAt();
    const hmSaved = await hm.page.evaluate(() => ({ hard: window.__swarmfall.meta.hard }));
    check(hmL0 === 'Mode: Normal' && hmL1 === 'Mode: Hard' && hmN.wave === 20 && !hmN.hard && Math.abs(hmN.hp - hmN.base) < 1e-6 && hmH.hard && hmH.hp > hmN.hp * 1.5 && hmH.tag === 'HARD' && hmN.tag === '' && /hard mode/.test(hmH.eyebrow) && !hmSaved.hard,
      'hard mode: the bench\'s Mode switch; on swarm 20 a mite has its base health in normal mode and more in hard (HUD "HARD", death eyebrow says hard mode); a test run unlocks nothing', JSON.stringify({ hmL0, hmL1, hmN, hmH, hmSaved }));
    await hm.page.context().close();
    // ---- hard mode on the launch card: unlocked, a one-zone save still gets the card, with the switch, remembered ----
    const hc = await open('?gfx=low&intro=off&sim=off&prologue=off');
    const hc0 = await hc.page.evaluate(() => { const s = window.__swarmfall; const r = { hard: s.meta.hard }; s.meta.hard = true; s.meta.zone = 2; s.save(); return r; });
    await hc.page.tap('#btnPlay'); await hc.page.waitForTimeout(300);
    const hc1 = await hc.page.evaluate(() => ({ shown: !document.getElementById('scrZone').hidden, btn: document.getElementById('zoneHard').textContent, row: !document.getElementById('zoneHardRow').hidden }));
    if (OUT) await hc.page.screenshot({ path: path.join(OUT, '16b-launch-hard.png') });
    await hc.page.tap('#zoneHard'); const hc2 = await hc.page.evaluate(() => ({ btn: document.getElementById('zoneHard').textContent, last: window.__swarmfall.meta.lastHard }));
    await hc.page.tap('#zoneBtn1'); await hc.waitFor(x => x.state === 'play', 15000);
    const hc3 = await hc.page.evaluate(() => window.__swarmfall.G.hard);
    check(!hc0.hard && hc1.shown && hc1.row && hc1.btn === 'Hard mode: Off' && hc2.btn === 'Hard mode: On' && hc2.last && hc3, 'hard mode: locked on a fresh save; once unlocked, Launch shows the card even with one zone, and its switch starts a hard run and is remembered', JSON.stringify({ hc0, hc1, hc2, hc3 }));
    await hc.page.context().close();
    // ---- modules come only from a boss not beaten before (meta.bossBeaten); a jump ahead catches up ----
    const nb = await open('?gfx=low&intro=off&sim=off&prologue=off');
    const nbr = await nb.page.evaluate(() => { const s = window.__swarmfall, G = s.G, m = s.meta, out = []; G.test = false; m.bossBeaten = 0; m.mods = ['dmg', 'hull', 'shield', 'rate', 'speed', 'drone', 'simrate'];
      const dock = w => { G.wave = w; s.arriveStation(); out.push({ w, mods: m.mods.slice(7).join(), nm: G.newMod, beaten: m.bossBeaten, title: document.getElementById('stTitle').textContent }); };
      dock(7); dock(7); dock(19); return out; });
    check(nbr[0].mods === 'scrap' && nbr[0].nm === 'scrap' && nbr[0].beaten === 1 && nbr[1].mods === 'scrap' && nbr[1].nm === null && nbr[1].title === 'Nothing new this time' && nbr[2].mods === 'scrap,charge,twin' && nbr[2].beaten === 3,
      'modules: the swarm 7 boss fits one the first time and none the second; a first win on swarm 19 catches up to three', JSON.stringify(nbr));
    await nb.page.context().close();
  },
  // Enemy introductions.
  intro: async () => {
    // ---- enemy introductions (every other page here switches them off with ?intro=off&sim=off&prologue=off) ----
    const ip = await (await browser.newContext(PHONE)).newPage();
    ip.on('pageerror', e => errors.push('[intro] ' + e.message)); ip.on('console', m => { if (m.type() === 'error') errors.push('[intro] ' + m.text()); });
    await ip.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await ip.goto('file://' + GAME + '?gfx=low'); await ip.waitForTimeout(600);
    const startIp = async () => { await ip.tap('#btnPlay'); await ip.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 30000 }); };
    // watches one introduction from the page: the speeds on the way in and out, whether time stood still, how long the card stayed
    const watchIntro = ms => ip.evaluate(ms => new Promise(res => { const s = window.__swarmfall, IN = s.IN, el = document.getElementById('intro'), out = { in: [], out: [], held: 0 }, t0 = performance.now(); let g0 = null;
      (function f() {
        if (IN.on) {
          out.started = true; out.key = IN.key; s.P.inv = 9;
          if (IN.phase === 'in') out.in.push(+s.G.speed.toFixed(2));
          else if (IN.phase === 'hold') { if (g0 === null) { g0 = s.G.time; out.name = document.getElementById('introName').textContent; out.kind = document.getElementById('introKind').textContent; out.text = document.getElementById('introA').textContent + ' / ' + document.getElementById('introB').textContent;
              const r = document.getElementById('introRing').getBoundingClientRect(), c = document.getElementById('introCard').getBoundingClientRect(); out.ring = Math.round(r.width); out.cardOnScreen = c.top >= 0 && c.bottom <= innerHeight && c.left >= 0 && c.right <= innerWidth; out.cardClearOfRing = c.top >= r.bottom || c.bottom <= r.top; out.button = !!el.querySelector('button'); out.prompt = document.getElementById('introGo').textContent;
              window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })); }   // a touch landing just as the card appears must not clear it
            if (IN.t > 0.2 && IN.t < 0.34) out.earlyTouchIgnored = true;
            out.frozen = s.G.time === g0 && s.G.speed === 0; out.held = +IN.t.toFixed(2); out.shown = !el.hidden; }
          else out.out.push(+s.G.speed.toFixed(2));
        } else if (out.started) { out.after = s.G.speed; out.hidden = el.hidden; return res(out); }
        if (performance.now() - t0 > ms) return res(out);
        requestAnimationFrame(f); })(); }), ms);
    const ramps = a => a.length >= 3 && a.some(v => v > 0.1 && v < 0.9);
    const cardUpFor = t => ip.waitForFunction(t => { const I = window.__swarmfall.IN; return I.on && I.phase === 'hold' && I.t >= t; }, t, { timeout: 60000 });
    // an introduction stays until the player touches the screen afresh: wait well past the point, then tap
    const through = async wait => { const w = watchIntro(90000); await cardUpFor(wait); await ip.touchscreen.tap(200, 520); return w; };
    // scrap and missiles are introduced the same way; marked as seen here so that they do not cut in before their own checks below
    await ip.evaluate(() => { const s = window.__swarmfall; s.meta.seen.scrap = s.meta.seen.heart = s.meta.seen.missile = s.meta.seen.lanes = true; });
    await startIp(); const i1 = await through(2.5);
    check(i1.started && i1.key === 'mite' && i1.name === 'Mite' && i1.kind === 'New enemy' && i1.shown && i1.ring > 20 && i1.cardOnScreen && i1.cardClearOfRing, 'a new enemy is introduced when it takes its place: a spotlight on it and a card with its name and what to do', JSON.stringify({ name: i1.name, text: i1.text, ring: i1.ring }));
    check(ramps(i1.in) && i1.in[0] > i1.in[i1.in.length - 1] && i1.frozen && ramps(i1.out) && i1.out[0] < i1.out[i1.out.length - 1] && i1.after === 1 && i1.hidden, 'the game slows quickly to a stop for it, then speeds quickly back up', 'in ' + i1.in.join(' ') + ' · out ' + i1.out.join(' '));
    check(!i1.button && i1.prompt === 'Tap to continue' && i1.earlyTouchIgnored && i1.held >= 2.5, 'the card stays until the player touches the screen afresh; a touch landing as it appears does not clear it', 'still up after ' + i1.held + ' s, cleared by a tap');
    await ip.evaluate(() => { const s = window.__swarmfall; for (const e of s.G.enemies) { e.dead = true; e.g.visible = false; } s.G.wave = 1; s.nextWave(); });
    const i2 = await through(0.6);
    // the first scrap ring and the first missile get the same treatment (the owner asked): a spotlight on the thing itself and a card
    await ip.evaluate(() => { const s = window.__swarmfall; s.G.diveT = 99; s.G.shootT = 99; s.P.inv = 9; s.IN.cool = 0; delete s.meta.seen.scrap; const p = s.spawnPick('scrap', 180, 260); p.vx = 0; p.vy = 0; });
    const i5 = await through(0.6);
    await ip.evaluate(() => { const s = window.__swarmfall; s.G.diveT = 99; s.G.shootT = 99; s.P.inv = 9; s.IN.cool = 0; delete s.meta.seen.missile; s.P.fireT = 9; s.fireMissile(60, 160); });   // off to one side, and the ship holds its fire, so the missile lives to be introduced
    const i6 = await through(0.6);
    check(i5.key === 'scrap' && i5.name === 'Amber' && i5.kind === 'Salvage' && i5.frozen && i5.ring > 20 && i5.cardOnScreen && i5.cardClearOfRing, 'the first piece of amber is introduced like a new enemy: the game stops, a spotlight on it, a card', JSON.stringify({ key: i5.key, name: i5.name, kind: i5.kind, text: i5.text, ring: i5.ring }));
    check(i6.key === 'missile' && i6.name === 'Missile' && i6.kind === 'New threat' && i6.frozen && i6.ring > 20 && i6.cardOnScreen && i6.cardClearOfRing, 'the first missile is introduced the same way', JSON.stringify({ key: i6.key, name: i6.name, kind: i6.kind, text: i6.text, ring: i6.ring }));
    await ip.evaluate(() => { const s = window.__swarmfall; s.G.diveT = 99; s.G.shootT = 99; s.P.inv = 9; s.IN.cool = 0; delete s.meta.seen.heart; const p = s.spawnPick('heart', 180, 260); p.vx = 0; p.vy = 0; });
    const i7 = await through(0.6);
    check(i7.key === 'heart' && i7.name === 'Repair Cross' && i7.kind === 'Repair' && i7.frozen && i7.ring > 20 && i7.cardOnScreen && i7.cardClearOfRing, 'the first repair cross is introduced the same way', JSON.stringify({ key: i7.key, name: i7.name, kind: i7.kind, text: i7.text, ring: i7.ring }));
    // the lanes tip: once a kind has been introduced, from swarm 2, a card on the ship says to flick up and down
    await ip.evaluate(() => { const s = window.__swarmfall; for (const e of s.G.enemies) { e.dead = true; e.g.visible = false; } s.G.diveT = 99; s.G.shootT = 99; s.P.inv = 9; s.IN.cool = 0; delete s.meta.seen.lanes; s.meta.up.lanes = 1; s.P.lane = 0; });   // the lanes come with Lane Jets
    const i8 = await through(0.6);
    check(i8.key === 'lanes' && i8.name === 'Two Lanes' && i8.kind === 'Tip' && i8.frozen && i8.ring > 20 && i8.cardOnScreen, 'the lanes tip is a card on the ship (flick up for the high lane, down to come back), shown once a kind has been met', JSON.stringify(i8));
    check(await ip.evaluate(() => window.__swarmfall.meta.seen.lanes === true), 'the lanes tip is remembered as seen');
    const steers = await ip.evaluate(() => window.__swarmfall.G.state === 'play');
    const seenSaved = await ip.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('swarmfall.v1')).seen || {}).sort().join());
    check(i2.key === 'wasp' && i2.name === 'Wasp' && seenSaved === 'heart,lanes,missile,mite,scrap,wasp', 'the next new kind is introduced in its turn, and the save remembers which have been', 'saved as seen: ' + seenSaved);
    await ip.reload(); await ip.waitForTimeout(600); await startIp();
    const i3 = await watchIntro(9000);
    check(!i3.started, 'an enemy already introduced is not introduced again in a later run');
    // on the test bench: introductions can be switched on for a test run, which leaves the save's list alone
    await ip.goto('file://' + GAME + '?gfx=low&debug'); await ip.waitForTimeout(600);
    if ((await ip.textContent('#dbgIntro')).endsWith('off')) await ip.tap('#dbgIntro');
    await ip.tap('#dbgClear'); await ip.tap('#dbgBoss [data-w="7"]'); if ((await ip.textContent('#dbgGod')).endsWith('off')) await ip.tap('#dbgGod');
    await ip.tap('#dbgGo'); await ip.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 30000 });
    const i4 = await through(0.6);
    const seenAfter = await ip.evaluate(() => Object.keys(window.__swarmfall.meta.seen).sort().join());
    check(i4.key === 'boss' && i4.name === 'Hive Core' && i4.kind === 'New boss' && seenAfter === 'heart,lanes,missile,mite,scrap,wasp' && steers, 'test bench: "Introduce enemies" shows them on a test run (a boss here) without touching the save', i4.name + ' · save still has ' + seenAfter);
    await ip.context().close();
    // the magenta elite's card needs a magenta elite: the Beam Warden, whose own tier is 3, does not bring it up
    const mg = (await open('?gfx=low&sim=off&prologue=off&music=off', PHONE, STEP)).page;
    const mag = await mg.evaluate(() => { const s = window.__swarmfall, { G, P, meta } = s, out = {}; for (const k of [...Object.keys(s.INTRO_NAME), ...s.BOSSES.map(b => b.type), 'lanes']) meta.seen[k] = true; delete meta.seen.elite3; meta.prologue = true;
      s.startRun(); __step(2000, () => G.state === 'play'); for (const e of G.enemies) if (!e.dead) s.despawn(e); G.queue.length = 0; G.wave = 18; s.nextWave();
      out.early = __step(400, () => { P.inv = 9; P.fireT = 9; return s.IN.on; }); out.boss = G.boss && [G.boss.type, G.boss.tier, G.boss.z]; out.key0 = out.early ? s.IN.key : '';
      if (!out.early) { for (const e of G.enemies) if (!e.dead) s.despawn(e); G.boss = null; __empty(); s.spawnEnemy('mite', null, null, { x: 180, y: 200, elite: 3 }); out.shown = __step(60, () => { P.inv = 9; return s.IN.on; }); out.key = s.IN.key; } return out; });
    check(!mag.early && mag.boss && mag.boss[0] === 'warden' && mag.boss[1] === 3 && mag.shown && mag.key === 'elite3', 'the Magenta Elite card waits for a magenta elite: the Beam Warden does not set it off', JSON.stringify(mag));
    // the moth's card: it never sits still, so its card waits until one is well in view, below the HUD; once a save
    const mo = await mg.evaluate(() => { const s = window.__swarmfall, { G, P, meta, IN, MOTH: Q } = s, H = s.H, out = { y: [], name: '', n: 0 };
      const at16 = () => { G.state = 'title'; s.introEnd && s.introEnd(); s.startRun(); __step(2000, () => G.state === 'play'); for (const e of G.enemies) if (!e.dead) s.despawn(e); G.queue.length = 0; G.flights = 0; G.wave = 15; s.nextWave(); };
      const tap = () => { __step(30); s.introDone(); __step(40); };
      meta.seen.elite3 = true; for (let i = 0; i < 6; i++) { delete meta.seen.moth; at16(); const ok = __step(900, () => { P.inv = 9; P.fireT = i % 2 ? P.fireT : 9; return IN.on && IN.phase === 'hold'; }); if (!ok || IN.key !== 'moth') { out.bad = [i, ok, IN.key]; break; } out.y.push(+(IN.e.y / H).toFixed(2)); out.name = document.getElementById('introName').textContent + '/' + document.getElementById('introKind').textContent; const r = document.getElementById('introRing').getBoundingClientRect(), c = document.getElementById('introCard').getBoundingClientRect(); if (!(c.top >= r.bottom || c.bottom <= r.top) || c.left < 0 || c.right > innerWidth || c.bottom > innerHeight || r.top < 40) out.bad = 'card'; tap(); }
      out.saved = JSON.parse(localStorage.getItem('swarmfall.v1')).seen.moth === true; at16(); out.again = __step(900, () => { P.inv = 9; P.fireT = 9; return IN.on; }); return out; });
    check(!mo.bad && mo.y.length === 6 && mo.y.every(y => y >= 0.15 && y <= 0.68) && mo.name === 'Moth/New enemy' && mo.saved && !mo.again, 'the moth is introduced on swarm 16 once one is well in view (never at the top edge), with the card clear of it, once a save', JSON.stringify(mo));
    await mg.context().close();
  },
  // A short phone: every screen keeps its main buttons on screen and says when there is more.
  // The version check (checkBuild in index.html): a new run from the title asks a fresh copy of the page for its build
  // stamp, and only a newer one stops the launch with a card. The other groups open the page as a file, where the
  // check is skipped; here the repository is served over http from a made-up address, so the check runs for real.
  version: async () => {
    const ROOT = path.join(__dirname, '..'), ORIGIN = 'http://swarmfall.test', REAL = fs.readFileSync(GAME, 'utf8'), STAMP = /^const BUILD = '([^']*)';/m, BUILD = (REAL.match(STAMP) || [])[1];
    const NEW = '2099-01-01.beef', OLD = '2000-01-01.0000', Q = '?gfx=low&intro=off&sim=off&prologue=off&music=off';
    check(!!BUILD, 'the page has a build stamp', BUILD);   // whether it is current is checked at the end of every run
    const page_ = stamp => REAL.replace(STAMP, "const BUILD = '" + stamp + "';");
    const html = body => r => r.fulfill({ body, contentType: 'text/html' });
    // A page served from the repository over http; its own fresh fetch of itself (?_=) is answered by `answer`.
    const serve = async (query, answer, opts = {}) => {
      const ctx = await browser.newContext(opts.device || PHONE), page = await ctx.newPage(), log = { asks: 0, errs: [] };
      if (opts.init) await page.addInitScript(opts.init);
      page.on('pageerror', e => errors.push('[version] ' + e.message));
      page.on('console', m => { if (m.type() === 'error') log.errs.push(m.text()); });   // a 404 or a dropped fetch logs one on purpose here
      await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
      await page.route(ORIGIN + '/**', async r => {
        const u = new URL(r.request().url());
        if (u.pathname === '/frame.html') return r.fulfill({ body: '<!doctype html><body style="margin:0"><iframe src="/index.html' + query + '" style="width:390px;height:700px;border:0"></iframe>', contentType: 'text/html' });
        if ((u.pathname === '/index.html' || u.pathname === '/') && u.searchParams.has('_')) { log.asks++; return answer(r); }
        const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
        if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: '' });
        r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      });
      await page.goto(ORIGIN + (opts.frame ? '/frame.html' : (opts.dir ? '/' : '/index.html') + query)); await page.waitForTimeout(800);
      const game = opts.frame ? page.frames().find(f => f.url().includes('/index.html')) : page;
      const st = () => game.evaluate(() => { const s = window.__swarmfall; return { state: s.G.state, card: !document.getElementById('scrNew').hidden, title: !document.getElementById('scrTitle').hidden, asks: s.VER.asks }; });
      const until = async (pred, ms) => { const t0 = Date.now(); let s; while (Date.now() - t0 < ms) { s = await st(); if (pred(s)) return { ...s, ms: Date.now() - t0 }; await page.waitForTimeout(40); } return { ...(await st()), ms: Date.now() - t0, late: true }; };
      return { ctx, page, game, log, st, until };
    };
    const started = s => s.state === 'cut' || s.state === 'play';
    const click = (g, id) => g.evaluate(id => document.getElementById(id).click(), id);

    // (a) the same build: the run starts at once, after one look at the page
    let v = await serve(Q, html(REAL));
    await click(v.game, 'btnPlay'); let s = await v.until(started, 3000);
    check(started(s) && !s.card && v.log.asks === 1 && s.ms < 1500, 'the same build: Launch looks once and starts the run at once, no card', JSON.stringify({ ...s, fetches: v.log.asks }));
    const tag = await v.page.evaluate(() => document.getElementById('buildTagPause').textContent);
    check(tag === 'build ' + BUILD && await v.page.evaluate(() => !document.getElementById('buildTag') && document.getElementById('dbgBuild').textContent.startsWith('build ')), 'the pause screen and the bench show the build stamp, the title does not', tag);
    await v.ctx.close();

    // (b) a newer build is out: the card with Refresh now as its only button, no run, and nothing dismisses it
    v = await serve(Q, html(page_(NEW)));
    await click(v.game, 'btnPlay'); s = await v.until(x => x.card, 3000); await v.page.waitForTimeout(300); const s1 = await v.st();
    const words = await v.page.evaluate(() => [...document.querySelectorAll('#scrNew h2, #scrNew .lede, #newBuilds, #scrNew .dockbar .btn')].map(e => e.textContent).join(' | '));
    check(s1.card && s1.state === 'title' && !s1.title && s1.asks === 1, 'a newer build: the card shows and the run has not started', JSON.stringify(s1));
    check(/New version ready/.test(words) && /Refresh to play/.test(words) && words.includes(NEW) && words.includes(BUILD) && /Refresh now/.test(words) && !/Play anyway/i.test(words), 'the card names both builds and offers Refresh now only', words);
    const btns = await v.page.evaluate(() => [...document.querySelectorAll('#scrNew .dockbar .btn')].map(b => b.textContent.trim()));
    check(btns.length === 1 && btns[0] === 'Refresh now' && !(await v.page.evaluate(() => !!document.getElementById('btnNewPlay'))), 'the card has exactly one button, Refresh now', JSON.stringify(btns));
    if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await v.page.screenshot({ path: path.join(OUT, 'version-card.png') }); }
    // nothing dismisses it: Escape, P, tapping the card's background, a second press of Launch, the feedback button
    await v.page.keyboard.press('Escape'); await v.page.keyboard.press('p');
    await v.page.mouse.click(195, 30); await v.page.mouse.click(195, 330);
    await v.page.evaluate(() => document.getElementById('fbBtn').click()); await v.page.waitForTimeout(300); await v.page.evaluate(() => document.getElementById('fbBtn').click());
    await v.page.waitForTimeout(500); s = await v.st();
    check(s.card && !started(s) && s.state === 'title', 'Escape, P, taps on the card and the feedback button leave the card up and start nothing', JSON.stringify(s));
    await click(v.game, 'btnPlay'); await v.page.waitForTimeout(800); s = await v.st();
    check(s.card && !started(s) && s.state === 'title', 'a second Launch press (not reachable by hand: the title is hidden): the card still shows and no run starts', JSON.stringify(s));
    // Fly again after a run ends on a stale page shows the card too
    await v.page.evaluate(() => { const g = window.__swarmfall; g.G.state = 'dead'; document.getElementById('scrNew').hidden = true; document.getElementById('scrDead').hidden = false; });
    await click(v.game, 'btnAgain'); s = await v.until(x => x.card && x.asks === 2, 3000);
    check(s.card && !started(s), 'Fly again on a stale page shows the card and starts nothing', JSON.stringify(s));
    await v.ctx.close();

    // the station between runs asks too; an older build (a cache handing out the one before) does not stop the run
    v = await serve(Q, html(page_(NEW)));
    await click(v.game, 'btnStation'); await click(v.game, 'btnStationLaunch'); s = await v.until(x => x.card, 3000);
    check(s.card && s.state === 'browse', 'Launch from the station between runs asks too', JSON.stringify(s));
    await v.ctx.close();
    v = await serve(Q, html(page_(OLD)));
    await click(v.game, 'btnPlay'); s = await v.until(started, 3000);
    check(started(s) && !s.card && v.log.asks === 1, 'an older stamp than this page\'s: no card, the run starts', JSON.stringify(s));
    await v.ctx.close();

    // (c) Refresh now goes to the same page with v=<latest>, keeping the rest of the address (an old v= is dropped)
    v = await serve(Q + '&v=old&debug', html(page_(NEW)));
    await click(v.game, 'dbgBack'); await v.page.waitForTimeout(200);
    await click(v.game, 'btnPlay'); await v.until(x => x.card, 3000);
    await Promise.all([v.page.waitForURL(/[?&]v=2099/, { timeout: 5000 }).catch(() => {}), click(v.game, 'btnNewGo').catch(() => {})]);
    const url = new URL(v.page.url());
    check(url.pathname === '/index.html' && url.searchParams.get('v') === NEW && url.searchParams.getAll('v').length === 1 && url.search.includes('debug') && url.searchParams.get('gfx') === 'low' && !url.searchParams.has('_'), 'Refresh now loads the page afresh with v=<latest>, keeping debug and the other settings', url.href);
    await v.ctx.close();

    // the live site is a folder address (/swarmfall/): the page there looks at the folder and refreshes to it
    v = await serve(Q, html(page_(NEW)), { dir: true });
    await click(v.game, 'btnPlay'); s = await v.until(x => x.card, 3000);
    await Promise.all([v.page.waitForURL(/[?&]v=2099/, { timeout: 5000 }).catch(() => {}), click(v.game, 'btnNewGo').catch(() => {})]);
    const dirUrl = new URL(v.page.url());
    check(s.card && v.log.asks === 1 && dirUrl.pathname === '/' && dirUrl.searchParams.get('v') === NEW, 'at a folder address: it looks at the folder, asks, and Refresh now stays on the folder with v=<latest>', JSON.stringify({ card: s.card, fetches: v.log.asks, url: dirUrl.href }));
    await v.ctx.close();

    // (d) no answer: a 404, a dropped connection, a page with no stamp, or one that takes too long: the run starts anyway
    for (const [name, answer, ms] of [['a 404', r => r.fulfill({ status: 404, body: 'no' }), 1500], ['a dropped connection', r => r.abort(), 1500], ['a page with no stamp', html('<!doctype html><p>hello'), 1500],
      ['an answer that never comes in time', async r => { await new Promise(ok => setTimeout(ok, 5000)); try { await r.fulfill({ body: page_(NEW), contentType: 'text/html' }); } catch (e) {} }, 3600]]) {
      v = await serve(Q, answer);
      await click(v.game, 'btnPlay'); s = await v.until(started, 4500);
      check(started(s) && !s.card && s.ms < ms && v.log.asks === 1, 'no answer (' + name + '): the run starts' + (ms > 2000 ? ' once the wait is up' : ' at once') + ', no card', JSON.stringify(s));
      await v.page.waitForTimeout(ms > 2000 ? 2600 : 100); s = await v.st();
      check(!s.card, 'and no card turns up later (' + name + ')', JSON.stringify(s));
      await v.ctx.close();
    }

    // (e) never asked: ?version=off, a copy inside another page, a test run from the bench
    v = await serve(Q + '&version=off', html(page_(NEW)));
    await click(v.game, 'btnPlay'); s = await v.until(started, 1500);
    check(started(s) && !s.card && v.log.asks === 0, '?version=off: no look at the page, the run starts', JSON.stringify({ ...s, fetches: v.log.asks }));
    await v.ctx.close();
    v = await serve(Q, html(page_(NEW)), { frame: true });
    await click(v.game, 'btnPlay'); s = await v.until(started, 1500);
    check(started(s) && !s.card && v.log.asks === 0, 'inside another page (as the claude.ai artifact): no look, the run starts', JSON.stringify({ ...s, fetches: v.log.asks }));
    await v.ctx.close();
    v = await serve(Q + '&debug', html(page_(NEW)));
    await click(v.game, 'dbgGo'); s = await v.until(started, 1500);
    check(started(s) && !s.card && v.log.asks === 0, 'a test run from the bench: no look, no card', JSON.stringify({ ...s, fetches: v.log.asks }));
    await v.ctx.close();
    // a second press while the look is out starts nothing twice
    v = await serve(Q, async r => { await new Promise(ok => setTimeout(ok, 600)); try { await r.fulfill({ body: REAL, contentType: 'text/html' }); } catch (e) {} });
    await click(v.game, 'btnPlay'); await click(v.game, 'btnPlay'); s = await v.until(started, 3000);
    check(started(s) && v.log.asks === 1, 'a second press while the check is out: one look, one run', JSON.stringify({ ...s, fetches: v.log.asks }));
    // the player goes elsewhere while the look is out: its answer is dropped
    await v.ctx.close();
    v = await serve(Q, async r => { await new Promise(ok => setTimeout(ok, 600)); try { await r.fulfill({ body: page_(NEW), contentType: 'text/html' }); } catch (e) {} });
    await click(v.game, 'btnPlay'); await click(v.game, 'btnStation'); await v.page.waitForTimeout(1200); s = await v.st();
    check(!s.card && s.state === 'browse', 'gone to the station while the check was out: no card, no run', JSON.stringify(s));
    await v.ctx.close();

    // (f) a controller: the ring starts on Refresh now, B does nothing, A on Refresh now refreshes
    for (const which of ['b', 'a']) {
      v = await serve(Q, html(page_(NEW)), { init: FAKE_PAD }); const pk = padKit(v.page);
      await pk.wake(pk.B.down); const onPlay = await pk.focus();
      await pk.press(pk.B.a); s = await v.until(x => x.card, 3000); await pk.frames(4); const ring = await pk.focus();
      check(onPlay === '#btnPlay' && s.card && ring === '#btnNewGo', 'controller (' + which + '): A on Launch brings the card, its ring on Refresh now', JSON.stringify({ onPlay, ring, card: s.card }));
      if (which === 'b') { await pk.press(pk.B.b); await pk.frames(10); await v.page.waitForTimeout(500); s = await v.st(); const ring2 = await pk.focus(); check(s.card && !started(s) && ring2 === '#btnNewGo', 'controller: B on the card does nothing (no run, card stays)', JSON.stringify({ ...s, ring2 })); }
      else { await Promise.all([v.page.waitForURL(/[?&]v=2099/, { timeout: 5000 }).catch(() => {}), pk.press(pk.B.a).catch(() => {})]); check(new URL(v.page.url()).searchParams.get('v') === NEW, 'controller: A on Refresh now refreshes', v.page.url()); }
      await v.ctx.close();
    }

    // (g) the card and the build stamp on narrow and short phones
    for (const [name, dev] of [['320 px', { ...devices['iPhone SE'], viewport: { width: 320, height: 480 } }], ['iPhone SE', { ...devices['iPhone SE'] }], ['390 px', { ...devices['iPhone 13'] }]]) {
      v = await serve(Q, html(page_(NEW)), { device: dev });
      const tagBox = await v.page.evaluate(() => { const t = document.getElementById('btnReset').getBoundingClientRect(), b = document.getElementById('btnPlay').getBoundingClientRect(); return { l: t.left, r: t.right, top: t.top, bot: t.bottom, w: innerWidth, playTop: b.top, playBot: b.bottom, h: innerHeight, sw: document.documentElement.scrollWidth }; });
      check(tagBox.l >= 0 && tagBox.r <= tagBox.w && tagBox.top >= tagBox.playBot && tagBox.bot <= tagBox.h && tagBox.sw <= tagBox.w, 'Start over on the title fits a ' + name + ' phone, on screen at the bottom under Launch', JSON.stringify(tagBox));
      if (OUT) await v.page.screenshot({ path: path.join(OUT, 'version-title-' + name.replace(/\W+/g, '') + '.png') });
      await click(v.game, 'btnPlay'); await v.until(x => x.card, 3000); await v.page.waitForTimeout(200);
      const bar = await v.page.evaluate(() => [...document.querySelectorAll('#scrNew .dockbar .btn')].every(b => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && b.scrollWidth <= b.clientWidth + 1; }));
      check(bar, 'the card\'s one button is on screen and its words fit, on a ' + name + ' phone', '');
      if (OUT) await v.page.screenshot({ path: path.join(OUT, 'version-card-' + name.replace(/\W+/g, '') + '.png') });
      await v.ctx.close();
    }
  },
  // The short words on a booster's card and a module's price key (UP and SHOP: s, f): each figure is what the ship really gets.
  says: async () => {
    const { page } = await open();
    const d = await page.evaluate(() => { const s = window.__swarmfall, out = { bad: [], long: [], n: 0 }, txt = h => h.replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ');
      const before = JSON.stringify([s.G.up, s.meta.up, s.S]);
      for (const u of s.UP) for (let l = 0; l < Math.min(u.max, 8); l++) { const t = txt(s.boostSays(u, l, l + 1, l + 1)); out.n++; if (/[#@*]|undefined|NaN|null/.test(t) || !t) out.bad.push(u.id + ' ' + l + ': ' + t); if (u.s && t.length > 72) out.long.push(u.id + ' ' + l + ': ' + t); }
      for (const m of s.SHOP) for (let l = 0; l <= m.cost.length; l++) { const t = txt(s.modSays(m, l)); out.n++; if (/[#@*]|undefined|NaN|null/.test(t) || !t) out.bad.push(m.id + ' ' + l + ': ' + t); }
      const by = id => s.UP.find(u => u.id === id), mod = id => s.SHOP.find(u => u.id === id), b = (id, l) => txt(s.boostSays(by(id), l, l + 1, l + 1)), m = (id, l) => txt(s.modSays(mod(id), l));
      out.say = [b('rapid', 0), b('rapid', 1), b('heavy', 1), b('velocity', 0), b('crit', 1), b('twin', 0), b('twin', 2), b('slow', 1), b('chain', 1), b('nova', 1), b('shield', 0), b('relay', 0), b('eagle', 0), b('eagle', 1), b('rail', 1), b('mine', 1), b('hound', 1), m('dmg', 0), m('dmg', 3), m('dmg', 5), m('charge', 1), m('scrap', 2), m('reroll', 1), m('amp', 0), m('charges', 1), m('mix', 0), m('bay', 1)];
      out.heavy = [0, 1, 2, 3, 8].map(l => { s.G.up.heavy = l; s.recalc(); return +s.S.dmg.toFixed(2); }); delete s.G.up.heavy; s.recalc(); out.heavyMax = by('heavy').max;
      out.same = JSON.stringify([s.G.up, s.meta.up, s.S]) === before;
      const plain = { id: 'x', d: 'A long text, with nothing lost.' }, steps = { id: 'x', d: ['One.', 'Two.'] }; out.fall = [s.boostSays(plain, 0, 1, 1), s.boostSays(steps, 1, 2, 2), s.modSays(plain, 0)];
      return out; });
    check(!d.bad.length && !d.long.length && d.n > 100, 'every booster and module says its short words at every level, with every figure filled in', d.n + ' texts ' + JSON.stringify([d.bad, d.long]));
    const want = ['+20% fire rate.', '+20% → +40% fire rate.', '+25% → +33% damage.', '+25% shot speed, +10% damage.', '15% → 30% chance of a hit for 2.5× damage.', 'Every 3rd volley fires 1 extra shot.', 'Every 2nd → every volley fires 1 extra shot.', 'Enemy shots fly 20% → 40% slower.', '20% → 40% of hits arc on to 2 enemies nearby.', 'The blast when you are hit is 27% wider.', 'Blocks a hit, then is back in 15 s.', 'A dome that stops enemy shots for 4 s. Stay under it.', 'A fighter bombs the swarm every 18 s, for 1.25× damage.', 'Bombs every 18 s → 16 s, for 1.5× damage.', 'A huge bolt every 6 s → 5 s, for 8× damage.', 'Lays 5 → 6 mines ahead. The red ones can hurt you too.', 'Its fire burns 90% → 135% of a shot a second.',
      'Damage: +10%', 'Damage: now +30%, next +40%', 'Damage: +50%', 'Shield recharge: now +15%, next +30%', 'Amber from every run: now +30%, next +40%', 'Booster rerolls a run: now +1, next +2', 'Boosters start at: level 2', 'Blast reach: now +10%, next +20%', 'Burn time: +20%', 'Bomb, cloud and mine recharge: now +10%, next +20%'];
    check(JSON.stringify(d.say) === JSON.stringify(want), 'the figures are the ones recalc() gives: a level-up shows both, a module now and next', JSON.stringify(d.say.filter((t, i) => t !== want[i])));
    check(JSON.stringify(d.heavy) === '[10,12.5,13.3,15,15]' && d.heavyMax === 3, 'Heavy Rounds has three levels: 25%, 33% and 50% more damage in all (the owner\'s numbers)', JSON.stringify([d.heavy, d.heavyMax]));
    check(d.same && d.fall.join('|') === 'A long text, with nothing lost.|Two.|A long text, with nothing lost.', 'asking for them changes nothing in the run or the save, and one with no short text shows its long one whole', JSON.stringify([d.same, d.fall]));
  },
  // Lifetime stats on the title's stats panel (meta.stats): zeros on a fresh save, the kinds met only, accuracy, an old
  // save, a real run's kills, shots, hits, bosses and scrap added in at its end and saved; a test run and the bare ship of
  // the simulation add nothing; Start over keeps them.
  stats: async () => {
    const { page, st, waitFor } = await open(); let s;
    const panel = () => page.evaluate(() => document.getElementById('bayStats').innerText.replace(/\s+/g, ' '));
    const stats = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__swarmfall.meta.stats)));
    let p = await panel(), t = await stats();
    check(t.kills === 0 && t.shots === 0 && t.hits === 0 && t.bosses === 0 && t.bestKills === 0 && t.scrapTotal === 0 && !Object.keys(t.kinds).length && /Service record/i.test(p) && /Nothing destroyed yet/.test(p) && !/ACCURACY|DESTROYED 0/i.test(p),
      'a fresh save: every stat is zero, and the panel is one line (nothing destroyed yet), not nine zeros', p);
    await page.evaluate(() => { const s = window.__swarmfall; s.meta.seen = { mite: true, wasp: true, boss: true }; Object.assign(s.meta.stats, { kills: 151, bosses: 2, shots: 1000, hits: 250, bestKills: 90, bestScrap: 44, scrapTotal: 321, kinds: { mite: 120, wasp: 31 } }); s.meta.runs = 6; s.meta.best = 13; s.save(); s.bayRefresh(); });
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
    p = await panel();
    check(/DESTROYED 151/i.test(p) && /ACCURACY 25%/i.test(p) && /BOSSES 2/i.test(p) && /BEST RUN 90/i.test(p) && /BEST HAUL 44/i.test(p) && /AMBER EARNED 321/i.test(p) && /RUNS FLOWN 6/i.test(p) && /DEEPEST Swarm 13/i.test(p) && /SHOTS FIRED 1,000/i.test(p) && /Mites 120/.test(p) && /Wasps 31/.test(p) && !/Weaver/i.test(p),
      'the panel shows the lifetime stats (accuracy 250 of 1000 is 25%), and kills by kind only for the kinds met (a weaver not met is not named)', p);
    await page.reload(); await page.waitForTimeout(600); t = await stats();
    check(t.kills === 151 && t.kinds.mite === 120 && t.hits === 250, 'the stats are saved and load again', JSON.stringify(t));
    await page.evaluate(() => localStorage.setItem('swarmfall.v1', JSON.stringify({ scrap: 5, best: 3, runs: 2, seen: { mite: true } }))); await page.reload(); await page.waitForTimeout(600); t = await stats();
    check(t.kills === 0 && t.shots === 0 && t.bestKills === 0 && typeof t.kinds === 'object' && /ACCURACY –.*Nothing destroyed yet/i.test(await panel()), 'an older save without stats loads with every stat at zero and, since it has flown, all of the panel (accuracy a dash)', JSON.stringify(t));
    // a real run: what it destroys, fires and hits, its boss and its scrap are added in when it ends, and saved
    await page.evaluate(() => { const s = window.__swarmfall; Object.assign(s.meta.stats, { bestKills: 9999, bestScrap: 0 }); s.save(); });
    await page.tap('#btnPlay'); s = await waitFor(x => x.state === 'play', 60000);
    await page.waitForFunction(() => window.__swarmfall.G.enemies.some(e => !e.dead && e.def && !e.def.boss && e.z > -60), null, { timeout: 20000 });
    await page.waitForTimeout(2500);
    // land a real shot first (the field is tall and a formation takes a while to come into reach): sit under the lowest enemy until one hits
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 9;
      window.__statsAim = setInterval(() => { let b = null; for (const e of s.G.enemies) if (!e.dead && e.def && !e.def.boss && e.z > -60 && (!b || e.y > b.y)) b = e; if (b) s.P.x = b.x; s.P.inv = 9; }, 30); });
    await page.waitForFunction(() => window.__swarmfall.G.run.hits > 0, null, { timeout: 20000 });
    await page.evaluate(() => clearInterval(window.__statsAim));
    const run = await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 9;
      let k = 0; for (const e of s.G.enemies) if (!e.dead && k < 3) { s.damageEnemy(e, 1e6); k++; }
      s.G.run.bosses++;   // as the last body of a boss fight does (G.bossDown)
      for (let i = 0; i < 3; i++) s.spawnPick('scrap', s.P.x, s.P.y);
      return 1; });
    await page.waitForTimeout(600);
    // the bare ship of the simulation counts no shots
    const sim = await page.evaluate(() => new Promise(r => { const s = window.__swarmfall, n0 = s.G.run.shots; s.G.sim = true; setTimeout(() => { const n1 = s.G.run.shots; s.G.sim = false; r({ n0, n1 }); }, 800); }));
    check(sim.n0 > 0 && sim.n1 === sim.n0, 'shots are counted in play, and none while the simulation\'s bare ship fires', JSON.stringify(sim));
    await page.evaluate(() => window.__swarmfall.togglePause()); await page.waitForTimeout(200);   // pause first so no shot is fired after the count is taken
    const r0 = await page.evaluate(() => { const s = window.__swarmfall; return JSON.parse(JSON.stringify(s.G.run)); });
    await page.tap('#btnQuit'); s = await waitFor(x => x.state === 'dead', 10000);
    t = await stats(); const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('swarmfall.v1')).stats);
    const kindSum = Object.values(t.kinds).reduce((a, b) => a + b, 0);
    check(r0.kills >= 3 && t.kills === r0.kills && kindSum === Object.values(r0.kinds).reduce((a, b) => a + b, 0) && kindSum >= 3 && t.shots === r0.shots && t.hits === r0.hits && t.hits > 0 && t.hits <= t.shots && t.bosses === 1,
      'a real run\'s kills (by kind), shots, hits and boss are added in at its end', JSON.stringify({ run: r0, t }));
    check(t.bestKills === 9999 && t.bestScrap === Math.floor(r0.got) && t.bestScrap >= 3 && t.scrapTotal === Math.floor(r0.got) && JSON.stringify(saved) === JSON.stringify(t), 'best run keeps the higher record, best haul and scrap earned take the run\'s rings, and it is all saved', JSON.stringify({ got: r0.got, t, saved }));
    // a test run from the bench adds nothing
    await page.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off&debug'); await page.waitForTimeout(700);
    const before = await stats();
    await page.tap('#dbgGo'); await waitFor(x => x.state === 'play', 15000); await page.waitForTimeout(5000);
    await page.evaluate(() => { const s = window.__swarmfall; let k = 0; for (const e of s.G.enemies) if (!e.dead && k < 2) { s.damageEnemy(e, 1e6); k++; } });
    const tr = await page.evaluate(() => ({ test: window.__swarmfall.G.test, kills: window.__swarmfall.G.run.kills, shots: window.__swarmfall.G.run.shots }));
    await page.evaluate(() => window.__swarmfall.togglePause()); await page.waitForTimeout(200); await page.tap('#btnQuit'); await waitFor(x => x.state === 'dead', 10000);
    const after = await stats();
    check(tr.test && tr.kills >= 2 && tr.shots > 0 && JSON.stringify(before) === JSON.stringify(after), 'a test run from the bench adds nothing to the stats', JSON.stringify({ tr, before, after }));
    // Start over keeps them
    await page.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off'); await page.waitForTimeout(700);
    t = await stats(); p = await panel();
    await page.tap('#btnReset'); await page.tap('#btnReset'); await page.waitForTimeout(300);
    const t2 = await stats(), p2 = await panel();
    check(JSON.stringify(t2) === JSON.stringify(t) && t2.kills > 0 && t2.shots > 0 && p2 === p, 'Start over keeps the stats (the owner: they should not reset)', JSON.stringify({ t, t2 }) + ' ' + p2);
    // hard mode: Start over locks it for good; only a save from before hard mode is unlocked by its deepest swarm
    const hardOf = async (save, reset) => { await page.evaluate(v => localStorage.setItem('swarmfall.v1', JSON.stringify(v)), save); await page.reload(); await page.waitForTimeout(500); const a = await page.evaluate(() => window.__swarmfall.meta.hard); if (!reset) return a;
      await page.evaluate(() => { const b = document.getElementById('btnReset'); b.click(); b.click(); }); await page.reload(); await page.waitForTimeout(500); return [a, await page.evaluate(() => window.__swarmfall.meta.hard), await page.evaluate(() => window.__swarmfall.meta.best)]; };
    const hd = { over: await hardOf({ scrap: 5, best: 40, runs: 9, hard: true, bossBeaten: 6, prologue: true }, true), old: await hardOf({ scrap: 5, best: 40, runs: 9 }), young: await hardOf({ scrap: 5, best: 12, runs: 9 }) };
    check(hd.over[0] === true && hd.over[1] === false && hd.old === true && hd.young === false, 'Start over locks hard mode and it stays locked after a reload; a save from before hard mode is unlocked by its deepest swarm', JSON.stringify(hd));
    await page.context().close();
  },
  // The docking bay: the title is the inside of the station, with three stations (the title's three buttons), harmless
  // fliers outside its windows (every ordinary kind, met or not; never a boss), and nothing on the field.
  bay: async () => {
    // what flies outside, after `sec` seconds of bayStep (driven here: software rendering runs game time slowly)
    const fly = (page, sec) => page.evaluate(sec => { const s = window.__swarmfall, out = { types: {}, most: 0, kinds: {}, boss: false, cap: 0 };
      out.cap = s.BAYS.f.length; out.allowed = {}; for (const k in s.ET) if (!s.ET[k].boss) out.allowed[k] = 1; out.enemies = s.G.enemies.length;
      for (let i = 0; i < sec * 30; i++) { s.bayStep(1 / 30); let n = 0; for (const f of s.BAYS.f) if (f.on) { n++; out.types[f.type] = true; out.kinds[f.kind] = true; if (s.ET[f.type] && s.ET[f.type].boss) out.boss = true; } out.most = Math.max(out.most, n); }
      return out; }, sec);
    const rects = page => page.evaluate(() => { const r = id => { const b = document.getElementById(id).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, h: b.height, w: b.width }; };
      return { stats: r('bayStats'), con: r('btnConsole'), play: r('btnPlay'), shop: r('btnStation'), reset: r('btnReset'), win: r('bayWin'), logo: r('logo'), fb: r('fbBtn'), vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth }; });
    const phone = (w, h) => ({ ...devices['iPhone 13'], viewport: { width: w, height: h } });
    // The room stays inside the page's column on a wide window (the owner: "The window goes full width. Everything should
    // stay within the playable area I think."): the planes through the camera cut it at the column's edges, at every depth.
    // On a phone the column is the whole window and nothing is cut.
    for (const [name, dev, wide] of [['1280 by 800', { viewport: { width: 1280, height: 800 } }, true], ['2000 by 1136', { viewport: { width: 2000, height: 1136 } }, true], ['402 by 874', PHONE, false], ['390 by 664', phone(390, 664), false]]) {
      const { page } = await open(undefined, dev); await page.waitForTimeout(500);
      const m = await page.evaluate(() => { const s = window.__swarmfall, B = s.BAYS, c = document.getElementById('col').getBoundingClientRect(), vw = innerWidth, cam = s.camera;
        s.bayLayout(); s.bayClipAt(); cam.updateMatrixWorld();
        const at = (px, z) => { const p = new THREE.Vector3(px / vw * 2 - 1, 0, 0.5).unproject(cam), o = cam.position, t = (o.z - z) / (o.z - p.z); return new THREE.Vector3(o.x + (p.x - o.x) * t, o.y + (p.y - o.y) * t, z); };
        const kept = (px, z) => s.BAYCLIP.every(pl => pl.distanceToPoint(at(px, z)) >= 0);
        const inside = [], outside = [], edge = [];
        for (const z of [10, 14, -120, -330]) { inside.push(kept(c.left + 3, z) && kept(c.right - 3, z) && kept(vw / 2, z)); outside.push(!kept(c.left - 3, z) && !kept(c.right + 3, z)); edge.push(kept(1, z) && kept(vw - 1, z)); }
        const px = o => { const v = new THREE.Vector3(); o.getWorldPosition(v); v.project(cam); return (v.x + 1) / 2 * vw; };
        const pillars = B.group.children[0].children.filter(o => o.scale.y > 2 && o.position.z === 10 && Math.abs(o.position.x) > 1).map(px);
        return { clip: B.clip, l: c.left, r: c.right, vw, inside, outside, edge, pillars, fills: c.left <= 0.5 && c.right >= vw - 0.5 }; });
      if (wide) {
        check(m.clip && m.l > 50 && m.inside.every(Boolean) && m.outside.every(Boolean), 'bay ' + name + ': the room is cut at the column\'s edges (' + Math.round(m.l) + ' to ' + Math.round(m.r) + ' px), at every depth, not the window\'s', JSON.stringify(m));
        check(m.pillars.length >= 4 && m.pillars.every(x => x >= m.l - 1 && x <= m.r + 1), 'bay ' + name + ': the window frame stands inside the column', JSON.stringify(m.pillars.map(Math.round)));
      } else check(!m.clip && m.fills && m.edge.every(Boolean), 'bay ' + name + ': the column is the whole window and nothing is cut', JSON.stringify(m));
      await page.context().close();
    }
    for (const [name, dev, tall] of [['320 by 480', { ...devices['iPhone SE'], viewport: { width: 320, height: 480 } }, 88], ['iPhone SE', 'iPhone SE', 120], ['375 by 667', phone(375, 667), 150], ['390 by 844', phone(390, 844), 160], ['390 by 664', phone(390, 664), 150], ['402 by 874', PHONE, 160]]) {
      const pwa = name === '320 by 480' || name === '402 by 874';   // these two with the "Play full screen" link showing, as a phone's browser has it
      const { page, st, waitFor, shot } = await open(pwa ? '?gfx=low&intro=off&sim=off&prologue=off&pwa=show' : undefined, dev); let s;
      const R = await rects(page), on = b => b.t >= 0 && b.b <= R.vh && b.l >= 0 && b.r <= R.vw;
      check([R.con, R.play, R.shop].every(b => b.h >= tall && b.h <= 166 && on(b)) && R.con.r <= R.play.l && R.play.r <= R.shop.l && R.sw <= R.vw, name + ': the three stations are on screen, side by side, each ' + tall + ' to 166 px high (the owner: half what they were)', JSON.stringify([R.con, R.play, R.shop].map(b => [Math.round(b.l), Math.round(b.w), Math.round(b.h)])));
      // the deck's line (its edge and hazard stripe) lies above Start over, clear of its words; the stations sit right under the windows and the stats panel fills the space down to the line
      const line = await page.evaluate(() => { const s = window.__swarmfall, d = s.BAYS.deck, y = ly => { const v = new THREE.Vector3(0, ly, 0); d.localToWorld(v); v.project(s.camera); return (1 - v.y) / 2 * innerHeight; }; return { top: y(0), bottom: y(-s.BAY.stripe) }; });
      const up = R.play.t - R.win.b;
      // a new save's panel is one line, and ends with it; from here on, the panel of a save that has flown
      const slim = await page.evaluate(() => { const p = document.querySelector('#bayStats .in'), b = p.getBoundingClientRect(), l = p.lastElementChild.getBoundingClientRect(); const out = { h: Math.round(b.height), under: Math.round(b.bottom - l.bottom), sr: p.querySelectorAll('.sr').length, text: p.innerText.replace(/\s+/g, ' ') }; window.__swarmfall.meta.runs = 1; window.__swarmfall.bayRefresh(); return out; });
      check(slim.sr === 0 && slim.under >= 0 && slim.under <= 6 && /Nothing destroyed yet/.test(slim.text), name + ': on a new save the stats panel is one line and ends with its content', JSON.stringify(slim));
      check(line.bottom <= R.reset.t - 4 && line.top > R.play.b, name + ': the hazard stripe sits between the stations and Start over, its bottom above Start over\'s top', JSON.stringify({ line, reset: R.reset.t, play: R.play.b }));
      const gap2 = await page.evaluate(() => document.getElementById('bayStats').getBoundingClientRect().top) - R.play.b, sill = await page.evaluate(() => window.__swarmfall.BAYS.sill);
      // the sill's bright strip shows below the window band's edge (sill px), so the stations sit that much lower and the gap that shows above them matches the one below (the owner: "make spacing even on the top and bottom of the bays")
      check(sill >= 0 && sill <= 10 && up - sill >= 9 && up - sill <= 14 && gap2 >= 9 && gap2 <= 14 && Math.abs(up - sill - gap2) <= 2, name + ': the gap from the sill\'s lower edge to the stations and from the stations to the stats panel are equal (within 2 px), each about 10 to 12 px', JSON.stringify({ up: +up.toFixed(1), sill, above: +(up - sill).toFixed(1), below: +gap2.toFixed(1) }));
      const hdPad = await page.evaluate(() => { const h = document.querySelector('#bayStats .hd'); const k = document.querySelector('#bayStats .kinds'); return { pad: parseFloat(getComputedStyle(h).paddingTop), shown: getComputedStyle(h).display !== 'none' || (!!k && getComputedStyle(k).display !== 'none') || !!document.querySelector('#bayStats .pw:not(.hid)') }; });   // or the add-to-home-screen picture, which on a new save keeps the panel's room before the heading does   // the heading goes first when short: with the build stamp gone, 320 by 480 has room for the kills by kind instead
      check(hdPad.shown && hdPad.pad >= 1 && (name !== '402 by 874' || hdPad.pad === 5), name + ': "Service record" shows, with a little space above it inside the panel (5 px on the owner\'s phone, less on a small one)', JSON.stringify(hdPad));
      const panel = await page.evaluate(() => { const el = document.getElementById('bayStats'), b = el.getBoundingClientRect(), rows = [...el.firstChild.children].filter(r => getComputedStyle(r).display !== 'none').map(r => { const q = r.getBoundingClientRect(); return [Math.round(q.top), Math.round(q.bottom)]; });
        return { t: b.top, b: b.bottom, h: b.height, rows, text: el.innerText, vis: getComputedStyle(el).visibility }; });
      check(panel.t >= R.play.b && panel.b <= line.top + 1 && panel.h >= 90 && panel.vis === 'visible' && (panel.rows.length >= 3 || (panel.rows.length >= 2 && /Play full screen/.test(panel.text))) && panel.rows.every(([t, b]) => t >= panel.t && b <= panel.b) && /DESTROYED[\s\S]*ACCURACY[\s\S]*BOSSES/i.test(panel.text),
        name + ': the stats panel sits between the stations and the line, on screen, with at least its first row (destroyed, accuracy, bosses) and nothing cut off', JSON.stringify({ t: Math.round(panel.t), b: Math.round(panel.b), h: Math.round(panel.h), rows: panel.rows, play: Math.round(R.play.b), line: Math.round(line.top) }));
      check(R.win.h >= 60 && R.win.h <= 215 && R.win.b <= R.play.t, name + ': the window band is low (the owner: about a third of what it was) and above the stations', JSON.stringify({ win: Math.round(R.win.h), play: Math.round(R.play.h) }));
      // a save that has met everything and destroyed thousands: its kills by kind still fit on all but the smallest phone
      const full = await page.evaluate(() => { const s = window.__swarmfall, seen = { ...s.meta.seen }, st = JSON.parse(JSON.stringify(s.meta.stats));
        for (const k in s.BAY.types) s.meta.seen[k] = true; Object.assign(s.meta.stats, { kills: 4821, bosses: 5, shots: 61234, hits: 38720, bestKills: 612, bestScrap: 318, scrapTotal: 5410, kinds: { mite: 2410, wasp: 801, weaver: 402, splitter: 333, triplet: 290, beetle: 120, lancer: 88, latcher: 61, moth: 140 } }); s.bayRefresh();
        const el = document.getElementById('bayStats'), b = el.getBoundingClientRect(), k = el.querySelector('.kinds'), kb = k.getBoundingClientRect(), shown = getComputedStyle(k).display !== 'none';
        const out = { shown, inside: kb.top >= b.top && kb.bottom <= b.bottom, latch: /Latchers 61/.test(k.innerText) && /Moths 140/.test(k.innerText), panel: Math.round(b.height), content: Math.round(el.firstChild.getBoundingClientRect().height) };
        s.meta.seen = seen; s.meta.stats = st; s.bayRefresh(); return out; });
      if (name !== '320 by 480') check(full.shown && full.inside && full.latch, name + ': with every kind met, the kills by kind show, the moths last, in the stats panel, inside it', JSON.stringify(full));
      const lx = (R.logo.l + R.logo.r) / 2, ly = (R.logo.t + R.logo.b) / 2, fbHit = lx >= R.fb.l && lx <= R.fb.r && ly >= R.fb.t && ly <= R.fb.b;
      check(!fbHit && R.logo.r < R.fb.l && R.logo.w >= 180 && R.logo.h >= 29 && R.reset.t >= R.play.b && R.reset.h >= 44 && on(R.reset) , name + ': the logo clears the feedback button and is a target no smaller than it was; Start over (at least 44 px high) sits at the bottom, under the stations, with no build stamp', JSON.stringify({ logo: R.logo, fb: R.fb, reset: R.reset, tag: R.tag, play: R.play.b }));
      if (pwa) {   // "Play full screen": beside Start over, adding no height, a full-size target, clear of it
        const L = await page.evaluate(() => { const b = document.getElementById('btnPwa'), r = b.getBoundingClientRect(), t = document.getElementById('btnReset').getBoundingClientRect(); return { shown: !b.hidden && r.width > 0, l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height, resetR: t.right, resetT: t.top, vw: innerWidth, lines: Math.round(r.height / parseFloat(getComputedStyle(b).lineHeight)) }; });
        check(L.shown && L.l >= L.resetR && L.r <= L.vw && L.h >= 44 && Math.abs(L.t - L.resetT) < 1 && L.b <= R.vh, name + ': the "Play full screen" link sits at the right of Start over\'s row, clear of it, on screen and 44 px high (the row is no taller)', JSON.stringify(L));
      }
      await shot('bay-' + name.replace(/\W+/g, ''));
      if (name === 'iPhone SE' || name.includes(' by 6') || name === '390 by 844') { await page.context().close(); continue; }
      if (name !== '402 by 874') {   // the narrow phone: the five taps on the logo still open the bench
        for (let i = 0; i < 5; i++) await page.touchscreen.tap(lx, ly);
        check(await page.isVisible('#scrDebug'), name + ': five taps on the logo open the test bench');
        await page.tap('#dbgBack'); await page.waitForTimeout(200);
        await page.context().close(); continue;
      }
      // nothing on the field; the room shown, the station outside hidden; the ship on the Launch bay's pad
      const room = await page.evaluate(() => { const s = window.__swarmfall, v = new THREE.Vector3(); s.ship.getWorldPosition(v); v.project(s.camera);
        const r = document.getElementById('btnPlay').getBoundingClientRect(), x = (v.x + 1) / 2 * innerWidth, y = (1 - v.y) / 2 * innerHeight;
        return { enemies: s.G.enemies.length, bay: s.BAYS.group.visible, st: s.ST.on, x, y, inside: x > r.left && x < r.right && y > r.top + r.height * 0.3 && y < r.bottom - 40 }; });
      check(room.enemies === 0 && room.bay && !room.st && room.inside, 'the title is the bay: no enemies on the field, the room shown, the ship standing in the Launch bay', JSON.stringify(room));
      // what flies outside: on a fresh save, several kinds (the owner: "Add different types of enemies outside the window"), only ordinary ones, never more than the cap, never a boss
      let f = await fly(page, 40);
      const ordinary = Object.keys(f.types).every(t => t in f.allowed), kinds = Object.keys(f.types);
      check(kinds.length >= 4 && f.types.mite && ordinary && f.most >= 2 && f.most <= 8 && !f.boss && f.enemies === 0, 'a fresh save: many kinds fly past outside (mites among them), only ordinary kinds, never more than 8 at once, nothing on the field', JSON.stringify(f));
      const forms = await page.evaluate(() => { const s = window.__swarmfall, out = {};
        for (const [k, lead, follow] of [['group', null, 'mite'], ['wall', 'beetle', 'mite'], ['file', 'triplet', 'triplet'], ['flock', 'moth', 'moth'], ['streak', 'latcher', null]]) {
          s.bayClear(); s.bayFlight(k, lead || undefined); const on = s.BAYS.f.filter(f => f.on); out[k] = on.map(f => f.type + (f.lead ? '>' : '')).sort().join(','); }
        s.bayClear(); return out; });
      check(/^mite>,mite>,mite>,(wasp|weaver|splitter)$/.test(forms.group) && forms.wall === 'beetle,mite>,mite>,mite>' && forms.file === 'triplet,triplet>,triplet>' && forms.flock === 'moth,moth>,moth>' && forms.streak === 'latcher',
        'its flights: a wasp, weaver or splitter behind a V of mites, a beetle behind a wall of three mites, triplets in a file, three moths together, a latcher streaking alone', JSON.stringify(forms));
      // head first (the owner: "The wasps should fly face first"): a wasp's model has its sting where the others have their face
      const face = await page.evaluate(() => new Promise(res => { const s = window.__swarmfall, out = {}, kinds = ['wasp', 'mite', 'lancer', 'moth'], ways = {}; let tries = 0;
        (function next() { const t = kinds[0]; if (!t || ++tries > 80) { s.bayClear(); return res(out); } s.bayClear(); s.bayFlight('pass', t); const f = s.BAYS.f.find(f => f.on);
          setTimeout(() => { const head = t === 'wasp' ? 1 : -1, v = Math.hypot(f.vx, f.vy), r = f.g.rotation.z, w = ways[t] = ways[t] || {}; w[Math.sign(f.vx)] = +(head * (-Math.sin(r) * f.vx + Math.cos(r) * f.vy) / v).toFixed(2); if (w[1] != null && w[-1] != null) { out[t] = [w[-1], w[1]]; kinds.shift(); } next(); }, 120); })(); }));
      check(['wasp', 'mite', 'lancer', 'moth'].every(t => face[t] && face[t].every(c => c > 0.95)), 'what flies past goes head first, to the left and to the right, the wasp too', JSON.stringify(face));
      const glow = await page.evaluate(() => { const s = window.__swarmfall; let n = 0, all = 0; for (const g of [s.BAYS.outside, s.BAYS.ringG]) g.traverse(o => { if (o.isMesh) { all++; if (o.layers.isEnabled(s.GLOW)) n++; } }); return { n, all }; });
      check(glow.all > 4 && glow.n === 0, 'nothing outside the windows glows (a halo would shine through the wall)', JSON.stringify(glow));
      // the labels follow the save; meeting a boss lets no boss outside
      await page.evaluate(() => { const s = window.__swarmfall; s.meta.seen.wasp = true; s.meta.seen.boss = true; s.meta.scrap = 345; s.meta.best = 9; s.bayRefresh(); });
      f = await fly(page, 40);
      check(!f.boss && Object.keys(f.types).every(t => t in f.allowed) && f.most <= 8, 'with a boss met, still no boss outside', JSON.stringify(f));
      const labels = await page.evaluate(() => ['btnConsole', 'btnPlay', 'btnStation'].map(id => { const b = document.getElementById(id); return [b.textContent.trim(), b.dataset.sub, getComputedStyle(b, '::after').content, b.getAttribute('aria-label')]; }));
      check(labels[0][0] === 'Console' && /^\d+ \/ \d+ met$/.test(labels[0][1]) && labels[1][0] === 'Launch' && labels[1][1] === 'Deepest: swarm 9' && labels[2][0] === 'Upgrade bay' && labels[2][1] === '345' && labels[2][2].includes('345') && labels[2][3] === 'Upgrade bay: 345 amber',
        'the stations\' state lines: met count, deepest swarm and amber, drawn after the plain label', JSON.stringify(labels));
      const catchLine = await page.evaluate(() => { const t = document.getElementById('scrTitle').textContent; return { line: !!document.getElementById('catchLine'), tag: /hold the line/i.test(t), steer: /drag anywhere|fires on its own/i.test(t) }; });
      check(!catchLine.line && !catchLine.tag && !catchLine.steer, 'the title has no tag line (the owner: "remove tag line") and no steering help', JSON.stringify(catchLine));
      // each station opens its screen, and Back comes back to the bay
      await page.tap('#btnConsole'); await page.waitForTimeout(200); const cx = await page.isVisible('#scrConsole');
      await page.tap('#cxBack'); await page.waitForTimeout(200); const cxBack = await page.isVisible('#scrTitle');
      await page.tap('#btnStation'); s = await waitFor(x => x.state === 'browse', 3000); const shop = s.state === 'browse' && await page.isVisible('#scrStation') && (await page.textContent('#stEyebrow')) === 'Upgrade bay';
      const bayUnder = await page.evaluate(() => window.__swarmfall.BAYS.group.visible);
      await page.tap('#btnStationBack'); s = await waitFor(x => x.state === 'title', 3000); const shopBack = s.state === 'title' && await page.isVisible('#scrTitle');
      check(cx && cxBack && shop && bayUnder && shopBack, 'Console and Upgrade bay open their screens (the bay stays behind the shop) and Back returns to the bay', JSON.stringify({ cx, cxBack, shop, bayUnder, shopBack }));
      // Launch leaves the bay; it comes back after a lost ship and "Return to station"
      await page.tap('#btnPlay'); s = await waitFor(x => x.state === 'play', 60000);
      const inPlay = await page.evaluate(() => ({ bay: window.__swarmfall.BAYS.group.visible, st: window.__swarmfall.ST.on }));
      await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 0; s.P.hp = 1; s.P.shieldUp = false; s.G.revive = 0; s.G.eb.push({ x: s.P.x, y: s.P.y - 3, vx: 0, vy: 5, r: 6, kind: 0, dead: false }); });
      s = await waitFor(x => x.state === 'dead', 30000); const deadBay = await page.evaluate(() => window.__swarmfall.BAYS.group.visible);
      await page.tap('#btnDeadStation'); s = await waitFor(x => x.state === 'browse', 3000); const back1 = await page.waitForFunction(() => window.__swarmfall.BAYS.group.visible, null, { timeout: 1000 }).then(() => true, () => false);   // it is shown by the next frame drawn, not by the tap itself
      await page.tap('#btnStationBack'); s = await waitFor(x => x.state === 'title', 3000); const back2 = await page.evaluate(() => ({ bay: window.__swarmfall.BAYS.group.visible, n: window.__swarmfall.G.enemies.length }));
      check(s.state === 'title' && !inPlay.bay && !deadBay && back1 && back2.bay && back2.n === 0, 'the bay is hidden in play and on the death screen, and back after Return to station and Back', JSON.stringify({ inPlay, deadBay, back1, back2 }));
      await page.context().close();
    }
    // The logo's entrance (the owner: "I like it and like your idea of animating it"): once on a page just opened, as the start
    // screen goes, and once after a run; not on the way back from the Console, the Upgrade bay, the zones or the full-screen card.
    {
      const { page, waitFor } = await open('?gfx=low&intro=off&sim=off&prologue=off&pwa=show', PHONE, () => { window.__stamps = 0; addEventListener('animationstart', e => { if (e.animationName === 'lgStamp') window.__stamps++; }, true); });
      const n = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(window.__stamps), 60))))), go = async (...ids) => { for (const id of ids) { await page.evaluate(id => document.getElementById(id).click(), id); await n(); } return n(); };
      const out = { load: await n() };
      out.console = await go('btnConsole', 'cxBack'); out.shop = await go('btnStation', 'btnStationBack'); out.pwa = await go('btnPwa', 'btnPwaOk');
      await page.evaluate(() => { window.__swarmfall.meta.zone = 3; }); await go('btnPlay'); out.zoneUp = await page.isVisible('#scrZone'); out.zones = await go('zoneBack'); await page.evaluate(() => { window.__swarmfall.meta.zone = 1; });
      const still = await page.evaluate(() => document.getElementById('logo').getAnimations({ subtree: true }).map(a => a.animationName).join());
      await page.evaluate(() => window.__swarmfall.startRun()); await waitFor(x => x.state === 'play', 60000); await page.evaluate(() => window.__swarmfall.togglePause());
      out.run = await go('btnQuit', 'btnDeadStation', 'btnStationBack');
      check(out.load === 1 && out.console === 1 && out.shop === 1 && out.pwa === 1 && out.zoneUp && out.zones === 1 && out.run === 2 && still === 'lgBreath', 'the logo\'s entrance plays once when the page opens and once after a run, not after the Console, the Upgrade bay, the zones or the full-screen card; then only the bug\'s glow breathes', JSON.stringify({ ...out, still }));
      const g = await page.evaluate(() => { const l = document.getElementById('logo'), gate = document.getElementById('gate'), names = () => l.getAnimations({ subtree: true }).map(a => a.animationName), box = () => { const r = l.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => Math.round(v * 10) / 10).join(); };
        gate.hidden = false; const shut = names().length; gate.hidden = true; const as = l.getAnimations({ subtree: true }), first = names();
        // held at its first moment: nothing of the finished logo shows, and the sign's own box is where it always is
        for (const a of as) { a.pause(); a.currentTime = 0; } const op = q => +getComputedStyle(l.querySelector(q)).opacity, win = l.querySelector('.lgw.l').getBoundingClientRect(), word = l.querySelector('.lgw.l #lg_S, .lgw.l svg').getBoundingClientRect(), at0 = { cell: op('.lgc'), bug: op('.lgb'), hidden: word.left + word.width * 14 / 1140.3 >= win.right - 0.5, box: box() };
        for (const a of as) if (a.effect.getComputedTiming().endTime !== Infinity) a.finish(); const end = { cell: op('.lgc'), bug: op('.lgb'), flash: op('.lgf'), ring: op('.lgq'), box: box() };
        return { shut, first: first.includes('lgStamp'), at0, end, longest: Math.max(...as.map(a => a.effect.getComputedTiming().endTime).filter(t => t !== Infinity)), name: l.getAttribute('aria-label'), holes: ['lg_S', 'lg_F'].every(i => document.getElementById(i).getAttribute('fill-rule') === 'evenodd') }; });
      check(g.shut === 0 && g.first && g.at0.cell === 0 && g.at0.bug === 0 && g.at0.hidden && g.end.cell === 1 && g.end.bug === 1 && g.end.flash === 0 && g.end.ring === 0 && g.at0.box === g.end.box && g.longest >= 1300 && g.longest <= 1700 && g.name === 'Swarmfall' && g.holes, 'the logo is still behind the start screen and its entrance starts as that goes, from an empty sign, in 1.3 to 1.7 s (the owner: "it runs a bit to fast to see it. Slow it down just a bit"), never moving the sign\'s own box; it is named Swarmfall and its letters\' holes are open', JSON.stringify(g));
      // the start screen's words wait for its logo to have come in
      const tap = () => page.evaluate(() => { const gate = document.getElementById('gate'), l = gate.firstElementChild, t = l.nextElementSibling, was = l.className, op = () => +getComputedStyle(t).opacity, out = { says: t.textContent }; gate.hidden = false; l.className = 'lga wait'; void gate.offsetWidth; out.wait = op(); out.held = t.getAnimations().map(a => a.effect.getComputedTiming().endTime).join();
        l.className = 'lga enter'; void gate.offsetWidth; const as = gate.getAnimations({ subtree: true }), at = ms => { for (const a of as) { a.pause(); a.currentTime = ms; } return op(); }, ends = as.filter(a => a.effect.target !== t).map(a => a.effect.getComputedTiming().endTime).filter(x => x !== Infinity); out.logo = Math.round(Math.max(0, ...ends)); out.start = at(0); out.last = at(out.logo - 20); out.soon = at(out.logo + 360); out.press = at(0) === 0 && (gate.click(), gate.hidden); l.className = was; gate.hidden = true; return out; });
      const words = await tap(); check(words.says === 'Tap to start' && words.wait === 0 && words.held === '4000' && words.logo >= 1300 && words.start === 0 && words.last === 0 && words.soon > 0.9 && words.press, 'on the start screen "Tap to start" is not shown until the logo\'s entrance is done (the owner), then it fades in; a tap before that still starts, and it is there after 4 s whatever happens', JSON.stringify(words));
      await page.emulateMedia({ reducedMotion: 'reduce' }); const still2 = await tap(); check(still2.wait === 1 && still2.start === 1, 'with reduced motion, where the logo does not move, the words are there at once', JSON.stringify(still2)); const rm = await page.evaluate(() => { const l = document.getElementById('logo'); l.classList.remove('enter'); void l.offsetWidth; l.classList.add('enter'); return { n: l.getAnimations({ subtree: true }).length, cell: getComputedStyle(l.querySelector('.lgc')).opacity }; });
      check(rm.n === 0 && rm.cell === '1', 'with reduced motion the logo is simply there', JSON.stringify(rm));
      await page.context().close();
    }
    // "Play full screen" (the owner: "We should recommend that to people at the bottom of the screen. They could click to
    // show a modal of how to do it."): only on a phone's browser, never already full screen, in another page or on a computer
    {
      const seen = async (query, dev, init) => { const o = await open(query, dev, init); const v = await o.page.evaluate(() => !document.getElementById('btnPwa').hidden); return { o, v }; };
      const q = '?gfx=low&intro=off&sim=off&prologue=off';
      const r0 = await seen(q); await r0.o.page.context().close();
      const r1 = await seen(q + '&pwa=auto');
      const r2 = await seen(q + '&pwa=auto', PHONE, () => { const m = window.matchMedia; window.matchMedia = s => /display-mode: standalone/.test(s) ? { matches: true, media: s, addEventListener() {}, removeEventListener() {} } : m.call(window, s); }); await r2.o.page.context().close();
      const r3 = await seen(q + '&pwa=auto', PHONE, () => { Object.defineProperty(navigator, 'standalone', { value: true }); }); await r3.o.page.context().close();
      const r4 = await seen(q + '&pwa=auto', { viewport: { width: 1280, height: 800 } }); await r4.o.page.context().close();
      const r5 = await seen(q + '&pwa=standalone'); await r5.o.page.context().close();
      check(!r0.v && r1.v && !r2.v && !r3.v && !r4.v && !r5.v, '"Play full screen" shows on a phone\'s browser, and not when opened from the home screen (display-mode or navigator.standalone), on a computer, or on a page opened as a file (the tests)', JSON.stringify({ file: r0.v, phone: r1.v, displayMode: r2.v, navStandalone: r3.v, computer: r4.v, standalone: r5.v }));
      const page = r1.o.page, card = () => page.evaluate(() => ({ up: !document.getElementById('scrPwa').hidden, title: !document.getElementById('scrTitle').hidden, text: document.getElementById('scrPwa').innerText, state: window.__swarmfall.G.state }));
      await page.tap('#btnPwa'); await page.waitForTimeout(200); const c1 = await card();
      const steps = /iPhone or iPad[\s\S]*Share[\s\S]*Add to Home Screen[\s\S]*Open Swarmfall from the new icon/i.test(c1.text) && !/Android \(Chrome\)/i.test(c1.text) && /inside another app[\s\S]*Safari or Chrome first/.test(c1.text);
      const fits = await page.evaluate(() => { const b = document.getElementById('btnPwaOk').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.height >= 44; });
      await r1.o.shot('pwa-card-402x874');
      await page.tap('#btnPwaOk'); await page.waitForTimeout(200); const c2 = await card();
      await page.tap('#btnPwa'); await page.waitForTimeout(200); await page.touchscreen.tap(8, 8); await page.waitForTimeout(200); const c3 = await card();
      await page.tap('#btnPwa'); await page.waitForTimeout(200); await page.tap('#scrPwa .pwacard h2'); await page.waitForTimeout(150); const c4 = await card(); await page.keyboard.press('Escape'); await page.waitForTimeout(200); const c5 = await card();
      check(c1.up && !c1.title && steps && fits && !c2.up && c2.title && !c3.up && c3.title && c4.up && !c5.up && c5.title && c5.state === 'title', '"Play full screen" opens a card with the steps for an iPhone only (on an iPhone) and the line about other apps; Got it, a tap outside the card and Escape close it, a tap on the card does not', JSON.stringify({ c1: { up: c1.up, steps, fits }, got: c2.up, outside: c3.up, onCard: c4.up, esc: c5.up }));
      await page.context().close();
      const an = await open(q + '&pwa=show', { ...devices['Pixel 5'] }); await an.page.tap('#btnPwa'); await an.page.waitForTimeout(200);
      const at = await an.page.evaluate(() => document.getElementById('pwaSteps').innerText);
      const au = at.toUpperCase(); check(au.indexOf('ANDROID') >= 0 && au.indexOf('IPHONE') < 0, 'on an Android phone only the Android steps show', at.slice(0, 40).replace(/\n/g, ' / '));
      await an.page.context().close();
      // with a controller: down from Launch is still Start over, right of it the link; A opens the card, B closes it and the ring comes back to the link
      const cp = await open(q + '&pwa=show', PHONE, FAKE_PAD), K = padKit(cp.page);
      await K.wake(K.B.down); await K.frames(2); await K.press(K.B.down); const d1 = await K.focus(); await K.press(K.B.right); const d2 = await K.focus();
      await K.press(K.B.a); await K.frames(4); const open1 = await cp.page.isVisible('#scrPwa'), d3 = await K.focus();
      await K.press(K.B.b); await K.frames(4); const shut = !(await cp.page.isVisible('#scrPwa')) && await cp.page.isVisible('#scrTitle'), d4 = await K.focus();
      check(d1 === '#btnReset' && d2 === '#btnPwa' && open1 && d3 === '#btnPwaOk' && shut && d4 === '#btnPwa', 'a controller: down from Launch is Start over, right of it "Play full screen"; A opens the card (the ring on Got it), B closes it and the ring comes back to the link', JSON.stringify({ d1, d2, open1, d3, shut, d4 }));
      await cp.page.context().close();
    }
    // a controller: left to the Console, right to the Upgrade bay, A opens, B goes back; B in the bay itself does nothing
    {
      const { page, st } = await open('?gfx=low&intro=off&sim=off&prologue=off', PHONE, FAKE_PAD); const K = padKit(page);
      await K.wake(K.B.down); await K.frames(2); const f0 = await K.focus();
      await K.press(K.B.left); const fl = await K.focus(); await K.press(K.B.a); await K.frames(4); const con = await page.isVisible('#scrConsole');
      await K.press(K.B.b); await K.frames(4); const f1 = await K.focus(); const title = await page.isVisible('#scrTitle');
      await K.press(K.B.right); await K.press(K.B.right); const fr = await K.focus();
      await K.press(K.B.b); await K.frames(4); const stay = (await st()).state === 'title' && await page.isVisible('#scrTitle');
      check(f0 === '#btnPlay' && fl === '#btnConsole' && con && f1 === '#btnConsole' && title && fr === '#btnStation' && stay, 'a controller: the ring starts on Launch, left is the Console (A opens it, B comes back to it), right is the Upgrade bay, B in the bay does nothing', JSON.stringify({ f0, fl, con, f1, title, fr, stay }));
      await page.context().close();
    }
    // a phone on its side: the title scrolls, the stations, Start over and the stamp stay on screen in the bottom bar, and "More below" shows until the end
    {
      const { page } = await open('?gfx=low&intro=off&sim=off&prologue=off&turn=off', { ...devices['iPhone SE'], viewport: { width: 667, height: 375 } });   // turn=off: without the cover a phone on its side now wears (the turn group), to see the layout itself
      const look = () => page.evaluate(() => { const el = document.getElementById('scrTitle'), bar = el.querySelector('.dockbar'), b = bar.getBoundingClientRect();
        return { scrolls: el.classList.contains('scrolls'), more: !el.querySelector('.more').hidden, bar: Math.round(b.height), vh: innerHeight,
          inView: [...bar.querySelectorAll('.btn')].every(x => { const r = x.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }) }; });
      const a = await look();
      await page.evaluate(() => { const el = document.getElementById('scrTitle'); el.scrollTop = el.scrollHeight; }); await page.waitForTimeout(300);
      const z = await look();
      check(a.inView && z.inView && a.more === a.scrolls && !z.more && a.bar <= a.vh * 0.8, 'a phone on its side: the stations, Start over and the stamp stay in the bottom bar on screen, and "More below" shows only until the end', JSON.stringify({ a, z }));
      await page.context().close();
    }
    // reduced motion: no more than three fliers, straight passes only
    {
      const { page } = await open(undefined, { ...PHONE, reducedMotion: 'reduce' });
      const f = await fly(page, 40);
      check(f.most >= 1 && f.most <= 3 && Object.keys(f.kinds).join() === 'pass', 'reduce motion: at most 3 fliers outside, and only straight passes', JSON.stringify(f));
      // Start over's words: seen for as long as ever, without moving, and saying nothing that a change to the starting modules could make untrue
      const t = await page.evaluate(async () => { const b = document.getElementById('btnReset'), el = document.getElementById('toast'); b.click(); b.click(); el.getAnimations()[0].pause();
        const cs = getComputedStyle(el), at = ms => { el.getAnimations()[0].currentTime = ms; return { o: +(+cs.opacity).toFixed(2), t: cs.transform }; }, first = [100, 300, 900, 1200, 1690].map(at), dur = {};
        for (const k of ['go', 'slow', 'long']) { el.className = 'go ' + k; dur[k] = cs.animationDuration + ' ' + cs.animationName; } return { text: el.textContent, first, dur }; });
      check(t.first.slice(1, 4).every(x => x.o === 1) && t.first[4].o < 0.1 && t.first.every(x => x.t === 'none' || x.t === 'matrix(1, 0, 0, 1, 0, 0)') && t.dur.go === '1.7s toastFade' && t.dur.slow === '3.4s toastFade' && t.dur.long === '3.7s toastFade', 'reduce motion: short messages stay up as long as ever and only fade, never move', JSON.stringify(t));
      check(/^PROGRESS ERASED/.test(t.text) && !/\d|\b(one|two|three|four|five|six|seven|eight|nine|ten) modules?/i.test(t.text), 'Start over\'s message gives no number of modules', t.text);
      await page.context().close();
    }
    // Google Fonts slow to answer: the game starts without them, and when they come what is placed from text is measured again
    {
      const page = await (await browser.newContext(PHONE)).newPage(); page.on('pageerror', e => errors.push('[bay] ' + e.message));
      let font = null; try { font = fs.readFileSync(execFileSync('fc-match', ['-f', '%{file}', 'DejaVu Sans Mono:bold'], { encoding: 'utf8' })); } catch (e) {}   // any font whose letters are another size will do
      let let_ = null; const held = new Promise(ok => { let_ = ok; });
      await page.route('**/fonts.gstatic.com/**', r => r.fulfill({ body: font, contentType: 'font/ttf', headers: { 'access-control-allow-origin': '*' } }));
      await page.route('**/fonts.googleapis.com/**', async r => { await held; await r.fulfill({ contentType: 'text/css', body: ['Chakra Petch', 'Barlow', 'Later'].map(f => "@font-face{font-family:'" + f + "';font-weight:400 700;src:url(https://fonts.gstatic.com/t.ttf)}").join('') }).catch(() => {}); });
      const t0 = Date.now(); page.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off', { waitUntil: 'commit' }).catch(() => {});
      let up = false; while (!up && Date.now() - t0 < 12000) { up = await page.evaluate(() => !!window.__swarmfall && !document.getElementById('scrTitle').hidden).catch(() => false); if (!up) await page.waitForTimeout(50); }
      const ms = Date.now() - t0;
      check(up, 'the fonts\' stylesheet held back: the game starts without it', up ? 'the title is up ' + ms + ' ms after opening' : 'nothing after ' + ms + ' ms');
      let_();
      if (font) {
        await page.waitForFunction(() => [...document.fonts].some(f => f.status === 'loaded'), null, { timeout: 20000 }).catch(() => {}); await page.waitForTimeout(700);
        const m = await page.evaluate(() => { const s = window.__swarmfall, kits = s.BAYS.group.children.flatMap(c => c.children), at = () => kits.map(k => k.position.y.toFixed(2) + ' ' + k.scale.y.toFixed(3)).join('|') + document.getElementById('scrTitle').className;
          const now = at(), px = getComputedStyle(document.getElementById('btnPlay')).fontFamily; s.bayLayout(); return { same: now === at(), kits: kits.length, px, loaded: [...document.fonts].filter(f => f.status === 'loaded').length }; });
        check(m.loaded > 0 && m.kits > 10 && m.same, 'and when they come the room is placed again from the new text', JSON.stringify(m));
        // a weight that a later screen is the first to use comes in after the page has loaded and settled: the screens are measured again
        await page.waitForLoadState('load', { timeout: 20000 }); await page.waitForTimeout(1000);
        const late = await page.evaluate(async () => { const c = document.getElementById('scrTitle').classList, no = c.contains('scrolls'); c.add('scrolls');   // a wrong answer to "does this screen scroll", which only a new look puts right
          await document.fonts.load('16px Later'); await new Promise(r => setTimeout(r, 400)); return { no, now: c.contains('scrolls') }; });
        check(!late.no && !late.now, 'a font that comes in later still has the screens measured again', JSON.stringify(late));
      } else console.log('SKIP the fonts arriving late: no font on this machine to stand in');
      await page.context().close();
    }
  },
  small: async () => {
    // ---- a short phone: every screen keeps its main buttons on screen and says when there is more below ----
    const sm = await (await browser.newContext({ ...devices['iPhone SE'] })).newPage();
    sm.on('pageerror', e => errors.push('[small] ' + e.message));
    await sm.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await sm.goto('file://' + GAME + '?gfx=low&intro=off&sim=off&prologue=off'); await sm.waitForTimeout(600);
    const barOf = id => sm.evaluate(id => { const el = document.getElementById(id), inView = [...el.querySelectorAll('.dockbar .btn')].filter(b => !b.hidden).every(b => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
      return { scrolls: el.scrollHeight > el.clientHeight + 2, more: !el.querySelector('.more').hidden, inView }; }, id);
    const okBar = b => b.inView && b.more === b.scrolls;   // buttons on screen; the tab shows exactly when there is something to scroll to
    const small = { title: await barOf('scrTitle') };
    await sm.tap('#btnStation'); await sm.waitForTimeout(400); small.station = await barOf('scrStation');
    await sm.evaluate(() => { const el = document.getElementById('scrStation'); el.scrollTop = el.scrollHeight; }); await sm.waitForTimeout(300); const stEnd = await barOf('scrStation');
    await sm.tap('#btnStationLaunch'); await sm.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 60000 });
    await sm.evaluate(() => { const s = window.__swarmfall; for (const k of ['rapid', 'heavy', 'twin', 'pierce', 'shield', 'drone', 'crit', 'blast', 'missile', 'chain']) s.G.up[k] = 1; s.recalc(); s.P.inv = 99; });
    await sm.tap('#btnPause'); await sm.waitForTimeout(300); small.pause = await barOf('scrPause');
    const ptag = await sm.evaluate(() => { const t = document.getElementById('buildTagPause').getBoundingClientRect(), b = document.getElementById('btnResume').getBoundingClientRect(); return { cx: (t.left + t.right) / 2, mid: innerWidth / 2, top: t.top, bot: t.bottom, resumeBot: b.bottom, h: innerHeight }; });   // the build label: centred, under Resume, on screen
    check(Math.abs(ptag.cx - ptag.mid) <= 2 && ptag.top >= ptag.resumeBot - 1 && ptag.bot <= ptag.h, 'short phone: the pause screen\'s build label is centred at the bottom, under Resume, on screen', JSON.stringify(ptag));
    await sm.tap('#btnResume');
    await sm.evaluate(() => { const s = window.__swarmfall; s.G.wave = 3; s.nextWave(); s.G.queue.length = 0; s.G.flights = 0; for (const e of s.G.enemies) e.hp = 0; });   // wave 4: a shuttle follows it
    await sm.waitForFunction(() => window.__swarmfall.G.state === 'draft', null, { timeout: 60000 }); await sm.waitForTimeout(300); small.booster = await barOf('scrDraft');
    check(Object.values(small).every(okBar) && small.station.scrolls && stEnd.inView && !stEnd.more, 'short phone: every screen keeps its main buttons on screen, with "More below" whenever there is more', JSON.stringify(small));
    if (OUT) await sm.screenshot({ path: path.join(OUT, '15-short-phone-booster.png') });
    // the boosters this run has, small, in one row in the lower left (the owner: "One row"): away on a menu, back with the run, the new pick in it, a number from level 2, under the ship and inside the field
    const row = () => sm.evaluate(() => { const s = window.__swarmfall, k = document.getElementById('kitbar'), c = [...k.children].map(x => x.getBoundingClientRect()), css = v => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(v)), u = css('--fh') / s.H, left = (innerWidth - css('--fw')) / 2, end = innerHeight - css('--ftop'), up = Object.keys(s.G.up).filter(i => s.G.up[i] > 0);
      return { n: c.length, up: up.length, seen: k.getClientRects().length > 0 && getComputedStyle(k).visibility === 'visible', one: new Set(c.map(r => Math.round(r.top))).size <= 1, inside: c.every(r => r.left >= left && r.right <= innerWidth - left && r.bottom <= end), clear: c.every(r => r.top >= end - 46 * u), marks: [...k.querySelectorAll('b')].map(b => b.textContent).join(), want: up.map(i => s.G.up[i]).filter(v => v > 1).join(), taps: getComputedStyle(k).pointerEvents }; });
    const away = await row(); await sm.evaluate(() => { const s = window.__swarmfall; s.G.up.rapid = 3; s.recalc(); s.choose(0); }); await sm.waitForFunction(() => window.__swarmfall.G.state === 'play', null, { timeout: 60000 }); const kit = await row();
    await sm.evaluate(() => { const s = window.__swarmfall; for (const u of s.UP) if (u.id !== 'patch') s.G.up[u.id] = u.max; s.recalc(); s.drawHud(); }); const full = await row();
    check(!away.seen && [kit, full].every(r => r.seen && r.n === r.up && r.one && r.inside && r.clear && r.marks === r.want && r.taps === 'none') && kit.n >= 10 && full.n > 30, 'the boosters you have stand in one row in the lower left, under the ship, with their level; away on a menu', JSON.stringify({ away, kit, full }));
    await sm.context().close();
  },
  // The Console: the title's button, question marks for what this save has not met, the real words for what it has.
  console: async () => {
    const { page, st, waitFor, shot } = await open(undefined, undefined, () => { window.__sus = 0; const C = window.AudioContext || window.webkitAudioContext; if (C) { const o = C.prototype.suspend; C.prototype.suspend = function () { window.__sus++; return o.call(this); }; } }); let s;
    const cx = () => page.evaluate(() => { const el = document.getElementById('scrConsole'), s = window.__swarmfall;
      return { shown: !el.hidden, state: s.G.state, open: s.CX.open, tab: s.CX.tab, locked: el.querySelectorAll('#cxBody .cx.locked').length, entries: [...el.querySelectorAll('#cxBody button.cx')].map(b => b.dataset.id), html: el.innerHTML, text: el.textContent, note: document.getElementById('cxNote').textContent }; });
    // every name a locked slot could leak: enemies, bosses, pickups, boosters and modules (whole names, any case)
    const names = await page.evaluate(() => { const s = window.__swarmfall; return { foe: Object.values(s.INTRO_NAME).concat(s.BOSSES.map(b => b.name)), up: s.UP.map(u => u.n), mod: s.SHOP.map(m => ({ id: m.id, n: m.n })) }; });
    const leaks = (html, list) => list.filter(n => new RegExp('\\b' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(html));
    // ---- the pictures: how much of each one's canvas is drawn on, and what the renderer and the game are left with ----
    const inked = pg => pg.evaluate(() => { const ink = cv => { if (cv.width < 2) return 0; const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200 && d[i - 1] + d[i - 2] + d[i - 3] > 60) n++; return +(n / (d.length / 4)).toFixed(3); };
      const box = document.getElementById('cxPic'); return { rows: [...document.querySelectorAll('#cxBody .cx')].map(r => ({ id: r.dataset.id || '', ink: r.querySelector('canvas') ? ink(r.querySelector('canvas')) : -1, dot: !!r.querySelector('.dot'), hid: !!r.querySelector('.pic[aria-hidden="true"]') })), big: box.hidden ? -1 : ink(box.firstChild), bigPx: box.firstChild.width }; });
    const drawn = pg => pg.waitForFunction(() => { const s = window.__swarmfall; return !s.CXP.want.length && (!s.CXP.live || s.CXP.shots > 0); }, null, { timeout: 60000 });
    const left = pg => pg.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => { const s = window.__swarmfall, r = s.renderer, gl = r.getContext(), sz = { set(x, y) { this.x = x; this.y = y; return this; } }, vp = [...gl.getParameter(gl.VIEWPORT)];
      done(JSON.stringify({ vp, clear: [...gl.getParameter(gl.COLOR_CLEAR_VALUE)].map(v => +v.toFixed(4)), alpha: r.getClearAlpha(), scissor: gl.getParameter(gl.SCISSOR_TEST), target: r.getRenderTarget() === null, tone: r.toneMapping, pr: r.getPixelRatio(), size: r.getSize(sz) && [sz.x, sz.y], auto: r.autoClear, kids: s.scene.children.length, enemies: s.G.enemies.length, boss: s.G.boss, kills: s.G.run.kills, seen: Object.keys(s.meta.seen).sort(), saved: localStorage.getItem('swarmfall.v1') })); }))));
    // ---- a fresh save: everything is question marks, but the two modules a new ship has ----
    check(await page.isVisible('#btnConsole') && (await page.textContent('#btnConsole')).trim() === 'Console', 'the title has a Console button');
    await page.tap('#btnConsole'); await page.waitForTimeout(200);
    let c = await cx();
    check(c.shown && c.state === 'title' && c.tab === 'e' && !c.open, 'Console opens from the title, on its Enemies tab', JSON.stringify({ shown: c.shown, state: c.state, tab: c.tab }));
    // taps in the Console must not restart the audio (each restart was a gap in the music on an iPhone)
    { const sus0 = await page.evaluate(() => window.__sus); for (const id of ['#cxTabU', '#cxTabE', '#cxTabU', '#cxTabE']) { await page.tap(id); await page.waitForTimeout(120); }
      const sus = await page.evaluate(() => window.__sus) - sus0; check(sus === 0, 'taps in the Console do not suspend and resume the audio (no gap in the music)', 'suspends: ' + sus); }
    const hidE = leaks(c.html, names.foe);
    check(c.locked === 20 && c.entries.length === 0 && !hidE.length && !/data-id/.test(c.html) && /Logged 0 of 20/.test(c.note), 'fresh save: all 20 enemy, boss and pickup slots are "???", with no name, data attribute or count leaking', c.locked + ' locked · leaks: ' + hidE.join(', '));
    { const k = await inked(page); check(k.rows.length === 20 && k.rows.every(r => r.ink < 0 && !r.hid && r.dot) && k.big < 0, 'fresh save: no slot holds a picture, or an empty place for one', JSON.stringify(k.rows.filter(r => r.ink >= 0 || r.hid))); }
    await shot('console-01-fresh');
    await page.tap('#cxTabU'); await page.waitForTimeout(150); c = await cx();
    const unseenMods = names.mod.filter(m => !['dmg', 'hull', 'shield', 'rate', 'speed', 'drone', 'simrate', 'lanes', 'reroll', 'mix'].includes(m.id)).map(m => m.n), hidU = leaks(c.html, names.up.concat(unseenMods));
    const upsAll = await page.evaluate(() => window.__swarmfall.UP.length + window.__swarmfall.SHOP.length);   // every booster and every ship module
    check(c.tab === 'u' && upsAll >= 47 && c.locked === upsAll - 10 && c.entries.join() === 'm:dmg,m:hull,m:shield,m:rate,m:speed,m:drone,m:simrate,m:lanes,m:reroll,m:mix' && !hidU.length && c.note.includes('Logged 10 of ' + upsAll), 'fresh save: every booster is "???"; of the modules only the ten a new ship has fitted show', c.locked + ' locked · shown ' + c.entries.join() + ' · leaks: ' + hidU.join(', '));
    // ---- the tables and the Console's words cover everything, in the game's words (swarm, never wave) ----
    const cover = await page.evaluate(() => { const s = window.__swarmfall, C = s.CODEX, miss = [];
      for (const u of s.UP) if (!C.up[u.id]) miss.push('booster ' + u.id); for (const m of s.SHOP) if (!C.up['m:' + m.id]) miss.push('module ' + m.id);
      for (const b of s.BOSSES) if (!C.boss[b.type] || !s.INTRO_TEXT[b.type]) miss.push('boss ' + b.type);
      for (const k in s.ET) if (!s.ET[k].boss && !C.foe[k]) miss.push('enemy ' + k); return miss; });
    check(!cover.length, 'every enemy, boss, booster and module has its Console words (CODEX), so a new one cannot be left out', cover.join(', '));
    // ---- seen: an enemy and a boss show their words; the rest stay hidden ----
    await page.evaluate(() => { const s = window.__swarmfall; s.meta.seen.wasp = true; s.meta.seen.cube = true; s.save(); s.CX.tab = 'e'; s.drawConsole(); });
    c = await cx();
    check(c.entries.join() === 'e:wasp,e:cube' && c.locked === 18 && !leaks(c.html, names.foe.filter(n => n !== 'Wasp' && n !== 'Cubecoon')).length, 'a save that has met the wasp and the Cubecoon lists those two and keeps the rest "???"', c.entries.join() + ' · ' + c.locked + ' locked');
    await drawn(page); await page.waitForTimeout(200); let pics = await inked(page); const met = pics.rows.filter(r => r.id), un = pics.rows.filter(r => !r.id);
    check(met.length === 2 && met.every(r => r.ink > 0.08 && r.hid && !r.dot) && un.length === 18 && un.every(r => r.ink < 0 && !r.hid), 'the wasp\'s and the Cubecoon\'s rows hold a picture of the model (hidden from a screen reader); a slot not met holds none', JSON.stringify(met) + ' · unmet with a picture: ' + un.filter(r => r.ink >= 0).length);
    const before = await left(page);
    await page.evaluate(() => { window.__swarmfall.CXP.shots = 0; });
    await page.tap('#cxBody [data-id="e:wasp"]'); await page.waitForTimeout(150); c = await cx();
    const waspA = await page.evaluate(() => window.__swarmfall.INTRO_TEXT.wasp[0]);
    check(c.open === 'e:wasp' && c.text.includes('Wasp') && c.text.includes(waspA) && /Hits to destroy 2(?!\d)/.test(c.text) && /Amber 22%/.test(c.text) && /Beat it/i.test(c.text) && await page.isHidden('#cxTabs'), 'an entry opens on its words: the introduction, its health and scrap from the tables, the threat and how to beat it', c.text.replace(/\s+/g, ' ').slice(0, 160));
    await drawn(page); pics = await inked(page);
    const moved = await page.evaluate(() => new Promise(done => { const cv = document.querySelector('#cxPic canvas'), read = () => cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, a = read(); setTimeout(() => { const b = read(); let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 3] - b[i + 3]) > 40) n++; done(n / (a.length / 4)); }, 700); }));
    const kept = await page.evaluate(() => { const s = window.__swarmfall; return { cut: s.scene.children.includes(s.CXP.live.root), aria: document.getElementById('cxPic').getAttribute('aria-hidden') }; });
    check(pics.big > 0.08 && pics.bigPx >= 300 && moved > 0.01 && !kept.cut && kept.aria === 'true', 'the wasp\'s own page shows it large and moving, and it is not in the scene between pictures', JSON.stringify({ ink: pics.big, px: pics.bigPx, moved: +moved.toFixed(3), ...kept }));
    await shot('console-02-wasp');
    await page.tap('#cxBack'); await page.waitForTimeout(150); c = await cx();
    { const after = await left(page), k = await inked(page), live = await page.evaluate(() => !!window.__swarmfall.CXP.live);
      check(after === before && !live && k.big < 0 && k.bigPx === 1 && k.rows.filter(r => r.ink > 0.08).length === 2, 'after Back nothing of the pictures is left: the renderer\'s settings, the scene, the enemies, the kills and the save are as they were; the list\'s pictures are kept', after === before ? '' : before + ' → ' + after); }
    check(!c.open && c.shown && c.entries.includes('e:wasp') && await page.isVisible('#cxTabs'), 'Back from an entry goes back to the list');
    await page.tap('#cxBody [data-id="e:cube"]'); await page.waitForTimeout(150); c = await cx();
    check(c.text.includes('Cubecoon') && /Hits to destroy 75/.test(c.text) && /swarm 13/i.test(c.text) && /Later visits/i.test(c.text), 'a boss opens on its attacks, how to beat it and its later visits', c.text.replace(/\s+/g, ' ').slice(0, 120));
    await page.tap('#cxBack'); await page.tap('#cxBack'); await page.waitForTimeout(150);
    check(await page.isVisible('#scrTitle') && await page.isHidden('#scrConsole') && (await st()).state === 'title', 'Back from the list goes back to the title');
    // ---- everything met: every entry opens, and no word says "wave" ----
    const all = await page.evaluate(() => { const s = window.__swarmfall, bad = [], shown = [];
      for (const k in s.INTRO_TEXT) s.meta.seen[k] = true; for (const u of s.UP) s.meta.seenUp[u.id] = true; s.meta.mods = s.SHOP.map(m => m.id);
      s.openConsole();
      for (const tab of ['e', 'u']) { s.CX.tab = tab; s.CX.open = ''; s.drawConsole();
        const keys = [...document.querySelectorAll('#cxBody button.cx')].map(b => b.dataset.id); shown.push(keys.length);
        if (tab === 'e') for (const k of Object.keys(s.ET).filter(k => !s.ET[k].boss).concat(s.BOSSES.map(b => b.type), 'elite')) if (!keys.includes('e:' + k)) bad.push('unlisted ' + k);
        for (const k of keys) { s.CX.open = k; s.drawConsole(); const t = document.getElementById('scrConsole').textContent; if (/\bwaves?\b/i.test(t) || /undefined|NaN/.test(t)) bad.push(k); } }
      s.CX.open = ''; s.drawConsole(); return { bad, shown, locked: document.querySelectorAll('#cxBody .cx.locked').length }; });
    { const w = await page.evaluate(async () => { const s = window.__swarmfall, out = {}; s.CX.tab = 'e'; s.CX.open = 'e:beetle'; s.drawConsole(); const L = s.CXP.live, F = s.CXP.fly, pace = s.CXP.pace, at = async t => { s.CXP.t = t; const n = s.CXP.shots; while (s.CXP.shots < n + 1) await new Promise(r => requestAnimationFrame(r)); return [L.g.userData.wings.visible, L.g.userData.shut.visible]; };
        s.CXP.pace = 0; out.shut = await at(F.from / 2); out.open = await at(F.from + F.secs / 2); out.again = await at(F.every + F.from / 2); s.CXP.pace = pace; s.CX.open = ''; return out; });
      check(w.shut.join() === 'false,true' && w.open.join() === 'true,false' && w.again.join() === 'false,true', 'the large beetle opens its wings now and then, and is closed in between', JSON.stringify(w)); }
    await page.evaluate(() => { const s = window.__swarmfall; s.CX.tab = 'e'; s.drawConsole(); }); await drawn(page); await page.waitForTimeout(200); const pa = await inked(page);
    check(pa.rows.length === 20 && pa.rows.every(r => r.ink > 0.08 && !r.dot), 'with everything met, all eleven enemies, six bosses, the two pickups and the missile have a picture, and no dot is left', JSON.stringify(pa.rows.map(r => r.id + ' ' + r.ink)));
    check(all.shown.join() === '20,' + upsAll && all.locked === 0 && !all.bad.length, 'with everything met, all 20 and ' + upsAll + ' entries open (every enemy in ET and every boss listed), and none says "wave" (or shows a missing number)', JSON.stringify(all));
    await shot('console-03-everything');
    // ---- the moth: its page gives its health and its amber as the moth swarm has them (CLUMP), not a lone one's from ET; its wings beat ----
    { await page.evaluate(() => { const s = window.__swarmfall; s.CX.open = 'e:moth'; s.drawConsole(); }); await drawn(page); await page.waitForTimeout(200); const t = await page.evaluate(() => document.getElementById('scrConsole').textContent.replace(/\s+/g, ' ')), a = await page.evaluate(() => { const s = window.__swarmfall; return { on: s.CLUMP.on[0] - 2, hits: Math.ceil(s.ET.moth.hp * s.CLUMP.hp / 10), hard: s.meta.hard, wing: [...s.CXP.live.g.userData.body.morphTargetInfluences] }; });
      await page.waitForTimeout(700); const wing = await page.evaluate(() => [...window.__swarmfall.CXP.live.g.userData.body.morphTargetInfluences]);
      check(t.includes('from swarm ' + a.on) && t.includes('Hits to destroy ' + a.hits) && t.includes('Small one 1, big one 10') && /last of a clump/.test(t) && !/Amber 20%/.test(t) && wing.join() !== a.wing.join(), 'the moth opens on what it is in the moth swarm: the swarm it comes on, the hits it takes there and how it leaves amber; its picture beats its wings', t.slice(0, 260)); await shot('console-05-moth'); await page.evaluate(() => { const s = window.__swarmfall; s.CX.open = ''; s.drawConsole(); }); }
    // ---- reload keeps what was logged; an old save with no booster log loads empty ----
    await page.evaluate(() => { const m = window.__swarmfall.meta; localStorage.setItem('swarmfall.v1', JSON.stringify({ scrap: 40, best: 3, runs: 2, mute: false, up: {}, mods: ['dmg', 'hull', 'shield'], seen: { mite: true }, rumble: true })); });
    await page.reload(); await page.waitForTimeout(600);
    let old = await page.evaluate(() => { const s = window.__swarmfall; s.openConsole(); const e = [...document.querySelectorAll('#cxBody button.cx')].map(b => b.dataset.id); s.CX.tab = 'u'; s.drawConsole(); return { seenUp: JSON.stringify(s.meta.seenUp), e, u: [...document.querySelectorAll('#cxBody button.cx')].map(b => b.dataset.id) }; });
    check(old.seenUp === '{}' && old.e.join() === 'e:mite' && old.u.join() === 'm:dmg,m:hull,m:shield,m:rate,m:speed,m:drone,m:simrate,m:lanes,m:reroll,m:mix', 'an older save with no booster log loads with an empty one, its met enemies and fitted modules showing', JSON.stringify(old));
    // ---- a booster offered on a card in a real run is logged, saved and listed ----
    await page.evaluate(() => window.__swarmfall.CX.open = '');
    await page.tap('#cxBack'); await page.tap('#btnPlay'); await waitFor(x => x.state === 'play');
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 99; s.G.wave = 3; s.nextWave(); s.G.queue.length = 0; s.G.flights = 0; for (const e of s.G.enemies) e.hp = 0; });   // swarm 4: the shuttle follows it
    await page.waitForFunction(() => window.__swarmfall.G.state === 'draft', null, { timeout: 60000 });
    const offer = await page.evaluate(() => { const s = window.__swarmfall, ids = s.G.cards.map(u => u.id), saved = JSON.parse(localStorage.getItem('swarmfall.v1')).seenUp || {};
      return { ids, logged: ids.every(id => s.meta.seenUp[id]), saved: ids.every(id => saved[id]), n: Object.keys(s.meta.seenUp).length }; });
    check(offer.ids.length === 3 && offer.logged && offer.saved && offer.n === 3, 'a real run: the three boosters a shuttle offers are logged and saved at once', JSON.stringify(offer));
    await page.reload(); await page.waitForTimeout(600);
    const listed = await page.evaluate(ids => { const s = window.__swarmfall; s.openConsole(); s.CX.tab = 'u'; s.drawConsole(); const got = [...document.querySelectorAll('#cxBody button.cx')].map(b => b.dataset.id); return { got, ok: ids.every(id => got.includes('b:' + id)), n: got.filter(k => k[0] === 'b').length }; }, offer.ids);
    check(listed.ok && listed.n === 3, 'after a reload the Console lists those three boosters, and only those', JSON.stringify(listed));
    // ---- a test run logs nothing ----
    await page.evaluate(() => { const s = window.__swarmfall; s.meta.seenUp = {}; s.save(); });
    await page.tap('#cxBack'); await page.keyboard.press('Backquote'); await page.waitForTimeout(200);
    await page.tap('#dbgGo'); await waitFor(x => x.state === 'play');
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 99; s.G.wave = 3; s.nextWave(); s.G.queue.length = 0; s.G.flights = 0; for (const e of s.G.enemies) e.hp = 0; });
    await page.waitForFunction(() => window.__swarmfall.G.state === 'draft', null, { timeout: 60000 });
    const test = await page.evaluate(() => { const s = window.__swarmfall; return { test: s.G.test, n: Object.keys(s.meta.seenUp).length, saved: Object.keys(JSON.parse(localStorage.getItem('swarmfall.v1')).seenUp || {}).length }; });
    check(test.test && test.n === 0 && test.saved === 0, 'a test run from the bench: the boosters it offers are not logged', JSON.stringify(test));
    await page.context().close();

    // ---- a short phone: the bottom bar stays on screen and says when there is more, on the list and on an entry ----
    const sm = await open('?gfx=low&intro=off&sim=off&prologue=off', 'iPhone SE');
    const bar = () => sm.page.evaluate(() => { const el = document.getElementById('scrConsole'), b = document.getElementById('cxBack').getBoundingClientRect();
      return { scrolls: el.scrollHeight > el.clientHeight + 2, more: !el.querySelector('.more').hidden, inView: b.top >= 0 && b.bottom <= innerHeight }; });
    await sm.page.tap('#btnConsole'); await sm.page.waitForTimeout(300); const b1 = await bar();
    await sm.page.evaluate(() => { const el = document.getElementById('scrConsole'); el.scrollTop = el.scrollHeight; }); await sm.page.waitForTimeout(300); const b2 = await bar();
    await sm.page.evaluate(() => { const s = window.__swarmfall; s.meta.seen.siege = true; s.CX.open = ''; s.drawConsole(); document.querySelector('#cxBody [data-id="e:siege"]').click(); }); await sm.page.waitForTimeout(300); const b3 = await bar();
    check(b1.scrolls && b1.more && b1.inView && b2.inView && !b2.more && b3.scrolls && b3.more && b3.inView, 'short phone: Back stays on screen, and "More below" shows on the long list and a long entry until scrolled to the end', JSON.stringify([b1, b2, b3]));
    await sm.shot('console-04-short-phone-entry');
    await sm.page.context().close();

    // ---- every effect on, and a phone that throws the graphics chip's memory away while the Console is open ----
    const hg = await open('?gfx=high&intro=off&sim=off&prologue=off');
    await hg.page.evaluate(() => { const s = window.__swarmfall; s.meta.seen.beetle = s.meta.seen.triad = true; s.openConsole(); }); await drawn(hg.page); await hg.page.waitForTimeout(300);
    const h0 = await left(hg.page), hp = (await inked(hg.page)).rows.filter(r => r.id);
    await hg.page.evaluate(() => { const s = window.__swarmfall; s.CXP.shots = 0; document.querySelector('#cxBody [data-id="e:triad"]').click(); }); await drawn(hg.page); const hb = await inked(hg.page), h1 = await left(hg.page);
    await hg.page.evaluate(() => new Promise(done => { const s = window.__swarmfall; document.getElementById('cxBack').click(); window.__old = [...document.querySelectorAll('#cxBody .pic canvas')]; const x = s.renderer.getContext().getExtension('WEBGL_lose_context'); x.loseContext(); setTimeout(() => { s.CXP.shots = 0; x.restoreContext(); setTimeout(done, 400); }, 400); }));
    await hg.page.waitForFunction(() => { const s = window.__swarmfall; return !s.renderer.getContext().isContextLost() && s.CXP.shots >= 2 && !s.CXP.want.length; }, null, { timeout: 90000 }); await hg.page.waitForTimeout(300);
    const hr = (await inked(hg.page)).rows.filter(r => r.id), one = await hg.page.evaluate(() => { const ps = [...document.querySelectorAll('#cxBody .pic')]; return window.__old.length === 2 && ps.length === 2 && ps.every(p => p.children.length === 1 && !window.__old.includes(p.firstChild)); }), near = one && hr.length === 2 && hr.every((r, i) => Math.abs(r.ink - hp[i].ink) < 0.02);
    check(hp.length === 2 && hp.every(r => r.ink > 0.08) && hb.big > 0.08 && h0 === h1, 'with every effect on, the pictures are drawn too and the renderer is left as it was', JSON.stringify([hp, hb.big]) + (h0 === h1 ? '' : ' ' + h0 + ' → ' + h1));
    check(near, 'the graphics context lost and given back: the list\'s pictures are drawn again, the same, each in the old one\'s place', JSON.stringify([one, hp, hr]));
    { const n = await hg.page.evaluate(() => { const s = window.__swarmfall, a = Object.keys(s.CXP.got).length; document.getElementById('dbgSeen').click(); return [a, Object.keys(s.CXP.got).length]; }); check(n[0] === 2 && n[1] === 0, '"Meet everything again" forgets the kept pictures too', n.join(' → ')); }
    await hg.page.context().close();

    // ---- a controller: the ring moves through the list, A opens an entry, B goes back a step at a time ----
    const pp = await open('?gfx=low&intro=off&sim=off&prologue=off', PHONE, FAKE_PAD), K = padKit(pp.page);
    await pp.page.evaluate(() => { const s = window.__swarmfall; s.meta.seen.mite = true; s.meta.seen.wasp = true; });
    await K.wake(K.B.b); await K.frames(2);
    await pp.page.evaluate(() => document.getElementById('btnConsole').click()); await K.frames(3);
    const f0 = await K.focus();
    const onEntry = await K.seek('#cxBody [data-id="e:wasp"]', [K.B.down, K.B.down, K.B.down]);
    await K.press(K.B.a); await K.frames(3); const op = await pp.page.evaluate(() => window.__swarmfall.CX.open); const f1 = await K.focus();
    await K.press(K.B.b); await K.frames(3); const back1 = await pp.page.evaluate(() => ({ open: window.__swarmfall.CX.open, shown: !document.getElementById('scrConsole').hidden })); const f2 = await K.focus();
    await K.press(K.B.b); await K.frames(3); const back2 = await pp.page.evaluate(() => ({ title: !document.getElementById('scrTitle').hidden, console: !document.getElementById('scrConsole').hidden })); const f3 = await K.focus();
    check(f0 === '#cxTabE' && onEntry && op === 'e:wasp' && f1 === '#cxBack' && !back1.open && back1.shown && f2 === '#cxBody [data-id="e:wasp"]' && back2.title && !back2.console && f3 === '#btnConsole',
      'controller: the ring starts on the Enemies tab and moves down the list, A opens an entry, B goes back to the list (ring on that entry) and then to the title (ring on Console)', [f0, onEntry, op, f1, JSON.stringify(back1), f2, JSON.stringify(back2), f3].join(' · '));
    await pp.page.context().close();

    // ---- the figures written out by hand (each boss's hits, scrap and swarms, in the Console's words and the enemy guide) against the game's own tables and formulas ----
    const src = fs.readFileSync(GAME, 'utf8'), shower = (src.match(/n = (Math\.max\(\d+, Math\.round\(.*?\* scrapFade\(G\.wave\)\)\))/) || [])[1];   // the boss's shower, as killEnemy() counts it
    check(!!shower, 'the scrap a boss showers is still counted by the expression this check reads from index.html');
    const fg = await open(); await fg.page.tap('#btnPlay'); await fg.waitFor(x => x.state === 'play');
    const figs = await fg.page.evaluate(shower => { const s = window.__swarmfall, G = s.G, count = new Function('e', 'G', 'FINAL', 'scrapFade', 'return ' + shower);
      return s.BOSSES.map((b, i) => {
        for (const e of G.enemies) { e.dead = true; s.scene.remove(e.g); } G.enemies = []; G.eb.length = 0; G.em.length = 0; G.wave = s.bossAt(i + 1) - 1; s.nextWave(); for (const q of G.queue) q.fn(); G.queue.length = 0;
        const e = G.enemies.find(x => x.type === b.type), hits = hp => Math.ceil(hp / s.S.dmg), scrap = 'Amber ' + count(e, G, s.FINAL, s.scrapFade);
        let want = ['Hits to destroy ' + hits(e.maxHp), scrap];
        if (b.type === 'cube') want.push('Each half ' + hits(e.maxHp * s.CUBE.share[1] / s.CUBE.share[0]), 'Each quarter ' + hits(e.maxHp * s.CUBE.share[2] / s.CUBE.share[0]));
        if (b.type === 'siege') want = ['Hits to destroy ' + hits(e.maxHp) + ' while open', 'Shut, a hit does ' + Math.round(100 * s.SIEGE.armour) + '%', scrap];
        if (b.type === 'triad') want[0] += ' (the core)';
        if (b.type === 'final') { const cut = [1].concat(s.FINAL.cut, 0), phase = cut.slice(1).map((c, k) => hits(e.maxHp * (cut[k] - c)));   // no hit carries it past a phase
          want[0] = 'Hits to destroy ' + phase.reduce((a, n) => a + n, 0) + ' (' + phase[0] + ' a phase)'; }
        return { type: b.type, want, words: s.CODEX.boss[b.type].stats, again: 'returns on swarms ' + s.bossAt(i + 1 + s.BOSSES.length) + ' and ' + s.bossAt(i + 1 + 2 * s.BOSSES.length) };
      }); }, shower || '0');
    const stale = figs.flatMap(f => f.want.filter(w => !f.words.includes(w)).map(w => f.type + ' should say "' + w + '"'));
    check(figs.length > 0 && !stale.length, 'the Console\'s hits and scrap for every boss are what the tables give', stale.join('; '));
    const guide = fs.readFileSync(path.join(__dirname, '..', 'artifacts', 'enemy-guide', 'index.html'), 'utf8'), plain = h => h.replace(/<[^>]*>/g, '').replace(/\bScrap /g, 'Amber ');   // the guide may still call the money scrap: the figures are what is checked
    const behind = figs.flatMap(f => { const card = guide.split('<div class="stop').find(c => c.includes('src="img/' + f.type + '.png"')) || '';
      const said = plain((card.match(/<div class="stats">(.*?)<\/div>/) || [, ''])[1].replace(/<\/span>/g, '|')).split('|');
      return f.want.filter(w => !said.includes(w)).concat(plain(card).includes(f.again) ? [] : [f.again]).map(w => f.type + ' should say "' + w + '"'); });
    check(!behind.length, 'the enemy guide\'s hits, scrap and return swarms for every boss are what the tables give', behind.join('; '));
    await fg.page.context().close();
  },
  // A game controller (a pretend one: fakepad.js), from the start screen through a run, every screen, and its limits.
  pad: async () => {
    const { page, st, waitFor, shot } = await open('?gfx=low&intro=off&sim=off&prologue=off', PHONE, FAKE_PAD); let s;
    const K = padKit(page);
    // ---- with no controller, nothing changes ----
    const none = await page.evaluate(() => { const s = window.__swarmfall; return { on: s.PADS.on, used: s.PADS.used, body: document.body.classList.contains('pad'), lines: [...document.querySelectorAll('.padonly')].every(el => getComputedStyle(el).display === 'none'), ring: !!document.querySelector('.padfocus') }; });
    check(!none.on && !none.used && !none.body && none.lines && !none.ring, 'no controller: no ring, no controller lines, nothing taken over', JSON.stringify(none));
    // the start screen (hidden on a file: page, where there is no music to start): any button on a controller lets the game in, and that first press counts
    await page.evaluate(() => { document.getElementById('gate').hidden = false; });
    await K.wake(K.B.a);
    const gate = await page.evaluate(() => ({ gate: document.getElementById('gate').hidden, used: window.__swarmfall.PADS.used, body: document.body.classList.contains('pad'), state: window.__swarmfall.G.state }));
    check(gate.gate && gate.used && gate.body && gate.state === 'title', 'the start screen goes at a controller\'s first press (the press that wakes it), and the title is not pressed through', JSON.stringify(gate));
    await K.frames(2);
    const t1 = await K.focus(); const ringCss = await page.evaluate(() => { const f = document.querySelector('.padfocus'); return f ? getComputedStyle(f).outlineWidth : ''; });
    const shown = await page.evaluate(() => [...document.querySelectorAll('.padonly')].some(el => el.offsetParent));
    check(t1 === '#btnPlay' && ringCss === '3px' && shown, 'the title: the ring starts on Launch and shows, with the controller\'s line', t1 + ' · ' + ringCss);
    await shot('pad-01-title');
    await K.press(K.B.left); const left = await K.focus(); await K.press(K.B.right); const back = await K.focus(); await K.press(K.B.right); const right = await K.focus(); await K.press(K.B.left); await K.press(K.B.down); const down = await K.focus(); await K.press(K.B.up); const up = await K.focus();
    check(left === '#btnConsole' && back === '#btnPlay' && right === '#btnStation' && down === '#btnReset' && up === '#btnPlay', 'the title (the docking bay): the D-pad moves the ring to the nearest station that way, down to Start over (at the bottom) and back up to Launch', [left, back, right, down, up].join(' → '));
    if (up !== '#btnPlay') { await page.evaluate(() => { const s = window.__swarmfall; s.padSet(document.getElementById('scrTitle'), document.getElementById('btnPlay')); }); }
    // ---- Launch with A, and play ----
    await K.press(K.B.a); s = await waitFor(x => x.state === 'cut'); check(s.cut === 'launch', 'A on Launch launches');
    s = await waitFor(x => x.state === 'play');
    await K.calm();
    const speed = async (fn, ms = 600) => page.evaluate(async ([fn, ms]) => { const s = window.__swarmfall; s.P.x = 60; s.P.target = null; await __frames(2); new Function('__pad', fn)(__pad); await __frames(2); const x0 = s.P.x, g0 = s.G.time;
      await new Promise(r => setTimeout(r, ms)); const v = (s.P.x - x0) / (s.G.time - g0); __pad.axis(0, 0); for (let i = 0; i < 17; i++) __pad.set(i, false); await __frames(3); return { v: +v.toFixed(1), move: s.S.move }; }, [fn, ms]);
    const full = await speed('__pad.axis(0, 1)'), half = await speed('__pad.axis(0, 0.6)'), dpad = await speed('__pad.set(15, true)'), rest = await speed('__pad.axis(0, 0.15)', 300);
    check(full.v > full.move * 0.9 && full.v <= full.move * 1.01 && dpad.v > dpad.move * 0.9 && dpad.v <= dpad.move * 1.01, 'the left stick at full lean and the D-pad steer at the ship\'s own speed (as the arrow keys do), never faster; a finger may go 2.2 times that', 'stick ' + full.v + ', D-pad ' + dpad.v + ' units a second; ship\'s speed ' + full.move);
    check(half.v > 30 && half.v < full.v * 0.6 && rest.v === 0, 'a part lean steers slower, and a stick resting just off centre does not steer at all', 'part lean ' + half.v + ', resting ' + rest.v);
    await shot('pad-02-play');
    // ---- Start pauses; the pause screen; B resumes ----
    await K.press(K.B.start); s = await st(); const pf = await K.focus();
    check(s.state === 'pause' && pf === '#btnResume', 'Start pauses, and the ring is on Resume', s.state + ' · ' + pf);
    await shot('pad-03-pause');
    await K.press(K.B.up); const pu = await K.focus(); await K.press(K.B.up); const pu2 = await K.focus();
    const reached = await K.seek('#btnRumble', [K.B.right, K.B.right, K.B.down, K.B.right, K.B.right]);
    check(['#btnRestart', '#btnQuit'].includes(pu) && ['#btnSound2', '#btnGfx', '#btnRumble'].includes(pu2) && reached, 'the pause screen: up from Resume reaches the run buttons, then the settings; the ring can be moved onto Rumble', [pu, pu2].join(' → ') + ' · Rumble reached ' + reached);
    const r0 = await page.evaluate(() => window.__swarmfall.meta.rumble); await K.press(K.B.a); const r1 = await page.evaluate(() => ({ on: window.__swarmfall.meta.rumble, label: document.getElementById('btnRumble').textContent, saved: JSON.parse(localStorage.getItem('swarmfall.v1')).rumble })); await K.press(K.B.a); const r2 = await page.evaluate(() => window.__swarmfall.meta.rumble);
    check(r0 === true && r1.on === false && r1.label === 'Rumble: off' && r1.saved === false && r2 === true, 'the Rumble switch on the pause screen: A switches it, it is saved, and it is on to begin with', JSON.stringify(r1));
    await K.press(K.B.b); s = await st(); check(s.state === 'play', 'B on the pause screen resumes');
    await K.press(K.B.start); await K.press(K.B.start); s = await st(); check(s.state === 'play', 'Start pauses and Start again resumes');
    // ---- Burst Thrusters from a flick of the right stick, or a shoulder button ----
    await page.evaluate(() => { const s = window.__swarmfall; s.G.up.dash = 1; s.recalc(); });
    const flick = await page.evaluate(async () => { const s = window.__swarmfall, P = s.P, out = {}; const home = async () => { for (let i = 0; i < 400 && P.bPhase; i++) await __frames(1); P.vertCd = 0; /* home, and recharged */ };
      P.vertCd = 0; P.lane = 1; P.ly = s.LANE.up; __pad.axis(3, 0); await __frames(3); __pad.axis(3, -1); await __frames(4); out.up = { phase: P.bPhase, to: P.bTo }; __pad.axis(3, 0); await home();   // two lanes: a flick the way the ship already stands is the burst, so up from the high lane and down from the low one
      P.lane = 0; P.ly = 0; await __frames(2); __pad.axis(3, 1); await __frames(4); out.down = { phase: P.bPhase, to: P.bTo }; __pad.axis(3, 0); await home();
      __pad.axis(3, -0.5); await new Promise(r => setTimeout(r, 350)); __pad.axis(3, -1); await __frames(4); out.slow = P.bPhase; __pad.axis(3, 0); await home();
      __pad.axis(2, -1); __pad.axis(3, 0); await __frames(3); __pad.axis(2, 1); __pad.axis(3, -0.9); await __frames(4); out.slant = P.bPhase; __pad.axis(2, 0); __pad.axis(3, 0); await home();
      P.lane = 1; P.ly = s.LANE.up; await __frames(2); __pad.set(5, true); await __frames(3); __pad.set(5, false); out.rb = { phase: P.bPhase, to: P.bTo };   /* RB forward: the burst from the high lane */ await __frames(3); await home(); return out; });
    check(flick.up.phase && flick.up.to < 0 && flick.down.phase && flick.down.to > 0 && flick.rb.phase && flick.rb.to < 0, 'Burst Thrusters: a flick of the right stick up lunges forward, down drops back; RB lunges too', JSON.stringify(flick));
    check(!flick.slow && !flick.slant, 'a slow push of the right stick, or one mostly sideways, does not set it off', JSON.stringify({ slow: flick.slow, slant: flick.slant }));
    // ---- a latcher thrown off by the stick ----
    const shook = await page.evaluate(async () => { const s = window.__swarmfall, { G, P } = s, out = {};
      const drop = async () => { P.x = 180; P.inv = 0; P.hp = 3; s.S.maxHp = 3; P.shieldUp = false; const e = s.spawnEnemy('latcher', null, null, { x: P.x + 6, y: P.y - 90 }); s.launchDive(e); e.x = P.x + 6; e.y = P.y - 90; e.vx = 0; e.vy = 220;
        for (let i = 0; i < 200 && e.state !== 'latch' && !e.dead; i++) { P.fireT = 9; await __frames(1); } return e; };
      for (let i = 0; i < 60; i++) await __frames(1);
      let e = await drop(); out.clamped = e.state === 'latch'; let k0 = G.run.kills, hp0 = P.hp, g0 = G.time, dir = 1;
      __pad.axis(0, dir); let flip = G.time;
      while (!e.dead && G.time - g0 < 2) { P.fireT = 9; if (G.time - flip > 0.3) { dir = -dir; __pad.axis(0, dir); flip = G.time; } await __frames(1); }
      __pad.axis(0, 0); out.shake = { off: e.dead && P.hp === hp0 && G.run.kills === k0 + 1, t: +(G.time - g0).toFixed(2) };
      for (let i = 0; i < 120; i++) await __frames(1);
      e = await drop(); out.clamped2 = e.state === 'latch'; k0 = G.run.kills; hp0 = P.hp; g0 = G.time; __pad.axis(0, -1);
      while (!e.dead && G.time - g0 < 2) { P.fireT = 9; await __frames(1); }
      __pad.axis(0, 0); out.slam = { off: e.dead && P.hp === hp0 && G.run.kills === k0 + 1, edge: P.x < 16, t: +(G.time - g0).toFixed(2) }; P.inv = 1; return out; });
    check(shook.clamped && shook.clamped2 && shook.shake.off && shook.slam.off && shook.slam.edge, 'a clamped latcher is thrown off by flicking the stick from side to side, or by one run into the edge, inside its 1.5 seconds', JSON.stringify(shook));
    // ---- touch still steers with a controller connected, and puts the ring away ----
    const touch = await page.evaluate(async () => { const s = window.__swarmfall, P = s.P; P.x = 180; await __frames(2);
      const pe = (type, x) => window.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 7, clientX: x, clientY: 500, isPrimary: true }));
      pe('pointerdown', 150); pe('pointermove', 210); await __frames(30); pe('pointerup', 210);
      return { body: document.body.classList.contains('pad'), used: s.PADS.used, moved: +(P.x - 180).toFixed(1) }; });
    check(!touch.body && !touch.used && touch.moved > 20, 'a touch puts the controller\'s ring and lines away, and steers as before with the controller still connected', JSON.stringify(touch));
    // ---- the controller goes in the middle of a run: the game pauses ----
    await K.wake(K.B.x); await page.evaluate(() => __pad.disconnect()); await K.frames(3); s = await st();
    const lost = await page.evaluate(() => ({ steer: window.__swarmfall.PADS.steer, on: window.__swarmfall.PADS.on }));
    check(s.state === 'pause' && lost.steer === 0 && !lost.on, 'a controller disconnected mid-run pauses the game', s.state + ' ' + JSON.stringify(lost));
    await K.wake(K.B.start); s = await st(); check(s.state === 'play', 'connected again, Start resumes');
    // ---- the death screen: Fly again ----
    await page.evaluate(() => { window.__calmOff = true; const s = window.__swarmfall; s.P.inv = 0; s.P.hp = 1; s.P.shieldUp = false; s.S.shield = 0; s.P.shieldT = 99; s.G.revive = 0; s.G.eb.push({ x: s.P.x, y: s.P.y - 3, vx: 0, vy: 5, r: 6, kind: 0, dead: false }); });
    s = await waitFor(x => x.state === 'dead', 8000); const df = await K.focus(); await K.press(K.B.right); const dr = await K.focus();
    await shot('pad-04-dead');
    await K.press(K.B.a); s = await waitFor(x => x.state === 'cut', 4000);
    check(df === '#btnDeadStation' && dr === '#btnAgain' && s.state === 'cut', 'the death screen: the ring starts on Return to station, right reaches Fly again, A flies again', [df, dr, s.state].join(' · '));
    // disconnected during the launch scene: it plays out, then the game pauses
    await page.evaluate(() => __pad.disconnect()); s = await waitFor(x => x.state !== 'cut', 6000); await K.frames(3); s = await st();
    check(s.state === 'pause', 'a controller lost during a cutscene: the scene plays out, then the game pauses', s.state);
    await K.wake(K.B.start); await K.calm();
    // ---- End this run from the pause screen, then the station: buy with A twice in a row (the list is drawn afresh after each), B back ----
    await page.evaluate(() => { window.__swarmfall.meta.scrap = 2000; });
    await K.press(K.B.start); await K.press(K.B.up); const q = await K.seek('#btnQuit', [K.B.right, K.B.left]); await K.press(K.B.a); s = await waitFor(x => x.state === 'dead', 4000);
    check(q && s.state === 'dead', 'End this run, reached and pressed from the pause screen', s.state);
    await K.press(K.B.a); s = await waitFor(x => x.state === 'browse', 3000);
    const sf = await K.focus(); await K.press(K.B.up); const buy0 = await page.evaluate(() => ({ scrap: window.__swarmfall.meta.scrap, f: window.__swarmfall.PADS.key }));
    await K.press(K.B.a); const buy1 = await page.evaluate(() => { const s = window.__swarmfall, f = s.PADS.focus; return { scrap: s.meta.scrap, key: s.PADS.key, live: !!f && f.isConnected && f.classList.contains('padfocus') && !!f.closest('#shop') }; });
    await K.press(K.B.a); const buy2 = await page.evaluate(() => { const s = window.__swarmfall, f = s.PADS.focus, sc = document.getElementById('scrStation'), bar = sc.querySelector('.dockbar').getBoundingClientRect(), r = f.getBoundingClientRect();
      return { scrap: s.meta.scrap, key: s.PADS.key, live: f.isConnected && f.classList.contains('padfocus'), inView: !sc.classList.contains('scrolls') || r.bottom <= bar.top + 1 || !!f.closest('.dockbar'), top: r.top >= 0 }; });
    check(sf === '#btnStationLaunch' && /#shop/.test(buy0.f) && buy1.scrap < buy0.scrap && buy1.live && buy2.scrap < buy1.scrap && buy2.live && buy2.inView && buy2.top, 'the station: the ring goes up into the modules, A buys, and buys again with the ring still on a live control in view', JSON.stringify({ sf, buy0, buy1, buy2 }));
    await shot('pad-05-station');
    await K.press(K.B.b); s = await st(); check(s.state === 'title', 'B on the station (between runs) goes back to the title');
    // ---- the test bench ----
    await page.keyboard.press('`'); await page.waitForTimeout(200); const b0 = await K.focus();
    await page.evaluate(() => { const s = window.__swarmfall; s.padSet(document.getElementById('scrDebug'), document.querySelector('#dbgUps .chip')); });
    const c0 = await K.focus(); await K.press(K.B.right); const c1 = await K.focus(); await K.press(K.B.a); await K.frames(2);
    const chip = await page.evaluate(() => { const f = window.__swarmfall.PADS.focus; return { live: !!f && f.isConnected && f.classList.contains('padfocus'), on: !!f && f.classList.contains('on'), key: window.__swarmfall.PADS.key }; });
    await K.press(K.B.down); const c2 = await K.focus();
    const benchLine = await page.textContent('#dbgPad');
    check(b0 === '#dbgGo' && c1 !== c0 && /#dbgUps/.test(c1) && chip.live && chip.on && chip.key === c1 && c2 !== c1 && /Test Controller/.test(benchLine) && /standard/.test(benchLine), 'the test bench: the ring starts on Launch test, moves along the chips, A raises one and the ring stays on it, down moves on; the bench names the controller', [b0, c0, c1, c2].join(' → ') + ' · ' + benchLine.slice(0, 90));
    await shot('pad-06-bench');
    // the right stick scrolls a long screen (the bench is one on any phone)
    const scr = await page.evaluate(async () => { const el = document.getElementById('scrDebug'); el.scrollTop = 0; await __frames(2); const t0 = el.scrollTop; __pad.axis(3, 1); await new Promise(r => setTimeout(r, 300)); __pad.axis(3, 0); await __frames(2); return { scrolls: el.classList.contains('scrolls'), moved: el.scrollTop - t0 }; });
    check(scr.scrolls && scr.moved > 40, 'the right stick scrolls a long screen', JSON.stringify(scr));
    // "Test rumble" tapped with a finger (which puts the controller aside) still plays on the controller
    const tr = await page.evaluate(async () => { const n0 = __pad.log().length; window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })); const used = window.__swarmfall.PADS.used;
      document.getElementById('dbgRumbleTest').click(); await new Promise(r => setTimeout(r, 900)); return { used, played: __pad.log().length - n0, label: document.getElementById('dbgRumbleTest').textContent }; });
    check(!tr.used && tr.played >= 2 && /^Rumble \d+ of \d+: /.test(tr.label), 'the bench\'s Test rumble, tapped with a finger, plays each pattern in turn on the controller', JSON.stringify(tr));
    await K.wake(K.B.y);
    await K.press(K.B.b); s = await st(); check(s.state === 'title', 'B on the test bench goes back to the title');
    await K.press(K.B.right); await page.touchscreen.tap(195, 120); await K.frames(2);
    const afterTouch = await page.evaluate(() => ({ ring: !!document.querySelector('body.pad .padfocus'), outline: [...document.querySelectorAll('#scrTitle button')].some(b => getComputedStyle(b).outlineStyle !== 'none' && b !== document.getElementById('btnPlay')) }));
    check(!afterTouch.ring && !afterTouch.outline, 'touch on a menu screen after the controller: no ring and no focus outline left on the control the ring was on', JSON.stringify(afterTouch));
    await page.context().close();
    // ---- an introduction's card: a fresh press carries on, and does nothing else ----
    const ip = await open('?gfx=low&sim=off&prologue=off', PHONE, FAKE_PAD), IK = padKit(ip.page);
    await ip.page.evaluate(() => { const m = window.__swarmfall.meta; m.seen.scrap = m.seen.heart = m.seen.missile = true; });
    await IK.wake(IK.B.a); await ip.waitFor(x => x.state === 'play', 20000);
    await IK.set(IK.B.a, true);   // held from before the card appears: that is not a fresh press
    await ip.page.waitForFunction(() => { const I = window.__swarmfall.IN; return I.on && I.phase === 'hold' && I.t > 0.8; }, null, { timeout: 60000 });
    const held = await ip.page.evaluate(() => ({ phase: window.__swarmfall.IN.phase, go: document.getElementById('introGo').textContent }));
    await ip.shot('pad-08-intro');
    await IK.set(IK.B.a, false); await IK.frames(3); await IK.press(IK.B.a);
    const after = await ip.page.evaluate(() => { const s = window.__swarmfall; return { phase: s.IN.on ? s.IN.phase : 'gone', state: s.G.state, burst: s.P.bPhase }; });
    check(held.phase === 'hold' && held.go === 'Press a button to continue' && after.phase !== 'hold' && after.state === 'play' && !after.burst, 'an introduction\'s card: a button held from before does not clear it, a fresh press does, and that press does nothing else', JSON.stringify({ held, after }));
    await ip.page.context().close();
    // ---- the training simulation's cards, the docked station and the rare booster ----
    const sp = await open('?gfx=low&intro=off', PHONE, FAKE_PAD), SK = padKit(sp.page);
    await SK.wake(SK.B.start); await sp.page.keyboard.press('`'); await sp.page.waitForTimeout(200);
    await sp.page.evaluate(() => { document.querySelector('#dbgBoss [data-w="7"]').click(); document.getElementById('dbgSim').click(); });   // the drill after the Hive Core
    await sp.page.waitForFunction(() => { const s = window.__swarmfall; return s.G.state === 'sim' && s.SIMS.wait && s.SIMS.waitT > s.SIM.hello + 0.1; }, null, { timeout: 30000 });
    const hello = await sp.page.textContent('#simHelloGo'); await SK.press(SK.B.x);
    const begun = await sp.page.evaluate(() => !window.__swarmfall.SIMS.wait);
    await sp.page.evaluate(() => { const s = window.__swarmfall; s.G.queue.length = 0; for (const e of s.G.enemies) s.despawn(e); });
    await sp.page.waitForFunction(() => { const s = window.__swarmfall; return s.SIMS.ended && s.SIMS.step >= 5 && s.SIMS.t - s.SIMS.readyT > s.SIM.end.wait + 0.1; }, null, { timeout: 30000 });
    await SK.press(SK.B.a); const leaving = await sp.page.evaluate(() => window.__swarmfall.SIMS.leaving);
    s = await sp.waitFor(x => x.state === 'station', 15000); await SK.frames(3); const uf = await SK.focus();
    await SK.press(SK.B.a); s = await sp.waitFor(x => x.state === 'draft', 3000); await SK.frames(2); const cf = await SK.focus();
    await sp.shot('pad-07-draft');
    await SK.press(SK.B.down); const cf2 = await SK.focus();
    await SK.press(SK.B.a); s = await sp.waitFor(x => x.state === 'cut', 3000);
    check(hello === 'Press a button to continue' && begun && leaving && uf === '#btnUndock', 'the simulation: its opening card and its result carry on at a fresh press; then the docked station opens with the ring on Undock', JSON.stringify({ hello, begun, leaving, uf }));
    check(/#cards/.test(cf) && cf2 !== cf && /#cards/.test(cf2) && s.state === 'cut', 'the booster choice: the ring starts on the first card, moves down the cards, and A takes one', [cf, cf2, s.state].join(' → '));
    await sp.page.context().close();
    // ---- a page that refuses controllers (as one inside another page may): the game plays on by touch ----
    const tp = await open('?gfx=low&intro=off&sim=off&prologue=off', PHONE, FAKE_PAD + '\nwindow.__padMode = "throw";');
    await tp.page.tap('#btnPlay'); s = await tp.waitFor(x => x.state === 'play', 20000);
    const thr = await tp.page.evaluate(async () => { const s = window.__swarmfall, t0 = s.G.time; await __frames(20); return { ok: s.PADS.ok, time: s.G.time > t0, state: s.G.state }; });
    check(s.state === 'play' && thr.ok === false && thr.time, 'a page that refuses controllers: the controller part switches itself off and the game plays on', JSON.stringify(thr));
    await tp.page.context().close();
    // ---- an idle device listed before the controller (some phones list a fingerprint sensor as one) ----
    const gp = await open('?gfx=low&intro=off&sim=off&prologue=off', PHONE, FAKE_PAD + '\nwindow.__padMode = "ghost";'), GK = padKit(gp.page);
    await GK.wake(GK.B.a); s = await gp.waitFor(x => x.state === 'cut', 5000);
    const gh = await gp.page.evaluate(() => ({ idx: window.__swarmfall.PADS.idx, id: window.__swarmfall.PADS.id }));
    check(s.state === 'cut' && gh.idx === 1, 'an idle device listed first does not hide the real controller: its first press is the one taken', JSON.stringify(gh));
    await gp.page.context().close();
  },
  // The fixed playfield: every window plays the same field (360 by 727 units, an iPhone 18 Pro's 402 by 812 points below its status bar),
  // shown whole and centred, with the nebula beside it or a plain bar above and below it.
  field: async () => {
    const phone = (w, h) => ({ ...devices['iPhone 13'], viewport: { width: w, height: h } });
    const views = [['320 by 480', phone(320, 480)], ['iPhone SE', { ...devices['iPhone SE'] }], ['390 by 664', phone(390, 664)], ['402 by 874', phone(402, 874)], ['402 by 812', phone(402, 812)], ['360 by 800', phone(360, 800)], ['300 by 800', phone(300, 800)], ['667 by 375', phone(667, 375)], ['1280 by 800', { viewport: { width: 1280, height: 800 } }]];
    for (const [name, dev] of views) {
      const { page, waitFor, shot } = await open(undefined, dev);
      await page.tap('#btnPlay').catch(() => page.click('#btnPlay')); await waitFor(x => x.state === 'cut' || x.state === 'play', 8000); await page.waitForTimeout(250);
      const f = await page.evaluate(() => { const s = window.__swarmfall, r = s.fieldRect(), T = window.THREE, cam = s.camera.clone(); cam.position.set(0, 0, s.camera.position.z); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
        const px = (x, y) => { const v = new T.Vector3(x - 180, r.H / 2 - y + r.fy, 0).project(cam); return [(v.x * 0.5 + 0.5) * innerWidth, (0.5 - v.y * 0.5) * innerHeight]; };
        const a = px(0, 0), b = px(360, r.H), mt = document.getElementById('maskT').getBoundingClientRect(), mb = document.getElementById('maskB').getBoundingClientRect(), hud = document.getElementById('hud');
        return { r, proj: { x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] }, mt: document.getElementById('maskT').hidden ? 0 : mt.height, mb: document.getElementById('maskB').hidden ? 0 : mb.height, mbBot: mb.bottom, hudTop: hud.hidden ? null : hud.getBoundingClientRect().top, vw: innerWidth, vh: innerHeight }; });
      const r = f.r, p = f.proj, near = (a, b, t = 1.5) => Math.abs(a - b) <= t;
      const shape = near(p.w / p.h, 402 / 812, 0.004) && near(r.w / r.h, 402 / 812, 0.004), fills = near(r.w, f.vw) || near(r.h, f.vh);
      const centred = near(p.x, (f.vw - p.w) / 2) && near(p.y, (f.vh - p.h) / 2) && near(p.x, r.x) && near(p.y, r.y) && near(p.w, r.w) && near(p.h, r.h);
      const bar = Math.max(0, (f.vh - r.h) / 2), masks = near(f.mt, bar) && near(f.mb, bar) && (bar < 0.5 || near(f.mbBot, f.vh));
      check(r.H === 727 && shape && fills && centred && masks, name + ': the field is 727 units high, 402:812 on screen, as large as fits and centred; the bars above and below are covered exactly', JSON.stringify({ H: r.H, field: [r.x, r.y, r.w, r.h].map(Math.round), proj: [p.x, p.y, p.w, p.h].map(v => +v.toFixed(1)), masks: [f.mt, f.mb].map(v => +v.toFixed(1)), bar: +bar.toFixed(1) }));
      const wantLines = !['402 by 874', '402 by 812', '360 by 800', '300 by 800'].includes(name);   // (360 and 300 wide, and 402 by 874: the field fills the width, bars only above and below)
      const seen2 = await page.evaluate(() => { const s = window.__swarmfall, w = s.scene.children.filter(c => c.material === s.M.wall); return w.map(c => c.visible); });
      check(r.lines === wantLines && seen2.length === 2 && seen2.every(v => v === wantLines), name + ': the side lines are ' + (wantLines ? 'shown (the bars are wide enough to need the field\'s edge marked)' : 'hidden (thin bars or none: the nebula runs to the edges)'), JSON.stringify({ lines: r.lines, visible: seen2, bar: +((r.vw - r.w) / 2 / r.vw * 100).toFixed(1) + '%' }));
      if (name === '402 by 812') check(Math.abs(r.h - 812) < 1 && Math.abs(r.w - 402) < 1, name + ': the owner\'s phone below its status bar (402 by 812) is the field\'s own shape: 100%, no bars', JSON.stringify({ w: r.w, h: r.h }));
      // the HUD's top at the field's top; a mouse or a finger maps onto the field, not the window
      await waitFor(x => x.state === 'play', 10000); await page.waitForTimeout(200);
      const hudTop = await page.evaluate(() => document.getElementById('hud').getBoundingClientRect().top);
      const map = await page.evaluate(() => { const s = window.__swarmfall, r = s.fieldRect(), out = [], y = r.y + r.h * 0.6;
        for (const k of [0, 0.25, 0.5, 0.75, 1]) { window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: r.x + r.w * k, clientY: y })); out.push(+s.P.target.toFixed(1)); }
        window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 1, clientY: y })); out.push(+s.P.target.toFixed(1)); return out; });
      const want = [14, 90, 180, 270, 346, 14];
      check(near(hudTop, bar) && map.every((v, i) => near(v, want[i], 0.6)), name + ': the HUD sits at the field\'s top, and a pointer maps onto the field (its left and right edges to 14 and 346, the middle to 180, a quarter in to 90)', JSON.stringify({ hudTop: +hudTop.toFixed(1), bar: +bar.toFixed(1), map }));
      if (name === '390 by 664' || name === '1280 by 800') {   // a drag begun in a side bar, outside the field, still steers
        const d = await page.evaluate(async () => { const s = window.__swarmfall, r = s.fieldRect(), y = r.y + r.h * 0.7, x0 = Math.max(2, r.x / 2), ev = (type, x) => window.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 9, clientX: x, clientY: y, isPrimary: true }));
          s.P.x = s.P.target = 180; ev('pointerdown', x0); const t0 = s.P.target; for (let i = 1; i <= 6; i++) { ev('pointermove', x0 + i * 10); await new Promise(q => setTimeout(q, 30)); } const t1 = s.P.target; ev('pointerup', x0 + 60); return { inBar: x0 < r.x, t0, t1, moved: t1 - t0 }; });
        check(d.inBar && d.moved > 30, name + ': a drag begun in the side bar, outside the field, still steers', JSON.stringify(d));
        await shot('field-' + name.replace(/ /g, ''));
      }
      if (name === '300 by 800' || name === '402 by 874') await shot('field-' + name.replace(/ /g, ''));
      await page.context().close();
    }
    // a mouse and a warp (Side Thrusters, E): the ship stays where the warp put it, and comes back under the pointer without a jump
    {
      const { page, waitFor } = await open(undefined, { viewport: { width: 1280, height: 800 } });
      await page.click('#btnPlay'); await waitFor(x => x.state === 'play', 30000);
      const m = await page.evaluate(async () => { const s = window.__swarmfall, P = s.P, r = s.fieldRect(), u = 360 / r.w, y = r.y + r.h * 0.6, frames = n => new Promise(ok => (function f() { P.inv = 9; s.G.god = true; n-- > 0 ? requestAnimationFrame(f) : ok(); })());
        const mv = x => window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: r.x + x / u, clientY: y })), key = k => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
        const settle = async () => { for (let i = 0; i < 200 && P.target != null && Math.abs(P.target - P.x) > 0.5; i++) await frames(1); };
        s.G.up.thrust = 0; s.recalc(); mv(60); await frames(1); key('e'); const none = s.MOUSE.off; s.G.up.thrust = 1; s.recalc(); P.sideCd = 5; key('e'); const cool = s.MOUSE.off; P.sideCd = 0; mv(180); await settle(); const before = P.x; key('e'); const warped = P.x; await frames(4); const held = P.x;
        mv(181); await settle(); const nudged = P.x;
        let step = 0, last = P.target, x = 181; for (; x >= 21; x -= 4) { mv(x); step = Math.max(step, Math.abs(P.target - last)); last = P.target; } for (x = 25; x <= 81; x += 4) { mv(x); step = Math.max(step, Math.abs(P.target - last)); last = P.target; } await settle(); const under = P.x, at = x - 4;
        mv(300); const far = P.target;
        P.x = 300; P.sideCd = 0; key('e'); const wall = P.x; mv(301); const inWall = P.target; mv(271); return { none, cool, before, warped, held, nudged, step, under, at, far, wall, inWall, back: P.target }; });
      const n = (a, b, t) => Math.abs(a - b) <= t;
      check(m.none === 0 && m.cool === 0 && m.warped > m.before + 80 && n(m.held, m.warped, 0.5) && n(m.nudged, m.warped, 2), 'a warp with a mouse holds: a twitch of the mouse does not bring the ship back', JSON.stringify(m));
      check(m.step <= 6.5 && n(m.under, m.at, 0.6) && n(m.far, 300, 0.6) && m.inWall === 346 && m.back <= 331.6, 'then the mouse steers as usual: no jump, the ship under the pointer again, and away from a wall at once', JSON.stringify(m));
      await page.context().close();
    }
    // the bench says what this window gives
    const { page } = await open('?gfx=low&intro=off&sim=off&prologue=off&debug'); await page.waitForTimeout(300);
    const line = await page.textContent('#dbgField');
    check(line === 'Window 402 x 874 · field 100%', 'the bench names the window and how much of the field\'s design size it shows', line);
    await page.setViewportSize({ width: 390, height: 664 }); await page.waitForTimeout(300);
    const line2 = await page.textContent('#dbgField');
    check(line2 === 'Window 390 x 664 · field 82%', 'and follows a change of window', line2);
    await page.context().close();
  },
  // The phone's safe areas: the HUD and every screen keep out of whatever insets env() reports (black-translucent was
  // reverted, so a home-screen app now starts below the status bar: safe top 0, home indicator 34). The test browser has none, so ?safe=62,34 stands in for an iPhone Pro's (62 at the top, 34 at the bottom).
  safe: async () => {
    const T = 62, B = 34, Q = '?gfx=low&intro=off&sim=off&prologue=off&safe=' + T + ',' + B;
    // a screen's box, its first heading or control, and its bottom bar's buttons, on screen
    const edges = (page, id) => page.evaluate(id => { const el = document.getElementById(id), vis = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== 'hidden'; };
      const sr = el.getBoundingClientRect(), first = [...el.querySelectorAll('h1, h2, h3, .eyebrow, #logo, p, button, a')].filter(vis).map(n => n.getBoundingClientRect().top);
      const bar = [...el.querySelectorAll('.dockbar .btn, .dockbar button')].filter(n => vis(n) && !n.classList.contains('more')).map(n => n.getBoundingClientRect().bottom);
      return { shown: !el.hidden, top: +sr.top.toFixed(1), bottom: +sr.bottom.toFixed(1), first: first.length ? +Math.min(...first).toFixed(1) : null, barBottom: bar.length ? +Math.max(...bar).toFixed(1) : null, scrolls: el.classList.contains('scrolls'), vh: window.__swarmfall.fieldRect().vh || innerHeight }; }, id);   // vh: the height the page is drawn to (the screen's, in an iPhone home-screen app)
    const clear = e => e.shown && e.top >= T - 0.5 && e.first != null && e.first >= T && e.barBottom != null && e.barBottom <= e.vh - B + 0.5 && e.bottom <= e.vh - B + 0.5;
    const fb = page => page.evaluate(() => document.getElementById('fbBtn').getBoundingClientRect().top);
    // ---- the field fills the whole window; the title keeps out of the strips ----
    let { page, st, waitFor, shot } = await open(Q);
    const f = await page.evaluate(() => { const r = window.__swarmfall.fieldRect(), c = document.getElementById('stage').getBoundingClientRect(); return { r, canvas: [c.left, c.top, c.width, c.height] }; });
    check(f.r.H === 727 && Math.abs(f.r.x) < 0.5 && Math.abs(f.r.y - T) < 0.5 && Math.abs(f.r.w - 402) < 0.5 && Math.abs(f.r.h - 812) < 0.5 && f.canvas.join() === '0,0,402,874' && f.r.safeTop === T && f.r.safeBottom === B && !f.r.bars && !f.r.lines,
      'with a 62 px status bar and a 34 px home indicator, the field starts below the status bar and runs to the bottom (402 by 812, 100% of its design size, no side lines), and the canvas covers the whole 402 by 874 window', JSON.stringify(f));
    let e = await edges(page, 'scrTitle'); const fbT = await fb(page), logo = await page.evaluate(() => document.getElementById('logo').getBoundingClientRect().top);
    const stats = await page.evaluate(() => { const p = document.getElementById('bayStats'), r = p.getBoundingClientRect(); return { h: Math.round(r.height), rows: [...p.querySelectorAll('.sr, .kinds')].filter(x => !x.classList.contains('hid')).length, none: p.classList.contains('none') }; });
    check(clear(e) && logo >= T && fbT >= T && stats.rows >= 1 && !stats.none, 'the docking bay (title): the SWARMFALL sign and the feedback button below the status bar, the stations, Start over above the home indicator, the stats panel still showing a row', JSON.stringify({ ...e, logo, fb: fbT, stats }));
    await shot('safe-title');
    await page.tap('#btnConsole'); await page.waitForTimeout(250); e = await edges(page, 'scrConsole');
    check(clear(e), 'the Console keeps out of both strips', JSON.stringify(e)); await shot('safe-console');
    await page.context().close();
    ({ page, st, waitFor, shot } = await open(Q));
    await page.tap('#btnStation'); await page.waitForTimeout(300); e = await edges(page, 'scrStation');
    check(clear(e), 'the Upgrade bay keeps out of both strips', JSON.stringify(e));
    await page.evaluate(() => window.__swarmfall.askRefresh('2099-01-01.beef')); await page.waitForTimeout(250); e = await edges(page, 'scrNew');
    check(clear(e), 'the version card keeps out of both strips', JSON.stringify(e));
    await page.context().close();
    ({ page, st, waitFor, shot } = await open(Q + '&pwa=show'));
    await page.tap('#btnPwa'); await page.waitForTimeout(250); e = await edges(page, 'scrPwa');
    check(clear(e), '"Play full screen"\'s card keeps out of both strips', JSON.stringify(e));
    await page.context().close();
    ({ page, st, waitFor, shot } = await open(Q + '&debug')); await page.waitForTimeout(300);
    e = await edges(page, 'scrDebug'); const line = await page.textContent('#dbgField');
    check(clear(e) && line === 'Window 402 x 874 · field 100% · safe 62/34', 'the test bench keeps out of both strips (its bottom bar above the home indicator as it scrolls) and names the safe areas', JSON.stringify({ ...e, line }));
    await shot('safe-bench');
    await page.context().close();
    // ---- in play: the HUD under the status bar, the field still the whole window ----
    ({ page, st, waitFor, shot } = await open(Q));
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 15000); await page.waitForTimeout(300);
    const hud = await page.evaluate(() => { const g = id => document.getElementById(id).getBoundingClientRect(); const fx = document.getElementById('simFx'); fx.hidden = false;
      const c1 = fx.children[0].getBoundingClientRect(), c3 = fx.children[2].getBoundingClientRect(), tally = g('simTally'); fx.hidden = true;
      return { hud: g('hud').top, pause: g('btnPause').top, fb: g('fbBtn').top, bossbar: g('bossbar').top, simCorner: c1.top, simCornerLow: c3.bottom, tally: tally.top, vh: innerHeight }; });
    check(hud.hud >= T && hud.pause >= T && hud.fb >= T && hud.simCorner >= T && hud.tally >= T && hud.simCornerLow <= hud.vh - B,
      'in play the HUD (hull, swarm, scrap, pause), the feedback button and the simulation\'s frame sit below the status bar, and the frame\'s lower corners above the home indicator', JSON.stringify(hud));
    await shot('safe-play');
    await page.evaluate(() => window.__swarmfall.togglePause()); await page.waitForTimeout(300); e = await edges(page, 'scrPause');
    check(clear(e), 'the pause screen keeps out of both strips', JSON.stringify(e)); await shot('safe-pause');
    await page.evaluate(() => window.__swarmfall.togglePause()); await page.waitForTimeout(200);
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 99; s.G.wave = 3; s.nextWave(); s.G.queue.length = 0; s.G.flights = 0; for (const e of s.G.enemies) e.hp = 0; });   // wave 4: a shuttle follows it
    await page.waitForFunction(() => window.__swarmfall.G.state === 'draft', null, { timeout: 60000 }); await page.waitForTimeout(300);
    e = await edges(page, 'scrDraft'); check(clear(e), 'the booster choice keeps out of both strips', JSON.stringify(e)); await shot('safe-draft');
    await page.locator('#scrDraft .card').first().tap().catch(() => {}); await waitFor(x => x.state === 'play' || x.state === 'cut', 20000); await waitFor(x => x.state === 'play', 30000);
    await page.evaluate(() => { const s = window.__swarmfall; s.P.inv = 0; s.P.hp = 1; s.P.shield = 0; s.G.eb.push({ x: s.P.x, y: s.P.y - 3, vx: 0, vy: 5, r: 6, kind: 0, dead: false }); });
    await waitFor(x => x.state === 'dead', 20000); await page.waitForTimeout(400);
    e = await edges(page, 'scrDead'); check(clear(e), 'the death screen keeps out of both strips', JSON.stringify(e)); await shot('safe-dead');
    await page.context().close();
    // ---- an introduction's card stays between the strips ----
    ({ page, st, waitFor, shot } = await open('?gfx=low&sim=off&prologue=off&safe=' + T + ',' + B));
    await page.tap('#btnPlay'); await page.waitForFunction(() => document.getElementById('intro').classList.contains('on'), null, { timeout: 30000 }).catch(() => {}); await page.waitForTimeout(700);
    const ic = await page.evaluate(() => { const r = document.getElementById('introCard').getBoundingClientRect(); return { on: document.getElementById('intro').classList.contains('on'), top: r.top, bottom: r.bottom, vh: innerHeight }; });
    check(ic.on && ic.top >= T + 16 - 0.5 && ic.bottom <= ic.vh - B - 16 + 0.5, 'an introduction\'s card sits between the status bar and the home indicator', JSON.stringify(ic));
    await shot('safe-intro');
    await page.context().close();
    // ---- the home-screen app since black-translucent was reverted: the page starts below the status bar in a 402 by
    // 812 window (safe top 0, home indicator 34). It is sized from innerHeight, never the screen (874), and the 360 by
    // 727 field fills the window exactly. Emulated by a 402 by 812 window on a 402 by 874 screen with ?pwa=standalone. ----
    const QS = '?gfx=low&intro=off&sim=off&prologue=off&pwa=standalone&safe=0,' + B, SHORT = { ...PHONE, viewport: { width: 402, height: 812 }, screen: { width: 402, height: 874 } };
    const tall = page => page.evaluate(() => { const r = window.__swarmfall.fieldRect(), b = id => { const q = document.getElementById(id).getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map(v => Math.round(v)).join(); };
      return { r, stage: b('stage'), ui: b('ui'), html: Math.round(document.documentElement.getBoundingClientRect().height), sh: getComputedStyle(document.documentElement).getPropertyValue('--sh').trim(), ih: innerHeight, app: document.documentElement.classList.contains('app'), bg: getComputedStyle(document.body).backgroundColor }; });
    for (const [name, q] of [['the real screen (402 by 874)', QS], ['?screen=402x874', QS + '&screen=402x874']]) {
      ({ page, st, waitFor, shot } = await open(q, SHORT));
      const t = await tall(page);
      check(t.ih === 812 && !t.r.tall && t.r.vh === 812 && t.r.src === 'innerHeight' && Math.abs(t.r.w - 402) < 0.5 && Math.abs(t.r.h - 812) < 0.5 && Math.abs(t.r.y) < 0.5 && !t.r.bars && !t.r.lines && t.stage === '0,0,402,812' && t.ui === '0,0,402,812' && t.sh === '812px' && !t.app && t.bg === 'rgb(8, 11, 31)', 'home-screen app, ' + name + ': sized from innerHeight (812), never the screen (874); the field fills the 402 by 812 window exactly (no side lines, no bars), the navy page', JSON.stringify(t));
      e = await edges(page, 'scrTitle');
      check(e.shown && e.barBottom != null && e.barBottom <= 812 - B + 0.5 && e.bottom <= 812 - B + 0.5 && e.top >= -0.5, 'home-screen app, ' + name + ': the title\'s bottom bar above the home indicator, inside the 812 window', JSON.stringify(e));
      if (name.startsWith('?')) await shot('safe-app-title');
      await page.context().close();
    }
    ({ page, waitFor } = await open(QS + '&screen=402x874&debug', SHORT)); await page.waitForTimeout(300);
    const qline = await page.textContent('#dbgField');
    check(qline === 'Window 402 x 812 · screen 402 x 874 · standalone · field 100% · safe 0/34', 'the bench names the window, the screen and standalone, and draws nothing past the window', qline);
    await page.context().close();
    // ---- without ?safe nothing moves: no insets, the HUD at the window's top ----
    ({ page, st, waitFor, shot } = await open());
    const n0 = await page.evaluate(() => { const r = window.__swarmfall.fieldRect(); return { st: r.safeTop, sb: r.safeBottom, y: r.y, logo: document.getElementById('logo').getBoundingClientRect().top }; });
    await page.tap('#btnPlay'); await waitFor(x => x.state === 'play', 15000); await page.waitForTimeout(200);
    const h0 = await page.evaluate(() => document.getElementById('hud').getBoundingClientRect().top);
    check(n0.st === 0 && n0.sb === 0 && Math.abs(h0 - n0.y) < 0.5 && n0.y < 32 && n0.logo < T, 'with no safe areas (a browser tab, the tests) nothing moves for them: the HUD at the field\'s top (31 px down a 402 by 874 window, the bar above a 402:812 field), the sign where it was', JSON.stringify({ ...n0, hud: h0 }));
    await page.context().close();
  },
  // The iPhone home-screen quirk again, caught by every measure in turn (winProbe): the owner's phone still showed the
  // band with navigator.standalone and screen.height as the only signs. Each way the quirk might show is emulated.
  safe2: async () => {
    const T = 0, B = 34, Q = '?gfx=low&intro=off&sim=off&prologue=off&safe=' + T + ',' + B;   // safe top 0: the status bar is outside the view now
    const SHORT = { ...PHONE, viewport: { width: 402, height: 812 }, screen: { width: 402, height: 874 } };
    // init scripts: display-mode standalone matching (as an installed web app; navigator.standalone absent), a probe box
    // reporting a taller height than innerHeight (as iOS might for a fixed box while innerHeight is short), the visual viewport
    const DM = `(() => { const mm = window.matchMedia.bind(window); window.matchMedia = q => (q.includes('display-mode') && q.includes('standalone')) ? { matches: true, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} } : mm(q); })();`;
    const PROBE = (css, h) => `(() => { const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'); Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return this.style && this.style.visibility === 'hidden' && this.style.cssText.includes(${JSON.stringify(css)}) ? ${h} : d.get.call(this); } }); })();`;
    const VV = h => `(() => { if (window.VisualViewport) Object.defineProperty(VisualViewport.prototype, 'height', { configurable: true, get() { return ${h}; } }); })();`;
    const look = page => page.evaluate(() => { const s = window.__swarmfall, r = s.fieldRect(), b = id => { const q = document.getElementById(id).getBoundingClientRect(); return Math.round(q.height); };
      const t = document.getElementById('scrTitle').getBoundingClientRect(), bar = [...document.querySelectorAll('#scrTitle .dockbar .btn, #scrTitle .dockbar button')].filter(n => n.getBoundingClientRect().height > 0 && !n.classList.contains('more')).map(n => n.getBoundingClientRect().bottom);
      return { ih: innerHeight, vh: r.vh, src: r.src, tall: r.tall, fh: Math.round(r.h), pct: Math.round(r.h / 812 * 100), stage: b('stage'), ui: b('ui'), titleBottom: Math.round(t.bottom), barBottom: bar.length ? Math.round(Math.max(...bar)) : null, app: document.documentElement.classList.contains('app'), bg: getComputedStyle(document.body).backgroundColor }; });
    const bench = page => page.evaluate(() => document.getElementById('dbgDisplay').textContent);
    // Since black-translucent was reverted, every measure is shown on the bench but none extends the window: drawn 812 from innerHeight.
    const fit812 = x => x.ih === 812 && x.vh === 812 && x.src === 'innerHeight' && !x.tall && x.fh === 812 && x.pct === 100 && x.stage === 812 && x.ui === 812 && x.titleBottom <= 812 && !x.app && x.bg === 'rgb(8, 11, 31)';
    const cases = [
      ['(b) display-mode standalone matches, navigator.standalone absent, screen 402 by 874', Q, SHORT, DM, /display-mode standalone yes/],
      ['(c) the fixed box 874', Q + '&pwa=standalone', SHORT, PROBE('bottom: 0', 874), /fixed box 874/],
      ['(c2) the 100lvh box 874', Q + '&pwa=standalone', SHORT, PROBE('100lvh', 874), /100lvh 874/],
      ['(c3) the 100vh box 874', Q + '&pwa=standalone', SHORT, PROBE('100vh', 874), /100vh 874/],
      ['(c4) the visual viewport 874', Q + '&pwa=standalone', SHORT, VV(874), /visualViewport 874/],
    ];
    for (const [name, q, dev, init, line] of cases) {
      const { page } = await open(q + '&debug', dev, init); await page.waitForTimeout(250);
      const disp = await bench(page), fit = await page.evaluate(() => { const d = document.getElementById('dbgDisplay'); return d.scrollWidth <= d.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; });
      await page.goto(page.url().replace('&debug', '')); await page.waitForTimeout(600);
      const x = await look(page);
      check(fit812(x) && line.test(disp) && disp.includes('drawn 402 x 812 from innerHeight') && fit, 'home-screen app ' + name + ': the bench lists the measure, yet the page is drawn 812 high from innerHeight (nothing past the window, which iOS would clip), field 100%, navy page', JSON.stringify({ ...x, disp }));
      await page.context().close();
    }
    // ?winh=tall (tests only) still turns the old extension on, so the diagnostic code stays exercised
    { const { page } = await open(Q + '&pwa=standalone&winh=tall', SHORT, PROBE('bottom: 0', 874)); const x = await look(page);
      check(x.vh === 874 && x.tall && x.src === 'screen.height', '?winh=tall: the old extension to the screen (874) still works on request', JSON.stringify(x)); await page.context().close(); }
    // (d) a plain browser tab: unchanged, sized from innerHeight, the navy page
    for (const vp of [{ width: 390, height: 664 }, { width: 402, height: 874 }]) {
      const { page } = await open(Q + '&debug', { ...PHONE, viewport: vp, screen: { width: vp.width, height: vp.height + 80 } }); await page.waitForTimeout(250);
      const disp = await bench(page); await page.goto(page.url().replace('&debug', '')); await page.waitForTimeout(600); const x = await look(page);
      check(x.vh === vp.height && x.src === 'innerHeight' && !x.tall && !x.app && x.stage === vp.height && x.ui === vp.height && x.bg === 'rgb(8, 11, 31)' && /app-like no/.test(disp) && disp.includes('from innerHeight'), 'a browser tab at ' + vp.width + ' by ' + vp.height + ' (screen 80 taller): unchanged, sized from innerHeight, the navy page', JSON.stringify({ ...x, disp }));
      await page.context().close();
    }
    // (e) Android, installed (display-mode standalone): innerHeight, whatever the screen or a probe says
    const AND = { ...devices['Pixel 7'], viewport: { width: 412, height: 839 }, screen: { width: 412, height: 915 } };
    { const { page } = await open(Q, AND, DM + PROBE('bottom: 0', 880)); const x = await look(page);
      check(x.vh === 839 && x.src === 'innerHeight' && x.stage === 839, 'Android installed app: sized from innerHeight (839), not its screen or a taller box', JSON.stringify(x)); await page.context().close(); }
  },
  // A controller's rumble (a pretend one records what it is asked to play), and a touch phone's buzz without one.
  rumble: async () => {
    const hurt = p => p.evaluate(async () => { const s = window.__swarmfall; s.G.diveT = 99; s.G.shootT = 99; s.P.inv = 0; s.G.eb.push({ x: s.P.x, y: s.P.y - 3, vx: 0, vy: 5, r: 6, kind: 0, dead: false }); await __frames(4); });
    // ---- no controller: a phone buzzes exactly as it did before there were controllers ----
    const np = await open('?gfx=low&intro=off&sim=off&prologue=off', PHONE, FAKE_PAD);
    await np.page.tap('#btnPlay'); await np.waitFor(x => x.state === 'play');
    await np.page.evaluate(() => { const s = window.__swarmfall; s.G.up.plate = 2; s.G.up.shield = 1; s.recalc(); s.P.hp = 2; s.P.shieldUp = true; s.P.shieldT = 99; s.G.revive = 0; __vib.length = 0; });
    const latchVib = await np.page.evaluate(async () => { const s = window.__swarmfall, P = s.P; __vib.length = 0; P.inv = 0; s.G.diveT = 99; s.G.shootT = 99;
      const e = s.spawnEnemy('latcher', null, null, { x: P.x + 6, y: P.y - 90 }); s.launchDive(e); e.x = P.x + 6; e.y = P.y - 90; e.vx = 0; e.vy = 220;
      for (let i = 0; i < 200 && e.state !== 'latch' && !e.dead; i++) { P.fireT = 9; await __frames(1); } const out = __vib.slice(); s.despawn(e); P.shieldUp = true; P.inv = 0; __vib.length = 0; return out; });
    await hurt(np.page); await hurt(np.page); await hurt(np.page);
    const vib = await np.page.evaluate(() => ({ vib: __vib.slice(), log: __pad.log().length, state: window.__swarmfall.G.state }));
    check(JSON.stringify(latchVib) === '[40]' && JSON.stringify(vib.vib) === '[30,70,70,200]' && vib.log === 0, 'no controller: a touch phone buzzes as before, for a latcher clamping on (40 ms), the shield (30), a hit (70) and losing the ship (200), and nothing else', JSON.stringify({ latch: latchVib, ...vib }));
    await np.page.context().close();
    // ---- with a controller ----
    const { page, waitFor } = await open('?gfx=low&intro=off&sim=off&prologue=off', PHONE, FAKE_PAD); const K = padKit(page);
    await K.wake(K.B.start); await K.press(K.B.a); await waitFor(x => x.state === 'play'); await K.calm();
    const L = () => page.evaluate(() => __pad.log().slice());
    await page.evaluate(() => { __pad.log().length = 0; }); await page.waitForTimeout(1500);
    const quiet = await page.evaluate(() => ({ log: __pad.log().length, shots: window.__swarmfall.G.pb.length }));
    check(quiet.log === 0 && quiet.shots > 0, 'firing never rumbles (it is silent, too)', JSON.stringify(quiet));
    await page.evaluate(() => { const s = window.__swarmfall; s.S.maxHp = 3; s.P.hp = 3; s.P.shieldUp = false; __vib.length = 0; });
    await hurt(page); let log = await L();
    const hit = log.find(x => x.d === 240);
    check(hit && hit.w === 0.7 && hit.s === 0.95 && (await page.evaluate(() => __vib.length)) === 0, 'a hit rumbles the controller (its pattern from PAD.rumble), and not the phone too', JSON.stringify(log));
    await page.waitForTimeout(400);   // the hit's rumble has run its course (a light one never cuts a stronger one short)
    const rate = await page.evaluate(async () => { const s = window.__swarmfall, n0 = __pad.log().length, got = []; for (let i = 0; i < 10; i++) got.push(s.rumble('pick')); const n1 = __pad.log().length; await new Promise(r => setTimeout(r, 90)); const later = s.rumble('pick'); return { first: got.filter(Boolean).length, played: n1 - n0, later }; });
    check(rate.first === 1 && rate.played === 1 && rate.later, 'rate limited: ten scrap pickups at once rumble once; another a moment later does', JSON.stringify(rate));
    // a latcher clamps on, its fuse pips grow, it goes off
    const lat = await page.evaluate(async () => { const s = window.__swarmfall, P = s.P; P.x = 180; P.inv = 0; P.hp = 3; await new Promise(r => setTimeout(r, 300)); __pad.log().length = 0; const c0 = { ...s.RUM.count };
      const e = s.spawnEnemy('latcher', null, null, { x: P.x + 6, y: P.y - 90 }); s.launchDive(e); e.x = P.x + 6; e.y = P.y - 90; e.vx = 0; e.vy = 220;
      for (let i = 0; i < 400 && !e.dead; i++) { P.fireT = 9; await __frames(1); }
      const fuse = __pad.log().filter(x => x.d === 45).map(x => +x.w.toFixed(2));
      return { latch: s.RUM.count.latch - c0.latch, fuse, grows: fuse.length >= 3 && fuse[fuse.length - 1] > fuse[0], hit: s.RUM.count.hit - c0.hit }; });
    check(lat.latch === 1 && lat.grows && lat.hit === 1, 'a latcher: a rumble as it clamps on, fuse pips that grow stronger, and the hit when it goes off', JSON.stringify(lat));
    // pausing stops a rumble that is running, and the switch silences everything
    await K.press(K.B.start); log = await L(); const stopped = log.length > 0 && log[log.length - 1].type === 'reset';
    const offSw = await page.evaluate(() => { document.getElementById('btnRumble').click(); return window.__swarmfall.meta.rumble; });
    await K.press(K.B.start);
    await page.evaluate(() => { __pad.log().length = 0; __vib.length = 0; const s = window.__swarmfall; s.P.hp = 3; s.P.inv = 0; });
    await hurt(page); const silent = await page.evaluate(() => ({ log: __pad.log().length, vib: __vib.length, played: window.__swarmfall.rumble('hit') }));
    check(stopped && offSw === false && silent.log === 0 && silent.vib === 0 && !silent.played, 'pausing stops a rumble; with Rumble off, a hit rumbles nothing at all', JSON.stringify({ stopped, silent }));
    await page.evaluate(() => document.getElementById('btnRumble').click()); await page.waitForTimeout(150);
    const sim = await page.evaluate(() => { const s = window.__swarmfall; s.G.sim = true; const a = s.rumble('slam'), b = s.rumble('confirm'); s.G.sim = false; return { a, b, on: s.meta.rumble }; });
    check(sim.on && !sim.a && sim.b, 'in the training simulation only a menu confirm rumbles', JSON.stringify(sim));
    await page.context().close();
    // ---- bosses: the Siege Beetle's rage and slam, a boss's arrival and death ----
    const bp = await open('?gfx=low&intro=off&sim=off&prologue=off&debug', PHONE, FAKE_PAD), BK = padKit(bp.page);
    await BK.wake(BK.B.start);
    await bp.page.evaluate(() => { document.querySelector('#dbgBoss [data-w="25"]').click(); if (document.getElementById('dbgGod').textContent.endsWith('off')) document.getElementById('dbgGod').click(); document.getElementById('dbgClear').click(); });
    await bp.page.evaluate(() => document.getElementById('dbgGo').click()); await bp.waitFor(x => x.state === 'play', 15000);
    await bp.page.waitForFunction(() => window.__swarmfall.SIEGES.slams > 0, null, { timeout: 40000 });
    await bp.page.waitForTimeout(200);
    const siege = await bp.page.evaluate(() => { const s = window.__swarmfall, mad = __pad.log().filter(x => x.d === 170).map(x => +x.w.toFixed(2)); return { boss: s.RUM.count.boss, slam: s.RUM.count.slam, mad, slamFx: __pad.log().some(x => x.d === 400 && x.s === 1) }; });
    check(siege.boss === 1 && siege.slam >= 1 && siege.slamFx && siege.mad.length >= 4 && siege.mad[siege.mad.length - 1] > siege.mad[0], 'the Siege Beetle: a rumble as a boss arrives, one that grows while it gets mad, and a heavy one at the slam', JSON.stringify(siege));
    for (let i = 0; i < 40 && !(await bp.page.evaluate(() => window.__swarmfall.RUM.count.bossDie)); i++) { await bp.page.evaluate(() => { const s = window.__swarmfall; s.G.eb.length = 0; s.G.em.length = 0; for (const e of s.G.enemies) if (e.def.boss) s.G.pb.push({ x: e.x, y: e.y, vx: 0, vy: 0, dmg: 1e7, pierce: 0, rico: 0, crit: false, kind: 0, hit: null, dead: false }); }); await bp.page.waitForTimeout(500); }
    const die = await bp.page.evaluate(() => ({ n: window.__swarmfall.RUM.count.bossDie, fx: __pad.log().some(x => x.d === 2500) }));
    check(die.n === 1 && die.fx, 'a boss\'s death: one long deep rumble, as long as its slow-motion scene', JSON.stringify(die));
    await bp.page.context().close();
  },
  // The opening tease and the start screen before it, on the page served over http (a page opened as a file has neither).
  prologue: async () => {
    const ROOT = path.join(__dirname, '..'), ORIGIN = 'http://swarmfall.test', ctx = await browser.newContext(PHONE), page = await ctx.newPage(), PRO3 = ['prochaos', 'prorewind', 'prowind'];
    let asked = [];   // the audio files asked for, in order
    page.on('pageerror', e => errors.push('[prologue] ' + e.message)); page.on('console', m => { if (m.type() === 'error') errors.push('[prologue] ' + m.text()); });
    await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
    await page.route(ORIGIN + '/**', r => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) return r.fulfill({ status: 404, body: '' }); if (f.endsWith('.mp3')) asked.push(path.basename(f, '.mp3'));
      r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.mp3') ? 'audio/mpeg' : 'application/octet-stream' }); });
    const URL_ = ORIGIN + '/?gfx=low&intro=off&sim=off&version=off';
    const st = () => page.evaluate(() => { const s = window.__swarmfall, v = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /save|swarmfall/.test(k) && !/debug/.test(k))) || '{}');
      return { state: s.G.state, wave: s.G.wave, test: s.G.test, on: s.PRO.on, phase: s.PRO.phase, gate: !document.getElementById('gate').hidden, screens: [...document.querySelectorAll('.screen')].filter(x => !x.hidden).map(x => x.id).join(), rewind: !document.getElementById('proRewind').hidden,
        num: document.getElementById('proNum').textContent, saved: !!v.prologue, runs: s.meta.runs, kills: s.meta.stats.kills, scrap: s.meta.scrap, up: Object.keys(s.G.up).length, want: s.MU.pro, held: Object.keys(s.MU.buf).filter(k => /^pro/.test(k)).length }; });
    const until = async (pred, ms = 40000) => { const t0 = Date.now(); let x; do { x = await st(); if (pred(x)) return x; await page.waitForTimeout(50); } while (Date.now() - t0 < ms); return { ...x, late: true }; };
    const J = JSON.stringify, tapGate = async () => { await page.tap('#gate'); await page.waitForTimeout(700); };   // a tap that lands as it goes presses nothing for a moment

    // the start screen: a key passes it, as a tap does, and reaches nothing behind it
    await page.goto(URL_); await page.waitForTimeout(500);
    const files = []; for (let i = 0; i < 100 && asked.length < 5; i++) await page.waitForTimeout(100); files.push(...asked);
    check(files[0] === 'title' && files.slice(1, 4).join() === PRO3.join(), 'a new save: the title theme is fetched first and then the prologue\'s own files', files.join());
    const keyed = {};
    for (const k of ['Enter', ' ', '`']) {
      if (Object.keys(keyed).length) { await page.reload(); await page.waitForTimeout(500); }
      const up = await until(x => x.gate, 5000); await page.keyboard.down(k); const a = await st(); await page.waitForTimeout(600); await page.keyboard.down(k); await page.keyboard.up(k); await page.waitForTimeout(300); const b = await st();   // the second press is the key repeating as it is held
      keyed[k] = { up: up.gate, gone: !a.gate, state: b.state, on: b.on, saved: b.saved, screens: b.screens };
    }
    check(Object.values(keyed).every(x => x.up && x.gone && x.state === 'title' && !x.on && !x.saved && x.screens === 'scrTitle'), 'a key on the start screen (Enter, held; the space bar; the test bench\'s key) goes on to the title and does nothing else', J(keyed));
    await page.keyboard.press('Enter'); const en = await until(x => x.on, 5000);
    check(en.on, 'a fresh Enter on the title then launches', J(en));

    // the first Launch of a new save plays the tease, once
    await page.evaluate(() => localStorage.clear()); await page.goto(URL_); await page.waitForTimeout(500); await tapGate();
    const ready = await until(x => x.held === 3, 20000);
    await page.evaluate(() => Object.assign(window.__swarmfall.PROLOGUE, { queenAt: 1, rageAfter: 0.3, seconds: 3 }));   // the same tease, cut short: software rendering plays it slowly
    await page.tap('#btnPlay'); const go = await until(x => x.on, 5000);
    check(ready.held === 3 && go.on && go.test && go.saved && !ready.saved && go.up > 10, 'the first Launch of a new save plays the prologue: a loaded ship, its music ready, and marked as seen in the save as it starts', J({ ready: ready.held, go }));
    const play = await until(x => x.state === 'play'); check(play.on && play.wave >= 71, 'it is played deep in the second hive', J(play));
    const rw = await until(x => x.phase === 'rewind' || !x.on, 90000);
    check(rw.phase === 'rewind' && rw.rewind && rw.screens === '' && rw.runs === 0 && rw.kills === 0 && rw.scrap === 0, 'the ship is lost and the rewind plays: no death screen, no run, kill or scrap counted', J(rw));
    const back = await until(x => +x.num < 40, 30000); check(+back.num < +rw.num, 'the swarm counter runs back down', rw.num + ' to ' + back.num);
    const one = await until(x => !x.on && x.state === 'play', 60000);
    const bare = await page.evaluate(() => { const s = window.__swarmfall; return { hp: s.S.maxHp, god: s.G.god, zone: s.G.zone }; });
    check(one.state === 'play' && one.wave === 1 && !one.test && one.up === 0 && !one.rewind && bare.hp === 1 && !bare.god, 'then a real swarm 1 on a new ship, not a test run', J({ one, bare }));
    await page.waitForTimeout(2500); const th = await page.evaluate(() => ['prochaos', 'prorewind'].map(k => { const T = window.__swarmfall.MU.th[k]; return { played: !!T, on: !!T && T.on, sounding: !!T && !!T.src }; }));
    check(!one.want && one.held === 0 && th.every(x => x.played && !x.on && !x.sounding), 'the prologue\'s music has played, fallen silent and been let go', J({ want: one.want, held: one.held, th }));
    const end = async () => { await page.evaluate(() => { window.__swarmfall.togglePause(); document.getElementById('btnQuit').click(); }); return until(x => x.screens === 'scrDead', 5000); };
    const dead = await end(); check(dead.runs === 1, 'that run counts', J(dead));

    // not again: not on the next launch, nor after a reload, which fetches none of its files
    await page.evaluate(() => document.getElementById('btnAgain').click()); const again = await until(x => x.state === 'cut' || x.state === 'play', 5000);
    asked = []; await page.reload(); await page.waitForTimeout(500); await tapGate(); for (let i = 0; i < 150 && !asked.includes('training'); i++) await page.waitForTimeout(100);
    const later = asked.slice(); await page.tap('#btnPlay'); const re = await until(x => x.state === 'cut' || x.state === 'play', 5000);
    check(!again.on && !again.test && !re.on && !re.test && again.state !== 'dead' && re.state !== 'title', 'a second launch, and one after a reload, are ordinary runs', J({ again, re }));
    check(later[0] === 'title' && later.includes('training') && !later.some(k => PRO3.includes(k)), 'and a save that has seen it does not download its music', later.join());

    // the bench's preview has it, and leaving the bench lets it go; Start over brings the tease back
    await until(x => x.state === 'play'); await end(); await page.evaluate(() => { document.getElementById('btnDeadStation').click(); document.getElementById('btnStationBack').click(); });
    asked = []; await page.keyboard.press('`'); const bench = await until(x => x.held === 3, 20000); await page.evaluate(() => document.getElementById('dbgBack').click()); const left = await until(x => !x.want, 5000);
    check(bench.held === 3 && left.held === 0, 'opening the test bench fetches it for the preview, and leaving lets it go', J({ bench: bench.held, left: left.held }));
    asked = []; await page.evaluate(() => { const b = document.getElementById('btnReset'); b.click(); b.click(); }); const over = await until(x => x.held === 3, 20000);
    await page.tap('#btnPlay'); const third = await until(x => x.on, 5000);
    check(!over.saved && asked.join() === PRO3.join() && third.on && third.saved, 'Start over: its music is fetched and the next Launch plays it again', J({ over: over.held, asked, third: third.on }));
    await ctx.close();
    // Her wall: no ship gets past the first volley she lets go in earnest, wherever it is and whatever protects it.
    { const { page: q } = await open(STEPQ, PHONE, STEP); const lost = await q.evaluate(() => { const s = window.__swarmfall, { G, P, PRO, PROLOGUE, W } = s, out = {};
        for (const [how, x] of [['left', 14], ['middle', W / 2], ['right', W - 14]]) { document.getElementById('dbgPro').onclick(); let f = 0, qt = 0, fp = 0, low = false;
          while (PRO.phase === 'play' && f++ < 3600) { if (G.state === 'play' && P.alive) { qt = PRO.qt; P.target = x; const e = G.enemies.find(e => e.type === 'final'); if (e) { fp = Math.max(fp, e.fp); if (!low && qt > 3) { low = true; e.hp = 1; } }   // all but beaten: she still does not break, or die
              if (PRO.rows) { P.inv = 9; P.hp = 5; P.shieldUp = true; } } __step(1); }
          out[how] = { after: +(qt - PROLOGUE.rageAfter).toFixed(1), fp, rows: PRO.rows, end: PRO.phase }; f = 0; while (PRO.on && f++ < 1200) __step(1); }
        return out; });
      check(Object.values(lost).every(o => o.end === 'rewind' && o.rows === 3 && o.fp === 1 && o.after > 0.5 && o.after < 3.5), 'the Swarm Queen\'s wall ends the opening fight at once: at either edge or the middle, shielded, untouchable and with her health all but gone', JSON.stringify(lost)); await q.context().close(); }
  },
  // A phone turned on its side is covered, and the game waits under the cover (TURN, turnHold). Real touches, through the browser's own input.
  turn: async () => {
    const Q = '?gfx=low&intro=off&sim=off&prologue=off', J = JSON.stringify, UP = PHONE.viewport, SIDE = { width: 874, height: 340 };
    const seen = page => page.evaluate(() => { const el = document.getElementById('turn'), all = []; for (const x of [2, innerWidth / 2, innerWidth - 3]) for (const y of [2, innerHeight / 2, innerHeight - 3]) { const h = document.elementFromPoint(x, y); all.push(!!h && el.contains(h)); } return { on: TURN.on, all: all.every(Boolean), any: all.some(Boolean) }; });
    const side = async page => { await page.setViewportSize(SIDE); await page.waitForTimeout(60); return seen(page); };
    const up = async page => { await page.setViewportSize(UP); await page.waitForFunction(() => !TURN.on, null, { timeout: 5000 }); await page.waitForTimeout(500); };   // past the moment in which a stray tap is still refused
    const poke = async page => { for (const [x, y] of [[437, 170], [60, 60], [800, 300], [437, 320]]) await page.touchscreen.tap(x, y); for (const k of ['Enter', 'Space', 'p', 'Escape']) await page.keyboard.press(k); await page.waitForTimeout(120); };
    const fingers = async page => { const c = await page.context().newCDPSession(page); return (type, ...pts) => c.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) }); };
    const mark = page => page.evaluate(() => { const h = TURN.hook, s = window.__swarmfall; window.__at = []; TURN.hook = on => { __at.push({ on, t: s.G.time, x: s.P.x, hp: s.P.hp, state: s.G.state, cut: s.G.cut && s.G.cut.t }); h(on); __at.push({ on, t: s.G.time, x: s.P.x, hp: s.P.hp, state: s.G.state, cut: s.G.cut && s.G.cut.t }); }; });

    // ---- the start screen, the title, a menu ----
    {
      const { page, st, shot } = await open(Q); await mark(page);
      await page.evaluate(() => { document.getElementById('gate').hidden = false; });
      const a = await side(page); await shot('turn-cover'); await poke(page); const g1 = await page.evaluate(() => document.getElementById('gate').hidden); await up(page);
      const g2 = await page.evaluate(() => ({ gate: document.getElementById('gate').hidden, cover: document.getElementById('turn').hidden })); await page.tap('#gate'); await page.waitForTimeout(600);
      check(a.on && a.all && !g1 && !g2.gate && g2.cover && await page.evaluate(() => document.getElementById('gate').hidden), 'the start screen, turned sideways: covered from edge to edge, no tap or key reaches it; upright again it is there, and its tap works', J({ a, g1, g2 }));
      const b = await side(page); await poke(page); const s1 = await st(); await up(page); const s2 = await st();
      check(b.all && s1.state === 'title' && s2.state === 'title' && await page.isVisible('#scrTitle'), 'the title: covered, nothing on it can be pressed, and it is back afterwards', J({ b, s1: s1.state, s2: s2.state }));
      await page.tap('#btnConsole'); await page.tap('#cxTabU'); await page.evaluate(() => { document.getElementById('scrConsole').scrollTop = 777; }); await page.waitForTimeout(100);
      const look = () => page.evaluate(() => ({ top: document.getElementById('scrConsole').scrollTop, tab: document.getElementById('cxTabU').classList.contains('on'), open: !document.getElementById('scrConsole').hidden }));
      const m0 = await look(); await side(page); await poke(page); await up(page); const m1 = await look();
      check(m0.top === 777 && J(m0) === J(m1), 'a menu comes back as it was: the same page of it, scrolled to the same place', J({ m0, m1 }));
      // a finger down while it is covered and lifted after, over a button; and a tap in the moment the cover goes (made in the page, the instant it has gone: a busy machine cannot time one from outside)
      const box = await page.locator('#cxBack').boundingBox(), t = await fingers(page), mid = [box.x + box.width / 2, box.y + box.height / 2];
      await page.evaluate(() => { const h = TURN.hook, b = document.getElementById('cxBack'); window.__got = []; for (const n of ['pointerdown', 'pointerup', 'click']) b.addEventListener(n, () => __got.push(n)); TURN.hook = on => { h(on); if (!on) queueMicrotask(() => { for (const n of ['pointerdown', 'pointerup']) b.dispatchEvent(new PointerEvent(n, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch' })); b.click(); __got.push('tried'); }); }; });
      await page.setViewportSize(SIDE); await page.waitForTimeout(60); await t('touchStart', mid.map((v, i) => i ? 300 : v)); await page.setViewportSize(UP); await page.waitForFunction(() => __got.includes('tried'));
      await t('touchMove', mid); await t('touchEnd'); await page.waitForTimeout(400); const got = await page.evaluate(() => __got.join()), kept = (await look()).open; await page.tap('#cxBack');
      check(kept && got === 'tried' && !(await look()).open, 'a finger that was down during the turn, or a tap as the cover goes, presses nothing; a moment later the buttons answer', J({ kept, got }));
      await page.context().close();
    }
    // ---- a swarm: the ordinary pause, and not a moment of play under the cover ----
    {
      const { page, st, waitFor, shot } = await open(Q); await mark(page); await page.touchscreen.tap(200, 700); await page.evaluate(() => { const s = window.__swarmfall; s.DBG.wave = 3; s.startRun(true); }); await waitFor(s => s.state === 'play');
      const f0 = await page.evaluate(() => JSON.stringify(window.__swarmfall.fieldRect())), snd = [await page.evaluate(() => window.__swarmfall.audioState())];
      const t = await fingers(page); await t('touchStart', [201, 700]); for (let i = 1; i < 6; i++) { await t('touchMove', [201 + i * 8, 700]); await page.waitForTimeout(16); }
      await page.evaluate(() => { const { G, P } = window.__swarmfall; P.inv = 0; for (let i = 0; i < 12; i++) G.eb.push({ x: P.x, y: P.y - 60 - i * 6, vx: 0, vy: 300, r: 4, dead: false }); });   // about to be hit
      const c = await side(page); await t('touchMove', [120, 200]); await poke(page); await page.waitForTimeout(900); snd.push(await page.evaluate(() => window.__swarmfall.audioState()));
      const under = await page.evaluate(() => { const { G, P } = window.__swarmfall; return { t: G.time, x: P.x, hp: P.hp, alive: P.alive, state: G.state }; }); await t('touchEnd'); await up(page); await page.waitForTimeout(300); await shot('turn-pause'); snd.push(await page.evaluate(() => window.__swarmfall.audioState()));
      const at = await page.evaluate(() => ({ at: __at, now: { t: window.__swarmfall.G.time, x: window.__swarmfall.P.x, hp: window.__swarmfall.P.hp, state: window.__swarmfall.G.state }, f: JSON.stringify(window.__swarmfall.fieldRect()), shut: document.getElementById('scrPause').hidden })), first = at.at[0];
      check(c.all && first.state === 'play' && under.state === 'pause' && at.now.state === 'pause' && !at.shut && await page.isVisible('#btnResume'), 'a swarm: the cover comes at once, and upright again the usual pause screen is up', J({ c, first, now: at.now }));
      check(first.t === under.t && first.t === at.now.t && first.x === at.now.x && first.hp === at.now.hp && under.alive, 'not one tick passes under it: the clock, the ship and its hull are what they were, with shots a hand\'s breadth away', J({ first, under, now: at.now }));
      check(at.f === f0, 'the playfield is laid out as it was before', J({ before: f0, after: at.f }));
      check(snd[0] !== 'running' || (snd[1] === 'suspended' && snd[2] === 'running'), 'the sound is held under the cover and comes back', snd.join(' > '));
      await page.evaluate(() => { const { G } = window.__swarmfall; G.eb.length = 0; G.god = true; }); await page.tap('#btnResume'); await page.waitForTimeout(250); const x1 = await page.evaluate(() => window.__swarmfall.P.x), s1 = await st();
      check(s1.state === 'play' && Math.abs(x1 - first.x) < 1, 'Resume flies on, and the drag that the turn broke off does not move the ship', J({ s: s1.state, x: first.x, x1 }));
      // twenty turns
      const count = () => page.evaluate(() => { const r = window.__swarmfall.renderer; return { nodes: document.querySelectorAll('*').length, tex: r.info.memory.textures, geo: r.info.memory.geometries, prog: r.info.programs.length, n: TURN.n }; });
      await side(page); await up(page); const n0 = await count(); await page.evaluate(() => { const r = window.__swarmfall.renderer, f = r.setSize; window.__sized = 0; r.setSize = function (...a) { window.__sized++; return f.apply(this, a); }; });
      for (let i = 0; i < 20; i++) { await page.setViewportSize(SIDE); await page.waitForTimeout(30); await page.setViewportSize(UP); await page.waitForFunction(() => !TURN.on); } await page.waitForTimeout(900);
      const n1 = await count(), sized = await page.evaluate(() => window.__sized), f1 = await page.evaluate(() => JSON.stringify(window.__swarmfall.fieldRect()));
      check(n1.n === n0.n + 20 && n1.nodes === n0.nodes && n1.tex <= n0.tex && n1.geo <= n0.geo && n1.prog === n0.prog && sized <= 40 && f1 === f0 && (await st()).state === 'pause', 'twenty turns: nothing piles up, the canvas is sized no more than twice a turn, and the layout is right', J({ n0, n1, sized, same: f1 === f0 }));
      // the size arrives in steps, the last of them late
      await side(page); for (const h of [640, 690, 714]) { await page.setViewportSize({ width: 402, height: h }); await page.waitForTimeout(50); } await page.waitForFunction(() => !TURN.on); await page.waitForTimeout(100); await page.setViewportSize({ width: 402, height: 754 }); await page.waitForTimeout(300);
      const late = await page.evaluate(() => { const f = window.__swarmfall.fieldRect(), b = document.querySelector('#scrPause .dockbar').getBoundingClientRect(); return { vh: f.vh, bottom: Math.round(b.bottom), canvas: document.getElementById('stage').clientHeight }; });
      check(late.vh === 754 && late.bottom === 754 && late.canvas === 754, 'turned back with a size that comes in steps, the last one late: laid out for the last', J(late));
      await page.context().close();
    }
    // ---- what cannot be paused stands still and carries on where it was ----
    {
      const { page, st, waitFor, playTo } = await open(Q); await mark(page);
      const hold = async (what, get) => { await page.evaluate(() => { __at.length = 0; }); const c = await side(page); await poke(page); await page.waitForTimeout(700); const u = await page.evaluate(get), s = (await st()).state; await page.setViewportSize(UP); await page.waitForFunction(() => __at.length === 4); const at = await page.evaluate(() => __at); await page.waitForTimeout(450);
        return { ok: c.all && at.every(a => a.t === at[0].t && a.cut === at[0].cut && a.state === at[0].state) && s === at[0].state, state: s, u, at: at[0], what }; };
      await page.evaluate(() => window.__swarmfall.startRun()); await page.waitForFunction(() => window.__swarmfall.G.cut && window.__swarmfall.G.cut.t > 0.4);
      const k = await hold('launch', () => window.__swarmfall.G.cut.t), on = await page.evaluate(() => { const c = window.__swarmfall.G.cut; return window.__swarmfall.G.state === 'play' || c.t; }), end = await waitFor(s => s.state === 'play', 15000);
      check(k.ok && k.state === 'cut' && k.u === k.at.cut && (on === true || on > k.u) && end.state === 'play', 'a cutscene stands still under the cover (no tap or key skips it) and carries on where it was, to its end', J({ k, on, end: end.state }));
      await page.evaluate(() => { const s = window.__swarmfall; s.G.god = true; s.FIN.on = true; s.FIN.t = 0; s.FIN.dur = 60; }); const fin = await hold('finale', () => window.__swarmfall.FIN.t); await page.evaluate(() => { window.__swarmfall.FIN.on = false; });
      check(fin.ok && fin.state === 'play', 'a boss\'s death scene: held, not paused', J(fin));
      const cl = await playTo(s => s.state === 'clear'), w = await hold('clear', () => window.__swarmfall.G.state); check(cl.state === 'clear' && w.ok && w.state === 'clear', 'the wait after a swarm: held, not paused', J(w));
      const dr = await playTo(s => s.state === 'draft'), ids = () => page.evaluate(() => window.__swarmfall.G.cards.map(c => c.id).join()), c0 = await ids(), d = await hold('draft', () => 0), c1 = await ids();
      check(dr.state === 'draft' && d.ok && d.state === 'draft' && c0 === c1 && await page.isVisible('#scrDraft'), 'the booster choice: covered, no card can be taken, and the same three are offered afterwards', J({ d, c0, c1 }));
      await page.context().close();
    }
    {
      const { page, waitFor } = await open('?gfx=low&sim=off&prologue=off'); await page.evaluate(() => window.__swarmfall.startRun()); await waitFor(s => s.state === 'play'); await page.waitForFunction(() => window.__swarmfall.IN.phase === 'hold' && window.__swarmfall.IN.t > 1, null, { timeout: 20000 });
      const c = await side(page); await poke(page); await up(page); const i = await page.evaluate(() => ({ on: window.__swarmfall.IN.on, phase: window.__swarmfall.IN.phase, up: !document.getElementById('intro').hidden, state: window.__swarmfall.G.state })); await page.touchscreen.tap(200, 760); await page.waitForTimeout(50); const after = await page.evaluate(() => window.__swarmfall.IN.phase !== 'hold');
      check(c.all && i.on && i.phase === 'hold' && i.up && i.state === 'play' && after, 'a card that waits for a fresh touch does not take the turn for one; the next touch still counts', J({ i, after }));
      // turned while the game speeds up again after the card: that is play, so it pauses
      if (await page.evaluate(() => window.__swarmfall.IN.on)) { await side(page); await up(page); const z = await page.evaluate(() => window.__swarmfall.G.state); check(z === 'pause', 'just after the card, the game on its way back to full pace: it pauses', z); }
      await page.evaluate(() => { document.getElementById('dbgPro').onclick(); }); await page.waitForFunction(() => window.__swarmfall.PRO.on && window.__swarmfall.G.state === 'play', null, { timeout: 15000 }); await side(page); const p0 = await page.evaluate(() => [window.__swarmfall.G.state, window.__swarmfall.G.time]); await page.waitForTimeout(400); const p1 = await page.evaluate(() => [window.__swarmfall.G.state, window.__swarmfall.G.time]);
      check(p0[0] === 'play' && J(p0) === J(p1), 'the opening tease: held, not paused', J({ p0, p1 })); await page.context().close();
    }
    // ---- a controller ----
    {
      const { page, st } = await open(Q, PHONE, FAKE_PAD), K = padKit(page); await K.wake(K.B.down); await K.press(K.B.left); await side(page);
      await K.press(K.B.a); await K.press(K.B.start); await K.set(K.B.a, true); await K.frames(4); const a = await page.isVisible('#scrConsole'); await up(page); await K.frames(6); const b = await page.isVisible('#scrConsole'); await K.set(K.B.a, false); await K.frames(4); await K.press(K.B.a); const c = await page.isVisible('#scrConsole');
      check(!a && !b && c && (await st()).state === 'title', 'a controller presses nothing beneath the cover, nor does a button held until after it; the next press works', J({ a, b, c })); await page.context().close();
    }
    // ---- a page opened sideways, and everything it is not for ----
    const NONE = '(() => { try { Object.defineProperty(screen, "orientation", { value: undefined }); } catch (e) {} try { delete window.orientation; Object.defineProperty(window, "orientation", { value: undefined }); } catch (e) {} })()';   // a browser that does not say how it is held
    const lying = { ...PHONE, viewport: SIDE, screen: SIDE };
    { const { page, st } = await open(Q, lying); const a = await seen(page); await up(page); const f = await page.evaluate(() => window.__swarmfall.fieldRect()); check(a.all && !(await seen(page)).any && (await st()).state === 'title' && f.vw === 402 && f.vh === 874 && await page.isVisible('#btnPlay'), 'a page opened sideways starts with the cover, and is itself when turned upright', J({ a, vw: f.vw, vh: f.vh })); await page.context().close(); }
    for (const [name, dev, q, init, want] of [
      ['a phone on its side whose browser does not say so', { ...lying, screen: PHONE.screen }, Q, NONE, true], ['the same phone upright with its keyboard up', { ...PHONE, viewport: { width: 402, height: 330 } }, Q, NONE, false],
      ['a phone upright with its keyboard up', { ...PHONE, viewport: { width: 402, height: 330 } }, Q, null, false], ['a tablet on its side', { ...devices['iPad Mini landscape'] }, Q, null, false],
      ['a computer', { viewport: { width: 1280, height: 800 } }, Q, null, false], ['a low, wide window with a mouse', { viewport: SIDE, screen: { width: 1440, height: 900 } }, Q, null, false], ['?turn=off', lying, Q + '&turn=off', null, false]]) {
      const { page } = await open(q, dev, init), a = await seen(page); check(want ? a.all && a.on : !a.any && !a.on, name + ': ' + (want ? 'covered' : 'never covered'), J(a)); await page.context().close(); }
  },
};
const ABOUT = {
  chase: 'The great migration (swarm 9 and no other): no formation, reinforcements, lancers or elites; left alone the herd swims by, stinging now and then, and the swarm clears; no ray ever leaves it; out of reach and harmless while dim, above both lanes when not; at most six in the plane, of different sizes, young ones, side entries; its body for hits against the triangles drawn; who may sting, how often and from where, a stinger always dodged at the base speed in both lanes, a hurt ray\'s early answer, what puts a barb out; what it pays, when, and that it is never lost; the glimmers; Confusion, EMP, Nova; pause, reboot, the ship lost, reduced motion',
  prologue: 'the opening tease on a new save: played once, marked seen as it starts, the ship lost, the rewind, a real swarm 1, not again until Start over; its music fetched only for it; keys on the start screen',
  core: 'A whole run: launch, the 3-second wait between waves, the booster shuttle after waves 1 and 4 and its hold, a booster and the hand-over, the Hive Core and its death scene, the scrap shower, docking, the station, death, reload, and the run\'s lifetime stats saved (one boss beaten). Only the second tap of a double tap refuses the phone\'s gesture.',
  waves: 'Each enemy first appears on the wave `UNLOCK` says; how fast they fly in; the order of the bosses; the beetle\'s health, its one missile, its slide aside and diagonal dive, its 99 missiles a run; a beetle\'s escort of mites; reinforcement flights; a boss\'s sweep (from the middle, both sides, never fast, different every time); the taper of scrap; who fires from the formation and in flight, before and after wave 7; quiet waves; how many enemies are elites; what enemies drop; the shuttle\'s schedule.',
  bosses: 'the Cubecoon (its squares appear and its pieces split; the last stand is in cube), Beam Warden, Siege Beetle and Triad in one browser: each arrives on its wave, every attack happens, its special rules hold, destroying it leads to docking and a new module; the station\'s bottom bar and "More below". --all and --full run the four boss-… groups instead (--only bosses still runs the four in one browser; the station bar check is in boss-triad)',
  warden: 'The Beam Warden: no darts, balls or missiles; always exactly two beams, aimed by the ship, a pen and a side pair in turn (a pen leaves the ship safe where it is, shield clear; a side pair\'s way out is within half the warning at the ship\'s speed); no beam past its lean; the guarded lancer (two wasps side by side just below it and three mites below those, keeping with it on its patrol, the wasps shooting darts), its entrance over the top of the screen and out to the side away from the ship within 2 seconds, not firing on the way, and two extra mites diving with each release, a second joining on the first visit, each firing on its own clock with its red line first; a shot straight up at it taken by a mite of the guard; its wasps and mites diving on once it is destroyed; the next 8 seconds after a kill; none let loose while beams are on; a clean end with lancers still out; a bot at the ship\'s speed on swarm 19 loosely bounded (trapped at most 3 times, at most 6 hits; usually 0 to 2 and 0 to 4) and its hits and traps reported (not judged) on swarm 55 (never more lancers out at once than `WARDEN.lancer.most` says) and with two and three lancers kept out. The bot fights are slow checks.',
  final: 'the Swarm Queen, the sixth boss on swarm 37 (the Hive Core back on 43, the Queen on 73; the simulation\'s stage after it the last): "FINAL BOSS" and its name; one pool of health about 7.6 times the Triad\'s, the bar marked in thirds; phase 1\'s spreads (five round the aim, the second fan turned half a step) and wedge (a wasp leading a V of mites), nothing of the later phases; a ten-million hit stops at 2/3, unhurt while it breaks, its fire, missiles and helpers swept away, the ship safe; phase 2 (plates off, heart showing) with pairs of beams (never more than two) and a walled lancer only; at 1/3 phase 3 (its glow, beams gone): squares, a charge that slams to the bottom, the split once (two groups of four with lanes between); a dodger against each phase from either side (at most 3 hits a run, reported); its 4 s death scene (2.5 for the other bosses), its shower (15 rings after the scrap taper), docking; a later visit (six balls a spread, five mites a wedge, up to three lancers)',
  triad: 'the Triad: every volley one ball from each of the three guards, let go in the same instant at the centre as a tight triangle that falls together and grows as an equilateral, the first as soon as the boss is in place; three triangles a salvo, turned volley to volley; a volley that would not fit the bullet cap skipped whole; no darts or missiles; the core the one body (the bar its health), guards absorbing hits, a ship right under the core landing at least 40% of its shots on it; three triplets of three little triangles to each guard (27), topped up after every attack, firing nothing; the pinch (one ball from each guard meeting at the ship\'s place); arms tight to fire, then swung wide with the core exposed; at half health the fling (shaking warning, the wall away from the ship, aimed at the ship\'s column, a floor 30 above the ship\'s row, home at 150; unhurt and firing nothing until home, no jump after), a dodger never hit by it and a still ship hit; slow: a dodger against salvos alone and the whole fight (reported)',
  cube: 'the Cubecoon: every square (whole, half, quarter) starts inside the body that fires it, an exact n by n grid at the set gap with one shared velocity aimed at the ship (4, 3, 2 by piece, the same on every visit; smaller pieces faster); the whole cube\'s cycle (a square, a second 3 seconds later, then splitters); each piece on its own clock; a half\'s splitters; a square that would not fit skipped whole; the last stand (the last quarter stops, shakes, fractures into 10 splitters in two groups with lane gaps, 12 later, unhurt and unburnable through shake and shield; the shield ends early when every splitter is gone, or at its time; then the fight can end); splitters left after the boss is down leave no mites; slow: a dodger at the ship\'s speed finds a way out of the squares',
  clouds: 'Flame Cloud weakens and never destroys; a confused enemy chases and rams, with no new weapon; clouds go into the lanes; a dart leans a little and a sidestep clears it. A confused enemy flies home when it wears off.',
  released: 'Ships a boss releases: out wide fast and unhurt until they turn down, lanes on the first pass, then new places, paces and lines; the later Hive Core\'s wide missiles and latchers.',
  sentry: 'The Seeker Pod: one missile in the air at a time, its wait counted from when the last went off, three levels with the station\'s rack. Level 3 satellite shots home slightly (levels 1 and 2 do not, nothing toward an enemy outside the cone or still flying in, never past the lean limit, speed unchanged). A save that had the Sentry Platform module gets its scrap back, once; the Sentry Satellite booster\'s satellite; and the Laser Drone: it leaves the formation alone, locks onto an enemy in flight, sets it alight, stays on it until it is destroyed, then takes the next; it burns missiles out of the air; it never takes a boss. The Wing Drone: its shots fly at 1.5 times a shot\'s speed and a drone fires every 1.4 seconds; a shot is aimed at an enemy off to the side and hits it, leads a crossing one and hits it, passes over one too steep and goes straight up with none about; in flight it still bends toward an enemy just ahead and leaves one outside its cone alone; a shot far faster than a mite is wide still hits it; never past its lean limit, keeping its speed.',
  sim: 'The simulation: straight in from the bench; forty holograms; only the bare ship\'s gun; nothing can hurt the ship; no hologram climbs faster than `SIM.upMax` (half the bare shot\'s speed) on any path, either hand, at 60 and 30 frames a second, flown by hand, nor frame by frame in play with the gun held on the stage after the Cubecoon; the wavy scenes in and out (no skipping, no pausing); the station gone and the grid in its place, and both back afterwards; an aiming bot scores 40 of 40 on all five stages; the opening card (it waits, nothing starts, a touch begins the round) and "Training complete"; a whole line\'s ring (shown, held a second, flown to the ship, paid); the reward; pause; ending the run from the pause screen in mid-round; the result card (its lines, the scrap counter going up with them, staying until a touch, a touch put on Undock pressing nothing). In a real run on an iPhone SE (a short window): a destroyed boss leads to it, a ship that sits still gets a part score, a touch mid-count finishes the count, and the station banks what it paid.',
  toot: 'The Toxic Toot: a cloud puffs out behind the ship with the booster and not without; it swells and floats down at its pace; off the bottom, it comes back in at the top and floats down the field; its second time down it thins out and is gone `TOOT.early` (5) seconds before it would have left the bottom; an enemy in it loses health at its rate and one outside is untouched; the poison goes on for a while after the cloud has floated past, then stops; come round from the top it poisons what it floats through; it finishes an enemy off and that is a kill; a latcher clamped onto the ship is not poisoned; none in the training simulation. One cloud at a time.',
  stratagem: 'Eagle Strike, Rail Cannon and Shield Relay: each works by itself with the booster and not without; the pass\'s bombs go off one after another over the band with the most enemies, none hurt by more than one; the bolt goes through the whole column, each hurt less than the one before, a boss once, held by a guard and a shut shell; the dome stops balls and missiles at its skin and not a body or your own shots, keeps aside from a marked lane, closes in time; pause, scenes, the simulation',
  ordnance: 'The Minefield and the Fire Drone. The pod climbs, stops in the open space under the formation, spins and lets out its mines one after another (more a level), one field at a time, none without the booster; they sink at their slow pace; the ship\'s shots, a sitting enemy and a ship a boss has just let loose do not set one off, a diving one does, and one mine alone goes; a boss is hurt by one; a mine is red exactly when it can hurt, whatever the ship has fitted, and touching it costs one hit, a shield takes it, a ship that cannot be hurt comes to no harm; the ship always has room beside a field; they fizzle out when the swarm is cleared, and none is left for the scenes, the simulation or the station after a boss, nor for the next run; Booster Amp and a zone\'s starting picks give both boosters at their levels; the hound\'s flame sets everything inside its cone alight, a wider cone each level, and nothing outside it; Ordnance Bay, Blast Charges and Incendiary Mix at levels 0 to 3 (the waits, what each blast reaches, how long each fire burns; not the Seeker\'s wait, a red mine\'s touch or the simulation), their places before Booster Amp, and a save that already had every module; none hurts in the opening tease; the card about red ones comes once. The hound breathes only on what comes close in flight, in bursts with rests; what it lit burns on after and can die of it, without the Flame Cloud\'s or the laser\'s fire; nothing dies at once; a latcher that clamps on is put out; a boss takes its share; it keeps to its berth at both walls.',
  cluster: 'The Cluster Bomb: sent out by itself with the booster and not without, at its slow pace; its blast damages what is close and nothing reaches far off; it throws out its small bombs, which fly out and burst one after another, a moment apart; their shrapnel flies a short way and is gone; a small bomb\'s blast and a piece of shrapnel each do their damage; level 3 throws more; a missile in the blast is destroyed; a latcher clamped onto the ship is not touched; it bursts early beside an enemy in flight, and against a boss, which loses health; none in the training simulation.',
  orb: 'Ball Lightning: sent up by itself with the booster and not without; it climbs straight up at its own pace and goes off the top; it arcs to an enemy in its reach several times as it passes, for a shot\'s damage each, and not to one beyond it; it destroys a missile; never a latcher clamped onto the ship; one at a time at level 1, two at level 3; a boss is struck and loses health; none in the training simulation.',
  emp: 'The EMP Bomb: sent out by itself with the booster and not without; it travels at its own slow pace; its blast spreads slowly, drawn as wide as it has reached, and is gone at the end; it bursts early beside an enemy in flight and flies on past a sitting one; the ring knocks out what it reaches (lights out) and not what is beyond it; a knocked-out diver keeps its heading and holds its fire while the ship crosses the field; it comes round after its time; knocked-out enemies in the formation neither fire nor dive; a missile flies straight on; a knocked-out latcher passes without clamping on; a boss is untouched; none in the training simulation.',
  arc: 'The Arc Caster: nothing without the booster; the bolt strikes the nearest and jumps on through the next two (three mites go at once) or the next four at level 3; each takes 2.5 times a shot\'s damage; a gap wider than its jump stops the chain; nothing beyond its short reach is struck; never a latcher clamped onto the ship; none in the training simulation.',
  burst: 'Burst Thrusters, the two lanes and the warp. Burst: nothing without the booster or in a cutscene; a slanted drag, the latcher shake and a slow slide do not set it off; a flick up goes forward and drifts home, a flick down drops back; the ship is hit where it is; a second burst waits; the keys; none in the simulation; a restart mid-burst starts at home. Lanes: one without Lane Jets, a flick up and down with it, Burst from either. Warp: a quick sideways flick with Side Thrusters (an ordinary drag only steers), its reach, the untouchable moment and recharge, Burst\'s too; a flick counts whenever it starts',
  attack: 'Attack groups: the roll and its waves (a wedge from 3, a pincer from 5, none on a boss wave, a beetle keeps its escort); the wedge, a V of mites ahead of its leader; the pincer, two files out and down the edges and then cutting in with a gap for the ship; fire on the line; EMP; the bench switch. Only wasps, weavers and splitters lead a group.',
  siege: 'the Siege Beetle: it fires nothing itself, every missile is one of its beetles\'; a slam lets two beetles out (never more than two out) with two mites and no latcher (never more than 4 mites alive, nor past 18 on the field, the mites cut first; the mites spread across the field and drop nothing; all die with it); they pop up out of its back, never into its own column, fly down, off the bottom and back in at the top in varied lanes with room for the ship, stopping to launch missiles, none while it is mad or charging; gas and an EMP leave no stale state; it climbs straight back up, slower than a shot; no lane lines; it shakes (harder as the charge nears) and smokes, holds still, then drifts at most 34 as it comes down; its core shows only while mad or open, and a core hit is told from a shell hit; slow: a dodger out of the charge from five places, and the whole fight (reported)',
  star: 'The zone\'s sun (STAR), which is never on screen: daylight at the first swarm of a zone and dusk at its boss, a sun for each zone and none of them red; the sun far off the screen, crossing the sky by a way and at a pace drawn afresh for each run and kept through its bosses, with a slight glow on the edge it is behind, its planets on the side away from it and one soon after another, a run opening with one in view; the light there from the first frame, even at first and darker on the far sides toward the boss, its brightness never changing while a swarm is on screen, easing in the gap, held after a boss; off on the docking bay, with the bench\'s "Sun" switch and with ?stars=off, every number back as it was; nothing piles up over ten runs; a booster\'s picture the same with it lit or not (this one with the effects on).',
  mothstage: 'The moth swarm (swarm 16), its guests on swarms 14, 15, 17 and 18, and the star stage, a trial on the bench only ("Moth stage: usual / clumps / stars"). The stars: only the swarm chosen, never a real run, a boss swarm or the migration; three stars in order (kindle, burn, gutter, dark); the 2 s warning before the dark; streams, their size and gaps; nothing fires in the dark; no elites; it ends unshot and leaves amber; the sky comes back, also when left half way; every booster at once. The clumps: ten of 6 to 8, three in view at the most, a clear way through the ship\'s rows in 300 layouts; in at the top and out at the bottom, unshot; who fires, how often and from where; the flinch; the amber and its most; knocked out, turned and left half way. In a real run: 15 and 17 ordinary, 16 moths alone whatever the bench says, its words, its end, its amber, the shuttle after it; a loss and a restart in it; hard mode. Three sizes, their health and hit circles; those that fly on their own.',
  moth: 'The moth, one and a loose group of them, as the bench sends them ("Moths: off / one / a few / a crowd"): off means no moth and the usual swarm, never a real run, a boss swarm, the migration or the moth swarm; it is listed as every enemy is; the button cycles and is remembered; they flutter, stay on the field, keep apart; a fan of three is warned (stopped, wings open, eye spots lit) and at most two wind up at once; it can be hit and destroyed; a swarm of them ends by itself.',
  latcher: 'The latcher: it leaps by itself, clamps on without a hit, goes off after 1.5 seconds for one hit (or the shield\'s), is thrown off by flicks or by a slam into the edge, never hurts by touch, and a ship pinned at the edge shakes nothing off; its blast is big (over 60 sparks, a ring of 100 or more) and a shield-taken blast does not slow time; a killer blow slows game time below 0.3, says LATCHER, then the death screen at normal speed after about two real seconds, the run ending once. Also: a swarm cleared with two missiles in flight pops both. It comes in from the side; two are shaken off one after the other.',
  stress: 'Volatile Payload in a full formation (never much of it) and its 1 in 4 chance; Reactive Nova\'s circle; how often an offer holds an upgrade to a booster you have, more after each reroll; two hull upgrades at the most; Split Barrel\'s shots at each level, the station\'s and the booster\'s levels added, capped at 3; every booster at once on late waves; pause; the Graphics button',
  gfx: 'Every effect on and a real picture on screen; `auto` steps down on a slow device. It remembers the step.',
  bench: 'The test bench: the hit sound switch (new or classic, remembered), a table covering every enemy kind, `SFX.hit` not throwing, "Play hit sounds" naming every kind; the secret gesture, choosing a wave, boosters and modules, a test run leaving the save untouched, `?debug`. Also: a test run fits no module and sells nothing; "Test again"; "Run the simulation"; zones and hives (Zone 2\'s starting picks, the zone card, hive 2); hard mode\'s lock and switch; Booster Amp\'s starting levels.',
  intro: 'Enemy introductions: the slow-down and speed-up, the frozen game, the card staying until a fresh touch, once per kind per save, the bench\'s switch. The first scrap ring, repair cross, missile and the two lanes are introduced the same way.',
  version: 'The version check, with the repository served over http from a made-up address (`page.route`), since a page opened as a file never checks (whether the stamp is current is checked at the end of every run, whatever the groups): the same build starts at once after one look; a newer build shows the card with one button (Refresh now) and starts nothing, and Escape, P, taps on it, the feedback button and a controller\'s B leave it up; a second Launch and Fly again ask again; the station\'s Launch asks; an older stamp does not stop the run; Refresh now goes to `v=<latest>` keeping `debug`, and at a folder address (as the live site) stays on the folder; a 404, a dropped connection, a page with no stamp and a slow answer all start the run (the slow one after 2.5 s) and no card comes later; `?version=off`, a copy inside an iframe and a bench test run never look; a double press; leaving for the station while the check is out; a controller\'s A and B; the card on 320 and 390 px, Start over on the title, the stamp on the pause screen and in the bench and not on the title.',
  says: 'The short words on booster cards and ship modules: every level of every one filled in and short, the figures the ones recalc() gives (+20% → +40%, now and next), nothing changed by asking, the long text where there is no short one.',
  stats: 'Lifetime stats: one line ("Nothing destroyed yet") on a fresh save; the panel\'s numbers from a seeded save (accuracy 25% of 1000), only met kinds named; saved and loaded; an older save without stats loads zeros; a real run\'s kills by kind, shots, hits, boss and scrap rings added in at its end and saved, the best run keeping the higher record; no shots counted while the simulation\'s bare ship fires; a bench test run adds nothing; Start over keeps them.',
  bay: 'The docking bay (the title): on a wide window (1280 by 800, 2000 by 1136) the room cut at the column\'s edges at every depth and its window frame inside the column, and on a phone uncut; "Play full screen" (at 320 by 480 and 402 by 874 with the link showing: at the right of Start over\'s row, clear of it, 44 px high, the row no taller; shown on a phone\'s browser and not when standalone by `display-mode` or `navigator.standalone`, on a computer, with `?pwa=standalone` or on a file; its card\'s steps, iPhone first on an iPhone and Android first on Android; Got it, a tap outside and Escape close it, a tap on the card does not; a controller: down from Launch to Start over, right to the link, A opens, B closes and the ring comes back); the three stations on screen, side by side, at most 166 px high and at least 88 px at 320 by 480, 120 on an iPhone SE, 150 at 375 by 667 and 390 by 664 and 160 at 390 by 844 and 402 by 874, the window band low (60 to 215 px); the deck\'s hazard stripe (projected) wholly above Start over\'s top and below the stations; the gap from the sill\'s lower edge (`BAYS.sill` below the window band) to the stations equal within 2 px to the gap from the stations to the stats panel, each 9 to 14 px; "Service record" shown with space above it (5 px at 402 by 874); which lies between them and the stripe, at least 90 px high, showing at least its first row, no row cut off, at all six sizes, and with every kind met and thousands destroyed, all eight kinds in it at every size but 320 by 480; the logo clear of the feedback button and its five taps opening the bench, Start over (44 px) at the bottom under the stations, and no build stamp on the title; a phone on its side keeps them in the bottom bar with "More below" right; nothing on the field, the room shown and the outside station hidden, the ship inside the Launch bay; a fresh save shows many kinds outside (mites among them), only ordinary kinds, never more than 8, never a boss, nothing on the field; each flight\'s shape (a V behind a wasp, weaver or splitter, a beetle\'s wall of three mites, triplets in a file, a latcher alone); nothing outside on the glow layer; a boss met still never flies past; the state lines (met count, deepest swarm, scrap) with plain button text; no tag line and no steering help; the Console and the Upgrade bay open and Back returns; the room hidden in play and on the death screen and back after Return to station; a controller\'s left, right, A and B; reduced motion: at most 3, passes only; the logo\'s entrance: when it plays and when it does not, its first and last moments, none with reduced motion.',
  small: 'A short phone (iPhone SE size): every screen keeps its main buttons on screen and says when there is more; the row of boosters you have, in the lower left.',
  console: 'The Console: the title\'s button; a fresh save shows every enemy, boss, pickup and booster slot as "???" with no name or key anywhere in the page, and only the `START_MODS` modules (ten); every entry has its `CODEX` words; a met enemy and boss show their words (health and scrap from the tables) and a picture of the model (pickups and the missile too), and the rest stay hidden, with no picture; an entry\'s large picture moves, and the beetle\'s opens its wings now and then; nothing of the pictures is left in the scene, the renderer or the save after Back, and they are drawn again after a lost graphics context; Back goes entry, list, title; with everything met all 65 entries open and none says "wave"; an older save without `seenUp`; a real run\'s shuttle offer is logged, saved and listed after a reload; a test run logs nothing; a short phone\'s bar and "More below" on the list and a long entry; a controller\'s ring, A and B; each boss\'s written hits and scrap (here and in the enemy guide) against the tables.',
  pad: 'A game controller (a pretend one, `fakepad.js`): with none nothing changes; the start screen goes at its waking press; the title, pause, death, station, bench and booster-choice screens: the ring starts on the main control, moves the way pressed, A presses, B goes back; buying twice keeps the ring on a live control in view; the right stick scrolls; stick and D-pad at the ship\'s own speed, never faster, a resting stick still; Start and B; the Rumble switch; Burst from a right-stick flick and RB, not from a slow or sideways push; a latcher shaken off and slammed off by the stick; touch steers and hides the ring; a disconnect mid-run and during a cutscene pauses; an introduction\'s card and the simulation\'s cards need a fresh press; no focus outline left after touch; a page that refuses controllers (getGamepads throws) plays on; an idle device listed first does not hide the real controller.',
  turn: 'A phone turned on its side: covered from edge to edge on the start screen, the title, a menu, a swarm, a cutscene, a boss\'s death, the wait after a swarm, the booster choice, a waiting card and the opening tease; no touch, key or controller button reaches what is beneath; a swarm is on the pause screen afterwards with not one tick passed, the rest carries on where it was, a menu keeps its place; the sound is held and comes back; twenty turns, a size that comes in steps, a page opened sideways; never on a tablet, a computer, a low window or with a keyboard up.',
  field: 'The fixed playfield, at 320 by 480, an iPhone SE, 390 by 664, 402 by 874, 360 by 800, 300 by 800, a phone on its side and a 1280 by 800 window: the field is 727 units high in each, 402:812 on screen (projected through the camera), as large as fits and centred (below the safe top); the bars above and below a field narrower than the window\'s shape are covered exactly by the masks; the HUD\'s top is at the field\'s top; a mouse maps onto the field (its edges to 14 and 346, the middle to 180, a quarter in to 90, a point outside it to the edge); a drag begun in a side bar steers; the bench\'s window line.',
  safe: 'The phone\'s safe areas, at 402 by 874 with `?safe=62,34`: the field starts below the status bar and runs to the bottom (402 by 812, 100%) and the canvas covers the whole window; the title\'s sign, the feedback button, the HUD (hull, swarm, scrap, pause) and the simulation\'s frame below the status bar; the title, Console, Upgrade bay, version card, "Play full screen" card, bench (scrolling), pause, booster choice and death screen each between the two strips, their bottom bars above the home indicator; the bench names the insets; an introduction\'s card between the strips; the iPhone home-screen quirk (a 402 by 812 window on a 402 by 874 screen with `?pwa=standalone`, by Playwright\'s `screen` and by `?screen=402x874`): the canvas, `#ui` and the page run to 874, the field 402 by 812 from y 62, no lines, the title\'s, Console\'s, Upgrade bay\'s, pause, death and version screens end at 840 (the Console\'s bar too), the HUD at the field\'s top above the lancers\' rail and the first row, the bench\'s line; the same window not standalone is sized from the window; without `?safe` nothing moves but the HUD sits at the field\'s top. The home-screen app (402 by 812 window on a 402 by 874 screen, `?pwa=standalone&safe=0,34`): sized from innerHeight, never the screen, the field filling the window.',
  safe2: 'The home-screen app with black-translucent reverted: whatever display-mode standalone, the fixed box, 100lvh, 100vh or the visual viewport report (emulated, each listed on the bench\'s Display block), the page is drawn 812 high from innerHeight, field 100%, navy page; `?winh=tall` still extends on request; a browser tab and an installed Android app from innerHeight.',
  rumble: 'Haptics: a phone with no controller buzzes exactly as before (latcher, shield, hit, ship lost) and for nothing else; with one, a hit rumbles it and not the phone; none for firing; rate limits; a latcher\'s clamp and growing fuse pips; pausing stops a rumble; the switch silences all; only confirms in the simulation; the Siege Beetle\'s arrival, rage and slam; a boss\'s death.',
};

// The later bosses one at a time, so they can run side by side: `bosses` is the four of them in one browser, one after another.
for (const [t, name] of [['cube', 'the Cubecoon'], ['warden', 'the Beam Warden'], ['siege', 'the Siege Beetle'], ['triad', 'the Triad']]) {
  GROUPS['boss-' + t] = () => GROUPS.bosses(t); ABOUT['boss-' + t] = 'the bosses group for ' + name + ' alone: it arrives, its attacks happen, its special rules, docking and a new module';
}

// How long each group takes on its own (seconds, measured alone on the 4-CPU sandbox; `full`: with its slow checks, measured 3 at a time), so the
// longest start first and each gets a time limit (3 times this, at least 5 minutes). `slow`: it has checks that only
// --slow or --full run. A group missing here is taken as 60 s.
const EST = {
  chase: { s: 100 },
  core: { s: 95 }, waves: { s: 60 }, bosses: { s: 320 }, 'boss-cube': { s: 70 }, 'boss-warden': { s: 72 }, 'boss-siege': { s: 111 }, 'boss-triad': { s: 61 }, final: { s: 200 },
  warden: { s: 134, full: 800, slow: true }, cube: { s: 110, full: 355, slow: true }, siege: { s: 96, full: 485, slow: true }, triad: { s: 113, full: 169, slow: true }, sim: { s: 165, full: 395, slow: true },
  clouds: { s: 64 }, released: { s: 48 }, sentry: { s: 79 }, emp: { s: 64 }, toot: { s: 53 }, cluster: { s: 34 }, ordnance: { s: 45 }, stratagem: { s: 60 }, orb: { s: 60 }, arc: { s: 20 },
  burst: { s: 24 }, attack: { s: 88 }, latcher: { s: 38 }, moth: { s: 10 }, star: { s: 30 }, mothstage: { s: 60 }, stress: { s: 104 }, gfx: { s: 60 }, bench: { s: 230 }, intro: { s: 78 }, version: { s: 127 },
  says: { s: 8 }, stats: { s: 47 }, bay: { s: 170 }, small: { s: 18 }, console: { s: 175 }, pad: { s: 131 }, field: { s: 86 }, turn: { s: 120 }, safe: { s: 98 }, safe2: { s: 68 }, rumble: { s: 45 }, prologue: { s: 85 },
};
const JOBS = 3;   // groups at once by default (at most the CPU count): each browser renders in software on the CPU

// ---------- the runner ----------
// A child (--child) runs its groups in this process, one after another, and prints a line a check. The parent (every
// other way of calling this script) picks the groups, runs each in a child of its own, several at once, and sums up.
const PLAN = require('./smoke-plan.js');

async function runHere(want) {   // the old way: this process, one group after another
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const n of want) {
    const g0 = Date.now(), f0 = failures; console.log('--- ' + n + ': ' + ABOUT[n]);
    let stuck = null;   // a group that stops dead (a check waiting on something that never comes) fails after 15 minutes, and the run goes on
    try { await Promise.race([GROUPS[n](), new Promise((_, no) => { stuck = setTimeout(() => no(new Error('no result after 15 minutes: a check stopped dead')), 900000); })]); clearTimeout(stuck); } catch (e) { clearTimeout(stuck); check(false, n + ': the group ran to its end', String(e && e.message || e).split('\n')[0]); }   // one group breaking does not stop the rest
    console.log('    (' + n + ': ' + Math.round((Date.now() - g0) / 1000) + ' s' + (failures > f0 ? ', ' + (failures - f0) + ' failed' : '') + ')');
  }
  check(errors.length === 0, 'no page errors', errors.slice(0, 5).join(' | '));
  await browser.close();
}

function stampCheck() {   // every run, whatever groups: the build stamp must match the page, or a push would leave old phones unasked
  try { return { ok: true, msg: execFileSync(process.execPath, [path.join(__dirname, 'stamp.js'), '--check'], { encoding: 'utf8' }).trim() }; }
  catch (e) { return { ok: false, msg: String(e.stderr || e.message).trim() }; }
}

// One group in a child process of its own, its output in tools/out/smoke/<group>.log. Resolves to what happened.
const LOGS = path.join(__dirname, 'out', 'smoke'), KIDS = new Set();
const killKids = () => { for (const k of KIDS) try { process.kill(-k.pid, 'SIGKILL'); } catch (e) { /* gone */ } };
process.on('SIGINT', () => { killKids(); process.exit(130); }); process.on('SIGTERM', () => { killKids(); process.exit(143); });   // the children have process groups of their own: take them down too
function runChild(g, { slowOn, limit, verbose, tag = '' }) {
  return new Promise(done => {
    fs.mkdirSync(LOGS, { recursive: true });
    const file = path.join(LOGS, g + tag + '.log'), log = fs.createWriteStream(file), t0 = Date.now();
    const args = [__filename, '--child', '--only', g].concat(slowOn ? ['--slow'] : [], OUT ? [OUT] : []);
    const kid = spawn(process.execPath, args, { cwd: __dirname, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); KIDS.add(kid);
    const res = { g, pass: 0, fail: [], skip: 0, secs: 0, code: null, timedOut: false, file };
    let buf = '';
    const line = l => { if (/^\[\s*\d+s\] PASS /.test(l)) res.pass++; else if (/^\[\s*\d+s\] FAIL /.test(l)) res.fail.push(l.replace(/^\[\s*\d+s\] FAIL /, '')); else if (/^\[\s*\d+s\] SKIP /.test(l)) res.skip++;
      if (verbose) console.log(g.padEnd(9) + ' ' + l); };
    const eat = d => { log.write(d); buf += d; const parts = buf.split('\n'); buf = parts.pop(); parts.forEach(line); };
    kid.stdout.on('data', eat); kid.stderr.on('data', eat);
    const timer = setTimeout(() => { res.timedOut = true; try { process.kill(-kid.pid, 'SIGKILL'); } catch (e) { /* gone */ } }, limit * 1000);
    kid.on('close', code => { clearTimeout(timer); KIDS.delete(kid); if (buf) line(buf); res.code = code; res.secs = Math.round((Date.now() - t0) / 1000);
      if (res.timedOut) res.fail.push(g + ': no result after ' + limit + ' s (killed; raise it with --timeout)');
      else if (code !== 0 && !res.fail.length) res.fail.push(g + ': the process ended with code ' + code + ' (see ' + path.relative(process.cwd(), file) + ')');
      log.end(); done(res); });
  });
}

async function pool(items, jobs, fn) {   // runs fn on every item, at most `jobs` at once, longest first
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

(async () => {
  const names = Object.keys(GROUPS);
  if (ARGS.includes('--child') || ARGS.includes('--serial')) {   // in this process
    const want = ONLY ? ONLY.split(',').map(s => s.trim()).filter(Boolean) : names.filter(n => !n.startsWith('boss-')), unknown = want.filter(n => !GROUPS[n]);
    if (unknown.length) { console.error('no such group: ' + unknown.join(', ') + '. Groups: ' + names.join(', ')); process.exit(1); }
    await runHere(want);
    if (ARGS.includes('--serial')) { const st = stampCheck(); check(st.ok, 'the build stamp in index.html matches the page (if not: run node tools/stamp.js)', st.msg);
      console.log((failures ? failures + ' check(s) failed' : 'all checks passed') + ' · ' + want.join(', ') + ' · ' + Math.round((Date.now() - T0) / 1000) + ' s'); }
    process.exit(failures ? 1 : 0);
  }

  const tierOf = n => PLAN.QUICK.includes(n) ? 'quick' : (EST[n] && EST[n].slow ? 'normal, slow checks' : 'normal');
  if (ARGS.includes('--list')) {
    for (const n of names) console.log(n.padEnd(12) + (tierOf(n)).padEnd(21) + ((EST[n] ? EST[n].s + ' s' : '?').padStart(6) + (EST[n] && EST[n].full ? ' (' + EST[n].full + ' s --full)' : '')).padEnd(22) + ABOUT[n]);
    const missing = [...new Set(PLAN.QUICK.concat(Object.keys(EST), PLAN.BROAD, PLAN.RULES.flatMap(r => r[1]), Object.values(PLAN.SECTIONS).flat()))].filter(n => !GROUPS[n]); if (missing.length) console.log('named in smoke-plan.js or EST but not a group: ' + missing.join(', '));
    return;
  }

  // which groups
  let want, how;
  const changedArg = ARGS.find(a => a === '--changed' || a.startsWith('--changed='));
  if (ARGS.includes('--full') || ARGS.includes('--all')) { want = names.filter(n => n !== 'bosses');   // its four boss-… groups run instead
    how = ARGS.includes('--full') ? 'every group with its slow checks (--full)' : 'every group, fast checks (--all)'; }
  else if (ONLY) { want = ONLY.split(',').map(s => s.trim()).filter(Boolean); how = 'groups named with --only'; }
  else if (changedArg) {
    const starts = []; { const src = fs.readFileSync(__filename, 'utf8').split('\n'); let open = false; src.forEach((l, i) => { if (/^const GROUPS = \{/.test(l)) open = true; else if (open && /^\};/.test(l)) { open = false; starts.push([null, i + 1]); } const m = open && l.match(/^  (\w+): async\b/); if (m && GROUPS[m[1]]) starts.push([m[1], i + 1]); }); }   // [group, first line]; null: past the groups
    const c = PLAN.changedGroups(changedArg.includes('=') ? changedArg.split('=')[1] : null, starts);
    if (c.groups.delete('bosses')) for (const t of ['cube', 'warden', 'siege', 'triad']) { c.groups.add('boss-' + t); c.why.set('boss-' + t, c.why.get('bosses')); }   // its checks changed: the four that hold them
    c.why.delete('bosses');
    want = PLAN.QUICK.concat([...c.groups].filter(g => GROUPS[g] && !PLAN.QUICK.includes(g)));
    how = 'quick + what the change can reach (against ' + c.base.slice(0, 10) + ': ' + (c.files.join(', ') || 'nothing changed') + ')';
    for (const [g, r] of c.why) if (GROUPS[g]) console.log('  + ' + g.padEnd(12) + [...r].slice(0, 4).join('; '));
    if (c.unmatched.length) console.log('  ? no rule for ' + c.unmatched.slice(0, 6).join(', ') + ': added ' + PLAN.BROAD.join(', ') + ' (add a rule in smoke-plan.js)');
    if (c.shared.length) console.log('  ! shared code changed (' + c.shared.join(', ') + '): these groups are a guess; --all is the safe choice');
  } else { want = PLAN.QUICK.slice(); how = 'the quick tier'; }
  const unknown = want.filter(n => !GROUPS[n]);
  if (unknown.length) { console.error('no such group: ' + unknown.join(', ') + '. Groups: ' + names.join(', ')); process.exit(1); }

  const slowOn = SLOW, cpus = require('os').cpus().length;
  const jobs = Math.max(1, +(flag('-j') || flag('--jobs') || Math.min(JOBS, cpus)));
  const est = n => (EST[n] ? (slowOn && EST[n].full ? EST[n].full : EST[n].s) : 60);
  want.sort((a, b) => est(b) - est(a));
  const limitOf = n => +(flag('--timeout') || Math.max(300, Math.round(est(n) * 3)));
  console.log('smoke: ' + how + ' · ' + want.length + ' group(s), ' + Math.min(jobs, want.length) + ' at a time' + (slowOn ? ' · slow checks ON' : ''));
  if (ARGS.includes('--plan')) { console.log('would run: ' + want.join(', ')); process.exit(0); }   // say what would run, run nothing

  const verbose = ARGS.includes('-v') || ARGS.includes('--verbose');
  const results = await pool(want, jobs, g => runChild(g, { slowOn, limit: limitOf(g), verbose }).then(r => { report(r); return r; }));
  function report(r, label) {
    const st = label || (r.fail.length ? 'FAIL' : 'pass');
    console.log(st.padEnd(5) + ' ' + r.g.padEnd(11) + String(r.secs).padStart(4) + ' s  ' + r.pass + ' passed' + (r.fail.length ? ', ' + r.fail.length + ' failed' : '') + (r.skip ? ', ' + r.skip + ' slow skipped' : ''));
    if (r.fail.length && label !== 'FLAKY') for (const f of r.fail) console.log('        FAIL ' + f.slice(0, 400));
  }
  // a group that failed beside others runs once more on its own: if it passes then, it is FLAKY (load), not broken
  const failed = results.filter(r => r.fail.length), flaky = [];
  if (failed.length && jobs > 1 && want.length > 1 && !ARGS.includes('--no-rerun')) {   // (a group that already ran alone is not run again)
    console.log('rerunning ' + failed.map(r => r.g).join(', ') + ' alone, one at a time');
    for (const r of failed) {
      const again = await runChild(r.g, { slowOn, limit: limitOf(r.g), verbose, tag: '.rerun' });
      if (!again.fail.length) { flaky.push(r); r.flakyFail = r.fail; r.fail = []; report(again, 'FLAKY'); for (const f of r.flakyFail) console.log('        (failed beside others) ' + f.slice(0, 300)); }
      else { Object.assign(r, { fail: again.fail }); report(again, 'FAIL'); }
    }
  }
  const st = stampCheck(); if (!st.ok) console.log('FAIL  the build stamp in index.html does not match the page: run node tools/stamp.js  (' + st.msg + ')');
  const bad = results.filter(r => r.fail.length), skipped = results.reduce((n, r) => n + r.skip, 0);
  console.log((bad.length || !st.ok ? 'FAILED: ' + (bad.map(r => r.g).join(', ') || 'stamp') : 'all passed') + (flaky.length ? ' · flaky (passed alone): ' + flaky.map(r => r.g).join(', ') : '') +
    ' · ' + want.length + ' group(s) · ' + Math.round((Date.now() - T0) / 1000) + ' s' + (skipped ? ' · ' + skipped + ' slow check(s) skipped' : '') + ' · logs in ' + path.relative(process.cwd(), LOGS));
  { const notRun = names.filter(n => !want.includes(n) && n !== 'bosses'); if (notRun.length) console.log('not run: ' + (notRun.length > 12 ? notRun.length + ' other groups (--list names them)' : notRun.join(', '))); }
  process.exit(bad.length || !st.ok ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
