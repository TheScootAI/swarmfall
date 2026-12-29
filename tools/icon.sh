#!/bin/bash
# The home-screen icon, taken from the game's own models (the `icon` view in look.js) and cut to the sizes in icons/.
# Run it again when the ship, the wasp or the mite changes. A phone keeps the icon it had when the game was added to it.
set -e; cd "$(dirname "$0")"; t=$(mktemp -d); node look.js "$t" icon
for s in 180:apple-touch-icon 192:icon-192 512:icon-512; do ffmpeg -loglevel error -y -i "$t/icon.png" -vf "scale=${s%%:*}:${s%%:*}:flags=lanczos,format=rgb24" "../icons/${s#*:}.png"; done
rm -r "$t"; ls -l ../icons
