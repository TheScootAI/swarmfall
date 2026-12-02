// Builds what is published as claude.ai artifacts and prints, for each, the Artifact publish call to make.
//   node tools/publish.js <dir> [game] [staging] [upgrades] [enemies]     (no names: game only)
// game      the live game artifact (tools/artifact.js), with vendor/three.min.js and audio/*.mp3 beside it
// staging   the same, titled "Swarmfall Staging", for a trial on a branch (never the live game artifact)
// upgrades  runs tools/upgrade-guide.js and copies artifacts/upgrade-guide/index.html
// enemies   copies artifacts/enemy-guide/ (index.html and img/)
// <dir> must be under the working directory or Claude's scratchpad, since publishing reads only from there.
// Nothing is published by this script: it prints the calls (file_path, root, files, url) so they can be made as they are.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const URL = {
  game: 'https://claude.ai/artifact/WHbiJLyLcGYMiu2Bddz8s4',
  staging: 'https://claude.ai/artifact/BwZkY8Trx8TtgSZc2LDNt8',
  upgrades: 'https://claude.ai/artifact/EALugShxKLeMhoE6pxT3TC',
  enemies: 'https://claude.ai/artifact/18YkQbSpHhSxGimJ2GmKNq',
};
const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/publish.js <dir> [game] [staging] [upgrades] [enemies]'); process.exit(1); }
const want = process.argv.slice(3).length ? process.argv.slice(3) : ['game'];
const bad = want.filter(w => !URL[w]); if (bad.length) { console.error('unknown: ' + bad.join(', ') + ' (game, staging, upgrades, enemies)'); process.exit(1); }
const abs = path.resolve(dir), calls = [];
const node = (...a) => execFileSync(process.execPath, a, { cwd: ROOT, encoding: 'utf8' }).trim();
const copyDir = (from, to) => { fs.mkdirSync(to, { recursive: true }); for (const f of fs.readdirSync(from)) { const s = path.join(from, f), d = path.join(to, f); if (fs.statSync(s).isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d); } };

for (const w of want) {
  if (w === 'game' || w === 'staging') {
    const root = path.join(abs, w), page = path.join(root, w === 'game' ? 'swarmfall.html' : 'index.html');
    fs.rmSync(root, { recursive: true, force: true });
    console.log(node(path.join(__dirname, 'artifact.js'), page, ...(w === 'staging' ? ['Swarmfall Staging'] : [])));
    const files = { 'vendor/three.min.js': 'vendor/three.min.js' };   // sources relative to root
    for (const f of fs.readdirSync(path.join(root, 'audio'))) files['audio/' + f] = 'audio/' + f;
    calls.push({ what: w, url: URL[w], file_path: page, root, files });
  } else if (w === 'upgrades') {
    console.log(node(path.join(__dirname, 'upgrade-guide.js')));
    const root = path.join(abs, 'upgrade-guide'); fs.rmSync(root, { recursive: true, force: true }); copyDir(path.join(ROOT, 'artifacts', 'upgrade-guide'), root);
    calls.push({ what: w, url: URL[w], file_path: path.join(root, 'index.html') });
  } else if (w === 'enemies') {
    const root = path.join(abs, 'enemy-guide'); fs.rmSync(root, { recursive: true, force: true }); copyDir(path.join(ROOT, 'artifacts', 'enemy-guide'), root);
    const files = {}; for (const f of fs.readdirSync(path.join(root, 'img'))) files['img/' + f] = 'img/' + f;
    calls.push({ what: w, url: URL[w], file_path: path.join(root, 'index.html'), root, files });
  }
}
console.log('\nPublish each with the Artifact tool (url, file_path, and root and files where given):');
for (const c of calls) console.log(JSON.stringify(c, null, 1));
