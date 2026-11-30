#!/usr/bin/env bash
# Builds e2e/fixtures/just-echo-sample.mp4 for e2e/just-echo-redesign.spec.ts.
# Downloads the 5 sample-kit clips and joins them into one small video (about 3.8 min).
# The output is gitignored. Safe to re-run: it exits early when the file exists.
set -euo pipefail

BASE="https://pub-bc72363fb930414c8b918114a1f133af.r2.dev/sample-kit/week-186"
OUT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/just-echo-sample.mp4"

if [ -s "$OUT" ] && [ "${1:-}" != "--force" ]; then
  echo "Already exists: $OUT (pass --force to rebuild)"
  exit 0
fi

command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 1; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

: > "$TMP/list.txt"
for i in 1 2 3 4 5; do
  curl -fsSL "$BASE/clip-$i.mp4" -o "$TMP/in-$i.mp4"
  # Normalize every clip to the same size, rate and audio format so the concat is clean.
  ffmpeg -y -loglevel error -i "$TMP/in-$i.mp4" \
    -vf "scale=-2:540,fps=30,format=yuv420p" \
    -c:v libx264 -preset veryfast -crf 30 -maxrate 700k -bufsize 1400k \
    -c:a aac -b:a 64k -ar 44100 -ac 1 "$TMP/n-$i.mp4"
  echo "file '$TMP/n-$i.mp4'" >> "$TMP/list.txt"
done

ffmpeg -y -loglevel error -f concat -safe 0 -i "$TMP/list.txt" -c copy -movflags +faststart "$TMP/out.mp4"
mv "$TMP/out.mp4" "$OUT"
echo "Wrote $OUT"
