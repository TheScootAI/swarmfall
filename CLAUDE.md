# Swarmfall

A roguelite swarm shooter played mostly on phones. The whole game is `index.html`: HTML, CSS and one inline script using three.js r188. three.js and its post-processing add-ons are bundled into `vendor/three.min.js` (a classic script that defines the global `THREE`), so nothing loads from a CDN. The game itself has no build step; only that bundle is built, and only when three.js or the list of names taken from it changes.

- **Live:** https://thescootai.github.io/swarmfall/ (GitHub Pages serves `main` as is; a push is a deploy).
- **Game artifact:** https://claude.ai/artifact/WHbiJLyLcGYMiu2Bddz8s4 (the same game, built with `node tools/artifact.js`).
- **Enemy guide artifact:** https://claude.ai/artifact/18YkQbSpHhSxGimJ2GmKNq (source in `artifacts/enemy-guide/`).
- **Upgrade guide artifact:** https://claude.ai/artifact/EALugShxKLeMhoE6pxT3TC (every booster and ship module; written by `node tools/upgrade-guide.js` into `artifacts/upgrade-guide/`).
- **Repo:** `TheScootAI/swarmfall`. `main` is the live game, and ordinary changes go straight onto it.
- **Staging artifact:** https://claude.ai/artifact/BwZkY8Trx8TtgSZc2LDNt8. For a big change the owner should try before it goes live (the graphics upgrade was one), work on a branch, build with `node tools/artifact.js <out.html> "Swarmfall Staging"` and publish there. Merge into `main` only when the owner says so.

Before any work on this game, even one line or a quick question, open the `great-game-v2` skill (the owner's own rules for making games) and follow it. If it isn't available, say so before you start.

The `swarmfall-dev` skill (`.claude/skills/swarmfall-dev/`) has the step-by-step workflow for a change. Use it. For anything about the look (models, materials, light, effects, sky, docking bay) also use `swarmfall-graphics` (`.claude/skills/swarmfall-graphics/`). For a promo or trailer video, use the `swarmfall-promo` skill (`.claude/skills/swarmfall-promo/`).

## Working with subagents

The owner's rule for every session and every repo: use subagents as much as possible. Act as the orchestrator. Split the work into jobs, give each to a subagent, run independent jobs in parallel, and choose each subagent's model by the job (the Agent tool's `model` option):

- `fable`: architecture, design, creative work, hard debugging, review that needs judgment.
- `opus`: substantial implementation of an agreed design, multi-file refactors, careful code review.
- `sonnet`: simple adjustments to existing logic, tuning numbers in tables, small fixes, tests, docs, routine publishing.
- `haiku`: purely mechanical lookups (grep, listing files, formatting).

Brief each subagent fully, because it knows nothing else. Keep the conversation, the decisions and the final report in the orchestrating session, and say in the report which jobs went to which model. Do not use fable for everything: the owner wants cheaper models for simple work.

## What the owner wants from the game

These are the rules the owner holds now, in short. The full record is `docs/design-log.md`: the owner's words, what was tried and turned down, where every number came from, what was measured and what the owner has not yet judged. Each line below names its entry there by bold title: after "Log:", or, where a line has none and is about one feature, its own bold lead (`grep -n -F '**The latcher.**' docs/design-log.md`). Read the entry before changing the thing it is about.

- **Where history goes.** A new entry (what the owner asked, in their words; what was built; what was checked; what is your own choice and not yet judged) is added at the end of `docs/design-log.md`, dated, under a bold title. Change this file only when a current rule, the code map or a step changes. A rule belongs here only if the owner said it: your own choices and numbers stay in the log, marked as yours.
- **Numbers live in the tables.** Where the log and `index.html` disagree, the code is the truth (the log is not in date order, and later asks overrode earlier ones). The lines below name the table instead of repeating its numbers.
- **How the owner tunes the game.** They leave comments on the guide artifacts ("start at wave 15"). When an enemy's, boss's or upgrade's numbers or behaviour change, update together: the tables, both guides (`NOTES` in `tools/upgrade-guide.js`, the enemy guide), the README, and the Console's words (`CODEX`; the `console` group fails if an entry is missing).

### The phone, the page and its screens

- **Phone first.** Drag anywhere to steer; the ship fires on its own. Every screen must work at about 390px wide.
- **One fixed playfield** (`W`, `H`: the owner's iPhone 18 Pro below its status bar), so difficulty is the same everywhere. Every window shows the whole field, as large as fits, centred; `resize()` never sets `H`; the screens stay window-sized. Side lines only on wide bars (`FIELD.lineMin`): the owner's phone has none. The window's height is always `innerHeight` (`winSize()`). **Do not put back** `apple-mobile-web-app-status-bar-style` `black-translucent` or `apple-mobile-web-app-capable`: tried, it left a black band at the bottom of the owner's phone, and was reverted. In a browser tab the background is drawn on under the browser's bar (`BGH`) and the root and `theme-color` follow the canvas's edges (`EDGE`). Log: **A fixed playfield.**
- **Main buttons never scroll away, and a screen says when it has more.** Every screen ends in a `.dockbar` holding its main buttons, with a `.more` button ("More below"); a new screen also needs its id in `screens`.
- **A phone on its side is told to turn upright.** The owner: "If the phone goes to landscape just pause and tell the user to rotate to portrait". A cover with no button (`#turn`, `TURN`, `turnHold`), touch phones only; play goes to the pause screen, and anything that cannot be paused stands still and carries on, so it is never a way to pause or skip a scene. Log: **Turned on its side: the game waits, and asks for the phone upright.**
- **The phone's own gestures stay out of the game.** Only the second tap of a double tap on the playfield refuses its default; never every touch (a phone starts sound only from an ordinary tap).
- **Visit counter.** GoatCounter loads only when `location.hostname === 'thescootai.github.io'` (the head's inline script). Never a plain `<script data-goatcounter>` tag: it would count artifact plays and fail the tests. It is the one third-party script besides the Google Fonts stylesheet.
- **A stale page asks to be refreshed.** `BUILD` is the only version; every new run goes through `newRun()`, and a newer build shows a card whose only button is "Refresh now" (the owner: "Do not allow a Play Anyway"). Nothing can dismiss it; anything unsure (no connection, a file, an embedded copy) launches at once; no polling. The build label is on the pause screen (centred, last line) and the bench, **not on the title**.
- **Play full screen.** The title's small link and its card, shown only where it helps (`PWA.offer`).
- **A game controller is an addition.** With none, or one not touched, nothing changes, and a touch puts everything back. No rumble for firing. A touch phone with no controller buzzes exactly as before and for nothing new. The Rumble switch silences both. Log: **A game controller works from the start screen to the end of a run, with rumble.**
- **The title is the docking bay.** Three stations (Console, Launch, Upgrade bay) under a low band of small windows, the stats panel below them, Start over at the bottom. Not on the title: a tag line, steering help, a sound switch, the build label. Every ordinary enemy kind flies past the windows on any save, never a boss. On a wide window the room keeps to the page's column.
- **Lifetime stats.** They survive Start over; no time played; a test run and the simulation add nothing.
- **The Console.** It shows only what this save has seen; the rest are "?" and "???" with no name, colour or key anywhere in the page. A test run logs nothing.

### Colour and words

- **The sun** (`STAR`): never on screen, only its light and a slight glow on the edge it is behind. It goes round the sky from low on the left or right, up or down, by a way and at a pace drawn afresh for each run and never like the run before (`STAR.path`; the owner: "I don't want the angle to be a set thing for each swarm"), so a boss is not lit from the same side every time, and never starts over within a run (the owner: "I don't think the "sun" should reset after a boss"); backlit planets drift down on the side away from it. A zone starts sunny, both sides of every hull lit, and fades toward its boss. Log: **The sun is never on screen**, **The day starts sunny and fades.**, **The sun crosses the sky, another way each run.**
- **Colours carry meaning.** All enemy fire is the same red (`ENEMY_RED`); nothing good is red; your own beams and shots are never red (the Laser Drone's beam is thin and yellow). Anything good to grab sits in a pulsing halo: gold amber in a blue one, green repair crosses in a green one. So no new part is enemy red, and nothing else is gold, green or ringed in blue.
- **Toughness is shown, not hidden.** Elites wear a ring (red, then violet, then magenta: `ELITE`, `eliteTier`); the owner: "I don't like making enemies tougher as they go. I would rather introduce ones with a different ring". Ordinary enemies grow with the swarm only in hard mode. Log: **Elite tiers: a new ring instead of health that grows.**, **Hard mode.**
- **The money is amber** to the player, shown as a lump of amber with a bug in it (`gem()`, `amberMat`); the code, tables and save still say scrap. Log: **Amber, not scrap.**
- **Words the player sees.** "Swarm", never "wave" (the code, tables and tests say wave). A swarm that cannot fire is a "weapons malfunction", not a "quiet swarm". Swarm 1 is "First Contact". Modules are "ship modules", never "station modules" (the owner; they are only bought at the station). Log: **Waves are called swarms, to the player.**, **Quiet waves (shown to the player as a weapons malfunction).**, **Swarm 1 is named First Contact.**

### The run

- **One hit ends a new ship's run.** Hull, shields and the rest are bought with scrap or picked as boosters. At most two hull upgrades (`HULL_UPGRADES`), module and boosters together; the station sells only one. Log: **Two hull upgrades at the most**
- **Pacing is in the tables**: the shuttle (`SHUTTLE`), a boss every `BOSS_EVERY` swarms, the wait after a swarm and a boss (`CLEAR`), the hold before a new swarm flies in (`SWARM_HOLD`), how fast swarms gather (`ENTER`). When a swarm is cleared, missiles still in flight go off (the ship holds its fire then). Log: **Pacing.**, **Three seconds between waves.**, **"Swarm cleared" another second longer, and a second more between swarms.**, **The swarm's message holds the swarm back.**, **Missiles go off when a swarm is cleared.**
- **Boosters you have come back.** One card of a shuttle's or a boss's offer is likely to upgrade a booster already picked this run, whatever its rarity, and likelier after each reroll of that offer (`UPAGAIN`, `G.rolls`, `rollCards`). Log: **Boosters you have come back.**
- **Six bosses take turns** (`BOSSES`): Hive Core, Cubecoon, Beam Warden, Siege Beetle, Triad, Swarm Queen, then round again, tougher. Each is built on an enemy the player has already met.
- **Ship modules.** `START_MODS` are in the shop from a new save; after that, bosses fit `UNLOCK_ORDER` by how many are owned (boss n fits up to n × `BOSS_MODS`), Booster Amp last and costly. Nothing is bought while docked (`MIDRUN_SHOP`). The sentry satellite is a booster only: no module. Log: **Six modules from the start, a Training Rig, then one per boss.**, **Pacing.**, **Booster Amp.**, **The sentry satellite is a booster only.**
- **Zones and hives** (`ZONES`): destroying bosses in a real run unlocks later zones to start from; a zone start opens on starting picks at the zone's level and pays more scrap (`ZONES.scrapOf`); hives carry the zones on after the Queen. **Hard mode** (`MODES`, `HARD`) unlocks with the Triad. Log: **Zones.**, **Hives: the zones keep going after the Queen.**, **Hard mode.**
- **Later swarms get tougher, not fuller.** The owner: "Things get too crazy on screen and you just stare at the bottom." More enemies come as reinforcement flights, not a bigger formation (`SWARM`); from hive 2 every enemy is an elite and formations thin (`ELITE.t2`, `t3`). Log: **More enemies in a wave, as reinforcements.**, **Hive 2: every enemy is an elite, in a violet ring with twice the health, and fewer of them.**
- **Amber is kept scarce.** Enemies' drops are halved (`SCRAP_RATE`; never a boss's shower) and taper deep in a run (`SCRAP_FADE`). Mid-swarm an enemy that pays more drops one richer piece, not several; a boss's shower is single pieces that arrive in a line. Repair crosses are rare (`ELITE.plain`, `ELITE.repair`: the owner's own 1% and 2%). Log: **Half the scrap from enemies.**, **Scrap tapers deep in a run.**, **One richer ring, not several, mid-wave.**, **A boss's scrap arrives in a line.**
- **The opening tease** (`PROLOGUE`): the first Launch of a save plays it once; it is marked seen as it starts; only Start over replays it. The ship must be lost quickly, by the Queen's own attacks sped up, never by random bullets. No ship may get past her first real volley (`finalWall`). Log: **The prologue: a tease on the very first launch.**, **The opening fight cannot be won**
- **Two lanes** (`LANE`, `laneGo`) are a ship module, Lane Jets, in the shop from a new save for 300 (the owner): with it, a flick up flies the ship higher, out from under the thumb, a flick down brings it back; Burst Thrusters still works from either. Log: the entry starting **Two lanes for the ship**, and **A card teaches the two lanes.**
- **The save's load must not read a table defined later in the script** (it throws, the load's try/catch swallows it, and every field after it silently keeps its default). Log: **The save's load stopped halfway (fixed 7 Dec 2026).**
- **Cutscenes always play out.** No touch or key skips or pauses the launch, the shuttle, docking or the simulation's wavy scenes. The shuttle docks with the ship in the middle. Log: also **The shuttle docks in the middle.**

### Enemies

- **New enemies are introduced.** So is everything else new (`INTRO_TEXT`): the game slows to a stop, a white spotlight ring, a card that stays until a fresh touch. No "Got it" button and no timed card: both were turned down. The first amber, repair cross, missile, magenta elite and the two lanes get the same card. Once per save.
- **Swarm 9 is the migration** (`CHASE`): no formation. Void Rays come from behind and the lower sides and swim on with their herd; they never leave it or turn to attack. Their mites do the diving (4 to 5 with a great ray, 3 to 4 with a smaller one), great rays also throw missiles, glimmers are harmless, and every ray drops amber, the biggest the good amber. Log: **Swarm 9: the great migration.**, **The migration: stingers, escorts, amber, and no turning on you.**, **The migration pays less.**
- **Missiles must stay easy to tell from darts.** Log: **Missiles told from darts.**
- **Swarm 16 is the moth swarm** (`CLUMP`; the owner: "Lets try it on 16 for now"): no formation. Clumps of moths fly by, in at the top and out at the bottom, and what gets past is gone; now and then one spreads its wings and fires a fan of three. Three sizes (`CLUMP.sizes`: bigger, more health and likelier amber), with two or three big, tough ones at the front of every clump (the owner; `CLUMP.mix`), and a few fly by on their own (`CLUMP.alone`). They squeak to each other, and the owner is happy with the sound: leave `CLUMP.talk` and `SFX.squeak` alone. Amber is capped for the whole swarm. A few single moths come two swarms before and after it, and one clump on the swarm before and after, beside the usual formation (`CLUMP.guests`; the owner). Fire hurts moths more than others (`ET.moth.tinder`; the owner: "Moths should take more damage from flames") and electricity a quarter less (`volt`; the owner). The star stage (`STARLET`) is a trial, on the bench only. Log: **The moth swarm is swarm 16.**, **Moths of three sizes, and some on their own.**, **The moth swarm: clumps that fly by, a second try at the moth stage, on the bench only.**, **The moths squeak to each other.**, **Moths burn.**, **Moths come and go by degrees.**, **Electricity does moths a quarter less.**
- **Mites are the pawns**: the largest group of every swarm, in the front two rows; they escort the stronger enemies when those leave (`ESCORT`) and are the pawns of the wedge and the pincer (`ATTACK`). In flight a mite fires only when it dives alone, from `UNLOCK.miteFire`; sitting in the formation it may fire like any enemy (**Who fires**). Log: **Mites are the pawns.**, **Mites escort the stronger enemies.**, **Attack groups: a wedge and a pincer.**, **Mites shoot from swarm 18, when they dive on their own.**
- **Who fires.** Before `UNLOCK.formationFire` only wasps fire from the formation; after it any sitting enemy may, and diving weavers and splitters. Enemies flying in may fire too, never a missile. Every `QUIET_EVERY`th swarm nothing fires. Log: **Fire from the formation: wasps first, the rest from wave 7.**, **Quiet waves (shown to the player as a weapons malfunction).**, **Reactive Nova is a circle, in slow time; entering enemies fire.**
- **The beetle** (`ET.beetle`) launches one missile, then slides aside and dives on a diagonal: it never flies over its own missile. Log: **The beetle is a threat.**, **Beetles launch ONE missile.**, **Beetles have 99 missiles a run**
- **The latcher.** It (`LATCH`) never hurts by touching: it clamps on and goes off unless shaken off by wide flicks or a slam into the edge (that is the only way: no weapon takes a clamped one off). It comes in crafty, down a flank and in from the side, not straight down. Two are shaken off one after the other. Its blast is big, and a killer blow is shown in slow time with its name. Log: also **A latcher's blast is big, and a killer blow is shown in slow time.**
- **The weaver is a wyrm, the splitter a cubecoon** (the owner's picks; "cubecoon" is the owner's word): looks only. They are still called Weaver and Splitter; the boss is the **Cubecoon** (the owner; it was the Cubecoon, and is `cube` in the code), so no text about the splitter says "cubecoon", which would give the boss away in the Console. Log: **The weaver is a wyrm, the splitter a cubecoon, the Fracture Cube the great cubecoon.**
- **Darts lean only a little** (`DART`): a sidestep still clears one. Log: **Darts lean toward the ship**
- **Ships a boss lets loose** go out wide quickly and cannot be hurt until they turn down (`RELEASE`, `diveToLane`; Reactive Nova destroys them even so), and never fly in straight lines after (`looseFlight`). Log: **Ships a boss lets loose are unhurt while they go out wide.**, **Released ships must not fly in straight lines.**

### Bosses (the general rules are under Conventions)

- **Hive Core**: from its second visit it throws missiles out wide, untouchable until they turn down, and lets out latchers (`HIVE`). Log: **The later Hive Cores throw missiles out wide, and let out latchers.**
- **Cubecoon** (`CUBE`): its fire is solid squares of bullets that leave the body that fires them, aimed at the ship; they never grow (4 by 4, 3 by 3, 2 by 2 by piece, smaller pieces a bit faster); every piece keeps its own clock; halves release splitters too; the last quarter makes a last stand (stops, shakes, glows, fractures into splitters, unhurt until the glow fades) and is still what ends the fight. Log: **The boss is the Cubecoon.**, **The Fracture Cube: squares of bullets and a last stand.**
- **Beam Warden** (`WARDEN`): only beams, never missiles or darts; exactly two, aimed by the ship, to hem it in for its minions. Its lancers arrive over the top, far from the Warden, behind two shielded wasps (which shoot) and three shielded mites, and fire on their own clock. Log: **The Beam Warden: two beams that hem the ship in, and lancers walled in by mites.**, **The Beam Warden's mites come less often.**, **Beam Warden: less health, quicker second lancers; repairs rarer again.**
- **Siege Beetle** (`SIEGE`): "He is a tank": it fires nothing itself. Before a slam it shakes and smokes, mad (no red lane lines: the owner took them for lasers); a deep slam sound; its glowing core is the weak spot, with its own sparks and hit sound. A slam lets out beetles (two out at the most, fanned wide) and two mites, no latcher. It climbs back slower than a shot. Log: **The Siege Beetle gets mad, slams, and shows its weak spot.**, **The Siege Beetle's beetles fan out twice as wide.**
- **Triad** (`TRIAD`): the core in the middle is the one body; its three triangles guard it and cannot be hurt. Everything in threes. It pulls its arms in to fire triangles of dots, then swings them wide and is exposed. Its little triangles fire nothing. Hurt, it flings itself off the walls at the ship. Log: every entry whose title starts **The Triad:** (`grep -n -F '**The Triad' docs/design-log.md`), and **The Triad lets out little triangles 3x as much.**
- **Swarm Queen** (`FINAL`): the final boss, three phases, "Nintendo like"; no hit can skip a phase. Log: **The Swarm Queen: the final boss, in three phases.**, **The Swarm Queen: harder, busier, a new curtain attack.**, **The Swarm Queen has twice the health.**
- **A boss dies big.** (`FINALE`) Slow motion and follow-up blasts, a long deep boom, **no camera move** (tried, turned down). Its missiles explode with it.

### Boosters

- **The newer boosters** (the owner's asks): one minefield at a time (`MINES.fields`), its mines opening just under the formation; the Rail Cannon sounds a cue half a second before it can fire (`RAIL.cue`); the Fire Drone (it was the Fire Hound; `hound` in the code) is a plain drone, not a dog, works on both sides and roams a little (`HOUND`); Eagle Strike must not clear a swarm (`EAGLE`); the Shield Relay is a half dome, not a full one (`RELAY`). Log: **Eight new boosters and modules.**, **The new boosters, tuned.**
- **The same booster again**: the chance starts at 40% (`UPAGAIN`; the owner). Log: **A booster you have comes back 40% of the time, not 50%.**
- **Heavy Rounds** (`HEAVY`): three levels, 25%, 33% and 50% more damage in all (the owner: it got too strong). **Rapid Feed** stays at 20% a level, up to 8 (the owner, offered a cut: "Leave it. If you can last that long you will need it!"). Log: **Heavy Rounds: three levels.**, **Rapid Feed stays as it is.**
- **After changing a booster's numbers, play swarms through the bench and count** (`ORBS`, `CLUS`, `TOOTS`, its bolts): checks that set enemies down beside the ship cannot show whether it does anything in play. The Arc Caster once never fired at all. Log: **The Arc Caster.**
- **Clouds** are lobbed into the open lanes, never among the parked enemies. **Confusion gives no new ability**: a confused enemy rams another, it never shoots. **Flame Cloud** weakens and never finishes an enemy off. Log: **Clouds sit in the open lanes, and enemies have to fly through them.**, **Confusion gives no new ability.**, **Flame Cloud weakens and never finishes an enemy off**
- **Volatile Payload never chains.** It goes off only some of the time (`BLAST`).
- **The warp** (`WARPH`, `sideWarp`, `burstGo`): Side Thrusters warp on a quick sideways flick, Burst Thrusters warp up and down, each untouchable for a quarter of a second (the owner: "That would get you through the beams!"). Burst Thrusters' burst and its protection recharge together in 3 seconds (the owner: "burst thrusters should take 3 seconds"), so the ready ring always means protected. A flick is measured back from now over the finger's last moments (`TRAIL`, `flicked`), never in fixed time slices. Log: **The warp.**, **A flick is measured back from now**, **A full review, and its fixes.**
- **Split Barrel** (`SPLIT`): booster and ship module share one name and add up, to two solid barrels at the most. Log: **Split Barrel tops out at two solid barrels.**
- **Ricochet** (`RICO`) bounces off like a ball: it never aims, does half damage after, bounces only some of the time, at a random angle. Log: **Ricochet bounces off; it does not aim.**, **Ricochet is a coin flip with a wobble.**, **Ricochet's wobble comes last.**
- **Reactive Nova** (`NOVA`) wipes a circle round the ship in slow time, not the screen, ships a boss has just let loose included. Log: **Reactive Nova is a circle, in slow time; entering enemies fire.**
- **Laser Drone** (`LASER`) locks onto one enemy in flight until it is destroyed, and burns missiles; never a boss, a sitting enemy or a clamped latcher. **Wing Drone** (`DRONE`) shots are aimed and home slightly, but must not become a Seeker Pod. **Sentry Satellite**: level 3 shots home as the drone's. Log: **The Laser Drone locks on.**, **The Wing Drone's shots are aimed, fast, and still home slightly.**
- **EMP Bomb** (`EMP`) does not affect bosses; it and the **Cluster Bomb** (`CLUSTER`) travel slowly, like Ball Lightning, with a big slow blast; every Cluster explosion has its own sound, a moment apart. **Toxic Toot** (`TOOT`): one cloud at a time. Log: **The EMP Bomb.**, **The Cluster Bomb.**, **The Toxic Toot.**; and **Burst Thrusters.**, **Ball Lightning.** for those two.

### The training simulation (`SIM`)

- After a boss, once the ship has docked and before the station screen opens: the bare ship's own gun only (plus the Training Rig), nothing can hurt it, holograms are not kills. It is its own place (neon grid, a wavy screen in and out). It opens on a card that waits for a fresh touch and ends on a result card.
- **A perfect score must be possible on every stage**: paths never change between runs, and no hologram climbs faster than half the bare shot's speed (`SIM.upMax`). After changing `SIM`, run `node tools/sim-bot.js` several times, not once.
- What it pays is in `SIM` (a line, each hologram, a perfect score, more each stage); the owner would rather raise shop prices than lower its rewards.
- Log: **The training simulation: a bonus stage.**, **Split Barrel is a ship module with three levels, training pays more each stage, repairs 1% and 2%.**

### Sound and music

- **Firing is silent.** New sound effects are short and soft; the one long one is a boss's death. **No music during swarms. No announcer voices.** Log: **Sound.**, **Riffs and recorded sound effects, made with ElevenLabs.**
- **The sound switch is on the pause screen only.**
- **Sound must survive a pause and the background** (`audioInit`, `audioStale`, `holdAudio`), and play inside the Claude app's artifact page (keep both iPhone tricks). The start screen (`#gate`) exists so that a tap starts the sound: no phone lets a page play before a touch. Log: **Sound must survive a pause.**, **Sound inside the Claude app's artifact page.**, **Music.**, **The audio holds while the game is in the background.**
- **Music and recorded effects** are files in `audio/` (`MUSIC`, `THEME`, `sting()`), skipped on a `file:` page and with `?music=off`, so the tests cannot check them. Log: **Music.**

### Test switches in the address

`?debug` (the bench), `?gfx=high|low`, `?intro=off`, `?sim=off`, `?music=off`, `?pics=off`, `?version=off`, `?prologue=on|off`, `?stars=off` (no sun: the look as it was), `?safe=62,34`, `?turn=off` (no cover on a sideways phone), `?pwa=show|auto|standalone`, `?screen=402x874`, `?winh=tall`, `?lvh=754`. What each does is in the log (**A fixed playfield.**, **Turned on its side…**, **Play full screen.**, **The prologue: a tease on the very first launch.**) and under Testing.

## Where things are in `index.html`

The script is split into sections, each marked with a `// ---------- name ----------` comment.

| Section | Where to look |
|---|---|
| helpers | `W`, `H` (the playfield), `rand`, `clamp`, `lerp` |
| save | `meta`, everything kept in localStorage: scrap, records, `meta.stats` (`STAT_KEYS`), settings, `meta.up` and `meta.mods` (modules), `meta.seen`, `meta.seenUp` |
| audio | `tone()`, `noise()`, `SFX`; music: `MUSIC`, `THEME`, `sting`; phone unlock in `audioInit()` |
| three.js stage | renderer, lights and materials, effect shaders, `geo` and `kit()`, the painted sky (`skyBake`), effects (`burst`, `smoke`, `ringFx`, `zapFx`, `boomFx`, `killFx`), instanced shots, ship, station, shuttle and docking-bay (`BAY_KIT`, `BAYM`) models, `draw()`, `GFX`, `resize()` |
| game data | every tuning table: `ET`, `UNLOCK`, `UP`, `SHOP`, `GROUPS`, `START_MODS`, `UNLOCK_ORDER`, `BOSSES`, `CODEX`, `CHASE`, `MOTH`, `CLUMP`, `STARLET`, `MINES`, `HOUND`, `EAGLE`, `RAIL`, `RELAY`, and one per system, named after it (`SWARM`, `ELITE`, `SHUTTLE`, `LATCH`, `FINAL`, `SIM`, `PAD`, `BAY`, …) |
| game state | `G` (the run), `P` (the ship), `S` (stats, from `recalc()`) |
| enemies | their models (`FOE`, `BOSSKIT`, `hiveKit()`, `buildEnemy()`, `partsBuild()`, `ringFace()`; the weaver's and splitter's motion, `WYRM`, `wyrmLook()`, `coonLook()`); spawning, slots, entry paths; `queueFlight`, `reinforce`, `sendEscort`, `sendWedge`, `sendPincer`, `updateLatch`; the migration (`chaseWave`, `updateCruise`, `RAYFALL`, glimmers `glimPart`, stingers `rayStart`); moths (`mothFly`, `mothLook`, `mothFan`), the moth swarm (`clumpWave`, `clumpPlan`, `clumpStep`, the far ones `FARMOTH`) and the star stage (`starStep`); `spawnBoss`, `updateBoss` and one per boss (`updateCore`, `updateCube`, `updateWarden`, `updateSiege`, `updateTriad`, `updateFinal`, their helpers named `cube…`, `siege…`, `triad…`, `final…`); `addBeams`; `buildWave()` |
| player | `shipHit`, shields, shots, the helper weapons (`updateStrats`, `updateSats`, `updateLaser`, `updateArc`, `updateEmps`, `updateClusters`, `updateToots`, `updateOrbs`, `updateClouds`), lanes and the warp (`laneGo`, `sideWarp`, `burstGo`), `nova`, a boss's death scene (`finaleStart`, `finaleStep`), picking up scrap |
| cutscenes | `CUTS`, `startCut`, `updateCut`, docking; the simulation (`startSim`, `simStep`, `simOver`) |
| drawing | `syncScene()`: game state into the three.js scene, once a frame |
| docking bay | the title as the station: `bayLayout`, `bayStep`, `bayFlight` |
| UI | HUD, screens, booster choice (`rollCards`), station shop, buttons |
| the prologue | `startPrologue`, `proStep`, `PRO` |
| version check | `latestBuild`, `askRefresh`, `newRun`, `refreshTo` (`BUILD` is at the top of the script) |
| zones | `zonePick`, `zoneUnlock`, `hardUnlock` |
| the Console | `openConsole`, `drawConsole`, `cxGo`; its pictures of the enemies, drawn from their models as it runs: `CXP`, `cxPics`, `cxPose`, `cxShoot` (a new boss needs its parts' motion in `cxPose`) |
| enemy introductions | `INTRO_TEXT`, `INTRO_NAME`, `introScan`, `introShow` |
| test bench | `DBG`, `drawDebug`; a test run is `G.test`, `G.god` |
| booster pictures | `UPSHOT` (a staged scene for each booster and module), `upxShoot`, `upPic` (the drawn icon); `?pics=off` |
| feedback | the speech-bubble button (a prefilled GitHub issue); hidden for now at the owner's ask: the class `nofb` on `#ui` |
| input | keyboard, touch, mouse; flicks (`TRAIL`, `flicked`) |
| controller | `PADS`, `padPoll`, `padMenu`, `rumble` (numbers in `PAD`) |
| loop | `frame()` |
| turned on its side | `turnHold`; `TURN` (when, and the listeners that keep touches out) is in the small script at the top of the page's body |
| play full screen | `PWA`, `pwaShow` |

`G.state` is one of `title`, `browse` (the station between runs), `cut`, `play`, `clear` (the gap after a wave), `draft`, `sim` (the simulation, after docking and before the docked station screen), `station` (docked after a boss), `pause`, `dying` or `dead`.

## The test bench

A hidden screen the owner uses to try things on their phone. Open it from the title: tap SWARMFALL five times within three seconds, press the backquote key, or add `?debug` to the address.

- It sets the swarm to start on (one-tap chips for each boss and each zone), any boosters and ship modules at any level (for the test only: `testMods` stands in for the save's levels through `mlv()`), Mode Normal or Hard, "ship cannot be hit", "Latchers: lots" (latchers in every wave, from wave 1), "Moths: off / one / a few / a crowd" (on, every ordinary swarm of the test run is a loose group of moths; `MOTH`), "Moth stage: usual / clumps / stars" (usual: the game's own, so swarm 16 is the moth swarm; clumps or stars: that stage on the swarm chosen, in place of what it has), "Attack groups: usual / wedge / pincer" (that group whenever a wasp, weaver or splitter leaves), and "Introduce enemies" (off by default, so testing is not interrupted; on, a test run introduces each kind the first time it appears in that run, whatever the save has seen).
- "Run the simulation" goes straight into the drill that follows the boss of the swarm chosen; a swarm that is not a boss swarm uses the boss it leads to (the first for swarms 1 to 7), and the station opens after it as for that boss. The "Training stage" chips (By swarm, or Stage 1 to 5: `DBG.simStage`, `simStageNow`; a test run only) pick the stage: a stage chip starts it at once, By swarm only selects.
- The Display block has "Sun: on / off" (on by default, remembered: the zone's sun, which is never on screen, the backlit planets, its glow on the edge and its light on the hulls, `STAR`; `?stars=off` in the address leaves it out of the page altogether). Log: **The sun is never on screen: a backlit planet on the left, light from the right.**
- The Display block also gives the last run's frame times, for the owner to read off the phone: average frames a second, the slowest 1 in 100 frames, frames over 50 ms and the effects level (`FT`, `frameNote`; counted only in play, gone on reload).
- It also has "New player tease" (the prologue), the hit-sound switch and "Play hit sounds", "Test rumble" and the Rumble switch, and a Display block of what the phone reports about its window.
- A run launched from it is a **test run** (`G.test`): nothing it earns is saved. No scrap is banked, no records change, a destroyed boss fits no module, and nothing can be bought while docked. "Test again" and "Restart run" repeat the same test.
- Three buttons on it do change the real save, and say so: add 1000 scrap, fit every module, and "Meet everything again" (it was "Introduce every enemy again": it clears `meta.seen`, so every enemy is introduced afresh, and the Console's log of boosters, `meta.seenUp`). The bench has no way to fill the Console: its test runs log nothing.
- What was chosen is remembered in localStorage under `swarmfall.debug`, apart from the save.
- **When you add something the owner will want to try** (a booster, a boss, an enemy), make sure the bench can reach it. Boosters, ship modules and bosses appear on it by themselves, from `UP`, `SHOP` and `BOSSES`. Anything else new (an enemy, a setting) needs adding by hand, and the owner will ask whether it was.

## Conventions

- **Never remove from a live array mid-frame.** Set `dead = true` on enemies, shots and missiles. `sweepDead()` removes them once per frame. Code that runs inside a loop, such as a hit clearing nearby shots or a boss taking its swarm with it, must only set the flag.
- **No allocation in per-frame code.** Use the `parts`/`spareParts` particle pool, the ring, lightning and blast pools (`rings`, `zaps`, `booms`), the shared `SLOT` from `slotPos()`, and colour constants such as `ENEMY_RED_RGB` and `HIT_RGB`. Never write colour arrays inline in a hot path. Share materials through `M` or a small cache; do not call `pbr()` per spawn.
- **Use the existing helpers.**
  - `despawn(e)` removes an enemy without a kill; `killEnemy(e)` is a kill.
  - `diveToLane()` sends several divers out spread across the screen.
  - `repair(k)` restores hull; `clearEnemyFire()` and `clearShotsNear()` remove enemy fire.
  - `pick()`, `turnToward()` and `wrapAngle()` are small maths helpers.
- **Tuning belongs in the tables**, not as `n >= 12` thresholds scattered through the code.
- **Bosses.** A boss is any enemy type whose `ET` entry has `boss: true`; test `e.def.boss`, never the type name.
  - A fight may have several bodies (the Cubecoon's pieces, the Triad's core and three guards, which share one `hub` record for position, spin, the fling and attack timers; a guard has `def.guard`, cannot be hurt and is not a body of the fight). `G.boss` is any one live body, `bossLeft()` adds up the health of the whole fight for the bar, and `killEnemy()` runs the death scene, the scrap shower and `G.bossDown` only when the last body goes.
  - `bossLv(e)` is 0 the first time a boss is met, 1 the second, and so on: scale attacks by it, not by `e.tier`, which is already 2 or 3 at a later boss's first meeting. Health scales by tier.
  - Besides its introduction, a boss has a one-line `tip` in `BOSSES`, shown under the name each time it arrives and held 3.4 seconds (the `slow` toast; the owner asked for twice as long as it was, to have time to read it). The first-time introduction card is not timed: it stays until a fresh touch. Log: **A boss's tip and sweep: the owner's words**
  - A boss's sweep across the top is not the same every time (the owner asked for a little randomness). Every boss (and the Triad's hub, and the Cubecoon while whole) gets its place from `bossSway()` (`SWAY`): a swing from side to side that sets off either way and now and then takes a new pace and reach or turns back, starting from the middle, where every entrance ends, and always well under half the ship's speed. A new boss that sweeps should use it too. Log: **A boss's tip and sweep: the owner's words**
  - How hard: the owner found the Cubecoon and Beam Warden "a touch too easy" on first meeting, asked for mites to come down while the Warden's beams are on, and for bosses to do more each time they are met. First-meeting numbers and their growth per visit are in `CUBE`, `WARDEN`, `SIEGE` and `TRIAD`.
  - Design rules the owner's preferences imply: one attack of the boss's own to read at a time (its helpers may fly meanwhile); every attack leaves a safe place reachable within its warning time at base steering speed (240 a second); gaps between beams must clear the ship and its shield (`BEAM_HALF + SHIELD_R` each side); bodies stay out of the ship's rows unless the lane is marked first (the Siege Beetle's charge, its only attack of its own: it shakes and smokes, harder and harder, and for the second half of that holds still over its lane, which is its own width straight below it, and drifts at most half its width as it comes down; no lines, since the owner took red lines for lasers); the model must look as wide as its hit circle (`e.rad`).
  - A glowing part cannot be hidden behind another part: the glow pass draws glowing things alone. Hide it with `visible` (the Siege Beetle's core while its shell is shut).
  - A new boss needs: an `ET` entry, a line in `BOSSES`, a kit in `BOSSKIT` and a model branch in `buildEnemy()` that hangs its moving parts on `userData` (an ordinary enemy needs only an entry in `FOE`), set-up in `spawnBoss()`, an `update…` function called from `updateBoss()`, a branch in the model-motion chain in `updateEnemies()`, checks in `smoke.js`, pictures in `shots.js`, a portrait, its motion in `cxPose` (the Console's picture), and a card in the enemy guide.
  - The Beam Warden's beams are `e.bm` and `e.beams`, not `e.laser`: that field marks a lancer everywhere.
- **Two clocks.** `frame()` passes game time (`dt`) to everything. It runs slow during a boss's death scene (`G.speed` is below 1). Anything that must keep real pace, such as shake fading or a scene's own timer, uses `realDt`. The camera is placed afresh every frame in `syncScene()` from `camBase`; never set its position anywhere else.
- **Graphics.** See the next section before touching anything that is drawn.
- **Debug handle.** `window.__swarmfall` hands the tests and the browser console the game's state, tables and many of its functions. The `window.__swarmfall = {…}` line near the end of the script is the list: add to it what a new check needs. The game itself never uses it.
- **Writing for players.** Plain words, phone-sized lines. Every new enemy and boss gets an introduction: two short lines in `INTRO_TEXT` (what it does, then what to do about it), and for an ordinary enemy its name in `INTRO_NAME`. Scrap, the repair cross and missiles are introduced the same way (`scrap`, `heart` and `missile` in `INTRO_TEXT`). There are no one-line first-time tips any more.

## Graphics

The look is lacquered war machines lit by a near star, over a painted deep-space sky. How it is done, the camera for looking at a change (`tools/look.js`) and the traps are in the `swarmfall-graphics` skill. Read it before changing anything that is drawn.

How a frame is drawn (`draw()`, the only place that draws one; the loop, the paused frame and the feedback screenshot all call it):

1. Everything on the `GLOW` layer is drawn alone into a half-size buffer and blurred by the bloom pass.
2. The whole scene is drawn into a high-range buffer.
3. One last pass (`MIX_SHADER`) adds the blurred halos, bends the picture where shockwaves pass (`rippleAt`) and in the simulation's wave, adds a slight colour fringe that pulses with screen shake and darkened corners, then tone-maps to the screen.

Rules that follow from it:

- **Glow is chosen, not automatic.** A mesh glows if its material was made with `glowMat()` or wrapped in `glowing()` and the mesh was built with `part()` or `kitMesh()`. The effect shaders, sparks and lightning are on the layer already, and each says how strong its halo is. Big bright shapes must not glow: blurred, they flood the screen and wash out the colours that carry meaning. So a beam's halo comes from its thin core alone, and clouds have none.
- **Colour rules still decide everything.** After any change here, run `node tools/shots.js <dir> "gfx=high"` and look: enemy fire red, halos blue, scrap gold, nothing good red. The backdrop stays in blues, violets and teals.
- **Quality levels (`GFX.q`).** 2 is every effect, 1 is the same at a lower resolution, 0 is plain drawing with no post-processing. The player's setting is `meta.gfx` (`auto`, `high` or `low`, on the pause screen). On `auto`, `gfxWatch()` steps down when frames stay slower than about 26 a second and remembers it in `meta.autoQ`. It never steps up by itself. A phone in low-power mode runs at a steady 30, which must not count as slow. `?gfx=high` or `?gfx=low` in the address pins the level.
- **Level 0 must always work.** If the device cannot draw into high-range buffers, or setting up the effects throws, the game falls back to it.
- **Lights are fixed.** `ambient`, `sun`, `shipLight` and `flashLight` are always in the scene, on both layers. The zone's sun (`STAR`, `zstarStep`) adds no light and draws nothing of its own: it changes `sun`'s strength, colour and side, backlights the drifting planet, and divides the hulls into a lit and a far side in `foeMat` (`STAR_GLSL`, through shared uniforms `STARS.u`). Adding or removing a light recompiles every material and stalls a frame. For an explosion call `flash(x, y, power)`.
- **Materials.** Kits use `foeMat()`, which takes each part's surface from `SURF`; `pbr()` is for other solid surfaces; both mirror the room `studio()` bakes. `basic()` is flat colour, `addMat()` light added to what is behind, `glowMat()` the same with a halo.
- **Effects and the sky** are small shaders (the skill, sections 4 and 5): shots, sparks, blasts and lightning are instanced quads (`quads()`, `setQuad()`, the kinds in `FXK`), clouds, beams and halos are sheets (`sheetMat()`), all made with `fxMat()` and drawn in `FX_ORDER` (enemy fire over everything); missiles and shards are instanced kits (`lit()`). A new material joins the list in `warm()`. The sky is painted once (`skyBake`) and scrolled, and repainted after `webglcontextrestored`.
- **Your own shaders** must end with `#include <tonemapping_fragment>` and `#include <colorspace_fragment>` (`fxMat()` adds them), or they come out wrong at level 0.
- **Colours.** three.js converts colours given as numbers or `Color` objects from screen colour to its working colour. Numbers written straight into a buffer (particles, stars) are not converted: pass them through `lin()` first.
- **A three.js name that is not in the bundle** (`THREE.Something is not a constructor`): add it to `tools/three-entry.js`, then `cd tools && node build-three.js`, and commit the new `vendor/three.min.js`.
- **Instanced meshes:** set `im.count` and upload with `commitInst()`; other buffers with `uploadFirst()`. `commitInst()` also owns the mesh's `visible` (hidden when empty). Instanced kits use `M.foeInst`, never `M.foe`.
- **First use of a shader is paid on the title.** `warm()` starts them all, `warmNext()` asks one a frame for its inputs. Shader errors are reported only in the tests and with `?debug`. Log: **A performance review.**
- **Models are kits.** Each enemy, boss, craft, pickup and drone is a list of parts (`FOE`, `BOSSKIT`, `SHIP_KIT`, `PICK_KIT` and others): `[shape in geo, colour, width, height, depth, x, y, z, turn about z, about x, about y, material]`, the material a name in `SURF`. `kit()` merges a list into one mesh, so twenty parts cost no more to draw than two, and `kitMesh()` gives it a material (`M.foe` for enemies, `M.foeGlow` for a second small mesh of lights). `shape()` and `lathe()` make new shapes; `mir()`, `both()` and `round()` copy parts. Log: **Models are kits: how it came about** Rules that come with it:
  - No negative sizes in a kit: mirror with `mir()`, or its faces turn inside out.
  - Names in `geo` are shared by every model: search before naming a new shape.
  - A light shows through whatever covers it, so a model with a light on its face must not turn its back. The mite rocks from side to side for that reason; it used to spin.
  - A part that moves by itself stays a mesh of its own: the lancer's eye (`userData.eye`, at `y = -13`, where its beam starts), the latcher's fuse (`userData.fuse`), the weaver's head and four pairs of rings (in `userData.coil`; `wyrmLook()` curls them and keeps the whole inside its hit circle), the splitter's right half (`userData.halfR`; `coonLook()` parts the halves as it is hurt), a flying beetle's open body, two wing cases and hind wings (`BEETLE`, `beetlePose`: shown only in flight, when the closed body is hidden), the ship's flame, shield and the little rockets of Side and Burst Thrusters (`ROCKET_KIT`, `shipRockets`: shown while fitted, nozzles lit when ready), the station's ring and its four blinking lights.
  - A model stays inside its hit radius (`def.r`), wings and legs included; an elite is the same model scaled up inside its ring, which `ringFace()` keeps turned to the player. The ship keeps the outline `shipHit()` was drawn for, and the station's ports stay 55 above and below its middle, where the docking scenes put the ship.
  - Each enemy keeps its own colour (`def.col` is the colour it bursts into). No new part in enemy-fire red, and nothing ringed in blue, gold or green.
  - The hit-flash (`M.flashKit` on a kit, which keeps some of its colour, `M.flash` otherwise) and the training simulation's hologram (`M.holo`) swap the material of every mesh in `e.meshes`, lights included, but not one marked `userData.sheer` (a beetle's see-through wings); `restoreMats()` puts them back.
  - A boss is the kit of the enemy it is built on, writ large and with more to it, so it still reads as that enemy grown up (the Cubecoon the one the splitters come from, a small cubecoon in each block's face, the Beam Warden the lancer in a ring, the Siege Beetle the beetle, the Triad's guards triplets). Its moving parts are kits of their own, hung on the `userData` names the motion code reads (`core`, `ring`, `body`, `spin`, `shL`, `shR`, `eye`). The Hive Core's colour changes each time round, so its kit is made per colour (`hiveKit(tint)`, `shade()`).
  - `part()` and the single-colour materials remain for what is not a kit: halos, eyes and cores, elite rings, and the lights and flames that blink or stretch.

Not done, on purpose: the WebGPU renderer and node materials. They cannot be run in the test sandbox, and phone support is still uneven.

## Testing

The owner wants fast iteration: "we are not distributing this so we can take some risks. I can tell you when I want a full regression test." So the default is light, and the full regression runs **only when the owner asks for it**.

```
cd tools && npm install              # three.js, esbuild; Playwright and Chromium are already on the machine
node smoke.js --changed              # the usual run: the quick tier plus the groups the change can reach (about 2 minutes); --plan only says which
node smoke.js                        # the quick tier alone: core, small, arc, burst, latcher (about 100 s)
node smoke.js --only cube,boss-cube  # only these groups (their fast checks)
node smoke.js --all                  # every group, fast checks only (about 18 minutes, 3 at a time)
node smoke.js --full                 # the full regression, with every slow bot and fairness check: only when the owner asks
node smoke.js --list                 # every group: its tier, how long it takes and what it covers
node shots.js <dir> "gfx=high"       # fixed pictures for judging the look by eye; a last word picks one set: bosses, pad, console, version, bay, pwa, field, safe (the script's head says what each takes)
node look.js <out> [views]            # the quick camera for graphics work: the same moment every run, before and after (swarmfall-graphics)
node menus.js <out> [names]           # every menu, card, toast and HUD state with the real fonts, on one sheet (a minute); --size 402|320|wide|all, --vs <before> for pairs, --list for the names
tools/icon.sh                        # takes the home-screen icon from the game's own models and writes icons/
node stamp.js [--check]              # the build stamp in index.html: write it, or fail if it is stale
node sim-bot.js                      # the training simulation: an aiming bot on every stage, three times each; `draw <out.png>` draws the stages' lines
tools/setup-worktree.sh <dir> <branch>   # a worktree for a branch, with tools/node_modules linked (never commit the link)
tools/ship.sh "message" [--push]     # stamp, run --changed (or --tests quick|all|full|none), commit -a; pushes only with --push
node publish.js <dir> [game] [staging] [upgrades] [enemies]   # builds the artifacts and prints each Artifact publish call
```

The checks are in named groups, each with a fresh browser and a new save, so any group runs alone and in any order. `node smoke.js --list` is the list of what each covers (`ABOUT` in `smoke.js`): read it there. Slow bot and fairness checks run only with `--slow` or `--full`. How the runner, `--changed` and `slow()` work is in the `swarmfall-dev` skill, section 4.

**Which groups to run.** Light by default; the owner asks for a full regression when they want one.

- **After an ordinary change: `node smoke.js --changed`** (or `tools/ship.sh`, which runs it). A typical small change is tested in about 2 minutes.
- **Iterating on one thing** (a boss, a booster): `--only` its groups between edits, then `--changed` once before the commit.
- **`--all`** (every group, fast checks, about 18 minutes) when a change reaches shared code in a way the rules cannot judge, or before merging a big branch. Not by habit.
- **`--full` only when the owner asks** for a full regression (or a bot or fairness number is what the change is about: then `--only <group> --slow`).
- **Say what ran.** The report names the command, and the summary's last lines (the groups run, flaky ones, slow checks skipped, "not run: …") are what to pass on, so the owner knows what was and was not checked.

A new feature gets its checks in the group it belongs to, or a new group (add it to `GROUPS` and `ABOUT` in `smoke.js`, its time to `EST`, and a rule to `tools/smoke-plan.js`). A group must not depend on another having run: start from `open()`, and set up whatever the checks need.

Every test page but the `intro` group's switches enemy introductions off with `?intro=off`, as `shots.js` and `portraits.js` do; every page but the `sim` group's switches the simulation off with `?sim=off` (it would add half a minute to every docking); every page but the `prologue` group's passes `?prologue=off`; and all but the `gfx` group's use `?gfx=low`, because software rendering makes the effects very slow. Frame rate on a real phone cannot be measured here; say so when it matters.

Passing tests cannot see colour or layout. After a change to rendering or UI, save screenshots (pass a directory) and look at them.

## Publishing

The short way: `tools/ship.sh "message" --push` stamps, runs `--changed`, commits and pushes (then check the Pages deployment, step 1); `node tools/publish.js <scratchpad>/pub game [upgrades] [enemies]` builds every artifact named (`staging` for a trial on a branch, never `game`) and prints each Artifact publish call with its `url`, `file_path`, `root` and `files`, ready to make as printed. The steps it stands for:

1. Run `node tools/stamp.js` as the last edit before the commit (and again after any merge into `main`, which changes the page), so the live page carries a fresh build stamp and phones on an older one are asked to refresh; every smoke run fails if it was forgotten. Commit and push to `main`. GitHub Pages redeploys within a minute. **Go back and check that the deployment ended in success** (the `pages build and deployment` run for that commit), not only that it started (Log: **The Pages deployment that failed**). Never commit a link named `tools/node_modules` (Pages cannot pack a link that points nowhere; the ignore rule covers a link as well as a folder).
2. Rebuild and republish the game artifact: `node tools/artifact.js <dir>/swarmfall.html`, then publish that file to the game artifact URL above with `root` set to `<dir>` and `files` mapping `vendor/three.min.js` and each `audio/*.mp3` (the script writes them beside the page, the music in `audio/`; leave them out and the artifact has no music).
3. If enemies, their timings or their numbers changed, update `artifacts/enemy-guide/index.html` and republish it with its `img/` files to the guide URL. Re-render the pictures with `node tools/portraits.js` if a model changed.
4. If a booster or ship module changed (`UP`, `SHOP`, `UNLOCK_ORDER`, `START_MODS`, the odds in `rollCards()`, or what one does in `recalc()` and elsewhere), update its note in `tools/upgrade-guide.js` if its numbers changed, run `node tools/upgrade-guide.js`, and republish `artifacts/upgrade-guide/index.html` to the upgrade guide URL.
