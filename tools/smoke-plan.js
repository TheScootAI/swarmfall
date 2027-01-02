// Which smoke groups to run: the tiers, and the rules that map a change to the groups it can reach. smoke.js reads it.
// Keep it in step with GROUPS in smoke.js: a group named here that does not exist is reported by `node smoke.js --list`.
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');

// The quick tier: what `node smoke.js` runs with no groups named, and what --changed always adds. The whole loop (core,
// about 95 s, which sets the pace), the screens' bottom bars on a short phone (small), and three cheap groups of the
// ship's own mechanics (arc, burst, latcher) that run beside it for free: about 100 s in all at 3 at a time.
// Every run also checks the build stamp and page errors.
const QUICK = ['core', 'small', 'arc', 'burst', 'latcher'];

// Rules for --changed: a changed line of index.html (its text, the top-level function or table it sits in, and its
// section) that matches a pattern brings in those groups. Several rules may match one line.
const RULES = [
  [/\bCUBES?\b|[cC]ube|splitCube/, ['cube', 'boss-cube']],
  [/\bWARDENS?\b|[wW]arden/, ['warden', 'boss-warden']],
  [/\bSIEGES?\b|[sS]iege|\bBROOD\b|brood/, ['siege', 'boss-siege']],
  [/\bTRIADS?\b|[tT]riad/, ['triad', 'boss-triad']],
  [/\bFINALS?\b|final[A-Z]\w*|Swarm Queen|simStageOf|bossFor/, ['final']],
  [/\bHIVE\b|[hH]ive|updateCore/, ['core']],
  [/\bBOSSES\b|BOSSKIT|spawnBoss|updateBoss|bossSway|\bSWAY\b|bossLv|bossLeft|bossBodies/, ['boss-cube', 'boss-warden', 'boss-siege', 'boss-triad']],
  [/\bFINALE\b|finale|\bFIN\b/, ['core']],
  [/\bSIMS?\b|sim[A-Z]|[hH]olo|\bWARP\b|startSim|G\.sim/, ['sim']],
  [/\bEMP\b|emp[A-Z]|launchEmp/, ['emp']],
  [/\bORBS?\b|[oO]rb[A-Z]|launchOrb/, ['orb']],
  [/\bEAGLE_?\w*\b|\bEAG\b|[eE]agle|\bRAILS?\b|\bRAIL_RGB\b|\bRLC\b|\brail[A-Z]|[a-z]Rail\b|\bRELAY|\bRLY\b|[rR]elay|[sS]trat/, ['stratagem']],
  [/\bCLUSTER\b|\bCLUS\b|[cC]luster/, ['cluster']],
  [/\bTOOTS?\b|[tT]oot/, ['toot']],
  [/\bARC\b|updateArc|arcNearest/, ['arc']],
  [/\bBURST\b|burst(Go|Step)/, ['burst']],
  [/\bLANE\b|laneGo|\bWARPH\b|sideWarp|vertWarp|warpFx|\bTRAIL\b|trail(Add|Start)|flicked/, ['burst']],   // the two lanes, the warp, how a flick is read
  [/\bRELEASE\b|releaseSafe|diveToLane|\bHIVE\b/, ['released']],   // ships a boss lets loose (the Hive Core's wide missiles too)
  [/\bNOVA\b|\bnova\b|novaWipe|\bNV\b/, ['stress']],
  [/\bHARDS?\b|\bMODES\b|hardUnlock/, ['bench']],
  [/\bSCRAP_FADE\b|scrapFade/, ['waves']],
  [/\bET\b|\bSCRAP_FADE\b|scrapFade|\bBOSSES\b|const (CUBE|WARDEN|SIEGE|TRIAD|FINAL|CLUMP) /, ['console']],   // the bosses' written hits and scrap are checked there against these tables
  [/\bPROLOGUE\b|\bPRO\b|startPrologue|\bpro(Allowed|Play|Rewind|Draw|Step|Done)\b|meta\.prologue/, ['prologue']],   // no SECTIONS entry: no marker ends that section, so it holds nextWave, the booster choice and the shop too
  [/\bLATCH\b|[lL]atch/, ['latcher']],
  [/\bSTARS?\b|\bSTAR_|zstar[A-Z]|dbgStar|skyL|skyC|sunQ|ambL/, ['star', 'gfx']],   // the zone's sun and its light on the hulls
  [/\bSTARLETS?\b|\bstar(Wave|Begin|Phase|Seat|Orbit|Moth|Kindle|Stream|Wrap|Bank|Glow|Step|Draw|Sheet)\b|MOTHLIT|mothMat|dbgMothStage|SKY\.dim|\bCLUMPS?\b|\bLONERS\b|\bclump[A-Z]|FARMOTH|farMoths|\bguest(Kind|Begin|Step|sDue)\b/, ['mothstage', 'moth']],   // the moth swarm, and the star stage (a trial on the bench)
  [/\bMOTHS?\b|\bMOTH_|[mM]oth[A-Z]|\bmoth\b|\.mo\b|dbgMoth/, ['moth']],   // the moth itself
  [/\bCHASES?\b|chase[A-Z]|\bray[A-Z]|\bRAY\b|\bRAY_SIZE\b|canSting|sting[A-Z]|barbQuad|\bherd[A-Z]|\bglim[A-Z]|\bGLIM\b|FARHERD|RAYFALL|deepAt|setDeep|[cC]ruise|bodyD2|sweptD2|bodyHitsShip|\breinforce\b|\bET\b|\bry[A-Z]|\bRY[A-Z]+\b/, ['chase']],
  [/\bHITSND\b|hitVoice/, ['bench']],
  [/\bATTACK\b|attackKind|[wW]edge|[pP]incer|freeMites/, ['attack']],
  [/\bESCORT\b|sendEscort|launchFromFormation|\bUNLOCK\b|\bSWARM\b|queueFlight|reinforce|\bELITE\b|eliteShare|QUIET|quietWave|\bSHUTTLE\b|shuttleAfter|buildWave|\bENTER\b|formationFire|\bET\b|slotType/, ['waves']],
  [/\bCLOUD\b|[cC]loud|confuse|updateRam|afflicted|\bDART\b/, ['clouds']],
  [/looseFlight|\.loose\b/, ['released']],
  [/\bSENTRY\b|\bsats\b|updateSats|PLATFORM_PAID|\bLASER\b|updateLaser|\bDRONES?\b|[dD]rone|\bSEEKER\b|podOut/, ['sentry']],
  [/\bMINE[DS]?\b|\bMINE_|\bmine[A-Z]|[a-z]Mines?\b|\bPOD_|\bfields\b|\bHOUNDS?\b|\bHD\b|[hH]ound|\btongues\b|\.sear|preyOk|bodyGap/, ['ordnance']],
  [/\bFITTED\b|\bordK\b|\bblastK\b|\bfireK\b|seekerBlast/, ['ordnance']],
  [/\bBLAST\b|\bSPLIT\b|HULL_UPGRADES|\bUP\b|applyUpgrade|recalc|rollCards|UPAGAIN|drawDraft/, ['stress']],
  [/\bSHOP\b|UNLOCK_ORDER|START_MODS|openStation|\bshop\b/, ['boss-triad']],
  [/\bGFX\b|gfxWatch|MIX_SHADER|glowMat|glowing|bloom|\bdraw\(\)/, ['gfx']],
  [/\bDBG\b|drawDebug|openDebug|\bFT\b|frame(Note|Reset|Text)|dbgFrames|G\.test|testMods|\bZONES?\b|zone[A-Z]|G\.zone|meta\.zone/, ['bench']],
  [/\bINTRO|intro[A-Z]|meta\.seen\b/, ['intro']],
  [/\bBUILD\b|\bVER\b|newRun|latestBuild|newerBuild|askRefresh|refreshTo|scrNew|buildtag/, ['version']],
  [/boostSays|modSays|\bfigs\(|\bs: ['`[]|const (UP|SHOP) = /, ['says']],   // the short words of a booster or a module, and the figures in them
  [/meta\.stats|STAT_KEYS|freshStats|addStats|bayStats|G\.run\.(kills|kinds|shots|hits|got)/, ['stats']],
  [/\bBAYS?\b|[bB]ay[A-Z]|bayLayout|\.bay|#bay|\bPWA\b|pwa/, ['bay']],
  [/\bCODEX\b|\bCXP?\b|cx[A-Z]|openConsole|drawConsole|scrConsole|btnConsole|seenUp/, ['console']],
  [/\bUPX\b|upx[A-Z]|UPSHOT|data-upx/, ['gfx', 'small', 'console']],
  [/\bPADS?\b|pad[A-Z]|padfocus|\.padonly|[gG]amepad/, ['pad']],
  [/\bRUM\b|[rR]umble|vibrate/, ['rumble']],
  [/fieldRect|\bFIELD\b|maskT|maskB|unitsPerPx|visH|camBase|--fw|--fh|--ftop|--colw/, ['field']],
  [/safe-|--safe|safeTop|safeBottom|\?safe|innerHeight|--hudtop|winh/, ['safe', 'safe2']],
  [/dockbar|\.more\b|moreHint|fitScreens/, ['small']],
  [/\bTURN\b|turnHold|\bresized\b|#turn\b|\bturn[A-Z]|\bLIE\b|sideways\(/, ['turn']],   // the cover over a phone on its side
];
// The groups that draw with the effects' shaders: the looks of the boosters' clouds, blasts, bolts and drones, and the
// screens' bottom bars (small), which the fast tier has anyway.
const FX_GROUPS = ['gfx', 'clouds', 'toot', 'emp', 'arc', 'orb', 'cluster', 'stratagem', 'sentry', 'small'];
// Whole sections that bring in groups whatever the line says. The stage's own sub-sections are named too: a line belongs
// to the nearest marker above it.
const SECTIONS = {
  'turned on its side': ['turn'],
  'the effects\' shaders: what they share': FX_GROUPS, 'the effects\' batch': ['gfx'], 'the sky': ['gfx'], 'post-processing': ['gfx'],
  'three.js stage': ['gfx'], drawing: ['gfx'], 'docking bay': ['bay'], 'version check': ['version'], zones: ['bench'],
  'the Console': ['console'], 'enemy introductions': ['intro'], 'test bench': ['bench'], controller: ['pad', 'rumble'],
  'play full screen': ['bay'], save: ['stats', 'console'], cutscenes: ['sim'], input: ['burst', 'field'], UI: ['small'],
};
// Code every group runs through. A change here brings in a broader set, and the summary says that --all is the safe choice.
const SHARED = /^(frame|updateGame|updateEnemies|damageEnemy|killEnemy|sweepDead|show|save|load|resize|syncScene|launchDive|updateDive|shot|onHit)$/;
const BROAD = ['waves', 'stress', 'boss-cube'];
// Other files.
const FILES = { 'tools/fakepad.js': ['pad', 'rumble'], 'vendor/three.min.js': ['gfx', 'boss-cube'], 'tools/smoke-plan.js': [] };

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// The commit to compare with: the point where this branch left origin/main (so a branch's commits and anything not yet
// committed count), or `ref` when given.
function baseOf(ref) {
  if (ref) return ref;
  for (const up of ['origin/main', 'main']) { try { return git('merge-base', 'HEAD', up).trim(); } catch (e) { /* try the next */ } }
  return 'HEAD';
}

// The changed line numbers (in the working copy) and the changed text (added and removed lines) of a file, from git diff -U0.
function hunks(base, file) {
  let out = ''; try { out = git('diff', '-U0', base, '--', file); } catch (e) { return null; }
  const lines = [], text = [];
  let cur = 1, start = 1;
  for (const l of out.split('\n')) {
    const m = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (m) { start = cur = +m[1]; const n = m[2] === undefined ? 1 : +m[2]; if (n === 0) lines.push(start); for (let i = 0; i < n; i++) lines.push(start + i); continue; }
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (/^[+-]const BUILD = '/.test(l)) { if (l[0] === '+') { lines.splice(lines.indexOf(cur), 1); cur++; } continue; }   // the build stamp changes with every change
    if (l[0] === '+') text.push({ at: cur++, s: l.slice(1) }); else if (l[0] === '-') text.push({ at: start, s: l.slice(1) });
  }
  return { lines, text };
}

// What a change can reach: { base, groups, why (group -> reasons), shared (names of shared code touched), files }.
function changedGroups(ref, groupStarts) {
  const base = baseOf(ref), groups = new Set(), why = new Map(), shared = new Set(); let unmatched = [];
  const add = (gs, reason) => { for (const g of gs) { groups.add(g); if (!why.has(g)) why.set(g, new Set()); why.get(g).add(reason); } };
  let files = [];
  try { files = git('diff', '--name-only', base).split('\n').filter(Boolean); } catch (e) { /* no git: nothing changed */ }
  try { files = files.concat(git('ls-files', '--others', '--exclude-standard').split('\n').filter(f => f && /^(index\.html|tools\/)/.test(f))); } catch (e) { /* ignore */ }

  if (files.includes('index.html')) {
    const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').split('\n'), h = hunks(base, 'index.html');
    const styleAt = src.findIndex(l => l.includes('<style>')), styleEnd = src.findIndex(l => l.includes('</style>'));
    const scriptAt = src.reduce((at, l, i) => i > styleEnd && /^<script>/.test(l) ? i : at, -1);   // the last one: the game's own (the small ones before it count as the page)
    const where = n => {   // the section and the top-level name (function, table) that line n (1-based) sits in
      let section = null, name = null;
      for (let i = Math.min(n, src.length) - 1; i >= 0; i--) {
        const l = src[i];
        if (!name) { const m = l.match(/^(?:async\s+)?function\s+(\w+)|^(?:const|let|var)\s+(\w+)/); if (m) name = m[1] || m[2]; }
        const s = l.match(/^\/\/ -{4,} (.+?) -{4,}/); if (s) { section = s[1]; break; }
      }
      return { section, name };
    };
    const before = groups.size, quiet = new Set();
    for (const n of h.lines) {
      const i = n - 1, bit = i > styleAt && i < styleEnd ? 'style' : (scriptAt >= 0 && i > scriptAt ? 'script' : 'page');
      if (bit !== 'script') { add(['small'], bit === 'style' ? 'the styles' : 'the page\'s HTML'); }
      const w = bit === 'script' ? where(n) : { section: null, name: null };
      if (w.section && SECTIONS[w.section]) add(SECTIONS[w.section], 'section ' + w.section);
      if (w.name && SHARED.test(w.name)) shared.add(w.name);
      let hit = false;
      if (w.section && SECTIONS[w.section]) hit = true;
      if (w.name) for (const [re, gs] of RULES) if (re.test(w.name)) { add(gs, 'in ' + w.name); hit = true; }
      for (const t of h.text) if (t.at === n) for (const [re] of RULES) if (re.test(t.s)) hit = true;
      if (!hit && bit === 'script' && !(w.name && SHARED.test(w.name))) quiet.add((w.name || 'line ' + n) + (w.section ? ' (' + w.section + ')' : ''));
    }
    unmatched = [...quiet];
    if (unmatched.length) add(BROAD, 'no rule for ' + unmatched.slice(0, 3).join(', '));
    for (const t of h.text) for (const [re, gs] of RULES) { const m = t.s.match(re); if (m) add(gs, 'mentions ' + m[0]); }
  }
  if (files.includes('tools/smoke.js') && groupStarts) {   // a group whose checks changed runs
    const h = hunks(base, 'tools/smoke.js');
    for (const n of (h ? h.lines : [])) { let g = null; for (const [name, at] of groupStarts) if (at <= n) g = name; if (g) add([g], 'its checks changed'); }   // a null entry ends the groups
  }
  for (const f of files) if (FILES[f]) add(FILES[f], f);
  if (shared.size) add(BROAD, 'shared code: ' + [...shared].join(', '));
  return { base, groups, why, shared: [...shared], unmatched, files };
}

module.exports = { QUICK, RULES, SECTIONS, BROAD, changedGroups };
