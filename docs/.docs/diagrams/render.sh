#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Oriol Rius
#
# Renders the PlantUML diagrams of the docs site with a PlantUML render service:
# PLANTUML_API_BASE is its base URL, and it answers POST <base>/api/v1/render
# with {source, format} in JSON (format svg or png).
#   ./render.sh              every *.puml (not the theme)
#   ./render.sh systems.puml only these
# The server cannot read local files, so the theme's !include is inlined.
# Output: ../public/diagrams/<name>.svg (the page shows it, without the copy of
# the source that PlantUML embeds) and <name>.png in $PREVIEW_DIR (default
# /tmp), to look at it. Needs curl, jq and sed.
set -euo pipefail
cd "$(dirname "$0")"
API=${PLANTUML_API_BASE:?set PLANTUML_API_BASE to the base URL of a PlantUML render service}
OUT=../public/diagrams
PREVIEW_DIR=${PREVIEW_DIR:-/tmp}
THEME=puml-theme-oriolrius.puml
mkdir -p "$OUT"
[ $# -gt 0 ] || set -- $(ls *.puml | grep -v "^$THEME$")
for f in "$@"; do
  name=${f%.puml}
  src=$(awk -v t="$THEME" '$0 == "!include " t { while ((getline l < t) > 0) print l; next } { print }' "$f")
  for fmt in svg png; do
    dest="$OUT/$name.svg"; [ $fmt = png ] && dest="$PREVIEW_DIR/$name.png"
    jq -n --arg s "$src" --arg f "$fmt" '{source: $s, format: $f}' |
      curl -fsS -X POST "$API/api/v1/render" -H 'content-type: application/json' --data-binary @- -o "$dest"
  done
  # PlantUML puts the whole source (with the inlined theme) into the SVG: take it out.
  sed -i -E 's/<\?plantuml(-src)? [^?]*\?>//g' "$OUT/$name.svg"
  echo "ok $OUT/$name.svg"
done
