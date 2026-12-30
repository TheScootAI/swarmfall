// The camera for the menus: the same pictures of every screen, card and line of words the game can show, each set up from
// a fresh save, so the menus can be compared before and after a change.
//   node tools/menus.js <out> [names,comma,separated] [--size 402|320|wide|all] [--game <other index.html>] [--vs <before dir>]
//                       [--gfx low|high] [--safe] [--sheets] [--alone]
// Writes <out>/<size>/<name>.png, then contact sheets: <out>/sheet-<size>.png with every picture, and the same in parts of
// ten that can be read (sheet-<size>-1.png and on). names: a picture's name, or the start of one ("draft" is every draft-…);
// --list prints them. --size: 402 (402 by 874, the owner's iPhone, and the default), 320 (320 by 480, the smallest) and wide
// (1280 by 800, a mouse), or several with commas. --vs: a folder an earlier run wrote; the parts are then pairs, before on
// the left and after on the right, and a pair whose two files are the same to the byte says so. --safe: the status bar and
// home indicator of that iPhone (?safe=62,34) at 402. --sheets: takes no picture, only makes the sheets again.
// --alone: every view on a page of its own, not one shared (see VIEWS): three times as slow, and what a run falls back to by
// itself when a changed menu stops __m.fresh() from getting back to the title.
// How it works: chance is seeded and the game's clock is moved by hand (as in look.js), and nothing is drawn until the
// picture, so a run is quick and two runs of one page give the same files. CSS animations run on the browser's own clock:
// before each picture the ones that end are finished and the endless ones are put back to their start (__m.still).
// The real fonts are served from tools/fonts; a font the page asks for that is not there stops the run. Signs the two
// typefaces do not have (the scrap diamond, an arrow) come from this machine's fonts, so they differ a little from a phone's.
// Every picture says how to tell it shows what its name says (`ok`); one that does not is reported and the run ends in 1.
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const A = process.argv.slice(2), opt = (n, d) => { const i = A.indexOf('--' + n); if (i < 0) return d; const v = A[i + 1]; A.splice(i, 2); return v; }, flag = n => { const i = A.indexOf('--' + n); if (i < 0) return false; A.splice(i, 1); return true; };
const GAME = path.resolve(opt('game', path.join(__dirname, '..', 'index.html'))), VS = opt('vs', null), GFX = opt('gfx', 'low'), SIZE = opt('size', '402'), SAFE = flag('safe'), SHEETS = flag('sheets'), LIST = flag('list'); let share = !flag('alone');
const OUT = path.resolve(A[0] || path.join(__dirname, 'out', 'menus')), ONLY = A[1] ? A[1].split(',') : null, JOBS = 2;
const phone = (d, w, h) => ({ ...devices[d], viewport: { width: w, height: h }, screen: { width: w, height: h }, deviceScaleFactor: 2 });
const SIZES = { 402: phone('iPhone 13', 402, 874), 320: phone('iPhone SE', 320, 480), wide: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 } };

// ---- in the page, before the game's script ----
const INIT = `(() => {
  let seed = 1, t = 1000, cbs = [], skip = true; const raf = window.requestAnimationFrame.bind(window);
  Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  performance.now = () => t; window.requestAnimationFrame = f => { cbs.push(f); return cbs.length; };
  const $ = id => document.getElementById(id), S = () => window.__swarmfall;
  const one = () => { t += 1000 / 60; const l = cbs; cbs = []; for (const f of l) f(t); };
  const M = window.__m = {
    $, frames: n => new Promise(r => { const f = () => (n-- > 0 ? raf(f) : r()); f(); }),   // real frames of the browser, for its styles and layout
    // Nothing is drawn while the clock is moved (a baked sky or studio still is): the renderer itself is held.
    begin() { const s = S(), r = s.renderer, o = r.render, sky = s.backdrop.userData.SKY; r.render = function (...a) { if (!skip || (sky && sky.baking)) return o.apply(this, a); }; M.new = JSON.stringify(s.meta); seed = 0x51f15e; },
    // Back to the title of a new save, on a page that has shown something else: through a run, the pause screen and the death screen, from wherever it is.
    fresh() { const s = S(), m = s.meta; if (window.__pad && __pad.pad.connected) __pad.disconnect(); if (M.vis('fbCard')) $('fbCancel').click(); $('fbText').value = ''; delete s.G.cards; s.G.cards = []; M.carry = M.hurt = 0;
      for (const k in m) delete m[k]; Object.assign(m, JSON.parse(M.new)); s.startRun(); M.to('play', 600, s => s.G.state === 'play'); s.togglePause(); M.click('btnQuit'); M.click('btnDeadStation');
      for (const k in m) delete m[k]; Object.assign(m, JSON.parse(M.new)); localStorage.clear(); M.click('btnStationBack'); s.bayClear(); seed = 0x51f15e; M.step(20); if (s.G.state !== 'title' || !M.vis('scrTitle')) throw new Error('could not get back to the title'); },
    draw(f) { skip = false; try { return f(); } finally { skip = true; } },
    step(n, until) { for (let i = 0; i < n; i++) { if (until && until(S())) return true; one(); } return !until || !!until(S()); },
    to(what, n, until) { if (!M.step(n, until)) throw new Error('never got to: ' + what + ' (state ' + S().G.state + ', swarm ' + S().G.wave + ')'); },
    click(id) { const b = typeof id === 'string' ? $(id) || document.querySelector(id) : id; if (!b || !b.getClientRects().length || b.disabled) throw new Error('cannot click ' + id); b.click(); M.step(2); },
    vis(id) { const e = $(id) || document.querySelector(id); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; },
    has(id, ...w) { const e = $(id) || document.querySelector(id), x = e ? e.textContent.toLowerCase() : ''; return M.vis(id) && w.every(v => x.includes(String(v).toLowerCase())); },
    // The saves. rich: a pilot well into hive 1 (the Triad beaten, five modules earned), some of the Console still unknown.
    rich(more) { const s = S(), m = s.meta, up = { dmg: 3, hull: 1, shield: 1, rate: 2, speed: 1, simrate: 1, drone: 1, scrap: 2, twin: 1, reroll: 2 };
      Object.assign(m, { scrap: 1234, best: 32, runs: 37, zone: 3, lastZone: 2, bossBeaten: 5, prologue: true, up, mods: [...m.mods, 'scrap', 'charge', 'twin', 'magnet', 'missile', 'reroll'] });
      for (const k in s.INTRO_TEXT) if (!['elite3', 'final', 'lancer'].includes(k)) m.seen[k] = true;
      s.UP.forEach((u, i) => { if (i % 4 !== 3) m.seenUp[u.id] = true; });
      Object.assign(m.stats, { kills: 4821, bosses: 21, shots: 61234, hits: 38720, bestKills: 612, bestScrap: 318, scrapTotal: 5410, kinds: { mite: 2410, wasp: 801, weaver: 402, splitter: 333, triplet: 290, beetle: 120, latcher: 61 } });
      Object.assign(m, more || {}); s.save(); s.bayRefresh(); s.recalc(); },
    title(more) { S().bayRefresh(); M.step(420); },
    // A real run (not the bench's, whose words differ), put on a swarm with these boosters; the ship cannot be hit.
    play(wave, up, sec) { const s = S(), G = s.G; s.startRun(); G.wave = wave - 1; if (up) { G.up = { ...up }; s.recalc(); } G.run.scrap = M.carry || 0; s.P.hp = s.S.maxHp - (M.hurt || 0); G.god = true; s.P.shieldUp = s.S.shield > 0; M.to('play', 600, s => G.state === 'play'); seed = 0x51f15e; M.step((sec || 0) * 60); },
    empty() { const G = S().G; G.queue.length = 0; G.flights = 0; for (const e of G.enemies) if (!e.dead) S().despawn(e); G.eb.length = G.em.length = 0; for (const p of G.picks) p.y = 2000; },
    cards(...ids) { const s = S(), c = ids.map(id => s.UP.find(u => u.id === id)); Object.defineProperty(s.G, 'cards', { configurable: true, get: () => c, set() {} }); },   // whatever is rolled, these are offered
    draft(wave, up) { M.play(wave, up, 1); M.empty(); M.to('draft', 3000, s => s.G.state === 'draft'); },
    boss(k, up, sec) { const s = S(); M.play(s.bossAt(k), up, 0); M.to('the boss', 3000, s => s.G.enemies.some(e => !e.dead && e.type === s.BOSSES[k - 1].type)); M.step((sec || 0) * 60); },
    // The boss destroyed, its death scene and the docking played out: on to the simulation (without ?sim=off) or the station.
    after(k, up, scrap) { M.boss(k, up, 4); const s = S(); s.G.run.scrap = scrap || 0; for (let i = 0; i < 40 && s.G.enemies.some(e => !e.dead && e.def.boss); i++) { for (const e of s.G.enemies) if (!e.dead && e.def.boss && !e.def.guard) { e.born = 0; s.damageEnemy(e, 1e9, e.x, e.y, false); } M.step(30); } M.to('docked', 4000, s => s.G.state === 'station' || s.G.state === 'sim'); },
    intro() { M.to('an introduction', 3000, s => $('intro').classList.contains('on')); M.step(60); },
    lose(run) { const s = S(); Object.assign(s.G.run, run); s.G.god = false; s.G.revive = 0; s.P.shieldUp = false; s.P.inv = 0; s.P.hp = 1; s.S.nova = 0; s.hitPlayer(); M.to('dead', 2000, s => s.G.state === 'dead'); },
    sim(hits, lines) { const s = S(); M.step(150); s.simBegin(); M.step(200); s.G.queue.length = 0; for (const e of s.G.enemies) if (!e.dead) s.despawn(e); s.SIMS.hits = hits; s.SIMS.lines = lines; M.to('the result', 1500, s => s.SIMS.step === 5); M.step(30); },
    press(i) { const p = window.__pad; p.set(i, true); if (!p.pad.connected) p.connect(); M.step(3); p.set(i, false); M.step(3); },
    again(id, n) { const s = S(); s.UPX.got = {}; s.upxAsk($(id)); M.draw(() => M.step(n)); },   // the booster pictures of a screen, drawn afresh: one asked for while nothing was drawn (the clock being moved) is blank
    // The money is amber to the player ("scrap" only in the code): where the page still says scrap, or shows a bare ◆ that gem() has not made into its mark.
    old() { const bad = [], look = (s, at) => { if (/\bscrap\b|◆/i.test(s || '')) bad.push(at + ': ' + s.trim().slice(0, 60)); };
      for (const e of document.body.querySelectorAll('*')) { if (/^(SCRIPT|STYLE)$/.test(e.tagName)) continue; for (const n of e.childNodes) if (n.nodeType === 3) look(n.data, e.id || e.className || e.tagName); for (const a of ['aria-label', 'title', 'data-sub', 'placeholder']) look(e.getAttribute(a), a); }
      return [...new Set(bad)].join(' | '); },
    // The draft: on the phone everything fits, with no "More below"; on the smallest window at least two whole cards show.
    fits() { const el = $('scrDraft'), bar = el.querySelector('.dockbar').getBoundingClientRect().top + (el.classList.contains('scrolls') ? 0 : 1), whole = [...el.querySelectorAll('.card')].filter(c => c.getBoundingClientRect().bottom <= bar).length; return innerHeight > 800 ? !el.classList.contains('scrolls') && whole === 3 : whole >= 2; },
    scroll(id, k) { const e = $(id); e.scrollTop = k * (e.scrollHeight - e.clientHeight); },   // k: 0 the top, 1 the end
    console(tab, key) { M.draw(() => { M.click('btnConsole'); if (tab === 'u') M.click('cxTabU'); if (key) { const b = document.querySelector('#cxBody [data-id="' + key + '"]'); if (!b) throw new Error('no ' + key + ' in the Console'); M.click(b); } M.step(2); }); },   // its pictures are read off the canvas, so these frames are drawn
    // Every animation of the page where it can be compared: those that end at their end, endless ones at their start, and the
    // toast, if it is what the picture is of, while its words are up.
    still(toast) { for (const a of document.getAnimations()) { const c = a.effect.getComputedTiming(), el = a.effect.target;
      if (c.endTime === Infinity) { a.pause(); a.currentTime = Math.max(0, c.delay); } else if (toast && el && el.closest('#toast')) { a.pause(); a.currentTime = c.delay + c.duration * 0.45; } else a.finish(); } },
    skip() { dispatchEvent(new Event('resize')); M.step(1); },   // a picture nobody asked for: the game moves on as if it had been taken
    async shoot(toast) { const s = S(), B = s.BEHIND; await M.frames(2); dispatchEvent(new Event('resize')); for (const id of ['cards', 'shop']) if (M.vis(id) && $(id).querySelector('[data-upx]')) M.again(id, id === 'shop' ? 80 : 26); M.still(toast);   // resize: the screen is measured with the fonts in, and the next frame is drawn whatever is on show
      M.draw(() => { for (let i = 0; i < 14; i++) { const n = B ? B.draws : -1; if (B) B.at = -1e9; one(); if (B && B.draws > n) break; } }); await M.frames(2); M.still(toast); await M.frames(2); },
  };
})()`;

// ---- the pictures ----
// A view starts at the title of a new save. on: the page it shares with the other views of that name, one after another with
// __m.fresh() between, because loading the page and its first frame are most of the time a picture takes (without: a page of
// its own). q (more of the address), intro, sim (with introductions, with the simulation), pad (a pretend controller) and
// gate (left on the start screen) are the page's, so views that share one agree on them. phone: the game
// shows it on a touch screen only, so it is left out at wide. pics: its pictures in order,
// [name, what to do in the page, ok (a true answer means it shows what it says), toast (the words over the field are the subject)].
const LONG = '{ rapid: 3, heavy: 2, thrust: 1, velocity: 2, twin: 1, pierce: 2, shield: 1, drone: 2, crit: 1, blast: 1, rico: 1, arc: 2, orb: 1, cluster: 1, slow: 1, dash: 1 }';
const VIEWS = [
  { gate: 1, pics: [['gate', () => { __m.step(5); }, () => __m.vis('gate') && !__m.vis('gateHelp')]] },
  { gate: 1, phone: 1, q: 'pwa=show', pics: [['gate-pwa', () => { __m.step(5); }, () => __m.vis('gate') && __m.vis('gateHelp')]] },
  { on: 'menu', pics: [['title-fresh', () => __m.title(), () => __m.vis('btnPlay') && __m.has('bayStats', 'nothing destroyed yet')]] },
  { on: 'menu', pics: [['title-met', () => { __m.rich(); __m.title(); }, () => __m.vis('btnPlay') && __m.has('bayStats', '4,821')]] },
  { q: 'pwa=show', pics: [['title-pwa', () => { __m.rich(); __m.title(); }, () => __m.vis('btnPwa')],
    ['pwa-card', () => { __m.click('btnPwa'); __m.step(10); }, () => __m.vis('scrPwa')],
    ['title-reset', () => { __m.click('btnPwaOk'); const later = window.setTimeout; window.setTimeout = (f, ms, ...a) => ms === 5000 ? 1 : later(f, ms, ...a); __m.click('btnReset'); window.setTimeout = later; }, () => __m.has('btnReset', 'tap again')]] },
  { q: 'pwa=show', phone: 1, pics: [['title-new', () => { __m.title(); }, () => __m.vis('#bayStats .pw')]] },   // a phone's browser and a new save: the steps for the home screen in the stats panel
  { on: 'menu', pics: [['version-card', () => { __m.step(30); __swarmfall.askRefresh('2099-01-01.beef'); __m.step(10); }, () => __m.has('scrNew', '2099-01-01.beef')]] },
  { on: 'offer', pics: [['draft-first', () => { __m.cards('slow', 'velocity', 'thrust'); __m.draft(1); }, () => __m.has('scrDraft', 'Time Dilation', 'Rail Coils', 'Side Thrusters', 'No boosters yet') && __m.vis('btnSkip') && !__m.vis('btnReroll') && __m.fits()]] },
  // The booster pictures (scenes drawn by the game itself: UPSHOT), which need --gfx high: the same offer without them and with them, and a booster's page in the Console.
  { q: 'pics=off', pics: [['draft-pics-off', () => { __m.rich(); __m.cards('rapid', 'drone', 'cluster'); __m.draft(10, { rapid: 1, shield: 1, velocity: 2, drone: 1, pierce: 1 }); }, () => __m.has('scrDraft', 'Rapid Feed', 'Wing Drone', 'Cluster Bomb') && !document.querySelector('#cards .photo')]] },
  { pics: [['draft-pics', () => { __m.rich(); __m.cards('rapid', 'drone', 'cluster'); __m.draft(10, { rapid: 1, shield: 1, velocity: 2, drone: 1, pierce: 1 }); __m.again('cards', 8); }, () => __m.has('scrDraft', 'Rapid Feed', 'Wing Drone', 'Cluster Bomb') && document.querySelectorAll('#cards .photo canvas').length === (__swarmfall.GFX.q ? 3 : 0)],
    ['draft-pics-end', () => { __m.scroll('scrDraft', 1); __m.step(2); }, () => __m.vis('draftLoadout')]] },
  { pics: [['console-pic', () => { __m.rich(); __swarmfall.meta.seenUp.cluster = true; __m.console('u', 'b:cluster'); __m.again('cxBody', 4); }, () => __m.has('cxTitle', 'Cluster Bomb') && !!document.querySelector('#cxBody .shot.photo canvas') === !!__swarmfall.GFX.q]] },
  // The newest boosters, new and a level up, and every module fitted (the shop's bottom half).
  { on: 'offer', pics: [['draft-strike', () => { __m.rich(); __m.cards('eagle', 'rail', 'mine'); __m.draft(10, { rapid: 1 }); }, () => __m.has('cards', 'Eagle Strike', 'Rail Cannon', 'Minefield') && __m.fits()]] },
  { on: 'offer', pics: [['draft-strike-up', () => { __m.rich(); __m.cards('eagle', 'rail', 'mine'); __m.draft(10, { rapid: 1, eagle: 1, rail: 1, mine: 1 }); }, () => __m.has('cards', 'Level 1 → 2') && __m.fits()]] },
  { on: 'offer', pics: [['draft-guard', () => { __m.rich(); __m.cards('relay', 'hound', 'beam'); __m.draft(10, { rapid: 1 }); }, () => __m.has('cards', 'Shield Relay', 'Fire Drone') && __m.fits()]] },
  { on: 'offer', pics: [['draft-guard-up', () => { __m.rich(); __m.cards('relay', 'hound', 'thrust'); __m.draft(10, { rapid: 1, relay: 1, hound: 1, thrust: 1 }); }, () => __m.has('cards', 'Level 1 → 2') && __m.fits()]] },
  { on: 'offer', pics: [['draft-mid', () => { __m.rich(); __m.cards('rapid', 'toot', 'cluster'); __m.draft(10, { rapid: 1, shield: 1, velocity: 2, drone: 1, pierce: 1 }); }, () => __m.has('scrDraft', 'Level 1 → 2', 'Common', 'Rare', 'Prototype') && __m.has('btnReroll', '2 left')],
    ['draft-mid-end', () => { __m.scroll('scrDraft', 1); __m.step(2); }, () => __m.has('draftLoadout', 'Rapid Feed')]] },
  { on: 'offer', pics: [['draft-long', () => { __m.rich(); __m.cards('twin', 'arc', 'emp'); __m.draft(34, LONGUP); }, () => __m.has('draftLoadout', 'Time Dilation', 'Cluster') && __m.fits()]] },
  { on: 'offer', pics: [['draft-zone', () => { __m.rich(); __m.cards('heavy', 'sentry', 'nova'); __m.click('btnPlay'); __m.click('zoneBtn3'); __m.to('draft', 60, s => s.G.state === 'draft'); __m.step(5); }, () => __m.has('draftEyebrow', 'pick 1 of 3') && !__m.vis('btnSkip')]] },
  { on: 'offer', pics: [['station-docked-new', () => { __m.after(1, { rapid: 1, heavy: 1 }, 86); __m.step(5); }, () => __m.has('stTitle', 'New module') && __m.vis('btnUndock')],
    ['draft-boss', () => { __m.cards('crit', 'beam', 'orb'); __m.click('btnUndock'); __m.step(5); }, () => __m.has('draftEyebrow', 'rare booster') && __m.has('cards', 'Laser Drone')]] },
  { on: 'offer', pics: [['station-docked-none', () => { __m.rich(); __m.after(4, LONGUP, 240); __m.step(5); }, () => __m.has('stTitle', 'Nothing new') && __m.vis('btnUndock')]] },
  { on: 'early', pics: [['pause-early', () => { __m.play(3, null, 5); __swarmfall.togglePause(); __m.step(2); }, () => __m.has('scrPause', 'Swarm 3', 'No boosters yet')]] },
  { on: 'late', pics: [['pause-long', () => { __m.rich(); __m.play(34, LONGUP, 5); __swarmfall.togglePause(); __m.step(2); }, () => __m.has('scrPause', 'Swarm 34', 'Ball Lightning')],
    ['pause-long-end', () => { __m.scroll('scrPause', 1); }, () => __m.vis('btnResume')]] },
  { on: 'late', pics: [['pause-boss', () => { __m.rich({ hard: true, lastHard: true }); __m.boss(2, { plate: 1, rapid: 2 }, 5); __swarmfall.togglePause(); __m.step(2); }, () => __m.has('scrPause', 'Swarm 13') && !__m.vis('bossbar')]] },   // nothing of the HUD shows round the menu
  { on: 'early', pics: [['dead-first', () => { __m.play(2, null, 4); __m.lose({ scrap: 9, got: 9, kills: 14, kinds: { mite: 12, wasp: 2 }, shots: 700, hits: 301 }); __m.step(30); }, () => __m.has('scrDead', 'Ship lost', 'swarm 2') && __m.vis('btnDeadStation')]] },
  { on: 'late', pics: [['dead-late', () => { __m.rich({ hard: true, lastHard: true }); __m.play(39, LONGUP, 4); __m.lose({ scrap: 512, got: 470, kills: 733, bosses: 6, banked: 300, kinds: { mite: 331, wasp: 120, weaver: 77, splitter: 64, triplet: 51, beetle: 43, lancer: 22, latcher: 19 }, shots: 9120, hits: 6011 }); __m.step(30); }, () => __m.has('scrDead', 'new record', 'hard mode', 'swarm 39', 'Bosses')],
    ['dead-late-end', () => { __m.scroll('scrDead', 1); __m.step(4); }, () => __m.has('deadMods', 'Tuned Cannons')]] },
  { on: 'menu', pics: [['zone-few', () => { __m.rich(); __m.click('btnPlay'); __m.step(5); }, () => __m.has('zoneList', 'Zone 3') && !__m.vis('zoneHard')]] },
  { on: 'menu', pics: [['zone-hard-off', () => { __m.rich({ zone: 5, hard: true }); __m.click('btnPlay'); __m.step(5); }, () => __m.has('zoneHard', 'Off')],
    ['zone-hard-on', () => { __m.click('zoneHard'); }, () => __m.has('zoneHard', 'On')]] },
  { on: 'menu', pics: [['zone-all', () => { __m.rich({ zone: 12, lastZone: 6, hard: true, best: 140 }); __m.click('btnPlay'); __m.step(5); }, () => __m.has('zoneList', 'Hive 4 · Zone 3')],
    ['zone-all-end', () => { __m.scroll('scrZone', 1); __m.step(4); }, () => __m.vis('zoneHard')]] },
  { on: 'menu', pics: [['station-fresh', () => { __m.click('btnStation'); __m.step(5); }, () => __m.has('scrStation', '0 amber', 'Tuned Cannons') && __m.vis('btnStationBack')]] },
  { on: 'menu', pics: [['station-rich', () => { __m.rich(); __m.click('btnStation'); __m.step(5); }, () => __m.has('scrStation', '1234 amber', 'Reroll Chips')],
    ['station-rich-mid', () => { __m.scroll('scrStation', 0.5); __m.step(4); }, () => __m.vis('shop')], ['station-rich-end', () => { __m.scroll('scrStation', 1); __m.step(4); }, () => __m.has('shop', 'Next module')]] },
  { on: 'menu', pics: [['station-all', () => { const s = __swarmfall, m = s.meta; __m.rich(); m.mods = s.SHOP.map(x => x.id); for (const x of s.SHOP) m.up[x.id] = x.cost.length > 1 ? 1 : 0; s.save(); s.recalc(); __m.click('btnStation'); __m.step(5); }, () => __m.has('shop', 'Blast Charges', 'Incendiary Mix', 'Ordnance Bay')],
    ['station-all-2', () => { __m.scroll('scrStation', 0.33); __m.step(4); }, () => __m.vis('shop')], ['station-all-3', () => { __m.scroll('scrStation', 0.67); __m.step(4); }, () => __m.vis('shop')], ['station-all-end', () => { __m.scroll('scrStation', 1); __m.step(4); }, () => __m.has('shop', 'Every module is fitted')]] },
  { on: 'menu', pics: [['station-unlocked', () => { const s = __swarmfall, m = s.meta; m.mods.push('scrap'); m.scrap = 60; m.runs = 4; m.best = 8; m.bossBeaten = 1; s.save(); __m.click('btnStation'); __m.step(3); const r = [...document.querySelectorAll('#shop .item')].find(e => e.textContent.includes('Salvage Rig')); if (r) r.scrollIntoView({ block: 'center' }); __m.step(4); }, () => __m.has('shop', 'Salvage Rig')]] },   // the module the first boss earns, in the list between runs
  { on: 'console', pics: [['console-fresh', () => __m.console('e'), () => __m.has('cxBody', '0 of 10', '???')]] },
  { on: 'console', pics: [['console-enemies', () => { __m.rich(); __m.console('e'); }, () => __m.has('cxBody', 'Wasp', '???') && document.querySelectorAll('#cxBody .pic canvas').length > 5],
    ['console-enemies-end', () => { __m.scroll('scrConsole', 1); __m.step(4); }, () => __m.has('cxBody', 'Missile')]] },
  { on: 'console', pics: [['console-enemy', () => { __m.rich(); __m.console('e', 'e:wasp'); }, () => __m.has('cxTitle', 'Wasp') && __m.vis('cxPic')]] },
  { on: 'console', pics: [['console-boss', () => { __m.rich(); __m.console('e', 'e:cube'); }, () => __m.has('cxTitle', 'Fracture Cube') && __m.vis('cxPic')]] },
  { on: 'console', pics: [['console-upgrades', () => { __m.rich(); __m.console('u'); }, () => __m.has('cxBody', 'Rapid Feed', '???')],
    ['console-upgrades-end', () => { __m.scroll('scrConsole', 1); __m.step(4); }, () => __m.has('cxBody', 'Tuned Cannons')]] },
  { on: 'console', pics: [['console-booster', () => { __m.rich(); __m.console('u', 'b:twin'); }, () => __m.has('cxTitle', 'Split Barrel')]] },
  { on: 'console', pics: [['console-module', () => { __m.rich(); __m.console('u', 'm:dmg'); }, () => __m.has('cxTitle', 'Tuned Cannons')]] },
  { on: 'intro', intro: 1, pics: [['intro-enemy', () => { __swarmfall.meta.seen.mite = true; __m.play(2, null, 0); __m.intro(); }, () => __m.has('introCard', 'New enemy', 'Wasp')]] },
  { on: 'intro', intro: 1, pics: [['intro-boss', () => { __m.rich(); delete __swarmfall.meta.seen.boss; __m.play(__swarmfall.bossAt(1), { rapid: 1 }, 0); __m.intro(); }, () => __m.has('introCard', 'New boss', 'Hive Core')]] },
  { on: 'intro', intro: 1, pics: [['intro-lanes', () => { const m = __swarmfall.meta; for (const k in __swarmfall.INTRO_TEXT) if (k !== 'lanes') m.seen[k] = true; m.up.lanes = 1; __m.play(2, null, 0); __m.intro(); }, () => __m.has('introCard', 'Two Lanes')]] },
  { on: 'sim', sim: 1, pics: [['sim-hello', () => { __m.after(1, { rapid: 1 }, 40); __m.step(150); }, () => __m.vis('simHelloCard') && __m.vis('simHelloGo')],
    ['sim-play', () => { __swarmfall.simBegin(); __m.step(330); }, () => __m.has('simTally', '/ 40')],
    ['sim-result', () => __m.sim(33, 2), () => __m.has('simCard', '33', 'Hit every one')]] },
  { on: 'sim', sim: 1, pics: [['sim-perfect', () => { __m.after(1, { rapid: 1 }, 40); __m.sim(40, 5); }, () => __m.has('simCard', '40', 'Perfect')]] },
  { on: 'early', pics: [['toast-first', () => { __m.play(1, null, 0.5); }, () => __m.has('toast', 'First contact', 'steer'), 1]] },
  { on: 'early', pics: [['toast-swarm', () => { __m.play(3, null, 0.5); }, () => __m.has('toast', 'Swarm 3'), 1]] },
  { on: 'early', pics: [['toast-zone', () => { __m.play(14, null, 0.5); }, () => __m.has('toast', 'Zone 2', 'Swarm 14'), 1]] },
  { on: 'early', pics: [['toast-malfunction', () => { __m.play(28, null, 0.5); }, () => __m.has('toast', 'Weapons malfunction'), 1]] },
  { on: 'late', pics: [['toast-cleared', () => { __m.rich(); __m.play(5, { rapid: 1 }, 1); __m.empty(); __m.to('cleared', 60, s => s.G.state === 'clear'); __m.step(20); }, () => __m.has('toast', 'Swarm cleared', 'shuttle'), 1]] },
  { on: 'late', pics: [['toast-boss', () => { __m.rich(); __m.boss(5, { rapid: 2 }, 0.6); }, () => __m.has('toast', 'Triad', 'core in the middle'), 1]] },
  { on: 'late', pics: [['toast-final', () => { __m.rich(); __m.boss(6, { rapid: 2 }, 0.6); }, () => __m.has('toast', 'Final boss', 'Three phases'), 1]] },
  { on: 'early', pics: [['hud-early', () => { __m.play(3, null, 6); }, () => __m.has('wave', 'Swarm 3') && document.querySelectorAll('#hull i').length === 1]] },
  { on: 'late', pics: [['hud-boss', () => { __m.rich({ hard: true, lastHard: true }); __m.carry = 1187; __m.hurt = 1; __m.boss(2, { plate: 1, shield: 1, rapid: 2 }, 5); }, () => __m.vis('bossbar') && __m.has('hud', 'Cube', 'Hard', '118') && document.querySelectorAll('#hull i').length === 4]] },   // the fullest it gets: every hull, a shield, a long name, hard mode, four figures of scrap
  { on: 'late', pics: [['hud-final-1', () => { __m.rich(); __m.carry = 418; __m.boss(6, { plate: 1, shield: 1, rapid: 2 }, 6); const e = __swarmfall.G.boss; __m.queen = e; e.hp = e.maxHp * 0.86; __m.step(10); }, () => __m.vis('bossbar') && __m.queen.fp === 1],
    ['hud-final-2', () => { const s = __swarmfall, e = __m.queen; s.damageEnemy(e, 1e9, e.x, e.y, false); __m.to('phase 2', 900, () => e.fp === 2 && !(e.fx > 0)); e.hp = e.maxHp * 0.5; __m.step(10); }, () => __m.vis('bossbar') && __m.queen.fp === 2],
    ['hud-final-3', () => { const s = __swarmfall, e = __m.queen; s.damageEnemy(e, 1e9, e.x, e.y, false); __m.to('phase 3', 900, () => e.fp === 3 && !(e.fx > 0)); e.hp = e.maxHp * 0.2; __m.step(10); }, () => __m.vis('bossbar') && __m.queen.fp === 3]] },
  { on: 'console', pics: [['feedback-title', () => { __m.rich(); __m.title(); __m.draw(() => __m.click('fbBtn')); __m.step(5); }, () => __m.vis('fbCard')]] },
  { on: 'early', pics: [['feedback-play', () => { __m.play(3, null, 6); __m.draw(() => __m.click('fbBtn')); const t = document.getElementById('fbText'); t.value = 'The wasps on swarm 3 come down a bit too fast for me.'; t.dispatchEvent(new Event('input')); __m.step(5); }, () => __m.vis('fbCard') && __m.vis('fbShot') && __swarmfall.G.state === 'pause']] },
  { on: 'pad', pad: 1, pics: [['pad-title', () => { __m.rich(); __m.title(); __m.press(9); }, () => __m.vis('scrTitle') && __m.vis('.padfocus')]] },
  { on: 'pad', pad: 1, pics: [['pad-draft', () => { __m.rich(); __m.cards('rapid', 'shield', 'emp'); __m.draft(10, { rapid: 1, velocity: 2 }); __m.press(9); }, () => __m.vis('#cards .padfocus')]] },
  { on: 'pad', pad: 1, pics: [['pad-station', () => { __m.rich(); __m.click('btnStation'); __m.press(9); __m.press(12); }, () => __m.vis('#scrStation .padfocus')]] },
  { on: 'pad', pad: 1, pics: [['pad-pause', () => { __m.play(3, { rapid: 1, drone: 1 }, 5); __swarmfall.togglePause(); __m.step(2); __m.press(12); }, () => __m.vis('#scrPause .padfocus') && __m.vis('#scrPause .padonly')]] },
  { on: 'pad', pad: 1, pics: [['pad-zone', () => { __m.rich({ zone: 5, hard: true }); __m.click('btnPlay'); __m.press(12); }, () => __m.vis('#scrZone .padfocus')]] },
  { q: 'debug', pics: [['bench', () => { __m.step(30); }, () => __m.vis('scrDebug') && __m.has('dbgBoss', 'Hive Core')]] },
  { q: 'prologue=on', pics: [['prologue-rewind', () => { __m.click('btnPlay'); const s = __swarmfall; __m.to('the tease', 900, s => s.PRO.on && s.G.state === 'play'); __m.draw(() => __m.step(1)); __m.step(60); s.PRO.queen = true; s.PRO.qt = 99; s.PRO.t = 99; __m.to('the rewind', 2000, s => s.PRO.phase === 'rewind'); __m.step(250); }, () => __m.vis('proRewind') && __m.has('proCap', 'Swarm 37')]] },   // the first launch's counter running back down
];
const wanted = n => !ONLY || ONLY.some(o => n === o || n.startsWith(o + '-')), NAMES = VIEWS.flatMap(v => v.pics.map(p => p[0]));

// ---- the fonts ----
// Stands in for Google's stylesheet: whatever families and weights the page's link asks for, from the copies in tools/fonts.
const FONTS = path.join(__dirname, 'fonts'), LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';   // the range Google gives its latin files
const facesOf = url => new URL(url).searchParams.getAll('family').flatMap(f => { const [family, axis] = f.split(':'); return (/wght@([\d;]+)/.exec(axis || '') || [0, '400'])[1].split(';').map(w => ({ family, w, file: family.toLowerCase().replace(/ /g, '-') + '-latin-' + w + '-normal.woff2' })); });
async function fonts(page, asked) {
  await page.route('**/fonts.googleapis.com/**', r => { const l = facesOf(r.request().url()); asked.push(...l);
    r.fulfill({ contentType: 'text/css', headers: { 'access-control-allow-origin': '*' }, body: l.map(f => `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.w};font-display:block;src:url(https://fonts.gstatic.com/${f.file}) format('woff2');unicode-range:${LATIN}}`).join('\n') }); });
  await page.route('**/fonts.gstatic.com/**', r => { const f = path.join(FONTS, path.basename(new URL(r.request().url()).pathname)); if (fs.existsSync(f)) r.fulfill({ path: f, contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' } }); else r.abort(); });
}
async function fontsIn(page, asked) {   // all of them in and used, or an error that says which is not
  if (!asked.length) throw new Error('FONTS: the page never asked Google Fonts for anything');
  const bad = await page.evaluate(async l => { const link = document.querySelector('link[href*="fonts.googleapis.com"]'), t0 = Date.now(); while (link && (!link.sheet || !link.media.match(/^(all|)$/)) && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 20));
    if (link && !link.media.match(/^(all|)$/)) return ['the stylesheet was never switched on (media=' + link.media + ')'];
    await Promise.all(l.map(f => document.fonts.load(f.w + ' 16px "' + f.family + '"').catch(() => {}))); await document.fonts.ready;
    const faces = [...document.fonts]; return l.filter(f => !document.fonts.check(f.w + ' 16px "' + f.family + '"') || !faces.some(x => x.family.replace(/["']/g, '') === f.family && x.weight === f.w && x.status === 'loaded')).map(f => f.family + ' ' + f.w + ' (tools/fonts/' + f.file + ')'); }, asked);
  if (bad.length) throw new Error('FONTS: not loaded: ' + bad.join(', '));
}

// ---- the contact sheets ----
async function sheets(browser, size, failed) {
  const dir = path.join(OUT, size), old = VS && path.join(path.resolve(VS), size), dev = SIZES[size].viewport, wide = dev.width > dev.height;
  for (const f of fs.readdirSync(OUT)) if (new RegExp('^sheet-' + size + '(-\\d+)?\\.png$').test(f)) fs.unlinkSync(path.join(OUT, f));
  const has = NAMES.filter(n => fs.existsSync(path.join(dir, n + '.png')) && (!ONLY || wanted(n))); if (!has.length) return;
  const make = async (names, file, w, cols, css) => { const cell = n => { const a = path.join(dir, n + '.png'), b = old && path.join(old, n + '.png'), img = f => fs.existsSync(f) ? `<img src="file://${f}">` : '<i>no picture</i>';
      const same = b && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b)); return `<figure class="${failed.has(n) ? 'bad' : ''}"><figcaption>${n}${failed.has(n) ? ' · FAILED' : ''}${b ? same ? ' <u>unchanged</u>' : ' <u>before | after</u>' : ''}</figcaption><div>${b ? img(b) : ''}${img(a)}</div></figure>`; };
    const html = path.join(OUT, '.sheet.html'), n = Math.min(cols, names.length), W = n * (w * (old ? 2 : 1) + (old ? 4 : 0)) + (n + 1) * 14;
    fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>body{margin:14px;background:#2b2e3a;color:#fff;font:600 ${css}px/1.3 sans-serif;display:flex;flex-wrap:wrap;gap:14px}figure{margin:0}figcaption{padding-bottom:4px;white-space:nowrap}u{text-decoration:none;color:#9fb0ff;font-weight:400}.bad figcaption{color:#ff8080}div{display:flex;gap:4px}img,i{display:block;width:${w}px;height:${Math.round(w * dev.height / dev.width)}px;background:#000}</style>` + names.map(cell).join(''));
    const page = await browser.newPage({ viewport: { width: W, height: 400 } }); await page.goto('file://' + html); await page.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {})))); await page.screenshot({ path: path.join(OUT, file), fullPage: true }); await page.close(); fs.unlinkSync(html); };
  const part = old ? (wide ? 2 : 4) : wide ? 6 : 10;   // the parts: big enough to read
  await make(has, `sheet-${size}.png`, wide ? 420 : 200, old ? (wide ? 3 : 6) : wide ? 5 : 12, 13);
  if (has.length > part / 2) for (let i = 0; i * part < has.length; i++) await make(has.slice(i * part, (i + 1) * part), `sheet-${size}-${i + 1}.png`, old ? (wide ? 900 : 300) : wide ? 640 : 340, old ? (wide ? 1 : 4) : wide ? 3 : 5, 16);
  console.log(`${OUT}/sheet-${size}.png (${has.length} pictures)`);
}

async function main() {
  if (LIST) { console.log(NAMES.join('\n')); return; }
  const sizes = SIZE === 'all' ? ['402', '320', 'wide'] : SIZE.split(','), errors = []; for (const s of sizes) if (!SIZES[s]) { console.log('no such size: ' + s + ' (402, 320, wide or all)'); process.exit(1); }
  if (ONLY) for (const o of ONLY) if (!NAMES.some(n => n === o || n.startsWith(o + '-'))) { console.log('no picture is called ' + o + ' (--list prints the names)'); process.exit(1); }
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const size of sizes) {
    const dir = path.join(OUT, size), t0 = Date.now(), failed = new Set(), by = new Map(), slow = []; fs.mkdirSync(dir, { recursive: true });
    const wrong = (n, m) => { failed.add(n); errors.push(size + ' ' + n + ': ' + m); console.log('FAILED ' + size + ' ' + n + ': ' + m); };
    const open = async v => { const ctx = await browser.newContext(SIZES[size]), page = await ctx.newPage(), asked = [], noise = []; page.setDefaultTimeout(120000);
      try {
        page.on('pageerror', e => noise.push(e.message)); page.on('console', m => { if (m.type() === 'error') noise.push(m.text().slice(0, 300)); });
        await page.addInitScript(INIT); if (v.pad) await page.addInitScript(require('./fakepad.js')); await fonts(page, asked);
        await page.goto('file://' + GAME + '?music=off&version=off&gfx=' + GFX + (v.intro ? '' : '&intro=off') + (v.sim ? '' : '&sim=off') + (/prologue/.test(v.q) ? '' : '&prologue=off') + (SAFE && size === '402' ? '&safe=62,34' : '') + (v.q ? '&' + v.q : ''));
        if (!await page.evaluate(() => !!window.__swarmfall)) throw new Error('the game did not start: ' + (noise.join(' | ') || 'no error was reported'));
        await fontsIn(page, asked);
        await page.evaluate(() => { __m.begin(); __m.step(5); document.getElementById('gate').hidden = false; });   // a page opened as a file starts without its start screen
        if (!v.gate) {   // through the start screen with a real tap, as a player comes in
          const { width: w, height: h } = SIZES[size].viewport; tap = () => SIZES[size].hasTouch ? page.touchscreen.tap(w / 2, h / 2) : page.mouse.click(w / 2, h / 2); await tap();
          await page.evaluate(() => { if (!document.getElementById('gate').hidden) throw new Error('the start screen did not go'); __m.step(40); const b = document.createElement('button'); b.id = '__tap'; b.style.cssText = 'position:fixed;inset:0;z-index:99'; document.body.append(b); });
          for (let k = 0; k < 5; k++) { await tap(); if (await page.evaluate(async () => { const b = document.getElementById('__tap'); for (let i = 0; i < 30 && document.activeElement !== b; i++) await __m.frames(1); return document.activeElement === b; })) break; }
          await page.evaluate(() => { const b = document.getElementById('__tap'); b.blur(); b.remove(); }); if (!SIZES[size].hasTouch) await page.mouse.move(2, h - 2);   // and a tap on a button of our own: after one, a browser draws no focus ring on the buttons the game goes on to focus, as for a player
        }
        return { ctx, page, noise };
      } catch (e) { await ctx.close(); throw e; } };
    // One shared page's views, in order. All of them are gone through even if only some are wanted, so a picture is the same
    // whichever others were asked for. After one that fails, the rest go on with a new page.
    const chain = async views => { const t1 = Date.now(); let at = null; const end = views.findLastIndex(v => v.pics.some(p => wanted(p[0]))) + 1;
      for (let i = 0; i < end; i++) { const v = views[i]; let k = 0; if (!share && !v.pics.some(p => wanted(p[0]))) continue;
        if (at) { let why = ''; if (share) try { await at.page.evaluate(() => __m.fresh()); at.noise.length = 0; } catch (e) { why = e.message.split('\n')[0]; }
          if (why && share) console.log('NOTE: __m.fresh() no longer gets back to the title (' + why + '), so every view from here on has a page of its own: slower, and the scenery behind a menu may differ. Mend fresh() in tools/menus.js.');
          if (why || !share) { share = false; await at.ctx.close(); at = null; } }
        try { if (!at) at = await open(v);
          for (; k < v.pics.length; k++) { const [name, f, ok, toast] = v.pics[k], want = wanted(name);
            await at.page.evaluate(`(() => { const LONGUP = ${LONG}; return (${f})(); })()`); if (!want) { await at.page.evaluate(() => __m.skip()); continue; }
            await at.page.evaluate(t => __m.shoot(t), !!toast); await at.page.screenshot({ path: path.join(dir, name + '.png') });
            if (!await at.page.evaluate(ok)) wrong(name, 'does not show what its name says');
            const old = await at.page.evaluate(() => __m.old()); if (old) wrong(name, 'the money is amber: ' + old);
            if (at.noise.length) wrong(name, 'errors on the page: ' + [...new Set(at.noise.splice(0))].join(' | ')); }
        } catch (e) { const why = e.message.split('\n')[0].slice(0, 400), here = v.pics[k][0]; if (/FONTS:/.test(why)) throw e;
          for (const p of v.pics.slice(k)) if (wanted(p[0])) wrong(p[0], p[0] === here ? why : 'not reached (' + here + ' failed)'); if (!wanted(here)) wrong(here, why);
          if (at) { await at.ctx.close(); at = null; } } }
      if (at) await at.ctx.close(); slow.push([(Date.now() - t1) / 1000, views[0].on || views[0].pics[0][0]]); };
    for (const v of SHEETS ? [] : VIEWS) { if (v.phone && !SIZES[size].hasTouch) continue; const key = v.on || v; by.set(key, [...(by.get(key) || []), v]); }
    const chains = [...by.values()].filter(c => c.some(v => v.pics.some(p => wanted(p[0])))).sort((a, b) => b.length - a.length);   // the longest first, so both hands finish together
    for (const v of SHEETS ? [] : VIEWS) for (const p of v.pics) if (wanted(p[0])) fs.rmSync(path.join(dir, p[0] + '.png'), { force: true });   // an old picture never stands in for one that failed
    const work = async () => { for (let c; (c = chains.shift());) await chain(c); };
    await Promise.all(Array.from({ length: JOBS }, work)); const took = (Date.now() - t0) / 1000;
    await sheets(browser, size, failed);
    if (slow.length) console.log(`${size}: ${took.toFixed(0)} s for the pictures, ${((Date.now() - t0) / 1000 - took).toFixed(0)} s for the sheets; slowest: ` + slow.sort((a, b) => b[0] - a[0]).slice(0, 5).map(([s, n]) => n + ' ' + s.toFixed(1)).join(', '));
  }
  await browser.close();
  if (errors.length) { console.log('\n' + errors.length + ' FAILED\n' + errors.join('\n')); process.exit(1); }
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
