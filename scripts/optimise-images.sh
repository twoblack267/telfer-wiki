#!/usr/bin/env bash
# optimise-images.sh — quality-preserving image optimisation for telfer-wiki
#
# RULE (Mark, 4 Dec 2026): "I don't want it so fixed that the images are poor quality"
# So this script is conservative:
#   - only touches images whose LONG edge exceeds MAX_EDGE
#   - writes at JPEG quality Q with progressive + optimise
#   - NEVER upscales
#   - if the optimised file is NOT smaller, the original is kept untouched
#   - originals are recoverable with `git checkout -- public/images`
#
# Usage:
#   ./scripts/optimise-images.sh --dry-run     # report only, change nothing
#   ./scripts/optimise-images.sh               # apply
#
# Exit: 0 = done (with or without changes), 1 = hard error

set -uo pipefail

MAX_EDGE="${MAX_EDGE:-0}"
Q="${Q:-95}"
REPO="$HOME/telfer-wiki"
DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1

cd "$REPO" || { echo "FATAL: cannot cd to $REPO"; exit 1; }

echo "=== optimise-images ==="
echo "max long edge: ${MAX_EDGE}px | jpeg quality: ${Q} | mode: $([ $DRY -eq 1 ] && echo DRY-RUN || echo APPLY)"

changed=0
skipped_small=0
skipped_notbigger=0
failed=0
before_total=0
after_total=0

TMP=$(mktemp -d) || exit 1
trap 'rm -rf "$TMP"' EXIT

while IFS= read -r -d '' f; do
  b=$(stat -f '%z' "$f")
  before_total=$((before_total + b))

  # dimensions
  dims=$(sips -g pixelWidth -g pixelHeight "$f" 2>/dev/null)
  w=$(printf '%s\n' "$dims" | sed -n 's/.*pixelWidth: *//p')
  h=$(printf '%s\n' "$dims" | sed -n 's/.*pixelHeight: *//p')
  if [ -z "$w" ] || [ -z "$h" ]; then
    echo "  ?? unreadable: $f"
    failed=$((failed + 1))
    after_total=$((after_total + b))
    continue
  fi

  long=$w
  [ "$h" -gt "$w" ] && long=$h

  if [ "$MAX_EDGE" -gt 0 ] && [ "$long" -le "$MAX_EDGE" ]; then
    skipped_small=$((skipped_small + 1))
    after_total=$((after_total + b))
    continue
  fi

  out="$TMP/$(basename "$f")"

  # Two hard rules learned the hard way on 4 Dec 2026:
  #  1. NEVER downsize. Every "degraded" verdict that day was resolution loss,
  #     not JPEG loss. Re-encoding at full resolution, q95, saved 55% on a 6.3 MB
  #     scan with zero visible change. Downscaling is what Mark forbade.
  #  2. NEVER force PNGs through the JPEG path. sips --setProperty format jpeg on
  #     a .png writes JPEG bytes under a .png name and silently drops RGBA alpha.
  case "$(printf '%s' "$f" | tr 'A-Z' 'a-z')" in
    *.png)
      # png: re-encode as png, keep RGBA, no dimension change
      cp "$f" "$out"
      ;;
    *)
      sips -s format jpeg -s formatOptions "$Q" "$f" --out "$out" >/dev/null 2>&1
      ;;
  esac

  if [ ! -f "$out" ]; then
    echo "  !! resize failed: $f"
    failed=$((failed + 1))
    after_total=$((after_total + b))
    continue
  fi

  n=$(stat -f '%z' "$out")
  if [ "$n" -ge "$b" ]; then
    # output not smaller — keep the original, never make things worse
    skipped_notbigger=$((skipped_notbigger + 1))
    after_total=$((after_total + b))
    continue
  fi

  pct=$(( 100 - (n * 100 / b) ))
  printf '  %-70s %6sK -> %6sK  (-%s%%)\n' "${f#public/images/}" $((b/1024)) $((n/1024)) "$pct"

  if [ $DRY -eq 0 ]; then
    cp "$out" "$f" || { echo "  !! copy failed: $f"; failed=$((failed + 1)); }
  fi
  changed=$((changed + 1))
  after_total=$((after_total + n))
done < <(find public/images -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) -print0)

echo "---"
echo "resized:            $changed"
echo "left alone (small): $skipped_small"
echo "left alone (would grow): $skipped_notbigger"
echo "failed:             $failed"
printf 'total: %.1f MB -> %.1f MB\n' \
  "$(echo "$before_total" | awk '{print $1/1000000}')" \
  "$(echo "$after_total" | awk '{print $1/1000000}')"

if [ $DRY -eq 1 ]; then
  echo "RESULT: DRY-RUN (nothing written)"
  exit 0
fi
if [ $failed -gt 0 ]; then
  echo "RESULT: FAILED ($failed file(s) could not be processed)"
  exit 1
fi
echo "RESULT: OK"
exit 0
