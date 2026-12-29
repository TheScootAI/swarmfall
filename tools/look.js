// The quick looking tool for work on the graphics: a saved list of views, each the same moment of the same game every
// time (the clock is moved by hand and chance is seeded), so a change can be compared as the same shot before and after.
//   node tools/look.js <out-dir> [views] [--game <other index.html>] [--q "gfx=low"] [--vs <dir>] [--info]
// views: names from VIEWS below, comma separated (all of them when left out). --game draws another copy of the page (the
// main checkout's, for a "before"). --vs also writes <view>.vs.png: that folder's picture on the left, this one's on the
// right. --info prints draw calls and triangles for each view. Nothing is really drawn while the clock is moved, only the
// frame that is kept, so a view takes seconds; run a few at once with --jobs 3.
// The `motion` view is six frames in a row, a 30th of a second apart: look for flicker, popping and crawling edges.
// shots.js is the slower, fuller set (every screen, real time).
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const A = process.argv.slice(2), opt = (n, d) => { const i = A.indexOf('--' + n); if (i < 0) return d; const v = A[i + 1]; A.splice(i, 2); return v; }, flag = n => { const i = A.indexOf('--' + n); if (i < 0) return false; A.splice(i, 1); return true; };
const GAME = path.resolve(opt('game', path.join(__dirname, '..', 'index.html'))), Q = opt('q', 'gfx=high'), VS = opt('vs', null), JOBS = +opt('jobs', 3), INFO = flag('info'), TALLY = flag('tally');
const OUT = path.resolve(A[0] || path.join(__dirname, 'out', 'look')), ONLY = A[1] ? A[1].split(',') : null;
const PHONE = { ...devices['iPhone 13'], viewport: { width: 402, height: 874 }, screen: { width: 402, height: 874 } };
const INIT = `(() => { window.__info = { calls: 0, tris: 0 }; let a = 0x51f15e; Math.random = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let cb = null, t = 1000, skip = false; window.requestAnimationFrame = f => { cb = f; return 1; };
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const o = WebGL2RenderingContext.prototype[k]; WebGL2RenderingContext.prototype[k] = function (...x) { const w = window.__swarmfall, b = w && w.backdrop && w.backdrop.userData.SKY; if (skip && !(b && b.baking)) return; const I = window.__info; I.calls++; I.tris += (k[4] === 'E' ? x[1] : x[2]) / 3 * (/Inst/.test(k) ? x[x.length - 1] : 1); return o.apply(this, x); }; }
  const one = () => { t += 1000 / 60; const f = cb; cb = null; if (f) f(t); };
  // n frames, nothing drawn. each: run before every frame. safe: the ship cannot be lost (default)
  window.__step = (n, each) => { skip = true; const s = window.__swarmfall; for (let i = 0; i < n; i++) { if (s && window.__safe !== false) { s.P.hp = s.S.maxHp; s.G.revive = 9; } if (window.__x != null) s.P.target = window.__x; if (each && each(s, i)) return i; one(); } return n; };
  window.__shoot = () => { window.__info = { calls: 0, tris: 0 }; skip = false; one(); skip = true; };
  window.__go = (wave, up = {}, sec = 6.5) => { const s = window.__swarmfall; a = 0x51f15e;   // chance starts over here, so a build that makes more or fewer things as it loads still plays the same game
     s.DBG.wave = wave; s.DBG.up = up; s.DBG.god = false; s.startRun(true); __step(3000, s => s.G.state === 'play'); window.__x = 120; __step(sec * 60); };
  window.__clear = () => { const s = window.__swarmfall, G = s.G; for (const e of G.enemies) if (!e.dead) s.despawn(e); G.queue.length = 0; G.flights = 0; G.eb.length = 0; G.em.length = 0; G.pb.length = 0; };
  window.__kill = list => { const s = window.__swarmfall; for (const e of list) s.damageEnemy(e, 1e9, e.x, e.y, false); };
})()`;
// Each view: what to set up (run in the page), and `more`: further frames to keep, as [name, frames on].
const VIEWS = {
  title: { f: () => { const s = window.__swarmfall; for (const k in s.BAY.types) s.meta.seen[k] = true; s.meta.best = 12; s.meta.scrap = 1234; s.meta.runs = 37; Object.assign(s.meta.stats, { kills: 4821, bosses: 5, shots: 61234, hits: 40321 }); s.bayRefresh(); __step(420); } },
  launch: { f: () => { const s = window.__swarmfall; s.startRun(true); __step(75); } },
  formation: { f: () => { __go(17, { shield: 1, drone: 2 }, 7.2); } },
  swarm3: { f: () => { __go(3, {}, 6); } },
  pickups: { f: () => { __go(17, { shield: 1, drone: 2 }, 7.2); const s = window.__swarmfall, L = s.G.enemies.filter(e => e.laser); if (L[0]) { L[0].laser.phase = 'fire'; L[0].laser.t = 1.6; } s.spawnPick('scrap', 250, 380); s.spawnPick('scrap', 300, 300); s.spawnPick('heart', 200, 420); __step(24); } },
  elites: { f: () => { __go(40, {}, 6.5); } },
  hive: { f: () => { const s = window.__swarmfall; __go(s.bossAt(1), { twin: 1 }, 9); }, more: [['hive-die1', 0, () => __kill(window.__swarmfall.G.enemies.filter(e => !e.dead && e.def.boss))], ['hive-die1', 12], ['hive-die2', 40], ['hive-die3', 120]] },
  cube: { f: () => { const s = window.__swarmfall; __go(s.bossAt(2), {}, 9); console.log('POS ' + JSON.stringify(s.G.enemies.filter(e => e.def.boss).map(e => [Math.round(e.x), Math.round(e.y)]))); } },
  warden: { f: () => { const s = window.__swarmfall; __go(s.bossAt(3), {}, 6); __step(1200, s => { const e = s.G.enemies.find(e => e.def.boss); return e && e.bm && e.bm.phase === 'fire'; }); __step(14); } },
  siege: { f: () => { const s = window.__swarmfall; __go(s.bossAt(4), {}, 6); __step(1500, s => { const e = s.G.enemies.find(e => e.def.boss); return e && e.open > 0.95; }); } },
  triad: { f: () => { const s = window.__swarmfall; __go(s.bossAt(5), {}, 9); } },
  queen: { f: () => { const s = window.__swarmfall; __go(s.bossAt(6), {}, 9); } },
  kills: { f: () => { __go(17, {}, 7); const s = window.__swarmfall; const pickOne = t => s.G.enemies.find(e => !e.dead && e.type === t && e.y > 40); window.__k = ['beetle', 'mite', 'wasp', 'weaver', 'splitter'].map(pickOne).filter(Boolean); __kill(window.__k); __step(2); }, more: [['kills2', 6], ['kills3', 12], ['kills4', 20]] },
  boosters: { f: () => { __go(17, { arc: 3, orb: 3, emp: 1, cluster: 2, gas: 1, flame: 1, toot: 2, seeker: 2, shield: 1 }, 5); window.__safe = true; __step(120); }, more: [['boosters2', 45], ['boosters3', 60]] },
  laser: { f: () => { __go(17, { beam: 2, sat: 2 }, 6.5); __step(900, s => s.P.las && s.P.las.def && s.P.las.y > 180 && s.P.las.y < 520); } },
  // the Minefield: the pod winding up, letting go of them, the field settled, two of them going off, the last of them red among the ship's rows, one meeting the ship. The swarm sits still meanwhile
  mines: { f: () => { const s = window.__swarmfall; __go(12, { mine: 3 }, 0.1); window.__still = (n, u) => __step(n, (s, i) => { s.G.diveT = s.G.shootT = 99; s.G.pb.length = 0; s.G.eb.length = 0; return u && u(s, i); }); window.__x = 180; __still(420); s.clearMines(); __still(2); s.launchMines(3); __still(300, s => s.fields[0].t > s.MINES.climb + 0.4); },
    more: [['mines2', 14], ['mines3', 16], ['mines4', 0, () => __still(45)], ['mines4', 0], ['mines5', 0, () => { const s = window.__swarmfall, m = s.fields[0].mines.filter(m => m.live), a = s.spawnEnemy('mite', null, null, { x: m[0].x, y: m[0].y - 30 }), b = s.spawnEnemy('beetle', null, null, { x: m[3].x, y: m[3].y - 34 }); s.launchDive(a); s.launchDive(b); __still(60, s => !m[0].on || !m[3].on); __still(5); }], ['mines5', 0], ['mines6', 0, () => __still(6)], ['mines6', 0],
      ['mines7', 0, () => { const s = window.__swarmfall; window.__x = 330; __still(1500, s => { for (const e of s.G.enemies) if (e.state === 'dive') s.despawn(e); return s.fields[0].mines.some(m => m.on && m.y > s.P.y - 30); }); }], ['mines7', 0], ['mines8', 0, () => { const s = window.__swarmfall, m = s.fields[0].mines.find(m => m.on && m.y > s.P.y - 40); window.__x = m.x; __still(200, () => !m.on); __still(4); }], ['mines8', 0]] },
  // the Fire Hound: at its berth, a breath at a wasp, a mite and a beetle that come down past it, and what is left burning. hounds: with every other companion, in the middle and at both walls
  hound: { f: () => { const s = window.__swarmfall; __go(12, { hound: 3 }, 0.1); window.__still = (n, u) => __step(n, (s, i) => { s.G.diveT = s.G.shootT = 99; s.G.pb.length = 0; s.G.eb.length = 0; return u && u(s, i); }); window.__x = 180; __still(420); },
    more: [['hound2', 0, () => { const s = window.__swarmfall; for (const [t, x, y] of [['wasp', 130, 520], ['beetle', 178, 505], ['mite', 105, 500]]) { const e = s.spawnEnemy(t, null, null, { x, y }); e.hp = e.maxHp = 400; e.state = 'dive'; e.t = 0; s.launchDive(e); } __still(300, s => s.HD.on && s.HD.used > 0.3); }], ['hound2', 0], ['hound3', 6], ['hound4', 6], ['hound5', 0, () => __still(24)], ['hound5', 0], ['hound6', 0, () => __still(24)], ['hound6', 0]] },
  burning: { f: () => { const s = window.__swarmfall; __go(12, { hound: 3 }, 0.1); window.__still = n => __step(n, s => { s.G.diveT = s.G.shootT = 99; s.G.pb.length = 0; s.G.eb.length = 0; }); window.__x = 330; __still(420);
    ['mite', 'wasp', 'weaver', 'splitter', 'beetle'].forEach((t, i) => { const e = s.spawnEnemy(t, null, null, { x: 40 + i * 62, y: 290 + (i % 2) * 40 }); e.hp = e.maxHp = 1e5; s.launchDive(e); e.sear = 9; e.searLv = 1; e.sx = e.x; e.sy = e.y; e.svx = 0; e.svy = 60; }); __still(20); }, more: [['burning2', 4], ['burning3', 4], ['burning4', 16]] },
  hounds: { f: () => { __go(12, { hound: 1, beam: 1, drone: 3, shield: 1, sentry: 1 }, 6); window.__x = 180; __step(60); }, more: [['hounds2', 0, () => { window.__x = 0; __step(90); }], ['hounds2', 0], ['hounds3', 0, () => { window.__x = 360; __step(110); }], ['hounds3', 0]] },
  sim: { f: () => { const s = window.__swarmfall, G = s.G; __go(3, {}, 1); __clear(); G.wave = s.bossAt(1); s.startSim(); s.SIMS.waitT = 9; s.simBegin(); __step(420); } },
  shuttle: { f: () => { __go(1, {}, 5); const s = window.__swarmfall; s.G.queue.length = 0; s.G.flights = 0; __kill(s.G.enemies.filter(e => !e.dead)); __step(1800, s => { if (s.G.enemies.some(e => !e.dead)) __kill(s.G.enemies.filter(e => !e.dead)); return s.G.state === 'cut' && s.G.cut.kind === 'shuttle' && s.G.cut.t > s.G.cut.dur * 0.72; }); } },
  dock: { f: () => { const s = window.__swarmfall, G = s.G; __go(s.bossAt(1), {}, 6); __kill(G.enemies.filter(e => !e.dead && e.def.boss)); __step(3000, s => { if (s.G.boss == null) for (const e of s.G.enemies) if (!e.dead) s.despawn(e); return s.G.state === 'cut' && s.G.cut.kind === 'dock' && s.G.cut.t > s.G.cut.dur * 0.5; }); } },
  // the sky alone: nothing in play, no words. sky: where it starts; sky2..: further on; moods, a planet of each kind; then a wide window
  sky: { f: () => { __sky(3); }, more: [['sky2', 0, () => __skyGo(26)], ['sky2', 0], ['sky3', 0, () => __skyGo(27)], ['sky3', 0], ['sky4', 0, () => __skyGo(27)], ['sky4', 0]] },
  sky812: { dev: { viewport: { width: 402, height: 812 }, deviceScaleFactor: 2 }, f: () => { __sky(3); }, more: [['sky812b', 0, () => __skyGo(40)], ['sky812b', 0], ['sky812c', 0, () => __skyGo(40)], ['sky812c', 0]] },   // the owner's window: no bars above and below the field, for the page's edge colours (EDGE)
  skymood: { dev: { viewport: { width: 402, height: 812 }, deviceScaleFactor: 2 }, f: () => { __sky(3); }, more: [['skymood1', 0, () => { __sky(9); __skyGo(20); }], ['skymood1', 0], ['skymood2', 0, () => { __sky(15); __skyGo(20); }], ['skymood2', 0], ['skymood3', 0, () => { __sky(21); __skyGo(20); }], ['skymood3', 0]] },   // the sky's light as the bosses go by (SKY.moods)
  skymoon: { f: () => { __sky(9, 1, 240, 60, 300); } },
  skygiant: { f: () => { __sky(15, 2, 560, 330, 250); } },
  skysea: { f: () => { __sky(21, 0, 500, 300, 100); } },
  skylaunch: { f: () => { __sky(2); const k = window.__swarmfall.backdrop.userData; k.SKY.sp = 1.85; k.skyStep(1 / 60, 1.85, false); } },
  skywide: { dev: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, f: () => { __sky(3, 2, 560, 330, 250); } },
  titlewide: { dev: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, f: () => { __step(420); } },
  titlesmall: { dev: { viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 }, f: () => { __step(420); } },
  // every ordinary kind, large, on the plain backdrop: for judging the models. Then the bosses.
  // the home-screen icon, from the game's own models: the ship, its shots, a wasp and two mites over the blue world. Cut to size by tools/icon.sh
  icon: { dev: { viewport: { width: 512, height: 512 }, deviceScaleFactor: 2 }, f: () => { __icon(); } },
  zoo: { f: () => { __zoo(['mite', 'wasp', 'weaver', 'splitter', 'triplet', 'beetle', 'lancer', 'latcher'], 2, 3.1); } },
  bosszoo: { f: () => { __zoo(['boss', 'cube', 'warden', 'siege', 'triad', 'final'], 2, 1.5); } },
  shipzoo: { f: () => { __zoo([], 2, 1); const s = window.__swarmfall; s.P.inv = 0; s.P.shieldUp = false; s.ship.scale.setScalar(6); s.P.y = 420; } },
  // the effects: a lancer aiming and then firing, a full set of enemy fire, the nova, a warp, a latcher's blast, a run of kills with Volatile Payload
  lancer: { f: () => { __go(17, {}, 7.2); const s = window.__swarmfall, L = s.G.enemies.filter(e => e.laser); if (L[0]) { L[0].laser.phase = 'charge'; L[0].laser.t = 1.3; } __step(50); }, more: [['lancer2', 45]] },
  volley: { f: () => { __go(17, {}, 7.2); const s = window.__swarmfall, G = s.G; for (let i = 0; i < 3; i++) s.fireMissile(90 + i * 90, 200, (i - 1) * 40, 90); s.fireMissile(200, 160, 220, 20, 0.9); __step(34); for (let i = 0; i < 7; i++) { G.eb.push({ x: 60 + i * 44, y: 430 + (i % 2) * 26, vx: (i - 3) * 22, vy: 190, r: i % 3 ? 5 : 7, kind: 0, dead: false }); G.eb.push({ x: 60 + i * 44, y: 520 + (i % 2) * 20, vx: (i - 3) * 30, vy: 260, r: 4, kind: 1, turn: 0, dead: false }); } __step(3); } },
  nova: { f: () => { __go(17, { nova: 2 }, 7); const s = window.__swarmfall; window.__x = 180; __step(60); for (let i = 0; i < 9; i++) s.G.eb.push({ x: 40 + i * 35, y: 560, vx: 0, vy: 30, r: 5, kind: 0, dead: false }); s.P.inv = 0; s.P.shieldUp = false; s.hitPlayer(); __step(12); }, more: [['nova2', 30], ['nova3', 40]] },
  warp: { f: () => { __go(17, { warp: 2, burst: 1, shield: 1 }, 7); const s = window.__swarmfall; window.__x = null; s.S.warp = 2; s.P.sideCd = 0; s.sideWarp(1); __step(2); }, more: [['warp2', 6]] },
  latch: { f: () => { __go(17, { shield: 1 }, 7); const s = window.__swarmfall, e = s.spawnEnemy('latcher', null, null, { x: 150, y: 600 }); e.state = 'latch'; e.side = -1; e.fuse = 0.5; e.hold = 0; e.tick = 0; __step(33); }, more: [['latch2', 6], ['latch3', 14]] },
  blast: { f: () => { __go(17, { blast: 3 }, 7); const s = window.__swarmfall, L = s.G.enemies.filter(e => !e.dead && e.y > 60); let i = 0; __step(80, () => { if (i % 8 === 0 && L[i / 8]) __kill([L[i / 8]]); i++; }); }, more: [['blast2', 10]] },
  // every ordinary kind in four poses (straight on, its rock to one side, turned a quarter, from behind and above): a model must hold up at each
  poses: { f: () => { const T = ['mite', 'wasp', 'weaver', 'splitter', 'triplet', 'beetle', 'lancer', 'latcher'], R = [[0, 0, 0], [0.18, 0.55, 0], [0.9, 1.3, 0.8], [0, 0, 1.57]]; __zoo(T.flatMap(t => [t, t, t, t]), 4, 2.1);
    const s = window.__swarmfall; s.G.enemies.filter(e => !e.dead).forEach((e, i) => { e.g.position.set((i % 4 + 0.5) * 100 - 200, 340 - Math.floor(i / 4) * 96, 0); e.g.rotation.set(...R[i % 4]); }); } },
  // two wyrms diving, a tenth of a second apart (their places go to the console): the head must point the way each flies
  wyrmdive: { f: () => { __go(8, {}, 7); __clear(); const s = window.__swarmfall; window.__x = 200; window.__wy = [[110, 60, 1], [290, 90, 3.4]].map(([x, y, ph]) => { const e = s.spawnEnemy('weaver', null, null, { x, y }); e.hp = e.maxHp = 1e9; e.ph = ph; s.launchDive(e); return e; }); __step(30); console.log('POS ' + JSON.stringify(window.__wy.map(e => [Math.round(e.x), Math.round(e.y)]))); },
    more: Array.from({ length: 11 }, (_, i) => ['wyrmdive' + String(i + 2).padStart(2, '0'), 6, null]) },
  // the beetle, at the size of play: a formation flying in, sitting, just as its beetles leave (opening), and diving; then large, from shut to open
  // (and an elite); and six frames a 60th of a second apart, for its wings: they must shiver, not strobe
  beetles: { f: () => { __go(17, { shield: 1 }, 3.6); }, more: [['beetles2', 260], ['beetles3', 0, () => { const s = window.__swarmfall; s.G.diveT = 99; for (const e of s.G.enemies) if (e.type === 'beetle' && !e.dead) s.launchDive(e); }], ['beetles3', 7], ['beetles4', 50], ['beetles5', 60]] },
  beetlezoo: { f: () => { __zoo(['beetle', 'beetle', 'beetle', 'beetle', 'beetle', 'beetle'], 2, 4.8); const s = window.__swarmfall; s.G.enemies.filter(e => !e.dead).forEach((e, i) => { s.beetlePose(e.g, [0, 0.001, 0.35, 0.65, 1, 1][i], 0); e.g.position.y -= 25; if (i !== 5) e.g.rotation.set(0, 0, 0); }); } },
  beetlebeat: { strip: 6, skip: 0, f: () => { __go(17, { shield: 1 }, 7.2); const s = window.__swarmfall; s.G.diveT = 99; for (const e of s.G.enemies) if (e.type === 'beetle' && !e.dead) s.launchDive(e); __step(34); } },
  // the beetle everywhere else it flies: past the title's windows; as a hologram; an elite in its ring, one an EMP has knocked out, one being hit; the Siege Beetle's
  beetlebay: { f: () => { const s = window.__swarmfall; __step(10); s.bayClear(); s.BAYS.next = 99; s.bayFlight('wall'); __step(330); }, more: [['beetlebay2', 60]] },
  beetleholo: { f: () => { const s = window.__swarmfall, G = s.G; __go(3, {}, 1); __clear(); G.wave = s.bossAt(1); s.startSim(); s.SIMS.waitT = 9; s.simBegin(); G.queue.length = 0; for (let i = 0; i < 4; i++) s.spawnHolo('beetle', Array.from({ length: 400 }, (_, k) => k % 2 ? 0.45 : 0.2 + i * 0.2), 0, 0); __step(100); } },
  beetlefx: { f: () => { __go(17, {}, 7.2); __clear(); const s = window.__swarmfall; s.G.diveT = 99; s.G.queue.length = 0; const at = (x, y, o) => { const e = s.spawnEnemy('beetle', null, null, { x, y, ...o }); s.launchDive(e); return e; };
    at(60, 200, { elite: 1 }); at(140, 200, { elite: 2 }); const k = at(220, 200), h = at(300, 200); at(100, 300, { elite: 3 }); __step(24); s.empHit(k, 3); __step(8); s.damageEnemy(h, 1); } },
  beetlekids: { f: () => { const s = window.__swarmfall; __go(s.bossAt(4), {}, 6); s.G.god = true; __step(1500, s => s.G.enemies.some(e => e.pack && e.popT > 0)); __step(14); }, more: [['beetlekids2', 34], ['beetlekids3', 60]] },
  // the bosses straight on, as they are mostly seen
  bossfront: { f: () => { __zoo(['boss', 'cube', 'warden', 'siege', 'siege', 'triad', 'triadGuard', 'final'], 2, 1.5); const s = window.__swarmfall; let n = 0; s.G.enemies.forEach(e => { e.g.rotation.set(0, 0, 0); const u = e.g.userData; if (e.type === 'siege') { const o = n++; u.core.visible = !!o; u.shL.position.x = -13.5 - o * 17; u.shR.position.x = 13.5 + o * 17; u.shL.rotation.z = o * 0.5; u.shR.rotation.z = -o * 0.5; } if (e.type === 'final') { u.core.visible = true; u.eye.visible = true; } }); } },
  // what is on your side, large: the station, the shuttle, the drones, the satellite, the pickups and the crate (copies of the game's own models, found by name)
  kitzoo: { f: () => { __zoo([], 2, 1); const s = window.__swarmfall, put = (n, x, y, k, r) => { const o = s.scene.getObjectByName(n); if (!o) return; const c = o.clone(); c.visible = true; c.traverse(m => { m.visible = true; }); c.position.set(x, y, 0); c.scale.setScalar(k); if (r) c.rotation.set(...r); s.scene.add(c); };
    s.P.y = 2000; put('station', 0, 255, 1.45); put('shuttle', -110, 20, 3.4, [0.2, 0.3, 0]); put('shuttle', 90, 20, 3.4, [0, 0, 0]); put('drone', -150, -150, 5, [0.2, 0.5, 0]); put('laserDrone', -60, -150, 5, [0.2, 0.4, 0]); put('sat', 60, -150, 4.5, [0.2, 0.3, 0]); put('crate', 150, -150, 5, [0.3, 0.4, 0]);
    const a = s.spawnPick('scrap', 60, 720), b = s.spawnPick('scrap', 160, 720, 4), c = s.spawnPick('heart', 290, 720); for (const p of [a, b, c]) { p.mesh.scale.setScalar(3.4); p.mesh.position.set(p.x - 201, -270, 0); p.core.rotation.set(0.3, 0.5, 0); }
    s.G.picks.length = 0; } },
  // a latcher clamped on the ship (as it sits there in play: turned a quarter), large
  clamp: { f: () => { __zoo(['latcher'], 1, 6); const s = window.__swarmfall, e = s.G.enemies.find(e => !e.dead); s.P.inv = 0; s.P.shieldUp = false; s.ship.scale.setScalar(6); s.P.y = 420; e.g.position.set(60, -10, 30); e.g.rotation.set(0, 0, -Math.PI / 2); } },
  // the wyrm, the cubecoon and the great cubecoon. ibig: a weaver, a splitter and the Fracture Cube, large, as they move; ihalf: the cube's
  // half and quarter; itrue: a small formation at its true size, then (itrue2..) the weavers and a splitter in their dives; idive: six frames of that dive
  ibig: { f: () => { __zoo(['weaver', 'splitter', 'cube'], 1, 7.5); const s = window.__swarmfall, E = s.G.enemies.filter(e => !e.dead), [w, sp, c] = E; s.P.y = 2000;
      w.g.position.set(0, 275, 0); sp.g.position.set(0, 20, 0); c.g.position.set(0, -215, 0); c.g.scale.setScalar(2.15); c.g.rotation.set(0.25, 0.4, 0.2); sp.g.scale.setScalar(7);
      { let x = 0, y = 0; for (let i = 0; i < 50; i++) s.wyrmLook(w.g, x += 2.4, y += 1.6, 2.2 + i / 60, 1 / 60); w.g.rotation.x += 0.2; }
      s.coonLook(sp.g, 0.6, 0, 0); sp.g.rotation.set(0.2, 0.42, 0.08); } },
  ihalf: { f: () => { __zoo(['splitter', 'splitter', 'cube', 'cube'], 2, 7); const s = window.__swarmfall, E = s.G.enemies.filter(e => !e.dead); s.P.y = 2000;
      s.coonLook(E[0].g, 0.6, 0, 0); E[0].g.rotation.set(0, 0, 0); s.coonLook(E[1].g, 3.1, 0, 0.9); E[1].g.rotation.set(0.5, -0.9, 0.3);
      E[2].g.scale.setScalar(2.2); E[2].g.rotation.set(0, 0, 0); E[3].g.scale.setScalar(2.2); E[3].g.rotation.set(0.5, 0.9, 0.5); } },
  itrue: { f: () => { __go(17, {}, 1); __clear(); const s = window.__swarmfall, row = ['wasp', 'weaver', 'splitter', 'weaver', 'splitter', 'weaver', 'beetle'], row2 = ['mite', 'mite', 'triplet', 'mite', 'mite', 'lancer', 'mite'];
      window.__e = row.map((t, i) => s.spawnEnemy(t, i + 1, 1, i === 3 || i === 2 ? { elite: true } : {})); row2.forEach((t, i) => s.spawnEnemy(t, i + 1, 2)); window.__x = 330; __step(150); window.__pos = () => console.log('POS ' + JSON.stringify(window.__e.map(e => [e.type, Math.round(e.x), Math.round(e.y), e.state]))); __pos(); },
    more: [['x', 0, () => { const s = window.__swarmfall, E = window.__e; window.__x = 60; s.launchDive(E[1]); s.launchDive(E[5]); s.launchDive(E[2]); E[1].lead = E[5].lead = E[2].lead = null; }], ['itrue2', 34], ['x', 0, () => __pos()], ['itrue3', 14], ['x', 0, () => __pos()], ['itrue4', 14], ['x', 0, () => __pos()]] },
  iweave: { f: () => { __go(17, {}, 1); __clear(); const s = window.__swarmfall, E = [2, 4, 6, 3].map((c, i) => s.spawnEnemy('weaver', c, 1, i === 1 ? { elite: true } : {})); window.__x = 20; __step(120);
      E.forEach((e, i) => { __step(16); s.launchDive(e); e.lead = null; }); __step(30); s.G.eb.length = 0; document.getElementById('ui').style.visibility = 'hidden'; console.log('POS ' + JSON.stringify(E.map(e => [Math.round(e.x), Math.round(e.y), e.state]))); } },
  idive: { strip: 6, gap: 9, top: 150, f: () => { __go(17, {}, 1); __clear(); const s = window.__swarmfall, E = ['weaver', 'weaver', 'splitter', 'weaver'].map((t, i) => s.spawnEnemy(t, 2 + i * 2, 1, i === 3 ? { elite: true } : {})); window.__x = 200; __step(120); for (const e of E) { s.launchDive(e); e.lead = null; } __step(26); } },
  // six frames 1/60 s apart of weavers and a splitter in their dives (ifly), at their true size; the same enemies in every state that changes how they are
  // drawn (istates: top row plain, the three elite rings; second row hit, knocked out by an EMP, confused, in a hit flash); as holograms (iholo); past the
  // title's windows (ibay); a splitter destroyed (ikill, six frames); the Fracture Cube whole, its halves, its quarters and its last stand (icube..icube5)
  ifly: { strip: 6, skip: 0, top: 150, f: () => { __go(17, {}, 1); __clear(); const s = window.__swarmfall, E = ['weaver', 'weaver', 'splitter', 'weaver'].map((t, i) => s.spawnEnemy(t, 2 + i * 2, 1, i === 3 ? { elite: true } : {})); window.__x = 30; __step(170); for (const e of E) { s.launchDive(e); e.lead = null; } __step(50); s.G.eb.length = 0; document.getElementById('ui').style.visibility = 'hidden'; console.log('POS ' + JSON.stringify(E.map(e => [Math.round(e.x), Math.round(e.y), e.state]))); } },
  istates: { f: () => { __go(17, {}, 1); __clear(); const s = window.__swarmfall, T = ['weaver', 'splitter'], E = []; [0, 1, 2, 3].forEach(el => T.forEach((t, i) => E.push(s.spawnEnemy(t, 1 + el * 2 + i, 1, el ? { elite: el } : {}))));
      const F = []; [0, 1, 2, 3].forEach(k => T.forEach((t, i) => F.push(s.spawnEnemy(t, 1 + k * 2 + i, 3, {})))); window.__x = 20; __step(140); s.G.pb.length = 0;
      F[2].hp = F[3].hp = 1e6; s.empHit(F[2], 9); s.empHit(F[3], 9); s.confuse(F[4]); s.confuse(F[5]); F[0].hp = F[0].maxHp * 0.15; F[1].hp = F[1].maxHp * 0.15; __step(20); F[6].hp = F[7].hp = 1e6; F[6].flash = F[7].flash = 0; s.damageEnemy(F[6], 1); s.damageEnemy(F[7], 1); } },
  iholo: { f: () => { const s = window.__swarmfall, G = s.G; __go(3, {}, 1); __clear(); G.wave = s.bossAt(1); s.startSim(); s.SIMS.waitT = 9; s.simBegin(); G.queue.length = 0; for (let i = 0; i < 4; i++) s.spawnHolo(i % 2 ? 'splitter' : 'weaver', Array.from({ length: 400 }, (_, k) => k % 2 ? 0.3 + 0.1 * Math.sin(k / 9 + i) : 0.2 + i * 0.2 + 0.08 * Math.sin(k / 14)), 0, 0); __step(100); } },
  ibay: { f: () => { const s = window.__swarmfall; for (const k in s.BAY.types) s.meta.seen[k] = true; s.bayRefresh(); __step(10); s.bayClear(); s.BAYS.next = 99; s.bayFlight('group', 'weaver'); __step(240); s.bayFlight('pass', 'splitter'); __step(60); s.bayFlight('arc', 'weaver'); __step(120); console.log('POS ' + JSON.stringify(s.BAYS.f.filter(f => f.on).map(f => [f.type, f.kind, Math.round(f.x), Math.round(f.y)]))); }, more: [['ibay2', 40], ['ibay3', 40], ['ibay4', 40]] },
  ikill: { strip: 6, gap: 4, top: 60, f: () => { __go(17, {}, 1); __clear(); const s = window.__swarmfall, E = [3, 5].map((c, i) => s.spawnEnemy('splitter', c, 2, i ? { elite: true } : {})); window.__x = 20; __step(140); s.G.pb.length = 0; for (const e of E) s.damageEnemy(e, 1e9); __step(2); } },
  // the herd on swarm 9: one run, every four seconds, with the bare gun firing (--info for the count)
  herd: { dev: { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 }, f: () => { __go(9, {}, 0.1); window.__swarmfall.G.god = true; __step(170); }, more: [['x', 0, () => { document.getElementById('toast').style.visibility = 'hidden'; }], ['herd2', 240], ['herd3', 240], ['herd4', 240], ['herd5', 240], ['herd6', 240], ['herd7', 240], ['herd8', 240], ['herd9', 240]] },
  herdside: { dev: { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 }, f: () => { __go(9, {}, 1); const s = window.__swarmfall; s.G.god = true; __step(3000, s => s.G.enemies.some(e => e.type === 'ray' && e.cr.mode === 'curve' && e.cr.t > 0.35)); }, more: [['herdside2', 75], ['herdside3', 90]] },
  // one is destroyed in the middle of the herd: the blast, the fold, its glimmers circling, letting go
  herddeath: { dev: { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 }, f: () => { __go(9, {}, 12); const s = window.__swarmfall; s.G.god = true; window.__x = 330; __step(1500, s => s.G.enemies.some(e => e.type === 'ray' && e.cr.mode === 'swim' && !e.cr.mum && e.cr.deep < 0.02 && Math.abs(e.x - 180) < 110 && e.y > 180 && e.y < 420)); const e = window.__r = s.G.enemies.find(e => e.type === 'ray' && e.cr.mode === 'swim' && !e.cr.mum && e.cr.deep < 0.02 && Math.abs(e.x - 180) < 110 && e.y > 180 && e.y < 420); console.log('at', e.x, e.y); },
    more: [['x', 0, () => { __kill([window.__r]); __step(6); }], ['herddeath1', 0], ['herddeath2', 24], ['herddeath3', 70], ['herddeath4', 70], ['herddeath5', 80]] },
  // a ray hurt to half turns on the ship: the arc and the shots off its tail, then the glide down
  herdturn: { f: () => { __go(9, {}, 11); const s = window.__swarmfall; s.G.god = true; const e = s.G.enemies.find(e => e.type === 'ray' && e.cr.deep < 0.02 && !e.cr.mum && e.y > 150); s.damageEnemy(e, e.hp * 0.6); __step(600, () => e.cr.mode === 'turn' && e.cr.t > 0.45); }, more: [['herdturn2', 40], ['herdturn3', 60], ['herdturn4', 40]] },
  // the Void Ray everywhere else it is drawn: past the title's windows, its picture and its page in the Console, the bench's chips
  // what clings to a ray in play, as the game itself draws it: the blink of a hit, an EMP, and gas over it and its mites; then a ray badly hurt
  rayhit: { f: () => { const s = window.__swarmfall; __go(9, { emp: 1 }, 1); __step(900, s => s.G.enemies.some(e => e.type === 'ray' && e.cr.deep < 0.02 && e.y < 420)); const e = window.__r = s.G.enemies.find(e => e.type === 'ray'); window.__x = 330; s.G.pb.length = 0; __step(90); s.damageEnemy(e, 1); __step(1); },
    more: [['x', 0, () => { __step(20); window.__swarmfall.empHit(window.__r, 2); __step(30); }], ['rayemp', 0], ['x', 0, () => { const s = window.__swarmfall, e = window.__r; __step(150); s.launchCloud(0, e.x, e.y + 40, 3); __step(50); }], ['raygas', 0], ['x', 0, () => { const s = window.__swarmfall, e = window.__r; __step(200); s.damageEnemy(e, e.hp * 0.9); s.launchCloud(1, e.x, e.y + 10, 3); __step(55); }], ['rayhurt', 0]] },
  raybay: { f: () => { const s = window.__swarmfall; for (const k in s.INTRO_TEXT) s.meta.seen[k] = true; s.bayRefresh(); __step(10); s.bayClear(); s.BAYS.next = 99; s.bayFlight('pass', 'ray'); s.bayFlight('group', 'weaver'); __step(130); },
    more: [['raybay2', 70], ['x', 0, () => { window.__swarmfall.openConsole(); __step(60); }], ['raycon', 0], ['x', 0, () => { document.querySelector('[data-id="e:ray"]').click(); __step(30); }], ['raycon2', 0]] },
  raybench: { f: () => { const s = window.__swarmfall; s.DBG.wave = 9; s.openDebug ? s.openDebug() : dispatchEvent(new KeyboardEvent('keydown', { key: '`' })); __step(10); } },
  icube: { f: () => { const s = window.__swarmfall; __go(s.bossAt(2), {}, 9); window.__x = 40; window.__b = () => s.G.enemies.filter(e => !e.dead && e.def.boss); window.__eb = () => { }; },
    more: [['x', 0, () => { const s = window.__swarmfall; for (const e of __b()) s.damageEnemy(e, 1e9); }], ['icube2', 150], ['x', 0, () => { const s = window.__swarmfall; for (const e of __b()) { e.born = 0; s.damageEnemy(e, 1e9); } }], ['icube3', 150],
      ['x', 0, () => { const s = window.__swarmfall, B = __b(); B.slice(1).forEach(e => { e.born = 0; s.damageEnemy(e, 1e9); }); }], ['icube4', 50], ['icube5', 190]] },
  // the void ray. ray: six of it, large, on the plain backdrop: wings up and down, rolled, gliding, across the screen. ray1: one, very large. raytrue: at its
  // true size on swarm 9's sky, flying away among mites; then (raytrue2..) rolled, turning, head on, hurt, in a hit flash and knocked out by an EMP; raycol:
  // beside a beetle, the ship's shots and a scrap ring. raymove: six frames 1/30 s apart through the fastest of a beat (seams, popping); raybeat: six
  // across one whole beat; rayturn: six across a turn
  ray: { f: () => { __zoo([], 2, 1); __rayAt(2000); [[0.68, 0], [2.05, 0], [0.9, 0.7], [0.9, -0.7], [0, 0, { beat: 0 }], [1, 0.45, { head: Math.PI / 2, curl: 0.5 }]].forEach(([t, bank, o], i) => __ray(92 + (i % 2) * 176, 130 + (i >> 1) * 215, 1.62, { t, bank, ...o })); __rayDraw(); } },
  ray1: { f: () => { __zoo([], 2, 1); __rayAt(2000); __ray(180, 330, 3.3, { t: 0.45 }); __rayDraw(); }, more: [['x', 0, () => { __rays[0].ro = { t: 2.2, bank: 0.5, hurt: 1 }; __rayDraw(); }], ['ray1b', 0], ['x', 0, () => { __rays[0].ro = { t: 1.2, head: 0, bank: -0.25 }; __rayDraw(); }], ['ray1c', 0]] },
  raytrue: { f: () => { __rayStage(); __ray(180, 190, 1, { t: 0.5 }); __rayDraw(); },
    more: [['x', 0, () => { __rays[0].ro = { t: 1.5, bank: 0.5 }; __rays[0].rx = 110; __ray(270, 330, 1, { t: 2.4, bank: -0.6, curl: -0.3 }); __rayDraw(); }], ['raytrue2', 0],
      ['x', 0, () => { __rays[0].ro = { t: 0.9, bank: 0.55, curl: 0.6, head: Math.PI * 0.62 }; __rays[1].ro = { t: 2, bank: -0.4, curl: -0.5, head: -Math.PI * 0.8 }; __rayDraw(); }], ['raytrue3', 0],
      ['x', 0, () => { __rays[0].ro = { t: 0.7, head: 0 }; __rays[0].ry = 300; __rays[0].rx = 180; __rays[1].ro = { t: 1.9, head: 0.5, bank: 0.4, curl: 0.4 }; __rays[1].ry = 480; __rays[1].rx = 250; __rayDraw(); }], ['raytrue4', 0],
      ['x', 0, () => { __rays[0].ro = { t: 0.7, hurt: 0.5 }; __rays[0].ry = 190; __rays[0].rx = 110; __rays[1].ro = { t: 1.9, hurt: 1 }; __rays[1].ry = 330; __rays[1].rx = 250; __rayDraw(); }], ['raytrue5', 0],
      ['x', 0, () => { const s = window.__swarmfall; __rays[0].ro = { t: 0.7 }; __rays[1].ro = { t: 1.9, beat: 0 }; __rayDraw(); __rays[0].flash = 0; s.damageEnemy(__rays[0], 1); s.empHit(__rays[1], 9); }], ['raytrue6', 0]] },
  raycol: { f: () => { __rayStage(s => { s.spawnEnemy('beetle', 1, 2); s.spawnEnemy('beetle', 7, 2); s.spawnEnemy('wasp', 1, 4); }); const s = window.__swarmfall; s.spawnPick('scrap', 60, 330); s.spawnPick('heart', 300, 330); __ray(180, 200, 1, { t: 0.5 }); __rayDraw(); } },
  raymove: { strip: 6, gap: 2, f: () => { __rayStage(); __ray(180, 250, 2.2, { t: 1.05 }); __rayDraw(); window.__step = k => { __rays[0].ro.t += k / 60; __rayDraw(); }; } },
  raybeat: { strip: 6, gap: 27, f: () => { __rayStage(); __ray(180, 250, 1.6, { t: 0 }); __rayDraw(); window.__step = k => { __rays[0].ro.t += k / 60; __rayDraw(); }; } },
  rayturn: { strip: 6, gap: 14, f: () => { __rayStage(); const e = __ray(180, 250, 1.6, { t: 0 }); window.__step = k => { const o = e.ro; o.t += k / 60; const q = Math.min(1, o.t / 1.15); o.head = Math.PI - q * q * (3 - 2 * q) * 1.9; o.bank = -Math.sin(q * Math.PI) * 0.6; o.curl = -Math.sin(q * Math.PI) * 0.45; __rayDraw(); }; __step(0); } },
  // amber (the pickup; the code's scrap). amber: both kinds large, each at three turns (the plain one's first is the Console's still pose); amberturn: a whole
  // turn in 38 frames a 30th of a second apart, large, for the highlight; ambertrue: at its true size beside a wasp, a splitter, a flame cloud, a repair cross and
  // enemy fire, then a boss's shower, and both again on another sky
  amber: { f: () => { __amber(3, 4.6, [[1, 72, 230, -0.5, 0.24], [1, 201, 230, 1.6], [1, 330, 230, 3.7], [3, 72, 560, 0.3], [3, 201, 560, 2.4], [3, 330, 560, 4.5]]); } },
  amberturn: { f: () => { __amber(3, 6, [[1, 100, 170, 0.4], [3, 290, 330, 1.1]]); const s = window.__swarmfall; window.__ap = s.G.picks.slice(); s.G.picks.length = 0; },
    more: Array.from({ length: 76 }, (_, i) => ['amberturn' + String(i >> 1).padStart(2, '0'), 0, i % 2 ? null : () => { for (const p of window.__ap) p.core.rotation.y += 5 / 30; }]) },
  ambertrue: { f: () => { __ambertrue(3); }, more: [['x', 0, () => __shower()], ['ambertrue-shower', 12], ['ambertrue-shower2', 40], ['x', 0, () => __ambertrue(15)], ['ambertrue2', 0], ['x', 0, () => __shower()], ['ambertrue2-shower', 30]] },
  // the Eagle Strike's pass (six frames, a tenth of a second apart), then one whole frame of it; the Rail Cannon charging, charged, then its bolt
  // (railbolt: six frames, a 30th apart); the Shield Relay's dome with fire stopping on it, and its beacon on the way (relaydrop: six frames)
  eagle: { strip: 6, gap: 9, top: 60, f: () => { __strat('eagle', 17); __step(24); } },
  eagle1: { f: () => { __strat('eagle', 17); __step(46); }, more: [['eagle2', 22]] },
  eagleboss: { f: () => { const s = window.__swarmfall; __strat('eagle', s.bossAt(1)); __step(58); } },
  eaglezoo: { f: () => { __zoo([], 2, 1); const s = window.__swarmfall, o = s.scene.getObjectByName('eagle'); s.P.y = 2000; [[0, 230, 0], [0, -20, 0.9], [0, -260, -0.7]].forEach(([x, y, r]) => { const c = o.clone(); c.visible = true; c.position.set(x, y, 0); c.scale.setScalar(8); c.rotation.order = 'ZYX'; c.rotation.set(0, r, 0); s.scene.add(c); }); } },
  rail: { f: () => { __strat('rail', 17); const s = window.__swarmfall; window.__x = 330; s.RLC.t = 2; __step(18); }, more: [['rail2', 60], ['x', 0, () => { const s = window.__swarmfall; s.RLC.t = 0; s.RLC.up = true; for (const e of s.G.enemies) if (Math.abs(e.x - s.P.x) < 40) s.despawn(e); }], ['rail3', 3]] },
  railbolt: { strip: 6, gap: 3, top: 420, f: () => { __strat('rail', 17); __under(); __step(1); } },
  railfull: { f: () => { __strat('rail', 17); __under(); __step(1); }, more: [['railfull2', 6], ['railfull3', 9]] },
  railboss: { f: () => { const s = window.__swarmfall; __strat('rail', s.bossAt(1)); __step(400, s => { const e = s.G.enemies.find(e => e.def.boss); if (e) window.__x = e.x; return Math.abs(e.x - s.P.x) < 4; }); s.RLC.t = 0; __step(60, s => s.RAILS.bolts > 0); }, more: [['railboss2', 3]] },
  relay: { f: () => { __strat('relay', 17); const s = window.__swarmfall; s.launchRelay(3); __step(40); __volley(); __step(16); }, more: [['relay2', 7], ['relay3', 12]] },
  relaydrop: { strip: 6, gap: 5, top: 440, f: () => { __strat('relay', 17); const s = window.__swarmfall; s.launchRelay(3); __step(6); } },
  relaybeam: { f: () => { __strat('relay', 17); const s = window.__swarmfall, L = s.G.enemies.find(e => e.laser); s.launchRelay(3); __step(40); if (L) { L.laser.phase = 'fire'; L.laser.t = 1.6; s.RLY.x = L.x; } __step(3); } },
  motion: { strip: 6, f: () => { __go(17, { shield: 1, drone: 2 }, 7.2); } },
};
const ZOO = `window.__strat = (id, wave) => { const s = window.__swarmfall; __go(wave, { [id]: 3, twin: 1 }, wave > 17 || s.isBossWave(wave) ? 9 : 7.2); s.clearStrats(); s.EAG.wait = id === 'eagle' ? 0 : 99; s.RLC.t = 99; s.RLY.wait = 99; };
window.__under = () => { const s = window.__swarmfall, L = s.G.enemies.filter(e => !e.dead && e.state === 'form'); let b = 0; for (const e of L) { const n = L.filter(o => Math.abs(o.x - e.x) < 20).length; if (n > b) { b = n; window.__x = e.x; } } __step(90); s.RLC.t = 0; __step(400, s => { const e = s.G.enemies.find(e => !e.dead && e.state === 'form' && Math.abs(e.x - s.P.x) < 60) || s.G.enemies.find(e => !e.dead); if (e) window.__x = e.x; return s.RAILS.bolts > 0; }); };
window.__volley = () => { const s = window.__swarmfall, G = s.G, x = s.RLY.x; G.eb.length = 0; for (let i = 0; i < 9; i++) G.eb.push({ x: x - 100 + i * 25, y: s.RLY.y - 120 + (i * 37) % 50, vx: (i % 3 - 1) * 14, vy: 210, r: i % 3 ? 5 : 7, kind: 0, dead: false }); s.fireMissile(x + 60, s.RLY.y - 170, -40, 150); s.fireMissile(x - 90, s.RLY.y - 190, 50, 150); };
window.__sky = (wave, kind, r, x, y) => { const s = window.__swarmfall, k = s.backdrop.userData; __go(wave, {}, 0.1); __clear(); document.getElementById('ui').style.visibility = 'hidden'; s.P.alive = false; s.ship.visible = false; s.G.state = 'pause';
  k.planet.m.position.y = -9000; k.SKY.next = 1e9; k.SKY.sp = 1; __skyGo(20); if (kind != null) k.planetSet(kind, r, x, y); };
window.__skyGo = sec => { const k = window.__swarmfall.backdrop.userData; for (let i = 0; i < sec * 10; i++) k.skyStep(0.1, 1, false); dispatchEvent(new Event('resize')); };
window.__icon = () => { const s = window.__swarmfall, k = s.backdrop.userData, fix = (o, key, v) => Object.defineProperty(o, key, { get: () => v, set() {} });   // fix: held at this value whatever each frame sets
  __sky(3, 0, 700, 60, 175); fix(k.planet.u.power, 'value', 1.5); fix(k.SKY.u.hush, 'value', 0); for (const c of 'rgb') fix(s.backdrop.material.color || {}, c, { r: 2.6, g: 1.9, b: 2.5 }[c]);
  s.scene.traverse(o => { if (o.name === 'rock') o.position.y = -9000; if (o.name === 'wall') fix(o, 'visible', false); if (o.isPointLight) fix(o, 'intensity', 0); }); const st = document.createElement('style'); st.textContent = '#stage ~ *, .fmask { visibility: hidden !important; } #stage { visibility: visible !important; }'; document.head.appendChild(st);
  const put = (t, x, y, sc, z, ry) => { const e = s.spawnEnemy(t, 0, 0, {}); e.state = 'form'; e.g.visible = true; e.g.position.set(x, y, 0); e.g.scale.setScalar(sc); e.g.rotation.set(0.12, ry, z); };
  put('wasp', 0, 226, 8.4, 0, 0.1); put('mite', -205, 84, 7.8, 0.42, 0.3); put('mite', 205, 84, 7.8, -0.42, -0.3);
  s.P.alive = true; s.P.inv = 0; s.P.vx = 0; s.P.shieldUp = false; s.ship.visible = true; s.ship.scale.setScalar(11); s.P.x = 180; s.P.y = 528; window.__x = 180; s.ship.rotation.set(0, 0, 0); fix(s.ship.rotation, 'y', 0);
  let pb; s.scene.traverse(o => { if (o.isInstancedMesh && o.renderOrder === 4 && !pb) pb = o; }); const im = new THREE.InstancedMesh(pb.geometry, pb.material, 2); im.setColorAt(0, new THREE.Color(1, 1, 1)); im.frustumCulled = false; im.renderOrder = 4; im.layers.enable(1); const c = new THREE.Color(0x5fe4ff);
  [-1, 1].forEach((q, n) => { im.instanceMatrix.array.set([q * 88, 22, 20, 0, 0, 1, 58, 24, 0.5, 0, 0, 0.6, 5.5, 0, 0, 0], n * 16); im.instanceColor.array.set([c.r, c.g, c.b], n * 3); }); s.scene.add(im); };
window.__rayAt = y => { window.__swarmfall.P.y = y; };
window.__rayStage = more => { const s = window.__swarmfall; __go(9, {}, 7); __clear(); [[1, 1], [7, 1], [1, 3], [7, 3], [2, 5], [6, 5]].forEach(([c, r]) => s.spawnEnemy('mite', c, r)); if (more) more(s); window.__x = 180; __step(170); s.G.eb.length = 0; document.getElementById('toast').style.visibility = 'hidden'; s.G.state = 'pause'; };
window.__ray = (x, y, k, o = {}) => { const s = window.__swarmfall, e = s.spawnEnemy('ray', 0, 0, {}); e.state = 'form'; e.hp = e.maxHp = 1e9; e.rx = x; e.ry = y; e.rk = k; e.ro = o; (window.__rays = window.__rays || []).push(e); return e; };
window.__rayDraw = () => { const s = window.__swarmfall; s.G.state = 'pause'; for (const e of window.__rays) { const o = e.ro; e.x = e.rx; e.y = e.ry; e.g.visible = true; e.g.position.set(s.TX(e.rx), s.TY(e.ry), o.z || 0); e.g.scale.setScalar(e.rk); s.rayHurt(e.g, o.hurt || 0); s.rayPose(e.g, o.t || 0, o.beat == null ? 1 : o.beat, o.bank || 0, o.curl || 0, o.head == null ? Math.PI : o.head); }  dispatchEvent(new Event('resize')); };
window.__amber = (wave, k, list) => { const s = window.__swarmfall; __go(wave, {}, 1); __clear(); document.getElementById('ui').style.visibility = 'hidden'; window.__x = 201; __step(40); s.P.y = 2000;
  const ps = list.map(([w, x, y]) => { const p = s.spawnPick('scrap', x, y, w); p.vx = p.vy = 0; p.hold = 99; p.mesh.scale.setScalar(k); return p; }); __step(40); s.G.pb.length = 0; ps.forEach((p, i) => { p.core.rotation.y = list[i][3]; p.core.rotation.x = list[i][4] || 0; }); };
window.__ambertrue = wave => { const s = window.__swarmfall, G = s.G; __go(wave, {}, 1); __clear(); if (wave !== 3) __skyGo(26); for (const p of G.picks) s.scene.remove(p.mesh); G.picks.length = 0; document.getElementById('ui').style.visibility = 'hidden'; window.__x = 330;
  ['wasp', 'splitter', 'mite', 'wasp', 'beetle', 'splitter', 'weaver'].forEach((t, i) => { const e = s.spawnEnemy(t, i + 1, 1, i === 5 ? { elite: true } : {}); e.hp = e.maxHp = 1e9; }); __step(150); G.diveT = 99; s.launchCloud(1, 120, 330, 1); __step(70);
  const pin = (k, x, y, w) => { const p = s.spawnPick(k, x, y, w); p.vx = p.vy = 0; p.hold = 99; return p; };
  pin('scrap', 60, 150, 1); pin('scrap', 105, 150, 2); pin('scrap', 150, 150, 3); pin('heart', 200, 150); pin('scrap', 250, 150, 1); pin('scrap', 300, 150, 5); pin('scrap', 345, 150, 2);
  pin('scrap', 90, 320, 1); pin('scrap', 150, 335, 3); pin('scrap', 215, 300, 1); pin('scrap', 260, 300, 2); pin('heart', 310, 300); pin('scrap', 60, 470, 1); pin('scrap', 120, 470, 2); pin('scrap', 180, 470, 3); pin('scrap', 240, 470, 1);
  __step(50); G.pb.length = 0; G.eb.length = 0; for (let i = 0; i < 6; i++) G.eb.push({ x: 40 + i * 62, y: 225 + (i % 2) * 22, vx: 0, vy: 60, r: i % 3 ? 5 : 7, kind: 0, dead: false }); for (let i = 0; i < 5; i++) G.eb.push({ x: 75 + i * 60, y: 395 + (i % 2) * 20, vx: 0, vy: 60, r: 5, kind: 0, dead: false }); };
window.__shower = () => { const s = window.__swarmfall, G = s.G; G.eb.length = 0; window.__x = 30; for (const p of G.picks) s.scene.remove(p.mesh); G.picks.length = 0; const r = (a, b) => a + Math.random() * (b - a);
  for (let i = 0; i < 30; i++) s.spawnPick('scrap', 201 + r(-40, 40), 250 + r(-30, 30)); s.spawnPick('heart', 201, 250); };
window.__zoo = (types, cols, k) => { const s = window.__swarmfall; __go(17, {}, 1); __clear(); document.getElementById('ui').style.visibility = 'hidden'; window.__x = 201;
  const es = types.map(t => { const e = s.spawnEnemy(t, 0, 0, t === 'boss' ? { tint: 0xff4f8b } : {}); e.state = 'form'; return e; }); s.G.state = 'pause'; s.G.eb.length = s.G.pb.length = 0;
  es.forEach((e, i) => { const x = (i % cols + 0.5) * 402 / cols - 201, y = 300 - Math.floor(i / cols) * (types.length > 6 ? 165 : 215); e.g.visible = true; e.g.position.set(x, y, 0); e.g.scale.setScalar(k * (e.elite ? 0.8 : 1)); e.g.rotation.set(0.2, 0.3, 0); }); }`;
(async () => {
  const names = Object.keys(VIEWS).filter(n => !ONLY || ONLY.includes(n)), errors = []; fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const made = [];
  const work = async () => { for (;;) { const n = names.shift(); if (!n) return; const v = VIEWS[n], t0 = Date.now(), ctx = await browser.newContext(v.dev || PHONE), page = await ctx.newPage();
    try { await page.addInitScript(INIT); page.on('pageerror', e => errors.push(n + ': ' + e.message)); page.on('console', m => { if (m.text().startsWith('POS')) console.log(m.text()); if (m.type() === 'error' || /THREE/.test(m.text())) errors.push(n + ': ' + m.text().slice(0, 900)); });
      await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
      await page.goto('file://' + GAME + '?intro=off&sim=off&prologue=off&music=off&version=off&' + Q); await page.addStyleTag({ content: '#bayFade { display: none !important; }' });   // the fade out of the docking bay runs in real time, so it could catch a picture half dark
      await page.evaluate(ZOO); await page.evaluate(() => { __step(5); });
      await page.evaluate(v.f);
      const keep = async (name, clip) => { await page.evaluate(() => __shoot()); await page.waitForTimeout(120); await page.screenshot({ path: path.join(OUT, name + '.png'), ...(clip ? { clip } : {}) }); if (!clip) made.push(name); };
      if (v.strip) { const fs1 = []; for (let i = 0; i < v.strip; i++) { await keep(n + '-' + i, { x: 0, y: v.top || 70, width: 402, height: 420 }); fs1.push(path.join(OUT, n + '-' + i + '.png')); await page.evaluate(k => __step(k), v.skip ?? v.gap ?? 1); }
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...fs1.flatMap(f => ['-i', f]), '-filter_complex', fs1.map((_, i) => `[${i}]scale=670:-1[a${i}]`).join(';') + ';' + '[a0][a1][a2]hstack=3[t];[a3][a4][a5]hstack=3[b];[t][b]vstack', path.join(OUT, n + '.png')]); }
      else await keep(n);
      if (TALLY && /zoo|bossfront|^ray/.test(n)) console.log(await page.evaluate(() => { const s = window.__swarmfall, out = []; const one = (name, g) => { let tris = 0, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], meshes = 0; const k = g.scale.x; g.updateMatrixWorld(true); const inv = g.matrixWorld.clone().invert();
          g.traverse(m => { if (!m.isMesh || !m.geometry.attributes.surf && !m.geometry.attributes.color) return; meshes++; const a = m.geometry.attributes.position; tris += (m.geometry.index ? m.geometry.index.count : a.count) / 3; const M4 = inv.clone().multiply(m.matrixWorld);
            for (let i = 0; i < a.count; i++) { const v = [a.getX(i), a.getY(i), a.getZ(i)], e = M4.elements, w = [0, 1, 2].map(r => e[r] * v[0] + e[4 + r] * v[1] + e[8 + r] * v[2] + e[12 + r]); for (let r = 0; r < 3; r++) { lo[r] = Math.min(lo[r], w[r]); hi[r] = Math.max(hi[r], w[r]); } } });
          out.push(name.padEnd(11) + String(tris).padStart(6) + ' tris ' + meshes + ' kits  x ' + lo[0].toFixed(1) + '..' + hi[0].toFixed(1) + '  y ' + lo[1].toFixed(1) + '..' + hi[1].toFixed(1) + '  z ' + lo[2].toFixed(1) + '..' + hi[2].toFixed(1)); };
        for (const e of s.G.enemies) if (!e.dead) one(e.type + ' r' + e.def.r, e.g); for (const nm of ['ship', 'station', 'shuttle', 'drone', 'laserDrone', 'hound', 'minePod', 'sat', 'crate']) { const o = s.scene.getObjectByName(nm); if (o) one(nm, o); } return out.join('\n'); }));
      const info = async name => { if (INFO) console.log(name, await page.evaluate(() => window.__info.calls + ' draws, ' + Math.round(window.__info.tris) + ' triangles')); };
      await info(n);
      for (const [name, frames, fn] of v.more || []) { if (fn) { await page.evaluate(fn); continue; } await page.evaluate(k => { __step(k); }, frames); await keep(name); await info(name); }
      console.log(n, ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    } catch (e) { errors.push(n + ': ' + e.message.slice(0, 600)); } await ctx.close(); } };
  await Promise.all(Array.from({ length: JOBS }, work)); await browser.close();
  if (VS) for (const n of made) if (fs.existsSync(path.join(VS, n + '.png'))) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(VS, n + '.png'), '-i', path.join(OUT, n + '.png'), '-filter_complex', '[0]scale=-1:1748[a];[1]scale=-1:1748[b];[a][b]hstack', path.join(OUT, n + '.vs.png')]);
  if (errors.length) { console.log('ERRORS\n' + [...new Set(errors)].join('\n')); process.exit(1); }
})();
