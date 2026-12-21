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
- **Anything drawn** (materials, glow, lights, backdrop, effects): read the Graphics section of `CLAUDE.md` first. A three.js name missing from the bundle goes in `tools/three-entry.js`, then `node tools/build-three.js`.
- **Sounds:** the `SFX` table. Keep them short and quiet, and call them through `limited()` if they can fire many times a second.
- **New enemy type:** it needs an entry in each of these, or it will throw every frame:
  - `ET`
  - a model branch in `buildEnemy()`
  - a rotation branch in the per-frame chain in `updateEnemies()` (the final `else` there is the Hive Core)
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
node smoke.js --list                    # groups, tiers, times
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

1. `tools/ship.sh "message" --push` does steps 1 and 2 at once: stamps, runs `--changed` (`--tests quick|all|full|none` to change that), commits every tracked change (`git commit -a`; add new files first) and pushes only with `--push`. Put your session's attribution lines in the message. By hand: run `node tools/stamp.js` as the last edit before every commit that goes to `main` (and again after merging a branch into `main`; every smoke run fails if it was forgotten), commit with a message that says what changed for the player and why, push. That is the deploy to https://thescootai.github.io/swarmfall/. Then check that the Pages deployment for that commit succeeded.
2. `node tools/publish.js <scratchpad>/pub game` builds the game artifact and prints the publish call (url https://claude.ai/artifact/WHbiJLyLcGYMiu2Bddz8s4, `file_path`, `root`, `files` with `vendor/three.min.js` and every `audio/*.mp3`): make it as printed.
   - **A trial for the owner** goes on a branch and the staging artifact, never the live one: `node tools/publish.js <scratchpad>/pub staging`.
3. If a booster or module changed: add `upgrades` (it runs `tools/upgrade-guide.js`; commit the regenerated `artifacts/upgrade-guide/index.html`) and publish to https://claude.ai/artifact/EALugShxKLeMhoE6pxT3TC.
4. If the enemy guide changed: add `enemies` and publish to https://claude.ai/artifact/18YkQbSpHhSxGimJ2GmKNq with its `img/*.png` files. Publishing reads only from the working directory or the scratchpad.

## 7. Owner comments on an artifact

- Read the threads with `ArtifactComments` (`action: "read"`).
- A comment's `[location]` and `[on text]` lines tell you which card or wave marker it sits on. A comment on a wave marker ("Start at wave 8") applies to the enemies introduced at that stop, except any that have their own comment.
- Make the change in the game, then update the guide and republish both.
- Reply on each thread that was sent to Claude, saying what changed (and any interpretation you made), then resolve it.
- Threads not sent to Claude cannot be replied to. Tell the owner they are still open.
