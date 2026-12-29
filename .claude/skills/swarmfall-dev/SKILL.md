---
name: swarmfall-dev
description: How to make, test and ship a change to Swarmfall (the three.js swarm shooter in this repo). Use for any change to index.html, enemy timings or tuning, the enemy guide artifact, or when the owner leaves comments on either artifact.
---

# Making a change to Swarmfall

Read `CLAUDE.md` first. It has the code map, the owner's standing preferences and the conventions. This skill is the workflow. The history behind each preference (the owner's words, what was tried, where the numbers came from) is in `docs/design-log.md`; `CLAUDE.md` names the entry to read for each rule.

## 1. Set up (once per session)

```
cd tools && npm install
```

This installs three.js and esbuild, which are only needed to rebuild `vendor/three.min.js`. The game and the tests load that bundled file, so nothing comes from a CDN. Playwright and Chromium are already on the machine.

For a branch, `tools/setup-worktree.sh <dir> <branch>` makes the worktree and links `tools/node_modules` from the main checkout (the link is ignored; never commit it).

## 2. Find the right place to change

- **When an enemy first appears:** edit the `UNLOCK` table only. `buildWave()` and the formation-fire code read it, and the smoke test checks the game follows it. Wave 7, 13, 19 and so on are boss waves with no regular enemies. If the owner asks for one of those, put the wave after it in `UNLOCK` (the smoke test checks the first wave each enemy is actually seen), and tell them why.
- **How many enemies a wave holds:** `SWARM` (formation size, and the reinforcement flights that follow it). `queueFlight()` builds every flight, the first included.
- **Enemy stats** (health, speed, scrap chance): `ET`. Behaviour is in `updateDive()`, `updateLancer()`, `updateBoss()` and `launchDive()`.
- **Bosses:** `BOSSES` sets their order, `ET` their health, `CUBE`, `WARDEN`, `SIEGE`, `TRIAD` and `FINAL` the numbers of the five after the Hive Core. `CLAUDE.md` lists the rules a boss must follow and everything a new one needs.
- **Boosters** (in-run picks): `UP`, plus `recalc()` for how they change stats. Any one-off effect at the moment of picking goes in `applyUpgrade()`.
- **Station modules:** `SHOP` and `recalc()`. `UNLOCK_ORDER` sets which module each boss earns, and `START_MODS` sets what a new save starts with. Nothing is bought while docked (`MIDRUN_SHOP` is false); with it true, a module bought there applies at once in the `#shop` click handler.
- **Cutscene timing:** `CUTS`. Choreography is in `updateCut()`. A boss's death scene (slow motion and follow-up blasts; no camera move, at the owner's request) is `FINALE` and the `finale…` functions.
- **Anything drawn** (models, materials, glow, lights, backdrop, effects): use the `swarmfall-graphics` skill, and read the Graphics section of `CLAUDE.md` first. `node tools/look.js <out>` takes the pictures. A three.js name missing from the bundle goes in `tools/three-entry.js`, then `node tools/build-three.js`.
- **Sounds:** the `SFX` table. Keep them short and quiet, and call them through `limited()` if they can fire many times a second.
- **New enemy type:** it needs an entry in each of these, or it will throw every frame:
  - `ET`
  - its model: a kit in `FOE` (its moving parts in the kit's `parts`)
  - its motion: a branch in the per-frame chain in `updateEnemies()` (the final `else` there is the Hive Core), the same in `cxPose()` (its picture in the Console), and in `bayStep()` if it moves by a function of its own (it flies past the title)
  - its words in `CODEX`, the Console's entry
  - a probability in `queueFlight()` (or a place in `slotType()`) and an entry in `UNLOCK`
  - its introduction: two lines in `INTRO_TEXT` and its name in `INTRO_NAME`
  - a card in the enemy guide, and a portrait added to `tools/portraits.js`

## 3. Follow the conventions

These are in `CLAUDE.md`. The ones that bite most often:

- Removing things mid-frame. Flag `dead` and let `sweepDead()` remove them; never splice a live array.
- Allocating inside per-frame code.
- Colour: all enemy fire is `ENEMY_RED`, and nothing good may be red.
- Glow: only things meant to glow go on the `GLOW` layer, and big bright shapes never do.

## 4. Test

Light by default. The owner: "we are not distributing this so we can take some risks. I can tell you when I want a full regression test." Never run the full regression unless they ask.

```
cd tools
node smoke.js --changed                 # the usual run: quick tier + the groups your diff can reach (~2 min)
node smoke.js                           # quick tier only: core, small, arc, burst, latcher (~100 s)
node smoke.js --only cube,boss-cube     # while iterating on one thing
node smoke.js --only cube --slow        # its slow bot/fairness checks too, when that is what you changed
node smoke.js --all                     # every group, fast checks (~18 min): shared code the rules cannot judge, big merges
node smoke.js --full                    # the full regression: ONLY when the owner asks
node smoke.js --list                    # every group: tier, time, what it covers
node smoke.js --changed --plan          # only say which groups --changed would run
```

- **Stamp first:** `node tools/stamp.js` after your last edit to `index.html` and before the tests, since every run ends by checking the build stamp.
- Groups run 3 at a time, each in its own browser. Output is one line a group plus the failing checks; each group's full log (checks stamped with seconds) is in `tools/out/smoke/<group>.log`. A failed group is rerun alone once: FLAKY means it passed then (load), and the run still passes; mention it.
- `--changed` prints why it picked each group. If it says shared code or "no rule", it added a broad set; `--all` is the safe choice there, but use judgement and say what you ran.
- **Say in your report what ran**: the command and the summary's last lines (groups, flaky, slow checks skipped, not run).
- Every check must PASS. If you changed rendering, colours, HUD or any screen, also run `node shots.js <dir> "gfx=high"` and look at the pictures; the checks cannot see colour.
- Frame rate on a phone cannot be measured in the sandbox. Tell the owner when a change could cost speed.
- For a balance change, tell the owner it is untested by a person, and how to reach it on the test bench (five taps on the title: pick the wave and boosters, Launch test).
- For a behaviour the tests do not cover, add a check to the right group in `smoke.js` (or a new group: also `ABOUT`, `EST`, a rule in `tools/smoke-plan.js`). A check that plays a fight with a bot or sweeps many start places goes behind `slow('…')`. Use `window.__swarmfall` (see `CLAUDE.md`) to set up the situation. A group must stand alone: it starts from `open()` with a new save.
- `node --check tools/smoke.js` catches a broken test script before a run. To check that the game's script parses without a browser:

```
node -e "const s=require('fs').readFileSync('index.html','utf8');new Function(s.split('<script>\n').pop().split('</script>')[0]);console.log('parses')"
```

### How the tests run

`smoke.js` uses headless Chromium in a phone viewport (402 by 874, the iPhone 18 Pro the field is made for: `PHONE`) with software WebGL. Its checks are in named groups. Each group opens its own fresh browser with a new save, so any group runs alone and in any order.

**How the runner works.** Each group runs in a child process with its own browser (a new save), 3 at a time by default (`-j N`; the sandbox has 4 CPUs and each software-rendering browser keeps more than one busy, so 4 at once overloads it and slows every group), the longest first. A group gets a time limit of three times its usual length, at least 5 minutes (`EST` in `smoke.js`; `--timeout S`), and is killed past it. The terminal shows one line a group and only the failing checks; a group's whole output, each check stamped with the second it finished, is in `tools/out/smoke/<group>.log` (`-v` prints every check as it comes). **A group that fails is run once more on its own**; if it passes then, it is reported FLAKY (it failed beside others: load), and the run still passes; `--no-rerun` turns that off. The build stamp is checked once at the end of every run. `--serial` is the old way (one process, one group after another).

**Slow checks.** The checks that play a fight with a bot for a minute or more, or sweep a dodger over many starting places, run only with `--slow` (in the groups chosen) or `--full`; otherwise they print `SKIP` and the summary counts them. In a group they are wrapped in `slow('what it is')`. A new check that takes more than about 20 seconds of play and judges fairness or tuning rather than a rule goes behind `slow()` too.

**Behind `slow()`** (run by `--slow` and `--full` only; nothing was deleted): `warden`, the bot that plays the fight on swarms 19 and 55 with lancers left alone and kept out (about 11 minutes of the group's 13); `cube`, the dodger against single squares from 14 places, against both halves and against four quarters (45 s each); `siege`, the dodger out of the charge from five places, whole and badly hurt, and the whole fight against the dodger bot from five places; `triad`, the dodger against salvos and the whole fight; `sim`, the aiming bot on the other four stages and a whole stage played with the gun held (the paths' climb speed is still checked by number in the fast part). They judge fairness and tuning numbers that change with every tuning pass; the rules (what fires, what is let out, caps, timings) stay in the fast part. Where a skipped part used to leave the field clean for the next check, the fast part does that cleanup itself (the cube's halves and quarters).

**`--changed`** reads `git diff` of `index.html` and `tools/smoke.js` against the point where the branch left `origin/main` (so uncommitted work and the branch's commits both count; `--changed=REF` picks another base) and adds the groups that matter: by the tables and names on the changed lines (`CUBE` brings `cube` and `boss-cube`, `EMP` brings `emp`, `UNLOCK` brings `waves` and so on), by section (the Console, the docking bay, the controller…), the groups whose checks changed, and `small` for any change to the styles or the HTML. It prints why it chose each. Code every group runs through (`frame`, `updateEnemies`, `damageEnemy`, `killEnemy`, `show`, `save`…) and code no rule knows add a broad set (`waves`, `stress`, `boss-cube`), with a note that `--all` is the safe choice there. The rules are in `tools/smoke-plan.js`: when a new table or feature gets a group, add a rule.

**What some names on the debug handle are** (the full list is the `window.__swarmfall = {…}` line in `index.html`): `WARDENS` (counts of the Warden's beam pairs, lancers and packs), `TRIADS` (volleys, balls, salvos, balls per core), `FINALS` (the Queen's phases and when each began, breaks, hits taken while unhurt, spreads, wedges, beam pairs, lancers, packs, squares, charges, slams, splits), `spawnHolo` and `updateHolo` (a hologram flown by hand), `backdrop` (the nebula's sheet, which wears the grid in the simulation), `LATS` (the latcher blast's counts, and missiles popped at a swarm's end), `LK` (the killer-blow scene), `RUM` (what has rumbled), `askRefresh` (shows the version card by hand, as `shots.js version` does), `BAYS` (the docking bay's fliers, room, ring and outside), `bayFlight` (a flight by hand: `'pass'`, `'arc'` or `'group'`), `fieldRect()` (where the playfield is on screen in px, with `W`, `H`, whether the bars above and below are masked, `safeTop`, `safeBottom`), `PWA` (whether "Play full screen" is offered, and why).

## 5. Keep the docs in step

- `README.md` covers how a run works, the enemy list with arrival waves, and the tuning tables.
- `artifacts/upgrade-guide/index.html` lists every booster and station module. It is written by `node tools/upgrade-guide.js` from the game's tables; the sentence of numbers under each card is in `NOTES` in that script, so update the note when you change what an upgrade does. The script stops if a booster or module has no note.
- `artifacts/enemy-guide/index.html` covers the timeline stops, the wave strip, hit counts and the "What hurts you" list.
  - **Hit counts:** `ceil(hp / 10)` in normal mode (no growth with the wave); in hard mode `ceil(hp × enemyGrowth(wave, 1) / 10)`, that is `ceil(hp × (1 + 0.05 × (wave − 1)) × 1.3^floor(wave / 12) / 10)`, at the wave the enemy first appears.
  - **Triplet copies:** 0.45 × the parent's health.
  - **Elites:** 3 × the health of the enemy they are built on (violet ring, hive 2: 6 ×; magenta: 12 ×).
- If a model changed, run `node tools/portraits.js` to regenerate the pictures.
- **The record of the change** goes in `docs/design-log.md`: a new dated entry at the end, under a bold title, with the owner's words, what was built, what was checked, and what is your own choice and not yet judged. Change `CLAUDE.md` only when a current rule, the code map or a step changes (and keep it short: name the table, point to the log entry).

## 6. Ship

1. `tools/ship.sh "message" --push` stamps, tests, commits and pushes in one (publishing is the steps after): it stamps, runs `--changed` (`--tests quick|all|full|none` to change that), commits every tracked change (`git commit -a`; add new files first) and pushes only with `--push`. Put your session's attribution lines in the message. By hand: run `node tools/stamp.js` as the last edit before every commit that goes to `main` (and again after merging a branch into `main`; every smoke run fails if it was forgotten), commit with a message that says what changed for the player and why, push. That is the deploy to https://thescootai.github.io/swarmfall/. Then check that the Pages deployment for that commit succeeded.
2. `node tools/publish.js <scratchpad>/pub game` builds the game artifact and prints the publish call (url https://claude.ai/artifact/WHbiJLyLcGYMiu2Bddz8s4, `file_path`, `root`, `files` with `vendor/three.min.js` and every `audio/*.mp3`): make it as printed.
   - **A trial for the owner** goes on a branch and the staging artifact, never the live one: `node tools/publish.js <scratchpad>/pub staging`.
3. If a booster or module changed: add `upgrades` (it runs `tools/upgrade-guide.js`; commit the regenerated `artifacts/upgrade-guide/index.html`) and publish to https://claude.ai/artifact/EALugShxKLeMhoE6pxT3TC.
4. If the enemy guide changed: add `enemies` and publish to https://claude.ai/artifact/18YkQbSpHhSxGimJ2GmKNq with its `img/*.png` files. Publishing reads only from the working directory or the scratchpad.

## 7. Owner comments on an artifact

- Read the threads with the artifact tool that reads comments (load it with ToolSearch if it is not listed).
- A comment's `[location]` and `[on text]` lines tell you which card or wave marker it sits on. A comment on a wave marker ("Start at wave 8") applies to the enemies introduced at that stop, except any that have their own comment.
- Make the change in the game, then update the guide and republish both.
- Reply on each thread that was sent to Claude, saying what changed (and any interpretation you made), then resolve it.
- Threads not sent to Claude cannot be replied to. Tell the owner they are still open.
