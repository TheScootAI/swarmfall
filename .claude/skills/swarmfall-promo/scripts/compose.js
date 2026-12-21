// Puts the promo together: footage from capture.js, animated text from the spec, then voice, music and sound effects.
//   node compose.js <spec.json> <work-dir> [--frames-only | --mix-only]
// A segment's start, a pop's at/until and a sound's at are seconds (a pop's counted from its segment's start), or a cue: {"cue": "Sentry", "plus": 0.1} is the moment the voiceover starts
// saying that word (from ElevenLabs' word timings for the voiceover, saved as audio.align), shifted by audio.voDelay. A segment's cue is
// looked for after the previous segment's start; a pop's cue after its own segment's start, so repeated words are fine.
// Writes <work-dir>/comp/*.jpg, <work-dir>/timeline.txt, a contact sheet and <work-dir>/<spec.out>.
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path'); const { execFileSync } = require('child_process');
const [specPath, WORK, flag] = process.argv.slice(2);
if (!specPath || !WORK) { console.log('usage: node compose.js <spec.json> <work-dir> [--frames-only | --mix-only]'); process.exit(1); }
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8')), A = spec.audio || {}, FPS = 30;
const inWork = f => path.isAbsolute(f) ? f : path.join(WORK, f);
const delay = A.voDelay || 0;

// the voiceover's words as one string of letters, with the time each letter is spoken. audio.align is a list of words, or an
// object holding one under "words"; a word is ElevenLabs' {text, type, start, end}, or [word, start_s] or {word, start_s}
// (the older examples). Entries of any other type than "word" are skipped, and so are voice tags such as [long pause],
// which ElevenLabs lists as words of their own ("[long", "pause]").
let letters = '', at = [], tag = false;
if (A.align && fs.existsSync(inWork(A.align))) {
  let words = JSON.parse(fs.readFileSync(inWork(A.align), 'utf8')); words = words.words || words;
  for (let w of words) { if (Array.isArray(w)) w = { word: w[0], start_s: w[1] }; if (w.type && w.type !== 'word') continue;
    const t = w.start_s ?? w.start, word = w.word ?? w.text; if (typeof t !== 'number' || typeof word !== 'string') throw new Error('audio.align: no word or start time in ' + JSON.stringify(w));
    for (const ch of word.toLowerCase()) { if (ch === '[') tag = true; else if (ch === ']') tag = false; else if (!tag && /[a-z0-9]/.test(ch)) { letters += ch; at.push(t + delay); } } }
}
function when(x, after = 0) {
  if (typeof x === 'number') return x;
  if (!x || x.cue == null) throw new Error('a time must be a number or {cue, plus}: ' + JSON.stringify(x));
  if (!letters) throw new Error(`cue "${x.cue}" needs audio.align (the voiceover's word timings saved as JSON)`);
  const c = x.cue.toLowerCase().replace(/[^a-z0-9]/g, ''); let from = at.findIndex(t => t >= after - 0.05); if (from < 0) from = at.length;
  const i = letters.indexOf(c, from); if (i < 0) throw new Error(`cue "${x.cue}" not found in the voiceover after ${after.toFixed(2)}s; heard there: ${letters.slice(from, from + 120)}`);
  return at[i] + (x.plus || 0);
}

// resolve the timeline
const LEN = spec.length;
let prev = 0; const segs = spec.segments.map((s, i) => { const t0 = i === 0 ? 0 : when(s.start, prev); prev = t0; return { ...s, t0 }; });
// a pop's numeric at/until are seconds after its segment starts; a cue is the voiceover's own time
const popT = (x, s) => typeof x === 'number' ? s.t0 + x : when(x, s.t0);
segs.forEach((s, i) => { s.t1 = i + 1 < segs.length ? segs[i + 1].t0 : LEN;
  s.pops = (s.pops || []).map(p => ({ ...p, at: popT(p.at ?? 0.02, s), until: p.until == null ? s.t1 : popT(p.until, s) })); });
const lines = segs.map(s => `${s.t0.toFixed(2).padStart(6)}-${s.t1.toFixed(2).padStart(6)}s  ${s.scene.padEnd(10)} ${(s.pops || []).map(p => p.html.replace(/<[^>]+>/g, ' ')).join(' | ').slice(0, 90)}`);
fs.mkdirSync(WORK, { recursive: true }); fs.writeFileSync(path.join(WORK, 'timeline.txt'), lines.join('\n') + '\n'); console.log(lines.join('\n'));
for (const s of segs) { const dir = path.join(WORK, 'frames', s.scene); const n = fs.existsSync(dir) ? fs.readdirSync(dir).length : 0;
  const need = (s.f0 || 0) + Math.ceil((s.t1 - s.t0) * FPS); if (n < need) console.log(`warning: scene ${s.scene} has ${n} frames, segment needs ${need}; its last frame will hold`); }

(async () => {
  const OUT = path.join(WORK, 'comp'), N = Math.round(LEN * FPS);
  if (flag !== '--mix-only') {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2 })).newPage();
    await page.goto('file://' + path.join(__dirname, 'template.html')); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(800);
    const files = {}; let cur = null;
    for (let i = 0; i < N; i++) {
      const t = i / FPS, s = segs.find(s => t >= s.t0 && t < s.t1) || segs[segs.length - 1];
      if (s !== cur) { cur = s; await page.evaluate(p => window.setup(p), s.pops); }
      const dir = path.join(WORK, 'frames', s.scene), list = files[s.scene] || (files[s.scene] = fs.readdirSync(dir).sort());
      const f = list[Math.min(list.length - 1, (s.f0 || 0) + Math.floor((t - s.t0) * FPS))];
      await page.evaluate(([src, t, F]) => new Promise(r => { const im = document.getElementById('bg'); window.render(t, F); if (im.src.endsWith(src)) return r(); im.onload = () => r(); im.src = src; }),
        ['file://' + path.join(dir, f), t, { pops: s.pops, dim: s.dim || 0, flash: s.flash !== false, sinceCut: t - s.t0 }]);
      await page.screenshot({ path: path.join(OUT, String(i).padStart(5, '0') + '.jpg'), type: 'jpeg', quality: 92 });
    }
    await b.close(); console.log('frames:', N);
    // contact sheet: the middle of each segment
    const mids = segs.map(s => path.join(OUT, String(Math.min(N - 1, Math.round((s.t0 + s.t1) / 2 * FPS))).padStart(5, '0') + '.jpg'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...mids.flatMap(p => ['-i', p]), '-filter_complex', `hstack=${mids.length},scale=${Math.min(3000, 300 * mids.length)}:-1`, path.join(WORK, 'sheet_comp.jpg')]);
    console.log('contact sheet:', path.join(WORK, 'sheet_comp.jpg'));
  }
  if (flag === '--frames-only') return;
  // the mix: music under everything, the voice on top, each sound effect at its cue
  const ins = ['-framerate', String(FPS), '-i', path.join(OUT, '%05d.jpg')], fx = [], mix = [];
  let k = 1;
  if (A.music) { ins.push('-i', inWork(A.music)); fx.push(`[${k}:a]atrim=0:${LEN},volume=${A.musicVol ?? 0.32},afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, LEN - 1.7)}:d=1.7[m]`); mix.push('[m]'); k++; }
  if (A.vo) { const ms = Math.round(delay * 1000); ins.push('-i', inWork(A.vo)); fx.push(`[${k}:a]adelay=${ms}|${ms},volume=${A.voVol ?? 1.5}[v]`); mix.push('[v]'); k++; }
  (A.sfx || []).forEach((s, j) => { const ms = Math.round(when(s.at) * 1000); ins.push('-i', inWork(s.file)); fx.push(`[${k}:a]adelay=${ms}|${ms},volume=${s.vol ?? 0.9}[s${j}]`); mix.push(`[s${j}]`); k++; });
  const out = path.join(WORK, spec.out || 'promo.mp4');
  const audio = mix.length ? ['-filter_complex', fx.join(';') + `;${mix.join('')}amix=inputs=${mix.length}:normalize=0,alimiter=limit=0.95[a]`, '-map', '0:v', '-map', '[a]', '-c:a', 'aac', '-b:a', '192k'] : [];
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...ins, ...audio, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-preset', 'slow', '-movflags', '+faststart', '-t', String(LEN), out], { stdio: 'inherit' });
  console.log('video:', out);
})();
