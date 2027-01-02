# Swarmfall

A roguelite swarm shooter for phones and desktops, built with three.js in a single `index.html`.

Enemy formations fly in, hold, and dive at you. You launch from a space station. A booster shuttle pulls alongside with a choice of three boosters after waves 1 and 4, then after every sixth wave (10, 16, 22 and so on). Four times in ten one of the three upgrades a booster you already picked this run, and more often after a reroll. Wave 7 and every sixth wave after it (13, 19 and so on) is a boss; destroy it and you fly back to the station, dock, and unlock a new module. Amber you collect upgrades those modules, and it carries over when your ship is destroyed.

## Play

Open `index.html` in a browser, or serve the folder with any static host (GitHub Pages works as is). The game has no build step. three.js r188 and its post-processing add-ons are bundled into `vendor/three.min.js`, so it also runs straight from disk with no network. The live GitHub Pages copy (and only that copy) counts visits with [GoatCounter](https://www.goatcounter.com), which uses no cookies and keeps no personal data.

- **One playfield everywhere:** the field is 360 by 727 units, the shape of an iPhone 18 Pro's screen below its status bar (402 by 812), on every phone and computer, so the game is equally hard everywhere. A window of another shape shows all of it, centred, with the nebula beside it (or a dark bar above and below on a very tall screen). It fills the screen below the status bar when the game is opened from a phone's home-screen icon (the HUD and menus keep clear of the home indicator; an icon added before this change may need removing and adding again); on a phone's browser the title has a "Play full screen" link with the steps.
- **Touch:** drag anywhere to steer. The ship fires on its own. Quick flicks do more once you have the parts: sideways warps the ship with Side Thrusters; up and down change lane with Lane Jets, and warp with Burst Thrusters.
- **Upright only:** turn a phone on its side and the game waits, and asks you to turn it back.
- **Mouse:** the ship follows the cursor.
- **Keyboard:** ← → or A D to steer, ↑ ↓ or W S for the lanes and Burst Thrusters, Q and E to warp with Side Thrusters, 1 2 3 to pick a booster, P to pause, M to mute.
- **Controller** (an Xbox, PlayStation, MFi or other standard game controller, wherever the browser offers the Gamepad API): left stick or D-pad to steer (at the arrow keys' speed), Start to pause, a quick flick of the right stick up or down (or RB forward, LB back) for the lanes and Burst Thrusters, and sideways to warp with Side Thrusters. On every screen a gold ring shows the control A will press: D-pad or left stick to move it, A to choose, B to go back (or resume from the pause screen), right stick to scroll. Any of A, B, X or Y carries on from an enemy's introduction card and the training simulation's cards. Touching the screen puts the ring away. If the controller disconnects mid-run the game pauses. It rumbles for hits, latchers, missiles, bosses and more (`PAD.rumble`), where the browser lets a page reach the motors: Chrome and Edge on a computer and Chrome on Android are expected to; on an iPhone it is unknown until tried (the test bench's Controller section says whether the motors can be reached, and "Test rumble" plays every pattern). The pause screen and the test bench have a **Rumble** switch, which also stops a phone's own buzz. Without a controller nothing changes.
- **Graphics:** the pause screen has a Graphics button: auto (turns effects down by itself on a slow device), high or low.

**Updates:** Launch checks whether a newer build is live (the small "build …" stamp on the pause screen names the one you have) and, if so, makes you refresh first ("Refresh now" is the only button).

"Restart run" on the pause screen ends the current run and launches a new one. "Start over" on the title screen erases all saved progress after a second tap.

## Test bench

A hidden screen for trying things out. On the title screen, tap the SWARMFALL name five times within three seconds (or press the backquote key, or add `?debug` to the address). Choose the wave to start on, any boosters, and whether the ship can be hit, then press Launch test. A test run saves nothing: no amber, no records, no modules.

## Feedback

Hidden for now. When it is shown, the speech-bubble button in the top-right corner opens a box for a bug or an idea. "Open on GitHub" is a link to this repository's new-issue page with the note filled in, plus one line about the run. Nothing is sent from the game; the note is posted only when the player presses GitHub's own button. During a run the box also offers a screenshot of the playfield to copy and paste into the issue.

## How a run works

- **Swarm 9, the great migration.** No formation here: a herd of Void Rays comes from behind and from the lower sides, passes under your ship, rises ahead of it and swims on out of the top, over more of the herd far below, calling low. The rays never leave the herd to attack. They sting with their tails (the tip curls and glows red first), the biggest also throw missiles, and the mites that escort them do the diving. Little glowing glimmers drift with them; they are harmless, and fly off when their ray dies. Every ray drops amber, the biggest a rich piece.
- **Swarm 16, the moth swarm.** No formation here either: clumps of moths fly by, in at the top and out at the bottom, over many more far below, and now and then one on its own. They come in three sizes, two or three big ones at the front of every clump: a bigger one takes more hits and leaves amber more often. What gets past you is gone. Now and then one spreads its wings, its eye spots light up and it fires a fan of three. Moths burn easily: fire does three times its usual damage to them, and electricity a quarter less. The last moth of a clump you shoot whole leaves amber. They come and go by degrees: three or four single moths fly through swarms 14 and 18, and one clump through swarms 15 and 17, beside the usual formation.
- **One hit ends the run.** A new ship has a single hull point. Everything that makes it stronger is a choice about where your amber and booster picks go: weapons to kill faster, armor to take more hits, shields to block hits and recharge, or specials such as drones and homing missiles.
- **New enemies are introduced.** The first time each kind of enemy or boss appears, the game slows to a stop for a moment, puts a spotlight on it and tells you what it does and what to do about it, then waits for you to touch the screen again before it carries on.
- **What to grab:** anything inside a pulsing halo. Lumps of gold amber (some with a bug caught in them) in a blue halo are the money; green crosses in a green halo repair one hull. Everything else is a hit, and all enemy fire is red: balls, darts, missiles and laser beams.
- **The latcher** (from wave 11) leaps on its own, very fast, drops down one side of your ship out of the line of fire, then hooks in and clamps onto its side; touching never hurts by itself. A second and a half later it blows up for one hit (a shield takes the blast). Shake it off by flicking the ship left and right, or by running hard into the edge of the field. That is the only way: no weapon takes a clamped one off.
- **The simulation.** Each time the ship docks after a boss, the station runs a training simulation before you undock. The screen goes wavy and comes back as a neon grid with the station gone, and goes wavy again on the way back: forty holograms in five lines of eight, each line on a set path, different for each boss. A line flies in single file, two abreast, or as two mirrored files of four. No hologram ever climbs the screen faster than half the bare ship's shot speed (`SIM.upMax`), so a shot can always catch one. Nothing in it can hurt the ship, and only the bare ship's own gun fires. Hitting every hologram of a line pays a piece of amber that flies to the ship; each hologram hit pays a little more at the end, with a bonus for all forty. When the last one has gone a card counts up how many were hit and what that paid, and waits for a touch.
- **Zones.** Swarms 1 to 13 are zone 1, 14 to 25 zone 2, 26 to 37 zone 3, and then the same three again as hive 2 (from swarm 38), up to four hives. Destroy the second boss and Launch lets you start a new run at swarm 14; destroy the fourth and at swarm 26 too. A run started in zone 2 begins with three booster choices of three cards each, every pick at level 2; zone 3 with four choices at level 3 (never past a booster's top level; no Skip or Reroll). Boosters picked later in the run are ordinary. A zone 2 start also gets 25% more amber from every piece, and a zone 3 start 50% more. `ZONES` holds the numbers.
- **Weapons malfunction.** (Called "quiet waves" in the code.) On every 14th wave (14, 28, 42 and so on; never a boss wave) the swarm cannot fire, as if sabotaged: no darts, no missiles, no lasers. It still dives, and latchers still leap.
- **Escorts.** From wave 2, when a wasp, weaver, splitter or beetle leaves the formation it usually takes mites with it, flying just ahead of it as pawns. A wasp, weaver or splitter brings two; a beetle brings three, which hold a wall in front of it while it launches its missiles.
- **Attack groups.** From wave 3 a wasp, weaver or splitter may dive inside a wedge, a V of mites pointing at you with the leader in its mouth (3 mites, one more every 4 waves, up to 5). From wave 5 it may lead a pincer instead: two files of mites come down the screen edges, then cut in across the lower field either side of where you were. Mites are always the pawns. Not on boss waves.
- **Reinforcements.** From wave 2 a wave holds more than the formation you first see: when about a third of the formation is left, a fresh flight fills half of its places. From wave 38 (hive 2) that happens twice a wave. Bosses and wave 1 have none.
- **Waves** grow in size and add enemy types: mites (the pawns: the largest group in every wave, holding the front two rows), wasps (fire fast darts, while diving and from their place in the formation; until wave 7 nothing else fires at all; from then on the rest of the formation fires slow balls, and diving weavers and splitters fire one each), weavers (from wave 5; zigzag), splitters (from wave 8; break into two mites when destroyed), triplets (from wave 14, after the second boss; break into three smaller copies that fan out across the screen when they leave the formation, so shoot them while they sit), lancers (one from wave 15, two from 20, three from 26; patrol above the top row from one side of the screen to the other, then stop, charge up and fire a laser beam down the screen that blocks a lane for a couple of seconds), beetles (from wave 10, taking over the top row from wave 14; armoured, launch homing missiles you can shoot down), and red-ringed elites (from wave 8; three times the health, extra amber). From wave 38 (hive 2) every enemy is an elite, in a violet ring with twice a red one's health, and from wave 45 some wear magenta, with twice a violet one's.
- **Hard mode** unlocks when you destroy the Triad (the fifth boss, wave 31) in a real run, and is switched on at launch. Only in hard mode do ordinary enemies get tougher as the run goes on (about 5% a wave, with a bigger jump every 12th wave); in normal mode they keep the same toughness all the way through.
- **Bosses** take turns, on wave 7 and every sixth wave after it, and come back tougher (in both modes). Each is built on an enemy you have already met.
  - The **Hive Core** (waves 7, 43, 79) sweeps the top with fans and rings of shots, missiles and released ships.
  - The **Cubecoon** (13, 49, 85) drops squares of shots, then breaks into two halves when destroyed, and each half into two quarters; every piece shoots squares of shots on its own clock (smaller and quicker each time it breaks), and the halves send out splitters too, and the fight ends with the last one. The last quarter stops, shakes, glows and fractures into ten splitters, and cannot be hurt until its glow has faded.
  - The **Beam Warden** (19, 55, 91) fires nothing but two beams, aimed by your ship: a pen (one either side of you) and a side pair (both on one side, so you must step off), with thin red lines first, while its mites dive down your lane. Between pairs it lets loose lancers, each guarded by two wasps and three mites below those, dropping in over the top and out to the side away from you, with two more mites each time (another 12 seconds after the last, up to two, or three from its second visit; 8 seconds after you destroy one; 7 and 4 from its second visit), more mites, and wasps from its second visit.
  - The **Siege Beetle** (25, 61, 97) is armoured: most of every shot bounces off its shell. It fires nothing: it shakes and smokes with rage, holds still and slams down the lane below it, and beetles pop out of its back (two a slam, up to two out at once) that keep flying off the bottom and back in at the top, stopping each time to launch missiles, and with them two mites (at most four of its mites at once); for a few seconds afterwards its shell is open, its glowing core shows, and shots count in full.
  - The **Triad** (31, 67, 103) is a glowing core with three triangles circling it as guards. Only the core can be hurt; a shot that meets a guard is spent on it. Its one attack of its own is triangles of three dots: the guards are the corners, and all of them fire one slow ball at the same moment, so the three balls fall as their own triangle, starting small and spreading. A salvo is three such triangles, a second apart, then after half a second three more, down one line toward the ship, each turned by the spin from the last; a second attack, the pinch, has each guard aim a ball at the ship's place so the three land together and the triangle shrinks to a point (three times in a row, then three more); and each guard keeps three triplets of three small triangles flying, twenty-seven in all. Once the core is at 80% health (and then 10 seconds after each return to the top), it pulls its guards in tight, shakes for a second, flings itself at the side wall away from the ship, bounces off it down at where the ship was, off the bottom just above the ship's row and back up to the top; a pale ring shows, and the core cannot be hurt until it is home.
  - The **Swarm Queen** (37, 73, 109), the final boss, so each zone has two: a mite grown into a queen, with one bar of health in three phases, marked in thirds. **Armoured**: plates circle it and fall away as it is hurt; it fires spreads of three fans of five aimed balls (the second turned half a gap, so step in and back out), sends wedges, a wasp leading a V of mites, and drops curtains of balls with one hole. **Exposed**: its heart shows, and it fires the Beam Warden's two beams (a pen, then a side pair) and lets out lancers guarded by wasps and mites. **Berserk**: it glows and sweeps faster, fires the Cubecoon's squares (four by four) and curtains, and, after shaking for a second and a half, dives to the bottom like the Siege Beetle; low on health it attacks faster and once splits off eight splitters. At each third it stops in the middle and shakes before bursting into the next phase: it cannot be hurt then, nothing can hit you, and its shots and ships are swept away. No hit carries it past a phase. Its death scene runs 4 seconds and its shower has 10 extra pieces of amber.
- **Boosters** last for one run; the ones you have stand in a row in the lower left. They come in three rarities and stack: fire rate, damage, extra barrels, piercing, ricochet, shields, drones, homing missiles, chain lightning, a flame cloud that burns what flies through it, a gas cloud that turns enemies on each other, a sentry satellite, a drone with a solid laser, and more. The newest: the **Minefield** (a ring of mines laid just under the formation, one field at a time; the ones that turn red can hurt you too), the **Fire Drone** (a drone that breathes fire on enemies that come close), **Eagle Strike** (a fighter bombs a line across the swarm), the **Rail Cannon** (a huge bolt straight ahead, with a rising sound just before it can fire) and the **Shield Relay** (a half dome that stops enemy fire). Every booster and module has a picture. Burst Thrusters warps you up or down, untouchable for a quarter of a second, and both are ready again 3 seconds later. Reactive Nova, when you are hit, destroys everything in a circle round the ship, ships a boss has just let loose included.
- **The docking bay.** The title screen is the inside of the station: every ordinary kind of enemy flies past its windows, and three stations stand along the floor: the Console, Launch and the Upgrade bay (the station shop).
- **The Console** (a station on the title screen) is the game's own field guide: every enemy, boss, booster and ship module, with the same information as the two guide artifacts and, for an enemy, a boss, a pickup or the missile, a picture drawn from the game's own model (moving, on its own page), but only for what you have met (an enemy once it has been introduced, a booster once a card has offered it, a module once it is fitted); the rest show as question marks.
- **Ship modules** are permanent, upgraded with amber, and saved in the browser's local storage. A new game has ten: Tuned Cannons, Reinforced Hull, Aegis Generator, Feed Mechanism, Mass Driver, Drone Bay, Training Rig, Lane Jets, Reroll Chips and Incendiary Mix. Destroying your nth boss unlocks modules until n of the rest are unlocked (`UNLOCK_ORDER`), ready at the Upgrade bay after the run; beating a boss whose module you already have unlocks nothing. Three newer ones are Ordnance Bay (bombs, clouds and mines recharge faster), Blast Charges (wider explosions) and Incendiary Mix (fires burn longer). Modules fall under Weapons, Armor, Shields and Specials, plus Salvage. You can spend amber only at the station between runs. The last module earned, Booster Amp, is the dearest: boosters picked for the first time start at level 2, then level 3.
- **Lane Jets** (a ship module, 300 amber, in the shop from the start) gives the ship a second, higher lane: flick up to fly there, out from under your thumb, and down to come back.
- **Music.** The title screen, the station (between runs and while docked) and the training simulation each have a theme, and the shuttle's arrival and the docking have short stings. The tracks were made with Suno and live in `audio/`. There is none during waves, and the sound switch turns it off. The game opens on a "Tap to start" screen, because a phone lets no page play sound before a tap.
- **Cutscenes** are short: leaving the station at the start of a run, the booster shuttle arriving, and docking after a boss. None of them can be skipped. When a boss is destroyed, time slows for about two and a half seconds while it blows apart; the ship cannot be hit while that plays.

## Tuning

All the numbers live in the "game data" section of the script in `index.html`:

- `UNLOCK`: the wave each enemy, and each change to the formation, first appears.
- `ET`: enemy stats.
- `UP`: boosters.
- `CHASE`: the great migration (swarm 9): how long it lasts, how the rays swim, sting and drop amber, their escorts, the glimmers and the herd below.
- `CLUMP`: the moth swarm (swarm 16): how many clumps and moths, their three sizes, those that fly on their own, their paths and spacing, how often they fire, what they leave, and the guests on the swarms round it (`CLUMP.guests`). `MOTH`: how one moth flies and its fan of three.
- `MINES`, `HOUND`, `EAGLE`, `RAIL`, `RELAY`: the Minefield, Fire Drone, Eagle Strike, Rail Cannon and Shield Relay, by level.
- `UPAGAIN`: how often an offer brings back a booster you already have (40% on the first deal).
- `SHOP`, `GROUPS`, `START_MODS` and `UNLOCK_ORDER`: ship modules, their costs and the order they are earned.
- `LANE`: the two lanes (Lane Jets): how high the upper one is and how fast the ship moves between them.
- `SHUTTLE` and `BOSS_EVERY`: when the booster shuttle and the bosses come. `QUIET_EVERY`: how often a wave comes on which nothing fires.
- `ELITE`: how many enemies are elites as the waves go (all of them from wave 38), and what an elite pays.
- `SCRAP_RATE`: one number that scales every enemy's chance to drop amber (bosses pay in full).
- `BLAST`: Volatile Payload's reach and strength by level.
- `PAD`: the game controller: stick dead zone and response, menu repeat, the right-stick flick for Burst Thrusters, scrolling, and every rumble pattern (`PAD.rumble`).
- `SPLIT`: Split Barrel by level: how many extra shots, and on which volleys.
- `TOOT`: the Toxic Toot by level: the wait after one cloud has gone before the next, how wide it grows, how fast it floats down the screen (and round again from the top), and how hard and how long its poison works.
- `CLUSTER`: the Cluster Bomb by level: how often, its blast, how many small bombs it throws and how far, their blast, and their shrapnel.
- `ORB`: Ball Lightning by level: how often a ball leaves, how fast it climbs, how often and how far it arcs, how many it strikes at once and how hard.
- `EMP`: the EMP Bomb by level: how often, how far its ring spreads, how long an enemy stays knocked out; and how fast the bomb travels, how near an enemy in flight sets it off, and how long the ring takes to spread.
- `ARC`: the Arc Caster by level: how often it strikes, how far it reaches, how many enemies the bolt jumps through and how hard it hits.
- `BURST`: Burst Thrusters: how far the ship warps forward and back, how it drifts home, and what counts as a flick.
- `WARPH`: the warp: Side Thrusters' sideways flick jump, the quarter second untouchable it and Burst Thrusters give, and Burst Thrusters' recharge.
- `SWAY`: how a boss's sweep across the top varies its pace, its reach and its direction.
- `BOSSES`: the bosses in the order they take turns. `CUBE`, `WARDEN`, `SIEGE`, `TRIAD` and `FINAL`: each later boss's numbers.
- `SKIP_SCRAP`: amber for passing up a booster.
- `SWARM`: how big the formation grows, and the reinforcements (from which waves, how thin the formation gets first, how much comes back).
- `LATCH`: the latcher's fuse, what counts as shaking it off or slamming it off, and how many there are.
- `ESCORT`: how often a stronger enemy takes mites with it when it dives, how many, and where they fly.
- `ATTACK`: the roll for how a diving enemy goes (alone, escort, wedge, pincer), and the wedge's and pincer's sizes, waves and lines.
- `MUSIC`: the music files, their volumes, and the fade and crossfade times.
- `SIM`: the simulation after a boss (the paths, the stages, the timing and what it pays).
- `CLEAR`: the seconds of quiet after a wave (3) and after a boss (2).
- `ENTER`: how much faster enemies fly into the formation each wave, and the limit.
- `FINALE`: a boss's death scene (length, how slow, how often the follow-up blasts come).

`recalc()` turns upgrades into ship stats, and `buildWave()` builds each formation. Cutscene timings are in `CUTS`.

## Development

There is no build for the game. Edit `index.html` and open it in a browser.

```
cd tools && npm install
node smoke.js [screenshot-dir]   # the quick tier in a headless phone browser (about 100 s; --all for every group); exits 1 on failure
node smoke.js --only core,intro  # only some groups; --list names them
node shots.js <dir> "gfx=high"   # fixed pictures for judging the look by eye
node artifact.js [out.html]      # the copy of the game published as a claude.ai artifact
node portraits.js                # re-renders the enemy pictures for the guide
node look.js <out> [views]        # the quick camera for graphics work: the same views every run, for before and after
node menus.js <out> [names]       # pictures of every menu, card, toast and HUD state
./icon.sh                        # takes the home-screen icon (icons/) from the game's own models; needs ffmpeg
node build-three.js              # rebuilds vendor/three.min.js (after changing three-entry.js or the three.js version)
node upgrade-guide.js            # rewrites the booster and ship module guide from the game's tables
node stamp.js [--check]          # writes the build stamp (const BUILD) in index.html; run it before every push to main
```

The look is lacquered war machines lit by a near star, over a painted deep-space sky: one warm key light, lacquer and metal that mirror a small room of light panels, shots, blasts, beams and clouds drawn by small shaders, glow on chosen objects only (bloom), then tone-mapping. `CLAUDE.md` explains the drawing steps and the rules for adding to them; `.claude/skills/swarmfall-graphics/` explains how to change the look.

- `artifacts/enemy-guide/` is the source of the enemy guide page.
- `artifacts/upgrade-guide/` is the booster and ship module guide, written by `tools/upgrade-guide.js`. Do not edit it by hand.
- `CLAUDE.md` has the code map and conventions.
- `docs/design-log.md` has the history of the design: what the owner asked for, what was tried, and where the numbers came from.
- `.claude/skills/swarmfall-dev/` has the change, test and publish workflow.
- `.claude/skills/swarmfall-graphics/` has how the look works and how to change it.
