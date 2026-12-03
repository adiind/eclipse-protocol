#!/bin/bash
# Make one image with the codex CLI (smallest model) and save it into the project.
#
#   tools/img.sh <out-file> "<prompt>" [max-size-px]
#
#   <out-file>     e.g. client/assets/world/coliseum-floor.jpg   (.jpg or .png; use .png only if you need transparency)
#   <prompt>       describe the picture. Say "no text, no letters" unless you want lettering.
#   [max-size-px]  longest side after resize, default 1024 (use 512 for small tiling textures, 2048 for sky panoramas)
#
# Takes about 1 minute per image. Run several in the background at once if you need many.
# The raw full-size PNG is kept next to the output as <out-file>.raw.png only if KEEP_RAW=1.
set -euo pipefail
OUT="$1"; PROMPT="$2"; MAX="${3:-1024}"
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT";; esac
mkdir -p "$(dirname "$OUT")"
WORK="$(mktemp -d /tmp/eclipse-img.XXXXXX)"
( cd "$WORK" && codex exec -m gpt-6-luna -c model_reasoning_effort='"low"' --skip-git-repo-check -s workspace-write \
  "Use your image generation tool to create exactly one image. Image description: ${PROMPT}
After it is generated, copy the resulting PNG file into the current working directory as out.png. Do nothing else. Reply with only the word done." > codex.log 2>&1 ) || { echo "codex failed, see $WORK/codex.log"; tail -5 "$WORK/codex.log"; exit 1; }
[ -f "$WORK/out.png" ] || { echo "no image produced, see $WORK/codex.log"; tail -8 "$WORK/codex.log"; exit 1; }
[ "${KEEP_RAW:-0}" = "1" ] && cp "$WORK/out.png" "$OUT.raw.png"
case "$OUT" in
  *.jpg|*.jpeg) sips -Z "$MAX" -s format jpeg -s formatOptions 82 "$WORK/out.png" --out "$OUT" >/dev/null ;;
  *)            sips -Z "$MAX" "$WORK/out.png" --out "$OUT" >/dev/null ;;
esac
rm -rf "$WORK"
echo "saved $OUT ($(sips -g pixelWidth -g pixelHeight "$OUT" | tail -2 | awk '{print $2}' | paste -sd x -), $(du -h "$OUT" | cut -f1))"
