// Writes artifacts/upgrade-guide/index.html: every booster and every ship module, with its numbers.
//   node tools/upgrade-guide.js
// Names, descriptions, levels, costs, the order modules are earned and the booster odds are read from the
// tables in index.html, so the page cannot list something the game does not have. The "numbers" line under
// each card is written by hand in NOTES below from recalc() and the code that uses each upgrade. When you
// change what an upgrade does, change its note here too, then run this again and republish the page.
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const table = name => { const m = src.match(new RegExp('const ' + name + ' = (\\[[\\s\\S]*?\\n?\\]);')); if (!m) throw new Error('cannot find ' + name + ' in index.html'); return (0, eval)('(' + m[1] + ')'); };
globalThis.HULL_UPGRADES = +src.match(/\bHULL_UPGRADES = (\d+)/)[1];   // the UP table names it
const UP = table('UP'), SHOP = table('SHOP'), GROUPS = table('GROUPS'), START_MODS = table('START_MODS'), UNLOCK_ORDER = table('UNLOCK_ORDER'), RARITY = table('RARITY');
const CATEGORY = (0, eval)('(' + src.match(/const CATEGORY = (\{[^}]*\});/)[1] + ')');
const num = name => +src.match(new RegExp('\\b' + name + ' = (\\d+)'))[1];
const BOSS_EVERY = num('BOSS_EVERY'), SKIP_SCRAP = num('SKIP_SCRAP');
const SHUTTLE = (0, eval)('(' + src.match(/const SHUTTLE = (\{[^}]*\})/)[1] + ')');   // the waves the booster shuttle follows
// the odds line in rollCards(): [common, rare, prototype] weights for the booster after a boss, Head Start, and the shuttle
const UPAGAIN = table('UPAGAIN'), again = i => Math.round(100 * UPAGAIN[i]) + '%';   // the chance one card upgrades a booster you have
const W = src.match(/kind === 'boss' \? \[(\d+), (\d+), (\d+)\] : kind === 'head' \? \[(\d+), (\d+), (\d+)\] : (?:kind === 'start' \? \[\d+, \d+, \d+\] : )?\[(\d+), (\d+), (\d+) \+ Math\.min\((\d+), G\.wave\)\]/);
if (!W) throw new Error('the odds line in rollCards() has changed: update the pattern in tools/upgrade-guide.js');
const w = W.slice(1).map(Number), shuttleW = wave => [w[6], w[7], w[8] + Math.min(w[9], wave)];
const pct = ws => { const t = ws[0] + ws[1] + ws[2]; return ws.map(x => x ? Math.round(100 * x / t) + '%' : 'never'); };

// What each one does, in numbers. One entry for every id in UP and SHOP; the script stops if one is missing.
const NOTES = {
  // boosters
  rapid: 'Each level adds 20% of your base fire rate. A new ship fires 2.75 volleys a second; all 8 levels make that 7.2.',
  heavy: 'A shot does 10. Level 1 adds 25% of your base damage, level 2 makes that 33%, level 3 makes it 50%.',
  thrust: 'Each level adds 15% steering speed (all 4: 60% quicker). Flick your thumb quickly sideways to warp 90 units that way (a quarter of the field), untouchable for a quarter of a second: enough to cross a beam. It recharges in 3 seconds, then 2.6, 2.2 and 1.8 by level. Not while a latcher is clamped on. A little rocket on each side of the nose shows that it is fitted: lit when the warp is ready, dark while it recharges. (Keys: Q and E. Controller: flick the right stick sideways.)',
  plate: 'Each level adds 1 hull and repairs 1 on the spot. A ship can add 2 hull at the most, counting the station\'s Reinforced Hull: with that fitted, one Hull Plate is the limit; without it, two.',
  velocity: 'Each level adds 25% shot speed and 10% damage. All 4 double shot speed and add 40% damage.',
  magnet: 'Pickup reach grows from 42 to 102, 162, then 222: about five times as far at level 3.',
  patch: 'Repairs 2 hull now and nothing else. Only offered while your hull is damaged. No limit on how often.',
  twin: 'Level 1: every 3rd volley fires 1 extra shot. Level 2: every 2nd volley fires 1 extra. Level 3: every volley fires 1 extra, so the ship fires 2 solid shots a volley. The Split Barrel ship module (three levels, bought at the station) starts each run at that level, and the booster adds to it, up to level 3 in all.',
  pierce: 'Each level lets a shot pass through 1 more enemy, up to 3. A shot bounces (Ricochet) only after its passes are used up.',
  shield: 'The first level gives a shield that absorbs one hit and comes back after 15 seconds. Each level after that takes 3.5 seconds off, as does owning the Aegis Generator module. Recharge never drops below 4 seconds.',
  drone: 'Each level adds 1 drone, up to 3 drones counting the Drone Bay module. A drone fires every 1.4 seconds for half your shot damage. Its shots fly 1.5 times as fast as yours and leave aimed at the nearest enemy above the drone, a little ahead of where it is going (never more than about 57 degrees from straight up; straight up with nothing to aim at), and still bend gently toward an enemy just ahead of them in flight (1.4 radians a second, 1.6 and 1.8 with more drones).',
  crit: 'Each level adds 15%: 60% of shots at level 4. A critical shot does 2.5× damage. Homing missiles never crit.',
  blast: 'One destroyed enemy in four explodes. The blast damages everything within 40, 45, then 50 units, for 50%, 60%, then 75% of your shot damage. An enemy destroyed by a blast does not explode itself, so one kill never sets off a chain.',
  rico: 'Each level is 1 bounce: each time it hits, there is a 50% chance the shot glances off (otherwise it is spent), at an angle with a little randomness, like a ball off a wall, and may hit another enemy in its way (it does not aim). Up to 2 bounces per shot; a bounced shot does half damage.',
  flame: 'Every 7 seconds, then every 5.5, then every 4, the ship lobs a cloud of flame into the open lanes ahead of it, below the parked enemies. It hangs for 4.5 seconds. An enemy that flies through it burns while inside and for 3 seconds after, trailing flame and losing 6% of its full health a second (9% at level 2, 12% at level 3). Burning never takes an enemy below a tenth of its health: it weakens, your shots finish. Bosses burn at an eighth of that rate.',
  gas: 'Every 7 seconds, then every 5.5, then every 4, the ship lobs a gas cloud into the open lanes ahead of it, below the parked enemies. It hangs for 4.5 seconds. An enemy that flies through it is confused for 5 seconds: it gets no new weapon, but breaks off, chases the enemy furthest from it and rams it. The rammer is destroyed and its target loses half its health (3% for a boss). If the 5 seconds run out first it flies back to its place. Bosses and lancers cannot be confused.',
  dash: 'A quick flick of the thumb up the screen warps the ship 110 units forward, about a seventh of the way up the field; a flick down warps it 48 back, as far as it can go and stay on the screen. It is untouchable for a quarter of a second as it goes. The burst and that protection recharge together in 3 seconds, and it cannot burst again before then. Two little rockets beside the engines show that it is fitted: lit when it is ready, dark while it recharges. With Lane Jets a flick that changes lanes always works, and is untouchable only when recharged. It holds there a moment, then drifts home by itself. On a keyboard: the up and down arrows, or W and S.',
  sentry: 'The ship sets a satellite down 150 units ahead of it. It fires at the nearest enemy about twice a second (1.8, 2.2, then 2.6 shots a second) for 60% of your shot damage. It lasts 9, 11, then 13 seconds, takes 2, 3, then 4 enemy shots (a missile counts as two, and an enemy flying into it destroys it), and stops the shots that hit it. At level 3 its shots home slightly like the Wing Drone\'s, bending toward an enemy just ahead. Nine seconds after it is gone, the next one deploys.',
  beam: 'A drone flies off your right wing. It only takes enemies in flight: one that has left the formation, or anything a boss lets loose. It takes missiles too, and burns one out of the air in about a third of a second. It never takes a boss, nor an enemy sitting in its place, and never a latcher that has clamped onto your ship. It picks the nearest and holds a thin yellow beam on it until that enemy is destroyed or goes back to its place, then rests for two seconds and moves to the next. The beam sets the enemy alight, and the fire does the damage: 0.9, 1.3, then 1.7 times your shot damage every second, and for 2 seconds more if the beam loses it.',
  scav: 'Each level adds 50%: double amber at level 2. It multiplies with the Salvage Rig module.',
  missile: 'One missile in the air at a time. Once it has gone off, the next follows 1.5 seconds later, then 1, then half a second. Each does 2× your shot damage to its target and half of that to enemies close by.',
  arc: 'About every 2 seconds, if an enemy is within 220 units of the ship (about a third of the way up the field), lightning strikes the nearest and jumps to the nearest to that, and on: up to 3 enemies, each within 95 units of the last, for 2.5× your shot damage each, so a mite or a wasp goes in one. Level 2: 4 enemies, 240 units, 3× damage, a little quicker. Level 3: 5 enemies, 260 units, 3.5×, every 1.6 seconds. While nothing is in reach it sparks at the nose of the ship. On the first swarm or two little comes close enough for it; from about swarm 5 it fires every few seconds. The formation is never in reach: it works on what comes down at you. It will not strike a latcher that has clamped onto the ship.',
  toot: 'A foul cloud puffs out of the back of your ship and swells to 55 units. It floats down off the bottom of the screen, comes back in at the top, and floats down the field in the lane you were in when you let it go, thinning out well before it reaches the bottom again: about eight seconds in all. One at a time: the next comes 5 seconds after it has gone. An enemy in it is poisoned: it loses 0.3 shots of health a second while it is in the cloud and for 1.5 seconds after, and the poison can finish it off. Bosses too. Level 2: 62 units, 0.4 shots a second. Level 3: 70 units, 0.5 shots a second.',
  mine: 'The ship sends up a pod, every 14 seconds at the soonest, straight up from where you are. It climbs until its highest mine will sit right under the lowest row that still has an enemy in it, spins up and flings out 5 mines in a ring. An enemy in flight that comes close to a live mine sets it off, and so does a boss: the blast reaches 46 units and does 4 shots of damage. Your own shots pass through them, and one mine never sets off another. They sink very slowly down the screen, and turn red where they can reach you: touching a red one costs you a hit, or your shield. A warp takes you through. They fizzle out when the swarm is cleared. The next pod waits until every mine of the last one is gone. Level 2: every 12 seconds, 6 mines, 51 units, 4.5 shots. Level 3: every 10 seconds, 7 mines, 56 units, 5 shots.',
  hound: 'A small drone that keeps beside you and crosses to whichever side the enemy is on. When an enemy in flight comes near, it darts out up to 44 units from its place to meet it and breathes fire about 100 units far: up to 2 seconds at a time, then up to 2 seconds of rest. The flame opens into a cone and does 0.6 shots of damage a second. Everything inside it is set on fire, and loses 0.9 shots a second for 3 seconds more, wherever it goes. That can finish it off, but not at once: a mite may still ram you. It does not add up, but it burns alongside a Flame Cloud or a Laser Drone. A boss takes half. It leaves missiles alone, and a latcher that has clamped on has to be shaken off. Level 2: 108 units, half as wide again, 1.35 shots a second for 3.25 seconds, a shorter rest. Level 3: 116 units, twice as wide, 1.8 shots a second for 3.5 seconds, a shorter rest still.',
  cluster: 'Every 10 seconds the ship sends a bomb out, slowly, toward the thickest part of the swarm. It bursts when it gets there, or sooner if it runs into a boss or an enemy in flight. The blast reaches 55 units and does 3.5 shots of damage. It throws 4 small bombs out all round, about 70 units; half a second later they go off one after another, a moment apart, each with a small blast of its own (30 units, 1.5 shots) and 6 pieces of shrapnel. A piece flies about 115 units and does three quarters of a shot of damage to the first enemy it hits. Blasts also destroy missiles. Level 2: every 9 seconds, 4.25 shots, 5 small bombs with 7 pieces each. Level 3: every 8 seconds, 5 shots, 6 small bombs with 8 pieces each.',
  orb: 'Every 7 seconds the ship lets go a ball of lightning. It climbs straight up the field from where the ship was, slowly (about seven seconds to the top), and is not aimed, so stand under what you want it to pass. Every 0.75 seconds it arcs to the nearest thing within 95 units: an enemy or a boss takes one shot of damage, a missile is destroyed. Level 2: every 6.5 seconds, an arc every 0.6 seconds, 105 units, 1.15 times a shot. Level 3: every 6 seconds, an arc every 0.5 seconds, and each arc strikes the two nearest at once, 115 units, 1.25 times a shot. Never a latcher that has clamped onto your ship.',
  eagle: 'About every 18 seconds a fighter crosses the screen from one side and lays 3 bombs in a line through the band with the most enemies in it, sitting or flying; against a boss, across the boss. The bombs go off one after another behind it. Each reaches 25 units and does 1.25 times your shot damage, and no enemy is caught by more than one of them. They destroy missiles too. With hardly anybody to bomb it waits a few seconds for more, and it never bombs close to your ship. Nothing can hit the fighter. Level 2: every 16 seconds, 1.5×. Level 3: every 14 seconds, 4 bombs, 1.75×.',
  rail: 'A light gathers at your ship\'s nose for 6 seconds. A rising sound starts half a second before the cannon is ready, so you can line it up. Then it fires by itself the moment something is straight ahead of you: one bolt, about as wide as the ship, up through everything to the top. The first enemy it meets takes 6 times your shot damage, and each one after takes 70% of what the last one took, never less than 30% of the first. A boss takes the whole of it, once. Missiles in its way are destroyed. Level 2: 5 seconds, 8×. Level 3: 4 seconds, 10×. A shield, a shell or a Triad\'s guard that stops your shots stops this too.',
  relay: 'When enemy fire is on its way to you, a beacon flies up ahead of your ship and opens a half dome over it, open at the bottom, 54 units to each side, for 4 seconds. Enemy shots, darts and missiles stop at its skin; your own shots pass out. It stays where it opened, so steer back under it. It does not stop beams, or an enemy that flies into you, or a latcher, and it lands to one side of a lane that a beam or a charge has marked. The next is ready 12 seconds after it closes. Level 2: 59 units, 5 seconds, ready again after 10. Level 3: 64 units, 6 seconds, ready again after 8. In its last second and a half it ticks and flashes three times while its bright rim burns down to the top. It closes when the swarm is cleared.',
  emp: 'Every 9 seconds the ship sends a bomb out, slowly, toward wherever its ring would catch the most enemies. It bursts when it gets there, or sooner if an enemy in flight comes within 40 units of it. A ring then spreads 100 units from it over about a second. Every enemy the ring reaches, or that flies into it while it spreads, is knocked out for 3 seconds: it cannot fire or steer and drifts the way it was going, and one sitting in the formation cannot fire or leave to dive. Missiles it reaches fly straight on. Level 2: every 8 seconds, 120 units, 4 seconds. Level 3: every 7 seconds, 140 units, 5 seconds. A knocked-out enemy still hurts if it drifts into you. Bosses are not affected.',
  chain: 'Each level adds 20%: 60% of hits at level 3. The lightning jumps to up to 2 enemies near the one you hit, for 70% of the shot\'s damage each.',
  over: 'Each level: +40% fire rate, +20% damage, and 1 less hull. Only offered while you have more than 1 hull.',
  slow: 'Each level slows enemy shots by 20%: 40% slower at level 2.',
  nova: 'When your hull takes a hit, time slows and a blast ring sweeps out and wipes out every enemy and every enemy shot in a circle round the ship (225 units out from the ship at level 1, 285 at level 2), ships a boss has just let loose included. A boss in the circle takes 45 damage per level. A latcher clamped onto you stays: only shaking gets it off.',
  // ship modules
  'm:dmg': '+10% damage per level: +50% with all 5.',
  'm:rate': '+6% fire rate per level: +30% with all 5.',
  'm:speed': '+8% bullet speed per level: +40% with all 5.',
  'm:twin': 'Start each run with the Split Barrel booster already at level 1, 2 or 3. The booster adds to it, up to level 3 in all.',
  'm:hull': '+1 hull: a new ship takes 1 hit and the 2nd ends the run. It has a single level. A ship can add 2 hull at the most, so one more can come from a Hull Plate booster.',
  'm:revive': 'The blow that would end the run leaves you on 1 hull instead, untouchable for 2.5 seconds, and clears a circle round the ship (285 units): enemies and shots in it are destroyed, and a boss in it takes 80 damage.',
  'm:shield': 'The same shield as the Aegis Shell booster. With both, the recharge is 3.5 seconds shorter.',
  'm:charge': 'Recharge speed goes up 15%, 30% and 45% over the base at levels 1, 2 and 3: the 15-second recharge becomes about 13, 11.5 and 10.3 seconds.',
  'm:drone': 'One drone from the first swarm. It fires fast, aimed shots every 1.4 seconds for half your shot damage. Wing Drone boosters add more, up to 3.',
  'm:missile': 'A homing missile from the first swarm, one at a time: the next follows 1.5 seconds after the last has gone off. It counts as the first of Seeker Pod\'s three levels, so boosters shorten the wait to 1 second, then half a second.',
  'm:scrap': '+20%, then +30%, then +40% amber in total at levels 1, 2 and 3.',
  'm:magnet': 'Pickup reach grows from 42 to 64, then 86.',
  'm:reroll': 'Each level is 1 more reroll per run. A reroll deals three new cards of the same kind of offer, and the chance that one of them upgrades a booster you already have goes up to ' + again(1) + ', then ' + again(2) + ' on a second reroll of the same offer.',
  'm:head': 'A free booster before the first swarm. ' + (() => { const p = pct(w.slice(3, 6)); return p[0] + ' of the cards are common and ' + p[1] + ' rare; never a prototype.'; })(),
  'm:lanes': 'Gives your ship a second, higher lane, clear of your thumb. Flick up to fly up to it and flick down to come back. (Keys: up and down.) With Burst Thrusters, a flick the way you already are is a burst.',
  'm:simrate': 'Only for the training simulation after a boss: your ship fires 10% faster there, 15% with the second level and 20% with the third. It does nothing in a run.',
  'm:charges': 'Blasts reach 10%, 20% and 30% further at levels 1, 2 and 3; their damage stays the same. It covers the Cluster Bomb and its small bombs, Eagle Strike\'s bombs, mines, Volatile Payload, Seeker Pod\'s missiles and the EMP Bomb\'s ring. Nothing that can hurt you grows: a red mine is no easier to touch.',
  'm:mix': 'Fires last 20%, 40% and 60% longer at levels 1, 2 and 3. It covers the Fire Drone, the Flame Cloud and the Laser Drone. The Flame Cloud still never finishes an enemy off.',
  'm:bay': 'The wait for the next one is 9%, 17% and 23% shorter at levels 1, 2 and 3 (10%, 20% and 30% faster). It covers the EMP Bomb, Cluster Bomb, Eagle Strike, Minefield, Ball Lightning, Flame Cloud, Confusion Gas, Toxic Toot and Sentry Satellite. Not your guns, drones, Seeker Pod or thrusters.',
  'm:amp': 'A booster you pick for the first time in a run goes in at level 2, or level 3 with both levels, never past its top level. Picking it again adds 1 as usual. Every pick counts: the shuttle, the rare booster after a boss, Head Start and a zone\'s starting picks (which take the higher of the two). Hull Plate still stops at 2 hull upgrades. The last module the station fits, and the dearest.',
};
for (const u of UP) if (!NOTES[u.id]) throw new Error('no note for booster ' + u.id);
for (const m of SHOP) if (!NOTES['m:' + m.id]) throw new Error('no note for module ' + m.id);
for (const id of START_MODS.concat(UNLOCK_ORDER)) if (!SHOP.find(m => m.id === id)) throw new Error('unknown module in unlock order: ' + id);
if (START_MODS.length + UNLOCK_ORDER.length !== SHOP.length) throw new Error('START_MODS + UNLOCK_ORDER does not cover SHOP');

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const ord = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const GROUP = {}; for (const g of GROUPS) GROUP[g[0]] = g[1];
const rarClass = ['common', 'rare', 'proto'];

const boosterCard = u => `
        <article class="item ${rarClass[u.r]}" id="booster-${u.id}">
          <div class="top"><h4>${esc(u.n)}</h4><span class="tag">${CATEGORY[u.c]}</span></div>
          <p class="says">${esc(Array.isArray(u.d) ? 'Extra shots on some volleys, then on all: see below.' : u.d)}</p>
          <div class="stats"><span>${RARITY[u.r]}</span><span>${u.max >= 99 ? 'No limit' : 'Up to <b>' + u.max + '</b> ' + (u.max === 1 ? 'level' : 'levels')}</span></div>
          <p class="detail">${esc(NOTES[u.id])}</p>
        </article>`;
const rarityBlurb = ['The everyday picks. Most cards you are offered are these.', 'New weapons and systems. These are what the booster after a boss is mostly made of.', 'The strongest and strangest. Rare early, a little more likely each swarm.'];
const boosters = [0, 1, 2].map(r => { const list = UP.filter(u => u.r === r); return `
    <section class="band ${rarClass[r]}" aria-labelledby="h-r${r}">
      <div class="band-head"><h3 id="h-r${r}">${RARITY[r]}</h3><span>${list.length} boosters</span></div>
      <p class="note">${rarityBlurb[r]}</p>
      <div class="grid">${list.map(boosterCard).join('')}
      </div>
    </section>`; }).join('\n');

const order = START_MODS.map(id => ({ id, core: 0 })).concat(UNLOCK_ORDER.map((id, i) => ({ id, core: i + 1 })));
const moduleCard = ({ id, core }) => { const m = SHOP.find(x => x.id === id), total = m.cost.reduce((a, b) => a + b, 0); return `
      <div class="stop${core ? '' : ' start'}">
        <div class="rail"><div class="mark">${core ? '<small>BOSS</small>' + core : '<small>FROM THE</small>Start'}</div></div>
        <div class="body">
          <article class="item module" id="module-${m.id}">
            <div class="top"><h4>${esc(m.n)}</h4><span class="tag">${GROUP[m.g]}</span></div>
            <p class="says">${esc(Array.isArray(m.d) ? m.d.map((t, i) => 'Level ' + (i + 1) + ': ' + t).join(' ') : m.d)}</p>
            <div class="stats"><span>${core ? 'Fitted after your <b>' + ord(core) + '</b> boss' : 'Fitted on a <b>new ship</b>'}</span><span>${m.cost.length === 1 ? '<b>1</b> level' : '<b>' + m.cost.length + '</b> levels'}</span><span class="gold">◆ <b>${total}</b>${m.cost.length > 1 ? ' in all' : ''}</span></div>
            ${m.cost.length > 1 ? '<ol class="levels" aria-label="Cost of each level">' + m.cost.map((c, i) => '<li><small>Level ' + (i + 1) + '</small>◆ ' + c + '</li>').join('') + '</ol>' : ''}
            <p class="detail">${esc(NOTES['m:' + m.id])}</p>
          </article>
        </div>
      </div>`; };
const allCost = SHOP.reduce((a, m) => a + m.cost.reduce((x, y) => x + y, 0), 0);
const lastSet = SHUTTLE.after[SHUTTLE.after.length - 1], shuttleWaves = [SHUTTLE.after[0], SHUTTLE.after[1], lastSet + SHUTTLE.every];   // the first two, and the first one past wave 10, where the odds stop moving
const oddsRow = (label, sub, ws) => `<tr><th scope="row">${label}<small>${sub}</small></th>${pct(ws).map((p, i) => '<td class="' + rarClass[i] + '">' + p + '</td>').join('')}</tr>`;

const html = `<title>Swarmfall Upgrade Guide</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;700&family=Barlow:wght@400;500;600&display=swap">
<style>
/* Layout: one column in two halves. Boosters sit in three bands, one per rarity, coloured as their cards are in the game. Ship modules hang off a rail in the order the bosses earn them. Written by tools/upgrade-guide.js: edit that, not this file. */
:root{
  --void:#080b1f; --panel:#121844; --panel-hi:#1b2260; --line:#2f3880;
  --ink:#eef0ff; --dim:#a8b0e2;
  --arc:#5fe8ff; --core:#ff4f8b; --gold:#ffc857; --violet:#c79bff;
  --display:'Chakra Petch','Trebuchet MS',system-ui,sans-serif;
  --body:'Barlow','Segoe UI',system-ui,sans-serif;
  color-scheme:dark;
}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--void);color:var(--ink);font:400 16px/1.5 var(--body);-webkit-font-smoothing:antialiased}
.wrap{max-width:760px;margin:0 auto;padding-block:40px 64px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px));display:flex;flex-direction:column;gap:40px}
h1,h2,h3,h4,p,ol{margin:0}
.eyebrow{font:700 .78rem/1 var(--display);letter-spacing:.2em;text-transform:uppercase;color:var(--arc)}
h1{font:700 clamp(2rem,8vw,3rem)/1 var(--display);letter-spacing:.04em;text-wrap:balance}
h1 b{color:var(--gold);font-weight:700}
h2{font:700 1.15rem/1.2 var(--display);letter-spacing:.12em;text-transform:uppercase}
.lede{color:var(--dim);max-width:60ch}
header,.part{display:flex;flex-direction:column;gap:14px}
.part{gap:22px}
.part-head{display:flex;flex-direction:column;gap:10px;border-top:2px solid var(--line);padding-top:22px}
.note{color:var(--dim);font-size:.95rem;max-width:62ch}
.note b{color:var(--ink);font-weight:600}

/* the two kinds, side by side */
.kinds{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}
.kinds div{display:flex;flex-direction:column;gap:8px;padding:16px;background:var(--panel)}
.kinds h3{font:700 1.05rem/1.1 var(--display);letter-spacing:.06em;text-transform:uppercase}
.kinds .b h3{color:var(--arc)} .kinds .m h3{color:var(--gold)}
.kinds p{color:var(--dim);font-size:.95rem}
.kinds a{color:var(--ink)}

/* odds table */
.table-wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{padding:10px 12px;text-align:right;border-bottom:1px solid var(--line)}
thead th{font:700 .72rem/1 var(--display);letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}
th[scope=row]{text-align:left;font:600 1rem/1.25 var(--body)}
th small{display:block;font:400 .85rem/1.3 var(--body);color:var(--dim)}
td{font:700 1.05rem/1 var(--display)}
.common{--tone:var(--ink)} .rare{--tone:var(--arc)} .proto{--tone:var(--gold)}
td.common,td.rare,td.proto,thead th.common,thead th.rare,thead th.proto{color:var(--tone)}

/* rarity bands and cards */
.band{display:flex;flex-direction:column;gap:10px}
.band-head{display:flex;align-items:baseline;gap:12px;border-left:4px solid var(--tone);padding-left:10px}
.band-head h3{font:700 1.3rem/1 var(--display);letter-spacing:.08em;text-transform:uppercase;color:var(--tone)}
.band-head span{font:500 .8rem/1 var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--dim)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:10px}
.item{display:flex;flex-direction:column;gap:9px;padding:14px;background:var(--panel);min-width:0}
.top{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.item h4{font:700 1.2rem/1.1 var(--display);letter-spacing:.03em;color:var(--tone,var(--ink))}
.tag{font:700 .66rem/1 var(--display);letter-spacing:.14em;text-transform:uppercase;color:var(--dim);white-space:nowrap}
.says{font-size:1rem}
.stats{display:flex;flex-wrap:wrap;gap:6px}
.stats span{padding:4px 8px;background:var(--panel-hi);font:500 .78rem/1.2 var(--display);letter-spacing:.04em;color:var(--dim);font-variant-numeric:tabular-nums}
.stats b{color:var(--ink);font-weight:700}
.stats .gold,.stats .gold b{color:var(--gold)}
.detail{color:var(--dim);font-size:.93rem;border-top:1px solid var(--line);padding-top:9px}

/* module rail */
.timeline{display:flex;flex-direction:column}
.stop{display:grid;grid-template-columns:72px minmax(0,1fr);gap:0 16px}
.rail{display:flex;flex-direction:column;align-items:center}
.mark{width:72px;padding:8px 0 7px;text-align:center;background:var(--core);color:#22061a;font:700 1.35rem/1 var(--display);font-variant-numeric:tabular-nums}
.mark small{display:block;margin-bottom:4px;font:700 .58rem/1 var(--display);letter-spacing:.16em}
.stop.start .mark{background:var(--panel-hi);color:var(--ink);font-size:1rem;letter-spacing:.06em;text-transform:uppercase}
.stop.start .mark small{color:var(--dim)}
.rail::after{content:"";flex:1;width:2px;background:var(--line);margin-top:6px}
.stop:last-child .rail::after{background:linear-gradient(var(--line),transparent)}
.body{padding-bottom:18px;min-width:0}
.module h4{color:var(--ink)}
.levels{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:6px}
.levels li{padding:6px 10px 7px;border:1px solid var(--line);font:700 .95rem/1 var(--display);color:var(--gold);font-variant-numeric:tabular-nums}
.levels small{display:block;margin-bottom:4px;font:500 .62rem/1 var(--display);letter-spacing:.12em;text-transform:uppercase;color:var(--dim)}

/* how they add up */
.sums{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 16px;margin:0}
.sums dt,.sums dd{padding:10px 0;border-bottom:1px solid var(--line);margin:0}
.sums dt{font:700 .78rem/1.5 var(--display);letter-spacing:.12em;text-transform:uppercase;color:var(--arc)}
.sums dd{color:var(--dim)} .sums dd b{color:var(--ink);font-weight:600}
footer{color:var(--dim);font-size:.85rem;border-top:1px solid var(--line);padding-top:16px}
a:focus-visible{outline:2px solid var(--gold);outline-offset:2px}

@media (max-width:480px){
  .stop{grid-template-columns:54px minmax(0,1fr);gap:0 12px}
  .mark{width:54px;font-size:1.15rem}
  .stop.start .mark{font-size:.8rem}
  .item{padding:12px}
  th,td{padding:10px 6px}
  thead th{letter-spacing:.06em;font-size:.66rem}
  td{font-size:.95rem}
  .sums{grid-template-columns:minmax(0,1fr)}
  .sums dt{border-bottom:0;padding-bottom:0}
  .sums dd{padding-top:2px}
}
</style>

<div class="wrap">
  <header>
    <p class="eyebrow">Swarmfall · field guide</p>
    <h1>Build the <b>ship</b></h1>
    <p class="lede">Everything that makes your ship stronger: all ${UP.length} boosters and all ${SHOP.length} ship modules, with what each one really does in numbers.</p>
    <div class="kinds">
      <div class="b"><h3>Boosters</h3><p>Last for one run. A shuttle brings a choice of three after swarms ${SHUTTLE.after.slice(0, -1).join(', ')} and ${lastSet}, then after every ${ord(SHUTTLE.every)} swarm (${lastSet + SHUTTLE.every}, ${lastSet + 2 * SHUTTLE.every} and so on), and you get a stronger choice each time you leave the station after a boss. Passing on all three pays ◆ ${SKIP_SCRAP}.</p><p><a href="#boosters">${UP.length} boosters</a></p></div>
      <div class="m"><h3>Ship modules</h3><p>Yours for good. A new ship has ${START_MODS.length}; each boss you destroy for the first time has the next one fitted (beating it again fits nothing). You raise their levels with amber, at the station between runs.</p><p><a href="#modules">${SHOP.length} modules</a></p></div>
    </div>
  </header>

  <section class="part" id="boosters" aria-labelledby="h-boosters">
    <div class="part-head">
      <h2 id="h-boosters">Boosters</h2>
      <p class="note">From a shuttle or after a boss, there is a ${again(0)} chance that one of the three cards upgrades a booster you already picked this run (${again(1)} after one reroll of that offer, ${again(2)} after two), whatever its rarity. The other cards are drawn on their own with the chances below, and the same booster never appears twice in one offer. A booster already at its top level is not offered again. If nothing of the drawn rarity is left, you get a card of another rarity.</p>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th scope="col" style="text-align:left">Chance for each card</th><th scope="col" class="common">${RARITY[0]}</th><th scope="col" class="rare">${RARITY[1]}</th><th scope="col" class="proto">${RARITY[2]}</th></tr></thead>
        <tbody>
          ${shuttleWaves.map((n, i) => oddsRow('Shuttle after swarm&nbsp;' + n + (i === shuttleWaves.length - 1 ? ' and later' : ''), i === 0 ? 'The first one you meet' : i === shuttleWaves.length - 1 ? 'Prototypes stop getting more likely here' : 'Prototypes are creeping up', shuttleW(n))).join('\n          ')}
          ${oddsRow('Leaving the station after a boss', 'After swarms ' + (BOSS_EVERY + 1) + ', ' + (2 * BOSS_EVERY + 1) + ', ' + (3 * BOSS_EVERY + 1) + ' and so on', w.slice(0, 3))}
          ${oddsRow('Head Start', 'The free pick before swarm 1, if you own that module', w.slice(3, 6))}
        </tbody>
      </table>
    </div>
${boosters}
  </section>

  <section class="part" id="modules" aria-labelledby="h-modules">
    <div class="part-head">
      <h2 id="h-modules">Ship modules</h2>
      <p class="note">In the order you get them. Bosses count across all your runs: the first one you ever destroy fits the first module, whichever boss and whichever swarm it was. Buying every level of everything costs <b>◆ ${allCost.toLocaleString('en-US')}</b>.</p>
    </div>
    <div class="timeline">${order.map(moduleCard).join('')}
    </div>
  </section>

  <section class="part" aria-labelledby="h-sums">
    <div class="part-head">
      <h2 id="h-sums">How they add up</h2>
      <p class="note">Modules and boosters that raise the same thing multiply each other.</p>
    </div>
    <dl class="sums">
      <dt>Damage</dt><dd><b>10</b> a shot × Tuned Cannons × Heavy Rounds × Rail Coils × Overdrive</dd>
      <dt>Fire rate</dt><dd><b>2.75</b> volleys a second × Feed Mechanism × Rapid Feed × Overdrive</dd>
      <dt>Shot speed</dt><dd>Mass Driver × Rail Coils</dd>
      <dt>Hull</dt><dd><b>1</b> + Reinforced Hull + Hull Plate − Overdrive, never less than 1</dd>
      <dt>Shield</dt><dd><b>15</b> seconds to recharge, less 3.5 for each shield level past the first (Aegis Generator and Aegis Shell both count), then Fast Recharge makes it 15, 30 or 45% quicker, never under 4</dd>
      <dt>Amber</dt><dd>Salvage Rig × Scavenger, and half as much again on a run started in a hive's second zone, or double in its third</dd>
      <dt>Shots per volley</dt><dd><b>1</b>, plus Split Barrel's extra shots on the volleys its level gives them to</dd>
    </dl>
  </section>

  <footer>Taken from the game's own tables as of its latest version.</footer>
</div>
`;
const out = path.join(__dirname, '..', 'artifacts', 'upgrade-guide', 'index.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
const sprite = src.match(/<symbol id="i-gem"[\s\S]*?<\/symbol>/)[0];   // the money's mark, the game's own (gem()), for every ◆
fs.writeFileSync(out, html.replace(/◆ ?/g, '<svg class="gem" viewBox="0 0 24 24" role="img" aria-label="Amber"><use href="#i-gem"/></svg>').replace('</style>', '.gem{display:inline-block;width:1.04em;height:1.04em;margin-right:.24em;vertical-align:-.15em}</style>').replace('<div', '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' + sprite + '</svg><div'));
console.log('wrote', out, '·', UP.length, 'boosters,', SHOP.length, 'modules, ◆', allCost);
