---
name: swarmfall-graphics
description: How Swarmfall gets its look (three.js r188, WebGL) and how to change it - the camera tool, light, surfaces, kits, effects, sky, readability rules, traps. Use for any change to a model, material, light, glow, effect, explosion, backdrop or docking bay, and when asked to make the game look better.
---

# Making Swarmfall look good

The look: **lacquered war machines lit by a near star, over a painted deep-space sky.** Read the colour rules and the Graphics section in `CLAUDE.md` first; `swarmfall-dev` has the test and ship steps. A big change of look goes on a branch and to the Staging artifact: the owner tries it before it goes live. The look may change freely; the gameplay may not (check: `git diff main` shows no table, timing or hit test changed).

## 1. The camera: look at every change

```
cd tools
node look.js <out>                         # every view, about 30 s on an idle machine
node look.js <out> hive,kills --info       # some views, with draw calls and triangles
node look.js <out> formation --q gfx=low   # quality level 0
node look.js <out> --game /path/old.html   # the same views of another build, for before and after
node look.js <out> --vs <before dir>       # pairs, side by side
```

It fixes the random numbers and moves the clock by hand, so a view is the same moment every time. `zoo`, `poses`, `bossfront`, `kitzoo`, `clamp` are enlarged; `motion` is six frames 1/30 s apart. Take the "before" set before the first edit. A new thing gets a view.

The loop: render, open the pictures, name the worst fault, fix that, render again. Judge at the size a phone shows it (a mite is about 25 px wide), then enlarged. When you think it is finished, give the frames to a fresh subagent with the rules but not your opinion, ask for ranked faults, and take another pass. Two passes are worth it; after that, ask the owner.

## 2. What makes it look expensive, in order of worth

1. **Light, not polygons.** One strong warm key (`sun`, about 3), very little fill (`ambient` 0.28), so every model has a lit side and a dark side. Even light is what made the old look flat.
2. **Something to reflect.** `studio()` builds a small room of light panels and bakes it to `scene.environment`: one big warm panel, a cool strip, a thin line overhead, darkness behind the camera. Metal with nothing to mirror is grey plastic.
3. **Name the material.** Every part of a kit says what it is made of, in its 12th place: `paint`, `shell`, `metal`, `dark`, `glass`, `gem`, `gold`, `lit`, … (`SURF`: metal, rough, own glow, colour at a glancing angle). Two or three materials to a model: a lacquered body, dark metal joints, one small light.
4. **A cool rim** on the edge away from the star (`foeMat`), so a dark model still has an outline against space.
   **The zone's sun** (`STAR`, `zstarStep`; `?stars=off` or the bench's "Sun" switch for the look without it): the sun is never drawn (the owner: "You never see the sun on screen, just the light coming from it"; a disc rising over a planet held across the top was tried and turned down). It stands far off the edge and goes right round the field in a run (`STAR.path`). The backdrop's own drifting planet comes by on the side away from it, big and partly off the edge, one soon after another (`zstarPlanet`), and is backlit through `sunQ`, `night` and `line`: dark, with a thin burning crescent on the edge toward the sun. A zone starts in full daylight, both sides of a hull bright (the owner: "Maybe it starts sunny and then fades?"), and over the swarms up to its boss the far sides darken (`STAR.dusk`, `zstarDusk`: deepest at the last swarm before the boss, softer at the boss, whose whole size must be seen) and the light warms, changed only in the gaps, and each zone has a sun of its own (`STAR.suns`, uniforms only). The scene's `sun` light is moved to that side as well, so highlights agree. The hulls divide into a sun side and a far side in `foeMat` (`STAR_GLSL`): the split comes from where on the model a spot is (the `lean` attribute, vertex place over the model's radius), because seen from above nearly every face looks at the eye and a normal-based term shows nothing at 25 px. Traps met: hull colours there are far over white, so never make the far side by mixing in a little of the sun side (4% of it filled the far side in and the owner saw no light at all for days, while every number was right): make it from the colour brought under white (`sB`), and judge by pixels (the `star` group measures a wasp's two halves); the hull colour there is linear and before tone mapping, so a far side at 36% on screen is `pow(0.36, 2.2)`; a rim term that is not multiplied by the lit side lights the far wing and the divide is gone; raise richness (`rich`) and not white, or pink and red hulls go peach; the crescent must stay a thin line (`STAR.line`) because it drifts behind the rows and red shots, and the planet's dark side needs a hint of surface near it or it reads as a hole; an always-on additive sheet over the sky with noise in it halved the frame rate at level 0 in the tests, and a plain warm wash at the right edge read as brown murk, so nothing is drawn for the sun at all; measure a hull's left half against its right, not top against bottom (wings are brighter than bodies anyway). The pictures of the Console and boosters hush it (`zstarHush`).
5. **Shape before detail.** At 25 px only the silhouette and two values survive. Cut corners (`cutBox`, `prism(points, bevel, ridge)`, `shape()`, `lathe()`) catch a highlight; a plain box, cone or icosahedron looks like a default.
6. **Depth painted in.** `kit(key, parts, ao)` darkens what lies deep in a model. It costs nothing to draw.
7. **Glow last, and little.** Turn bloom off in your head: the picture must stand without it. Only small hot things are on `GLOW`, with a tight halo (`bloomFactors` fall away fast).
8. **A quiet sky.** Its brightest part is darker than any enemy. Detail there is in hue (violet, blue, teal), not in brightness.

## 3. Reading the fight comes first

- Order of loudness: enemy fire, then enemies, then your ship and shots, then pickups, then effects, then scenery. If an effect hides a red ball, the effect is wrong.
- A shot's bright body is exactly as big as what it hits. A dark line round it lifts it off anything behind. Never pulse its size.
- Draw order is set in `FX_ORDER` (clouds, effects, your shots, enemy fire on top), not left to depth.
- Scenery that drifts by must not look like something to dodge: rocks sink into the haze and are darker than any enemy.
- An explosion is a sequence, not a puff: a white flash for two or three frames, a hot ball, sparks stretched along their speed, shards of the thing itself, a thin shockwave, then it is gone in under half a second. The full show is for elites and bosses.

## 4. Effects: how they are built

- Many small things (shots, sparks, shards, missiles) are one instanced mesh each: `quads()`, `lit()`. One draw call however many.
- One big thing (a cloud, a blast, a shockwave) is a sheet with its own shader: `sheetMat()`. They share `FXU` (time, a noise tile, which pass is drawing). Read noise from the tile; do not compute it in the shader.
- `boomFx(x, y, r, colour)` is a blast, `killFx()` an enemy's death. Use them before writing a new one.
- The shockwave bends the picture inside the one final pass (`MIX_SHADER`). Do not add another full-screen pass: on a phone each costs more than all the models.
- Nothing is allocated per frame, and nothing is compiled mid-fight: a new material goes in the list that is compiled at the start.

## 5. The sky and the docking bay

- The sky is painted once into a tile by a costly shader (`skyBake`) and then only scrolled: spend there, not per frame.
- Whatever is painted on the graphics chip (sky, noise tile, `studio()`) must be painted again after `webglcontextrestored`. Test it with `WEBGL_lose_context`.
- The bay's rectangles belong to the page's layout (`bayLayout`); change what is inside them, not where they are.

## 6. Traps met here

- **Names in `geo` are shared by everything.** Two people wrote a shape called `band`; the later one turned the title's ring into a blue wall. Search before naming: `grep -n "'name'" index.html`.
- **First frames lie.** A tool that skips drawing while the page loads also skips the reflections' bake, and every metal goes black. Judge only after the page is fully built.
- **three.js r188**: ambient and hemisphere lights now add a highlight to standard materials, so keep them low beside an environment map; a `LightProbe` no longer lights; the SSAO, SAO, GTAO, SSR and TAA passes are gone. The dithered LOD fade and node materials need WebGPU, which we do not use.
- **A light part shows through whatever covers it** (the glow pass draws glowing things alone). Hide it with `visible`, and never let such a model turn its back.
- **Level 0 is a real look**, with no final pass: check shaders there (`#include <tonemapping_fragment>`, `<colorspace_fragment>`), and check that nothing relies on bloom to be seen.
- **Speed is not measurable here.** Software drawing says which version is slower than which, never what a phone does. Say so, and ask the owner how it runs. `auto` quality only ever steps down and remembers it: before judging the look, the owner sets Graphics to High on the pause screen.
- **A model whose parts move is measured, not reckoned.** The wyrm (weaver) is a head and four pairs of rings that curl (`wyrmLook`), the cubecoon (splitter) two halves that part (`coonLook`), the beetle opens its cases. Each moving part is one more draw (a wyrm is 5, where most enemies are 2), and a pose can reach outside the hit circle where the rest pose does not: drive the motion through its real paths in the page and take the farthest vertex from the model's place. The wyrm also guards itself: `WYRM.lim` shrinks the whole coil when it would reach too far. Give such a model its rest pose when it is built (`partsBuild`), because portraits and the bay build models that the game's motion never touches.
- **Thin lines crawl.** A strand under about a third of a unit is less than a phone's pixel: the cubecoon's silk is a few strands of 0.2 to 0.3 fanned from a tuft, and the Cubecoon's are thicker (0.45 to 0.75) because its quarters are the same model at half the size. Look at six frames 1/60 s apart (`ifly` in `look.js`) before calling it clean.
- **A heavy model makes the tests miss.** Under software drawing every triangle is slow. The first great cubecoon (8,448 triangles) made the `boss-cube` checks fail two runs in three, because a shot set down on a piece had passed it by the next long frame. Count a new model (`e.g.traverse`, index count over 3) against its neighbours before blaming the test: a boss here is about 3,000, an ordinary enemy about 1,000 at the most.
- **Parts that look right alone can fail together.** After merging, render everything again.

## 7. Working in parallel

It split well three ways, one worktree each from a shared first commit holding the light, `SURF` and the camera: models (fable), effects (opus), sky and bay (opus). The orchestrator merges and looks at every sheet. Conflicts came where all three touch: `syncScene`, `killEnemy`, `spawnPick`, the `__swarmfall` line, `look.js`.

## Sources

three.js r188 release notes (github.com/mrdoob/three.js/releases/tag/r188). Stretched instanced sparks: discourse.threejs.org/t/95840. Burning dissolves: tympanus.net/codrops, 17 Feb 2025. Readable colour in arena shooters: "The Color And The Shape" (gamedeveloper.com). Prompting for this kind of work, light and material before geometry: aumentadosco.com/ai-lab/en/threejs-prompt-best-practices.
