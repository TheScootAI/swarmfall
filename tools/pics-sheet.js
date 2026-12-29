// Sheets for judging the upgrade pictures by eye. The pictures are the game's own: it reads the "upgrade pictures"
// section of index.html (the helpers and PICS, up to PIC_GROUP) and the page's .upic rules, so the sheet shows what ships.
//   node pics-sheet.js <outdir> [mode] [arg]
// modes: sheet (default): <outdir>/pics-sheet.png, every picture named, at 100, 56 and 20 px in the three rarity colours,
//                         and tile-N.png, the same sheet cut into pieces large enough to judge;
//        groups: groups.png, the pictures most likely to be taken for each other, side by side at 56 and 20 px;
//        blind [seed]: blind.png, numbered and unnamed in a shuffled order, and blind-key.txt;
//        tiny [seed]: tiny.png, the 20 px pictures alone, shuffled and numbered (enlarge it to judge), and tiny-key.txt;
//        b: b.png, every picture as concept B colours it (white lines, rarity-coloured solids);
//        only id,id,...: only.png, those pictures large.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const out = process.argv[2], mode = process.argv[3] || 'sheet', arg = process.argv[4];
if (!out) { console.error('usage: node pics-sheet.js <outdir> [sheet|groups|blind|b|only] [arg]'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
const page0 = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const src = page0.split('// ---------- upgrade pictures ----------')[1].split('const PIC_GROUP')[0] + "const picSvg = id => '<svg class=\"upic\" viewBox=\"0 0 48 48\" aria-hidden=\"true\">' + PICS[id] + '</svg>';";
const css = page0.match(/^\.upic.*$/gm).join('\n');
const table = (name, end) => { const a = page0.indexOf('const ' + name + ' = ['); return page0.slice(a, page0.indexOf(end, a)); };
const rows = (t, pre) => [...t.matchAll(/id: '(\w+)',(?: c: '\w',)? n: '([^']+)'(?:, r: (\d))?/g)].map(m => ({ id: pre + m[1], n: m[2], r: +(m[3] || 0), mod: !!pre }));
const ALL = [...rows(table('UP', '\n];'), ''), ...rows(table('SHOP', '\n];'), 'm:')];
const GROUPS = [['rapid', 'm:rate', 'velocity', 'm:speed', 'm:simrate'], ['heavy', 'm:dmg', 'pierce', 'twin', 'm:twin'], ['blast', 'cluster', 'nova', 'emp', 'm:revive', 'crit'],
  ['arc', 'chain', 'orb', 'rico', 'missile', 'm:missile'], ['gas', 'flame', 'toot'], ['drone', 'sentry', 'beam', 'm:drone'], ['shield', 'm:shield', 'm:charge', 'plate', 'm:hull', 'patch'],
  ['magnet', 'm:magnet', 'scav', 'm:scrap'], ['thrust', 'dash', 'm:lanes'], ['m:reroll', 'm:head', 'm:amp', 'over', 'slow']];
const body = `<!doctype html><meta charset="utf-8"><style>
:root{--enemy:#ff2f45;--gold:#ffc857}
body{margin:0;padding:16px;background:#080b1f;color:#eef0ff;font:500 12px/1.2 system-ui,sans-serif;width:max-content}
${css}
.r0{color:#dfe4ff;--rgb:226,231,255}.r1{color:#5fe8ff;--rgb:95,232,255}.r2{color:#ffc857;--rgb:255,200,87}
.al{display:inline-block;flex:none;box-sizing:border-box;border-radius:3px;background:linear-gradient(180deg,rgba(var(--rgb),.9) 0,rgba(var(--rgb),.9) 2px,rgba(var(--rgb),0) 2px),radial-gradient(95% 75% at 50% 0,rgba(var(--rgb),.34),rgba(var(--rgb),0) 70%),linear-gradient(180deg,#0c1034,#05071c);box-shadow:inset 0 3px 6px rgba(0,0,0,.85),inset 0 0 0 1px rgba(0,0,0,.7),0 1px 0 rgba(170,186,255,.22)}
.s100{width:116px;height:116px;padding:8px}.s56{width:66px;height:66px;padding:5px}.s20{width:26px;height:26px;padding:3px;background:#131945;box-shadow:none}
.grid{display:grid;grid-template-columns:repeat(var(--cols,5),max-content);gap:14px 18px}
.cell{display:grid;grid-template-columns:max-content max-content;gap:4px 8px;align-items:start}
.cell h3{grid-column:1/3;margin:0 0 2px;font:600 13px/1.1 system-ui}.cell h3 i{font:400 11px system-ui;opacity:.55;margin-left:6px}
.col{display:grid;gap:4px}.row{display:flex;gap:6px;align-items:center}
.grp{display:flex;gap:14px;margin:0 0 16px;align-items:flex-end}.grp>div{display:grid;gap:5px;justify-items:center;font-size:10px}
.tb{color:#fff}.tb .upic .kf,.tb .upic .d{fill:var(--rc)}.tb .upic .k,.tb .upic .kh{stroke-width:2.1}.tb .upic .kh{stroke-width:3.6}.tb .upic .kt{stroke-width:1.4}
.slab{display:inline-block;width:108px;height:108px;background:linear-gradient(180deg,rgba(var(--rgb),.22),rgba(var(--rgb),.06));padding:6px;box-sizing:border-box}
</style><div id="root"></div><script>
${src}
const ALL = ${JSON.stringify(ALL)}, GROUPS = ${JSON.stringify(GROUPS)}, MODE = ${JSON.stringify(mode)}, ARG = ${JSON.stringify(arg || '')};
const al = (id, size, r) => '<span class="al s' + size + ' r' + r + '">' + picSvg(id) + '</span>';
const by = {}; ALL.forEach(u => by[u.id] = u);
let h = '';
if (MODE === 'sheet') {
  h = '<div class="grid">' + ALL.map(u => '<div class="cell" data-id="' + u.id + '"><h3>' + u.n + (u.mod ? ' · module' : '') + '<i>' + u.id + '</i></h3>' + al(u.id, 100, u.r) +
    '<div class="col">' + [0, 1, 2].map(r => '<div class="row">' + al(u.id, 56, r) + al(u.id, 20, r) + '</div>').join('') + '</div></div>').join('') + '</div>';
} else if (MODE === 'groups') {
  h = GROUPS.map(g => '<div class="grp">' + g.map(id => '<div>' + al(id, 56, 0) + al(id, 20, by[id].r) + '<span>' + by[id].n + '</span></div>').join('') + '</div>').join('') +
    '<div class="row" style="flex-wrap:wrap;width:1100px;gap:5px">' + ALL.map(u => al(u.id, 20, u.mod ? 0 : u.r)).join('') + '</div>';
} else if (MODE === 'blind') {
  let s = +ARG || 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const o = ALL.slice(); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  window.KEY = o.map((u, i) => (i + 1) + ' ' + u.id + ' ' + u.n).join('\\n');
  h = '<div class="grid" style="--cols:8">' + o.map((u, i) => '<div class="row"><b style="width:18px">' + (i + 1) + '</b>' + al(u.id, 56, 0) + al(u.id, 20, 0) + '</div>').join('') + '</div>';
} else if (MODE === 'tiny') {
  let s = +ARG || 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const o = ALL.slice(); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  window.KEY = o.map((u, i) => (i + 1) + ' ' + u.id + ' ' + u.n).join('\\n');
  h = '<div class="grid" style="--cols:12;gap:10px 14px">' + o.map((u, i) => '<div class="row"><b style="width:14px;font-size:9px">' + (i + 1) + '</b>' + al(u.id, 20, u.mod ? 0 : u.r) + '</div>').join('') + '</div>';
} else if (MODE === 'b') {
  h = '<div class="grid" style="--cols:8">' + ALL.map(u => '<div class="tb r' + u.r + '" style="--rc:' + ['#e2e7ff', '#5fe8ff', '#ffc857'][u.r] + '"><span class="slab">' + picSvg(u.id) + '</span></div>').join('') + '</div>';
} else if (MODE === 'only') {
  h = '<div class="row" style="flex-wrap:wrap;max-width:1500px">' + ARG.split(',').map(id => '<span class="al r' + by[id].r + '" style="width:230px;height:230px;padding:15px">' + picSvg(id) + '</span>' + al(id, 56, 0) + al(id, 20, 0)).join('') + '</div>';
}
document.getElementById('root').innerHTML = h;
</script>`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: mode === 'sheet' || mode === 'tiny' ? 3 : 2 });
  page.on('pageerror', e => { console.error('page error: ' + e.message); process.exitCode = 1; });
  await page.setContent(body);
  const box = await page.evaluate(() => { const r = document.body.getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; });
  await page.setViewportSize({ width: box.w, height: Math.min(box.h, 2400) });
  const name = mode === 'sheet' ? 'pics-sheet' : mode;
  await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
  if (mode === 'sheet') {   // tiles: two rows of the grid at a time
    const ys = await page.evaluate(() => [...new Set([...document.querySelectorAll('.cell')].map(c => Math.round(c.getBoundingClientRect().top + scrollY)))]);
    for (let i = 0; i < ys.length; i += 2) {
      const y0 = ys[i] - 8, y1 = (ys[i + 2] || box.h) - 8;
      await page.screenshot({ path: path.join(out, 'tile-' + (i / 2 + 1) + '.png'), fullPage: true, clip: { x: 0, y: y0, width: box.w, height: y1 - y0 } });
    }
  }
  if (mode === 'blind' || mode === 'tiny') fs.writeFileSync(path.join(out, mode + '-key.txt'), await page.evaluate(() => window.KEY) + '\n');
  await browser.close();
  console.log('wrote ' + path.join(out, name + '.png') + ' (' + box.w + ' x ' + box.h + ' css px)');
})();
