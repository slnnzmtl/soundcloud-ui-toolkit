#!/usr/bin/env bash
# Build the Chrome Web Store promo pack: three screenshots and the video.
#   ./scripts/promo/build.sh                everything
#   ./scripts/promo/build.sh screenshots    only the screenshots
#   ./scripts/promo/build.sh video          only the video
# Output: dist/promo/pack/. See scripts/promo/README.md.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$ROOT/dist/promo"
WHAT="${1:-all}"

case "$WHAT" in
  all | screenshots | video) ;;
  *) echo "Usage: $0 [all|screenshots|video]" >&2; exit 2 ;;
esac

mkdir -p "$WORK/pack"
# SoundCloud's page is fetched once; delete dist/promo/page to get it again.
[ -f "$WORK/page/page.html" ] || node "$HERE/capture-page.mjs"
node "$HERE/build-stage.mjs"
node "$HERE/covers.mjs"
python3 "$HERE/song.py"

if [ "$WHAT" != video ]; then
  node "$HERE/screenshots.mjs"
  python3 "$HERE/compose.py" --screenshots
fi

if [ "$WHAT" != screenshots ]; then
  LENGTH="$(python3 -c "import json; print(json.load(open('$HERE/scenes.json'))['end'])")"
  FPS="$(python3 -c "import json; print(json.load(open('$HERE/scenes.json'))['fps'])")"
  FADE="$(python3 -c "print($LENGTH - 1)")"
  node "$HERE/captions.mjs"
  node "$HERE/record.mjs"
  python3 "$HERE/compose.py"
  # -3.8 dB brings the song to about -14 LUFS, the level YouTube plays at.
  ffmpeg -v error -y -framerate "$FPS" -i "$WORK/out/%05d.jpg" -i "$WORK/song.wav" -t "$LENGTH" \
    -vf "scale=out_color_matrix=bt709:out_range=tv" \
    -c:v libx264 -preset medium -crf 20 -maxrate 9M -bufsize 18M -pix_fmt yuv420p \
    -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
    -af "volume=-3.8dB,afade=t=out:st=$FADE:d=1" -c:a aac -b:a 192k \
    -movflags +faststart "$WORK/pack/promo-video.mp4"
fi

ls -l "$WORK/pack"
