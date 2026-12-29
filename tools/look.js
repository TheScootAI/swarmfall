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
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const o = WebGL2RenderingContext.prototype[k]; WebGL2RenderingContext.prototype[k] = function (...x) { if (skip) return; const I = window.__info; I.calls++; I.tris += (k[4] === 'E' ? x[1] : x[2]) / 3 * (/Inst/.test(k) ? x[x.length - 1] : 1); return o.apply(this, x); }; }
  const one = () => { t += 1000 / 60; const f = cb; cb = null; if (f) f(t); };
  // n frames, nothing drawn. each: run before every frame. safe: the ship cannot be lost (default)
  window.__step = (n, each) => { skip = true; const s = window.__swarmfall; for (let i = 0; i < n; i++) { if (s && window.__safe !== false) { s.P.hp = s.S.maxHp; s.G.revive = 9; } if (window.__x != null) s.P.target = window.__x; if (each && each(s, i)) return i; one(); } return n; };
  // drawing stays on until the first __step: the reflections (PMREM) and anything else baked at load are made with real draws
  window.__shoot = () => { window.__info = { calls: 0, tris: 0 }; skip = false; one(); skip = true; };
  window.__go = (wave, up = {}, sec = 6.5) => { const s = window.__swarmfall; s.DBG.wave = wave; s.DBG.up = up; s.DBG.god = false; s.startRun(true); __step(3000, s => s.G.state === 'play'); window.__x = 120; __step(sec * 60); };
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
  cube: { f: () => { const s = window.__swarmfall; __go(s.bossAt(2), {}, 9); } },
  warden: { f: () => { const s = window.__swarmfall; __go(s.bossAt(3), {}, 6); __step(1200, s => { const e = s.G.enemies.find(e => e.def.boss); return e && e.bm && e.bm.phase === 'fire'; }); __step(14); } },
  siege: { f: () => { const s = window.__swarmfall; __go(s.bossAt(4), {}, 6); __step(1500, s => { const e = s.G.enemies.find(e => e.def.boss); return e && e.open > 0.95; }); } },
  triad: { f: () => { const s = window.__swarmfall; __go(s.bossAt(5), {}, 9); } },
  queen: { f: () => { const s = window.__swarmfall; __go(s.bossAt(6), {}, 9); } },
  kills: { f: () => { __go(17, {}, 7); const s = window.__swarmfall; const pickOne = t => s.G.enemies.find(e => !e.dead && e.type === t && e.y > 40); window.__k = ['beetle', 'mite', 'wasp', 'weaver', 'splitter'].map(pickOne).filter(Boolean); __kill(window.__k); __step(2); }, more: [['kills2', 6], ['kills3', 12], ['kills4', 20]] },
  boosters: { f: () => { __go(17, { arc: 3, orb: 3, emp: 1, cluster: 2, gas: 1, flame: 1, toot: 2, seeker: 2, shield: 1 }, 5); window.__safe = true; __step(120); }, more: [['boosters2', 45], ['boosters3', 60]] },
  laser: { f: () => { __go(17, { beam: 2, sat: 2 }, 6.5); __step(900, s => s.P.las && s.P.las.def && s.P.las.y > 180 && s.P.las.y < 520); } },
  sim: { f: () => { const s = window.__swarmfall, G = s.G; __go(3, {}, 1); __clear(); G.wave = s.bossAt(1); s.startSim(); s.SIMS.waitT = 9; s.simBegin(); __step(420); } },
  shuttle: { f: () => { __go(1, {}, 5); const s = window.__swarmfall; s.G.queue.length = 0; s.G.flights = 0; __kill(s.G.enemies.filter(e => !e.dead)); __step(1800, s => { if (s.G.enemies.some(e => !e.dead)) __kill(s.G.enemies.filter(e => !e.dead)); return s.G.state === 'cut' && s.G.cut.kind === 'shuttle' && s.G.cut.t > s.G.cut.dur * 0.72; }); } },
  dock: { f: () => { const s = window.__swarmfall, G = s.G; __go(s.bossAt(1), {}, 6); __kill(G.enemies.filter(e => !e.dead && e.def.boss)); __step(3000, s => { if (s.G.boss == null) for (const e of s.G.enemies) if (!e.dead) s.despawn(e); return s.G.state === 'cut' && s.G.cut.kind === 'dock' && s.G.cut.t > s.G.cut.dur * 0.5; }); } },
  // every ordinary kind, large, on the plain backdrop: for judging the models. Then the bosses.
  zoo: { f: () => { __zoo(['mite', 'wasp', 'weaver', 'splitter', 'triplet', 'beetle', 'lancer', 'latcher'], 2, 3.1); } },
  bosszoo: { f: () => { __zoo(['boss', 'cube', 'warden', 'siege', 'triad', 'final'], 2, 1.5); } },
  shipzoo: { f: () => { __zoo([], 2, 1); const s = window.__swarmfall; s.P.inv = 0; s.P.shieldUp = false; s.ship.scale.setScalar(6); s.P.y = 420; } },
  // every ordinary kind in four poses (straight on, its rock to one side, turned a quarter, from behind and above): a model must hold up at each
  poses: { f: () => { const T = ['mite', 'wasp', 'weaver', 'splitter', 'triplet', 'beetle', 'lancer', 'latcher'], R = [[0, 0, 0], [0.18, 0.55, 0], [0.9, 1.3, 0.8], [0, 0, 1.57]]; __zoo(T.flatMap(t => [t, t, t, t]), 4, 2.1);
    const s = window.__swarmfall; s.G.enemies.filter(e => !e.dead).forEach((e, i) => { e.g.position.set((i % 4 + 0.5) * 100 - 200, 340 - Math.floor(i / 4) * 96, 0); e.g.rotation.set(...R[i % 4]); }); } },
  // the bosses straight on, as they are mostly seen
  bossfront: { f: () => { __zoo(['boss', 'cube', 'warden', 'siege', 'siege', 'triad', 'triadGuard', 'final'], 2, 1.5); const s = window.__swarmfall; let n = 0; s.G.enemies.forEach(e => { e.g.rotation.set(0, 0, 0); const u = e.g.userData; if (e.type === 'siege') { const o = n++; u.core.visible = !!o; u.shL.position.x = -13.5 - o * 17; u.shR.position.x = 13.5 + o * 17; u.shL.rotation.z = o * 0.5; u.shR.rotation.z = -o * 0.5; } if (e.type === 'final') { u.core.visible = true; u.eye.visible = true; } }); } },
  // what is on your side, large: the station, the shuttle, the drones, the satellite, the pickups and the crate (copies of the game's own models, found by name)
  kitzoo: { f: () => { __zoo([], 2, 1); const s = window.__swarmfall, put = (n, x, y, k, r) => { const o = s.scene.getObjectByName(n); if (!o) return; const c = o.clone(); c.visible = true; c.traverse(m => { m.visible = true; }); c.position.set(x, y, 0); c.scale.setScalar(k); if (r) c.rotation.set(...r); s.scene.add(c); };
    s.P.y = 2000; put('station', 0, 255, 1.45); put('shuttle', -110, 20, 3.4, [0.2, 0.3, 0]); put('shuttle', 90, 20, 3.4, [0, 0, 0]); put('drone', -150, -150, 5, [0.2, 0.5, 0]); put('laserDrone', -60, -150, 5, [0.2, 0.4, 0]); put('sat', 60, -150, 4.5, [0.2, 0.3, 0]); put('crate', 150, -150, 5, [0.3, 0.4, 0]);
    const a = s.spawnPick('scrap', 60, 720), b = s.spawnPick('scrap', 160, 720, 4), c = s.spawnPick('heart', 290, 720); for (const p of [a, b, c]) { p.mesh.scale.setScalar(3.4); p.mesh.position.set(p.x - 201, -270, 0); p.core.rotation.set(0.3, 0.5, 0); }
    s.G.picks.length = 0; } },
  // a latcher clamped on the ship (as it sits there in play: turned a quarter), large
  clamp: { f: () => { __zoo(['latcher'], 1, 6); const s = window.__swarmfall, e = s.G.enemies.find(e => !e.dead); s.P.inv = 0; s.P.shieldUp = false; s.ship.scale.setScalar(6); s.P.y = 420; e.g.position.set(60, -10, 30); e.g.rotation.set(0, 0, -Math.PI / 2); } },
  motion: { strip: 6, f: () => { __go(17, { shield: 1, drone: 2 }, 7.2); } },
};
const ZOO = `window.__zoo = (types, cols, k) => { const s = window.__swarmfall; __go(17, {}, 1); __clear(); document.getElementById('ui').style.visibility = 'hidden'; window.__x = 201;
  const es = types.map(t => { const e = s.spawnEnemy(t, 0, 0, t === 'boss' ? { tint: 0xff4f8b } : {}); e.state = 'form'; return e; }); s.G.state = 'pause'; s.G.eb.length = s.G.pb.length = 0;
  es.forEach((e, i) => { const x = (i % cols + 0.5) * 402 / cols - 201, y = 300 - Math.floor(i / cols) * (types.length > 6 ? 165 : 215); e.g.visible = true; e.g.position.set(x, y, 0); e.g.scale.setScalar(k * (e.elite ? 0.8 : 1)); e.g.rotation.set(0.2, 0.3, 0); }); }`;
(async () => {
  const names = Object.keys(VIEWS).filter(n => !ONLY || ONLY.includes(n)), errors = []; fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const made = [];
  const work = async () => { for (;;) { const n = names.shift(); if (!n) return; const v = VIEWS[n], t0 = Date.now(), ctx = await browser.newContext(PHONE), page = await ctx.newPage();
    try { await page.addInitScript(INIT); page.on('pageerror', e => errors.push(n + ': ' + e.message)); page.on('console', m => { if (m.type() === 'error' || /THREE/.test(m.text())) errors.push(n + ': ' + m.text().slice(0, 900)); });
      await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
      await page.goto('file://' + GAME + '?intro=off&sim=off&prologue=off&music=off&version=off&' + Q); await page.evaluate(ZOO); await page.evaluate(() => { __step(5); });
      await page.evaluate(v.f);
      const keep = async (name, clip) => { await page.evaluate(() => __shoot()); await page.waitForTimeout(120); await page.screenshot({ path: path.join(OUT, name + '.png'), ...(clip ? { clip } : {}) }); if (!clip) made.push(name); };
      if (v.strip) { const fs1 = []; for (let i = 0; i < v.strip; i++) { await keep(n + '-' + i, { x: 0, y: 70, width: 402, height: 420 }); fs1.push(path.join(OUT, n + '-' + i + '.png')); await page.evaluate(() => __step(1)); }
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...fs1.flatMap(f => ['-i', f]), '-filter_complex', fs1.map((_, i) => `[${i}]scale=670:-1[a${i}]`).join(';') + ';' + '[a0][a1][a2]hstack=3[t];[a3][a4][a5]hstack=3[b];[t][b]vstack', path.join(OUT, n + '.png')]); }
      else await keep(n);
      if (TALLY && /zoo|bossfront/.test(n)) console.log(await page.evaluate(() => { const s = window.__swarmfall, out = []; const one = (name, g) => { let tris = 0, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], meshes = 0; const k = g.scale.x; g.updateMatrixWorld(true); const inv = g.matrixWorld.clone().invert();
          g.traverse(m => { if (!m.isMesh || !m.geometry.attributes.surf && !m.geometry.attributes.color) return; meshes++; const a = m.geometry.attributes.position; tris += (m.geometry.index ? m.geometry.index.count : a.count) / 3; const M4 = inv.clone().multiply(m.matrixWorld);
            for (let i = 0; i < a.count; i++) { const v = [a.getX(i), a.getY(i), a.getZ(i)], e = M4.elements, w = [0, 1, 2].map(r => e[r] * v[0] + e[4 + r] * v[1] + e[8 + r] * v[2] + e[12 + r]); for (let r = 0; r < 3; r++) { lo[r] = Math.min(lo[r], w[r]); hi[r] = Math.max(hi[r], w[r]); } } });
          out.push(name.padEnd(11) + String(tris).padStart(6) + ' tris ' + meshes + ' kits  x ' + lo[0].toFixed(1) + '..' + hi[0].toFixed(1) + '  y ' + lo[1].toFixed(1) + '..' + hi[1].toFixed(1) + '  z ' + lo[2].toFixed(1) + '..' + hi[2].toFixed(1)); };
        for (const e of s.G.enemies) if (!e.dead) one(e.type + ' r' + e.def.r, e.g); for (const nm of ['ship', 'station', 'shuttle', 'drone', 'laserDrone', 'sat', 'crate']) { const o = s.scene.getObjectByName(nm); if (o) one(nm, o); } return out.join('\n'); }));
      if (INFO) console.log(n, await page.evaluate(() => window.__info.calls + ' draws, ' + Math.round(window.__info.tris) + ' triangles'));
      for (const [name, frames, fn] of v.more || []) { if (fn) { await page.evaluate(fn); continue; } await page.evaluate(k => { __step(k); }, frames); await keep(name); }
      console.log(n, ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    } catch (e) { errors.push(n + ': ' + e.message.slice(0, 600)); } await ctx.close(); } };
  await Promise.all(Array.from({ length: JOBS }, work)); await browser.close();
  if (VS) for (const n of made) if (fs.existsSync(path.join(VS, n + '.png'))) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(VS, n + '.png'), '-i', path.join(OUT, n + '.png'), '-filter_complex', '[0]scale=-1:1748[a];[1]scale=-1:1748[b];[a][b]hstack', path.join(OUT, n + '.vs.png')]);
  if (errors.length) { console.log('ERRORS\n' + [...new Set(errors)].join('\n')); process.exit(1); }
})();
