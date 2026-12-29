// The booster pictures (UPSHOT in index.html) alone, drawn by the page itself: node upshots.js <outdir> [ids,comma,separated] [index.html]
// For each: the scene large (1060 square), at a card's size (216 and 325 square) and wide, as a Console page shows it (1060 by 572); the
// three times printed are how long each took (the first of all includes building the shaders). Software drawing: the times only rank versions.
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = path.resolve(process.argv[2]), IDS = (process.argv[3] || 'rapid,drone,cluster').split(','), GAME = path.resolve(process.argv[4] || path.join(__dirname, '..', 'index.html'));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 540, height: 874 }, deviceScaleFactor: 2 }), page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('page:', m.text().slice(0, 300)); }); page.on('pageerror', e => console.log('pageerror:', e.message));
  await page.route('**/fonts.g*/**', r => r.abort());
  await page.goto('file://' + GAME + '?music=off&version=off&gfx=high&intro=off&sim=off&prologue=off', { timeout: 180000 });
  await page.waitForFunction(() => window.__swarmfall && __swarmfall.BEHIND.draws > 3, null, { timeout: 120000 });
  for (const id of IDS) for (const [w, h, tag] of [[1060, 1060, ''], [216, 216, '-s'], [1060, 572, '-w'], [325, 325, '-3']]) {
    const r = await page.evaluate(([id, w, h]) => { const s = __swarmfall, cv = document.createElement('canvas'); cv.width = w; cv.height = h; const t = []; for (let i = 0; i < 3; i++) { const t0 = performance.now(); s.upxShoot(id, cv); cv.getContext('2d').getImageData(0, 0, 1, 1); t.push(+(performance.now() - t0).toFixed(1)); } return { url: cv.toDataURL('image/png'), t }; }, [id, w, h]);
    fs.writeFileSync(path.join(OUT, id + tag + '.png'), Buffer.from(r.url.split(',')[1], 'base64')); console.log(id + tag, w + 'x' + h, 'ms', r.t.join(' '));
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
