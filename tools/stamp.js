// The build stamp: the one line `const BUILD = '…';` near the top of index.html's script.
//   node tools/stamp.js           rewrites it to <today, UTC>.<4 hex of a hash of the page>; with no other change it does nothing
//   node tools/stamp.js --check   exits 1 if the stamp's hash does not match the page (someone forgot to stamp)
// The hash is taken over the whole page with the stamp's value blanked, so it changes with every change to the page
// and never with the stamp itself. The game compares its own BUILD with the one in a freshly fetched copy of the
// page to tell a player on an old, cached build to refresh (checkBuild in index.html). Run it before every commit
// that goes to main, and again after a merge into main.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FILE = path.join(__dirname, '..', 'index.html');
const LINE = /^const BUILD = '([^']*)';/m;   // the game and the tests use this same pattern

const page = fs.readFileSync(FILE, 'utf8'), m = page.match(LINE);
if (!m) { console.error('stamp: no `const BUILD = \'...\';` line at the start of a line in index.html'); process.exit(1); }
const hash = crypto.createHash('sha256').update(page.replace(LINE, "const BUILD = '';")).digest('hex').slice(0, 4);
const now = m[1], nowHash = now.split('.').pop();

if (process.argv.includes('--check')) {
  if (nowHash === hash) { console.log('stamp: ' + now + ' matches the page'); process.exit(0); }
  console.error('stamp: BUILD is ' + (now || '(empty)') + ' but the page hashes to ' + hash + ': run node tools/stamp.js'); process.exit(1);
}
if (nowHash === hash) { console.log('stamp: ' + now + ' (unchanged)'); process.exit(0); }
const next = new Date().toISOString().slice(0, 10) + '.' + hash;
fs.writeFileSync(FILE, page.replace(LINE, "const BUILD = '" + next + "';"));
console.log('stamp: ' + (now || '(empty)') + ' -> ' + next);
