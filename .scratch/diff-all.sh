#!/bin/bash
# Extract provenance line from every built page and snapshot current counts
cd ~/telfer-wiki
for d in dist/people/*/; do
  slug=$(basename "$d")
  f="$d/index.html"
  [ -f "$f" ] || continue
  # grab the data-provenance line text
  grep -o 'data-provenance>[^<]*' "$f" 2>/dev/null | sed "s|^data-provenance>|RAW|" | head -1 | sed "s|^|$slug\t|"
done
