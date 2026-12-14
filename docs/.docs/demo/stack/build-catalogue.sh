#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# Builds the demo's page image (stack item W8): a commit of this repository with
# deploy/web.Dockerfile and its build arguments, but KW_APPS empty, so the launcher has
# every app group (web/vite.config.ts), and with the catalogue-*.patch files of this
# directory applied when the commit lacks them (fixes that a release lacked; the version
# label stays the commit's). KW_TAILNET is a placeholder: proxy.mjs puts the stack's tailnet
# in its place. Local only (not pushed): the image below, which compose.yaml uses. It needs
# the Debian image of that commit in deploy/distro/ (deploy/distro.sh fetches it). About 10 min.
#
#   ./build-catalogue.sh [REF]
#
# REF: the commit to build (default: $LLDEMO_WEB_REF, else HEAD). The takes used the tag
# console-v1.20.1. LLDEMO_WEB_IMAGE: the image's name (default as in compose.yaml).
set -euo pipefail
ref=${1:-${LLDEMO_WEB_REF:-HEAD}}
image=${LLDEMO_WEB_IMAGE:-lldemo/linux-lab-web:catalogue}
# A login server, a key and an exit node in the form of KW_TAILNET; the key is not a real one.
tailnet="https://ts.campus.example:4764 mkey:$(printf '%064d' 0) lab-exit"
here=$(cd "$(dirname "$0")" && pwd)
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
git -C "$root" rev-parse --verify --quiet "$ref^{commit}" >/dev/null || { echo "build-catalogue.sh: no commit \"$ref\" in this repository" >&2; exit 1; }
src=$(mktemp -d)
trap 'git -C "$root" worktree remove --force "$src"' EXIT
git -C "$root" worktree add -q --detach "$src" "$ref"
patches=
for p in "$here"/catalogue-*.patch; do
	[ -e "$p" ] || continue
	# A patch that applies in reverse is in the commit already.
	if git -C "$src" apply --reverse --check "$p" 2>/dev/null; then continue; fi
	git -C "$src" apply "$p"
	patches="$patches$(basename "$p") "
done
want=$(cat "$src/deploy/distro.version")
if [ -s "$root/deploy/distro/debian.erofs" ] && [ "$(cat "$root/deploy/distro.version")" = "$want" ]; then
	cp -a "$root/deploy/distro" "$src/deploy/"
fi
cd "$src"
deploy/distro.sh   # checks deploy/distro/ (fetches it when it is missing)
# The console-v* release of the commit, else its short hash (as deploy/build.sh).
version=$(git describe --tags --match 'console-v*' 2>/dev/null | sed 's/^console-//' || true)
version=${version:-$(git rev-parse --short HEAD)}
docker buildx build --builder default --load -f deploy/web.Dockerfile --build-context distro=deploy/distro \
	--build-arg KW_VERSION="$version" --build-arg KW_APPS= --build-arg KW_TAILNET="$tailnet" -t "$image" .
patches=${patches% }
echo "$image ($version, all app groups, patches applied: ${patches:-none})"
