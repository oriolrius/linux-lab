#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Oriol Rius
#
# The videos of the docs site are not in git (about 200 MB). docs/.docs/media.sha256
# names them, with their checksums; this script puts them in
# docs/.docs/public/media/, where the site's pages expect them. Their posters,
# captions and chapter files are small and stay in git.
#
#   media.sh fetch     get the files that are missing or differ, then check all (default)
#   media.sh check     check the files against media.sha256
#   media.sh update    write media.sha256 from the files present (after a new video)
#
# Settings (environment):
#   MEDIA_SRC    where the files come from: a directory, or a base URL
#                (default: the public site, https://linuxlab.oriolrius.me/media)
#   MEDIA_DEST   where they go (default: public/media next to this script)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
list=$here/media.sha256
src=${MEDIA_SRC:-https://linuxlab.oriolrius.me/media}
dest=${MEDIA_DEST:-$here/public/media}

ok() { (cd "$dest" && printf '%s  %s\n' "$1" "$2" | sha256sum -c --quiet - >/dev/null 2>&1); }

case "${1:-fetch}" in
fetch)
	mkdir -p "$dest"
	while read -r sum name; do
		[ -n "$name" ] || continue
		if [ -f "$dest/$name" ] && ok "$sum" "$name"; then continue; fi
		case "$src" in
		http://*|https://*) echo "media.sh: fetching $name"; curl -fsSL --retry 3 -o "$dest/$name.part" "${src%/}/$name" ;;
		*)
			if [ "$(cd "$src" && pwd)" = "$(cd "$dest" && pwd)" ]; then echo "media.sh: $name is missing or differs in $dest" >&2; exit 1; fi
			cp "$src/$name" "$dest/$name.part" ;;
		esac
		mv "$dest/$name.part" "$dest/$name"
		ok "$sum" "$name" || { echo "media.sh: $name from $src does not match media.sha256" >&2; exit 1; }
	done < "$list"
	;;
check)
	(cd "$dest" && sha256sum -c --quiet "$list")
	;;
update)
	(cd "$dest" && sha256sum -- *.mp4) > "$list"
	cat "$list"
	;;
*) echo "usage: media.sh [fetch|check|update]" >&2; exit 2 ;;
esac
