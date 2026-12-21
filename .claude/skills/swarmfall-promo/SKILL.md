---
name: swarmfall-promo
description: Make a high-energy promo or trailer video for Swarmfall (a booster pack, a new enemy or boss, an update, the game itself) from real gameplay, with an announcer voiceover, music and sound effects from ElevenLabs, and punchy animated text synced to the voice. Use when the owner asks for a promo, trailer, ad, sales pitch or hype video.
---

# Making a Swarmfall promo video

The first one was "Uncle Bob's Booster Pack" (2026-11-28): 41 seconds, vertical, five boosters, an infomercial
announcer, and the owner called it "incredible". `examples/uncle-bob/spec.json` is that video, whole. `examples/general/spec.json` is the
general 31-second trailer: the swarm, one-hit danger, boosters, a latcher clamping on, three bosses, a boss blowing up
into its scrap shower, and the close. Start every new promo by copying whichever is closer.

How it works:

- **Footage** is real gameplay, recorded by `scripts/capture.js` in headless Chromium. The game's clock is stepped by
  hand at 30 frames a second of game time, so the footage is smooth however slowly software WebGL draws. The ship
  can't be hurt and weaves across the screen on its own.
- **Text** is an HTML page (`scripts/template.html`) laid over each frame and photographed by `scripts/compose.js`.
  Text pops in big, overshoots, shakes, pulses, and fades out when its segment ends. There is a white flash and a
  push-in on every cut.
- **Sound**: the voice, music and sound effects come from ElevenLabs, the only audio service the owner wants used. The
  word timings that come back with the voiceover decide where every cut and every word on screen lands. You write cues such as `{"cue": "Sentry"}` in the spec, never times you worked out by
  hand. (The two example videos were made before this, with another service: their `align.json` is in an older format
  that `compose.js` still reads.)

Video is 720×1280, 30 fps, H.264 + AAC. Everything goes in the scratchpad (a work directory). Commit only the spec
and alignment of a promo worth keeping as an example, never frames or audio.

## Steps (about 10 minutes from start to finish)

### 1. Write the script and the spec

Copy `examples/uncle-bob/spec.json` to the work directory and change it:

- **`voice.script`**: about 40 seconds read fast. Shape: a hook ("Pilots! Tired of getting swarmed?"), then the name
  ("Introducing… the X!"), one line per item (its name, then one punchy line about what it does), "and of course… the
  one… the only…" for the best item, then the close ("Get it while it's hot! Swarmfall. Play now!"). Write names in
  CAPITALS to have them shouted. The voice model also performs tags in square brackets, placed right before the words
  they colour: `[excited]`, `[shouting]`, `[dramatically]`, `[laughs]`, `[short pause]`. One every sentence or two is
  plenty. The examples' scripts have none: add some.
- **`voice.style`** and **`voice.gender`** describe the announcer. Nothing reads them automatically: they are what you
  search for when picking the voice in step 2. Note the one you used as `voice.voice_id`.
- **`scenes`**: one capture per shot. `up` takes booster ids and levels (the `id`s in `UP` in `index.html`). The owner
  may use their own name for a booster: work out which one they mean, and tell them. For example, "toxic toot" was
  Confusion Gas (`gas`), "arc ball" was Ball Lightning (`orb`), and "arc cluster" was taken to be the Arc Caster
  (`arc`). For each scene also set:
  - **`wave`**:
    - 9 is busy and colourful, and good for most boosters.
    - 5 is calmer: the Sentry Satellite showed best there.
    - 15 or later for the big finale.
    - **Avoid 7, 13, 19, 25, 31, 37 unless you want a boss**: those are boss waves.
  - `dive: true` makes enemies dive often.
  - **`chase: true`** steers the ship under the lowest diver. Short-reach boosters need it (the Arc Caster); without it
    the bolt fired once in nine seconds.
  - `setup` is a JS string run once the wave has started, with `s = window.__swarmfall`, for anything else (for
    example `"s.LATCH.chance = 0.4"`).
  - **`god: true`** makes the ship unhittable the test bench's way instead of by blinking. A latcher can't clamp onto
    a blinking ship, so the latcher shot needs it.
  - `setup` may also set `window.__extra = (s, frame) => {...}`, which then runs every frame. The general example
    uses it to send latchers at the ship, and to drop a boss's health so it blows up on camera.
  - `frames` defaults to 270 (9 s). `warm` (default 150) is how many frames to play first, so the formation has flown
    in.
- **`segments`**: one per shot, in order.
  - The first starts at 0. Each later one has `start: {"cue": "..."}`, the word in the voiceover where it cuts in.
  - `f0` is the first footage frame to use: skip dull openings and start where the booster is busy.
  - `dim` (0 to 1) darkens the footage under a title.
  - `pops` are the pieces of text.
- **A pop**:
  - **Where and what:**
    - `html` is the text.
    - `top` is in pixels on a 360×640 page.
    - `cls` is the style: `big` (white), `gold`, `green`, `pink`, `sub` (small plain text), `badge` (a yellow tag),
      or `stamp` (a round seal on the right).
    - `size` is the font size in px. `style` adds extra CSS, for example `left:40px;right:auto` to place one off
      centre.
  - **When:** `at` and `until` are seconds after the segment starts, or `{"cue": "word", "plus": 0.1}`. Without
    `until`, a pop stays to the end of its segment.
  - **Motion:**
    - `from` is the scale it pops in from (2.4 by default; below 1 grows it in).
    - `shake`, `pulse` and `rot` add a shake, a throb and a spin-in.
    - `float: true` drifts up and fades, for emoji smoke.
  - **Rules for text:**
    - Keep it inside 360 px wide (about 13 Bungee capitals at size 36).
    - Keep the top 60 px clear for the game's HUD.
    - Leave the middle of the screen to the action.
- **How cues match:** a cue is matched letter by letter against the voiceover with spaces and punctuation removed, so
  `"theuncle"` and `"The Uncle"` are the same cue. A segment's cue is looked for after the previous segment's start,
  and a pop's after its own segment's start, so a word that is said twice is not a problem.

### 2. Make the audio with ElevenLabs (it runs while you record)

(Written 2026-12-21 from the tools' own descriptions and the results of earlier runs in the owner's account. No promo
has been made this way yet: correct anything here that turns out different.)

Load the tools with ToolSearch (all start with `mcp__ElevenLabs__`): `account_get_usage`, `creative_list_voices`,
`creative_create_flow`, `creative_generate_speech`, `creative_generate_in_flow`, `creative_get_flow_run_status`,
and for step 9 `creative_add_flow_asset_node` and `creative_transcribe_audio`. If a model id or setting below is refused, look it up with
`creative_get_flow_node_types` and `creative_get_model_schema`.

1. **Pick the voice:** `creative_list_voices` with `languages: ["en"]`, `gender` from `voice.gender`, and a short
   `search` such as "movie trailer announcer". `descriptives` (`hyped`, `excited`, `intense`) and `use_cases`
   (`advertisement`) narrow it. On 2026-12-21 that search gave "Guy - Upbeat TV Radio
   Announcer" (the infomercial kind) and "Atlas - The Epic Voice" (the movie trailer kind). Always take the `voice_id`
   from a search, never from memory. The voice matters as much as the script.
2. **Make one flow** for the promo with `creative_create_flow`, and pass its `flow_id` to every call below, so
   everything is in one place and a take can be transcribed if need be.
3. **Price it:** make the calls in 4 with `estimate_only: true` and compare the total with what `account_get_usage` says
   is left (`character_limit` minus `character_count`). If it doesn't fit, stop and tell the owner. For scale, from
   earlier runs: one speech take of 1000 characters cost 500 credits (two takes are the default), 80 seconds of music
   900, and transcribing 57 seconds 315.
4. **Generate**, all in one go:
   - **Voice:** `creative_generate_speech` with `prompt` set to `voice.script`, `model_id: "eleven_v4"` and the
     `voice_id`. It makes two takes.
   - **Music:** `creative_generate_in_flow` with `node_type: "music"`, `model_id: "eleven_music_v2_5"`, `prompt` set to
     `music.style`, `generations_count: 1`, and `model_parameters: {"instrumental": true, "lyrics_type":
     "instrumental", "duration_seconds": <music.duration>}`. Without those settings the music may come with singing.
   - **Sounds:** `creative_generate_in_flow` once for each entry in `sounds`, with `node_type: "sfx"`,
     `model_id: "eleven_text_to_sound_v3"`, the entry's text as `prompt` (450 characters at most, one sound each) and
     `generations_count: 1`. If the length matters, add `model_parameters: {"duration_seconds": 2}` (0.5 to 30).
5. **Wait:** each call returns at once with `session_ids`. Ask `creative_get_flow_run_status` (with the `flow_id` and
   those `session_ids`), waiting `poll_after_seconds` between calls, until `all_completed` or `has_failures`. **Never
   send a generation again to retry or to check on it: that makes and charges for another.**
6. **Download:** `curl` each `download_url` in `generation_links` (on `elevenlabsusercontent.com`) into the work
   directory under the names the spec uses (`vo.mp3`, `music.mp3`, ...). Quote the URL. Links expire: ask for the
   status again to get fresh ones. If that host is blocked, use `fallback_download_url`.
7. **Choose the voice take.** You can't hear it, and nothing in the result says how it sounds. Measure both files
   (`ffprobe` for length, `ffmpeg -i vo.mp3 -af ebur128 -f null -` for loudness) and take the faster, louder one unless
   it is cut short (a rule of thumb, not tried yet); or send both to the owner and let them pick. If both drag, add
   energy with tags or another voice, and say that it costs another generation.
8. **Word timings** come with the voiceover, at no extra cost. In the finished speech run's status, find the entry of
   `media` whose `generation_id` is the chosen take. Its `words` are
   `[{"text": "Nosedive!", "type": "word", "start": 0.16, "end": 1.12}, ...]`, in seconds, in the script's own spelling.
   Save them as `align.json` in the work directory, either as returned or as `[["word", start], ...]`. There is no
   download link for them, so write the file from the result. Tags are in the list too (`"[long"`, `"pause]"`): leave
   them, `compose.js` skips them.
9. **Only if `words` is missing, or a cut lands off its word:** transcribe the take, which costs credits. Put it on the
   flow with `creative_add_flow_asset_node` (`modality: "audio"`, its `generation_id`), then call
   `creative_transcribe_audio` with the `flow_id`, `connect_from: [<the node id it returned>]` and
   `model_id: "eleven_scribe_v1"`. Wait as in 5, then `curl` the `words_download_url` in `transcripts[0]` to
   `align.json`, as it is (`{"words": [...]}`, the same kind of entries). This lists what was *heard*, so check it
   against the script: a made-up name may be spelled another way ("bollie" came back as "bally"), and a number may be a
   digit. Correct the `text` of such a word and leave its times alone.

A cue takes the start of the word it begins in.

### 3. Record the footage (start it in the background as soon as the spec's scenes are written)

```
node .claude/skills/swarmfall-promo/scripts/capture.js <work>/spec.json <work>          # every scene, 4 at a time
node .claude/skills/swarmfall-promo/scripts/capture.js <work>/spec.json <work> arc gas  # only these
```

This takes about a minute per scene. It writes `<work>/frames/<scene>/` and a contact sheet per scene,
`<work>/sheet_<scene>.jpg`. **Look at every contact sheet**: the booster must be visibly doing its thing. If it isn't,
change the scene (wave, `chase`, `dive`, a higher level) and record that scene again.

### 4. Put it together

```
node .claude/skills/swarmfall-promo/scripts/compose.js <work>/spec.json <work>
```

This takes about 2 minutes for 40 seconds of video.

1. It prints the timeline (also saved in `<work>/timeline.txt`). Check that each cut lands on its booster's name.
2. It warns if a segment runs past its footage; the last frame then holds. Fix that with a lower `f0` or more
   `frames`.
3. It writes `<work>/sheet_comp.jpg`, the middle of every segment side by side. **Look at it**: text cut off, text
   overlapping, text over the HUD.
4. It mixes the audio and writes `<work>/<out>`.

To rebuild after changing only the text, run it again: no new recording is needed. After changing only volumes or
sound effects, `--mix-only` rebuilds in seconds. `--frames-only` skips the mix.

To check a moment closely: `ffmpeg -ss 37.5 -i <video> -frames:v 1 x.jpg`, then Read it.

### 5. Hand it over

Send the MP4 with SendUserFile (`display: "render"`). In the reply, say:

- what is in it, second by second;
- where the audio came from (ElevenLabs, and which voice) and what it cost in credits (each generation's `price` in the
  run status);
- any name you guessed (like "arc cluster");
- that the scratchpad can be cleared, so they should save the video somewhere else to keep it.

Don't commit the video or push anything unless the owner asks.

## Mix levels that worked

The voice at 1.5, the music at 0.32 (fading in over 0.3 s and out over the last 1.7 s), sound effects at 0.9, and a
limiter at 0.95. The voiceover starts 0.5 s in (`voDelay`), so the first word isn't clipped.

## Ideas that fit the format

- A new enemy or boss: capture it with `setup` (for example `s.spawnEnemy('latcher', null, null, {x: 180, y: 300})`)
  or on its boss wave.
- "Uncle Bob approved", a price tag, or "LIMITED TIME!" in `stamp` or `badge` pops.
- Emoji floats for the gag item.
- One finale scene with everything fitted.
