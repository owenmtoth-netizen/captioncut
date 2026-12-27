#!/usr/bin/env bash
# Generates the synthetic test video used by tests/e2e.mjs.
# Usage: npm run test:video   (or: bash scripts/make-test-video.sh [output.mp4])
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$ROOT/test-assets/test-video.mp4}"
DURATION="${TEST_VIDEO_SECONDS:-76}"

mkdir -p "$(dirname "$OUT")"

ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "testsrc2=size=640x360:rate=30:duration=${DURATION}" \
  -f lavfi -i "sine=frequency=330:sample_rate=48000:duration=${DURATION}" \
  -filter_complex "[1:a]volume=0.15[a]" \
  -map 0:v -map "[a]" \
  -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p \
  -c:a aac -b:a 96k -ar 48000 -ac 2 \
  -t "${DURATION}" -movflags +faststart "$OUT"

echo "Created $OUT (${DURATION}s, 640x360, H.264 + AAC)"
