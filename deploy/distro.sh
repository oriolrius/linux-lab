#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# deploy/distro/: the deployment's Debian image and its distros.json for the web image
# (deploy/web.Dockerfile), checked against deploy/distro.sha256. A built image can live in a
# generic package registry (Gitea or Forgejo: <host>/api/packages/<owner>/generic/<package>),
# one version for each image: deploy/distro.version (the Debian image's id: its content).
#
#   deploy/distro.sh            fetch them unless deploy/distro/ already has them
#   deploy/distro.sh build      build them: guest/build.sh distro debian in a container (Zig 0.16,
#                               node 24; the package install cached in DISTRO_CACHE)
#                               against the pinned release's kernel bundle, then
#                               distros.json with the release's Alpine entry; writes distro.sha256
#   deploy/distro.sh publish    upload them as that version (after build)
#
# Settings (environment):
#   DISTRO_PACKAGE_URL   the package's URL, without the version; needed to fetch and to publish.
#                        Without it, build the image here (deploy/distro.sh build).
#   DISTRO_TOKEN         the registry's API token, or DISTRO_TOKEN_CMD, a command that prints it
#   DISTRO_CACHE         the install cache (default ~/.cache/linux-lab/debian-install)
set -euo pipefail
cd "$(dirname "$0")/.."
pkg="${DISTRO_PACKAGE_URL:-}/$(cat deploy/distro.version 2>/dev/null || true)"
release=$(sed -n 's/^ARG UNKERNEL_RELEASE=//p' deploy/web.Dockerfile)
up="https://github.com/pithings/unkernel/releases/download/$release"
out=deploy/distro
files="debian.erofs distros.json"

need_pkg() {
	if [ -z "${DISTRO_PACKAGE_URL:-}" ]; then
		echo "distro.sh: deploy/distro/ has no image that matches deploy/distro.sha256. Set DISTRO_PACKAGE_URL to $1 one, or build it: deploy/distro.sh build" >&2
		exit 1
	fi
}
token() {
	if [ -z "${DISTRO_TOKEN:-}" ] && [ -n "${DISTRO_TOKEN_CMD:-}" ]; then
		DISTRO_TOKEN=$(bash -c "$DISTRO_TOKEN_CMD")
	fi
	printf '%s' "${DISTRO_TOKEN:-}"
}
auth() { t=$(token); if [ -n "$t" ]; then printf '%s\n' "Authorization: token $t"; fi; }
check() { (cd "$out" && sha256sum -c --quiet ../distro.sha256); }

case "${1:-fetch}" in
fetch)
	if [ -f "$out/debian.erofs" ] && check 2>/dev/null; then exit 0; fi
	need_pkg fetch
	mkdir -p "$out"
	h=$(auth)
	for f in $files; do curl -fsSL --retry 3 ${h:+-H "$h"} -o "$out/$f" "$pkg/$f"; done
	check
	;;
build)
	work=$(mktemp -d)
	trap 'rm -rf "$work"' EXIT
	mkdir -p "$work/base" "$out"
	curl -fsSL --retry 3 -o "$work/base/unkernel.wasm" "$up/unkernel.wasm"
	curl -fsSL --retry 3 -o "$work/distros.json" "$up/distros.json"
	(cd "$work/base" && grep ' unkernel.wasm$' "$OLDPWD/deploy/release.sha256" | sha256sum -c --quiet)
	(cd "$work" && grep ' distros.json$' "$OLDPWD/deploy/release.sha256" | sha256sum -c --quiet)
	docker build -q -t kw-distro-build - >/dev/null <<'EOF'
FROM node:24-trixie
RUN apt-get update && apt-get install -y --no-install-recommends cpio e2fsprogs zstd xz-utils patch python3 ca-certificates curl && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://ziglang.org/download/0.16.0/zig-x86_64-linux-0.16.0.tar.xz | tar -xJ -C /opt && ln -s /opt/zig-x86_64-linux-0.16.0/zig /usr/local/bin/zig
EOF
	# The install cache (guest/distro/debian/build.sh) outside the worktree, so another worktree finds it.
	cache=${DISTRO_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/linux-lab/debian-install}
	mkdir -p "$cache"
	docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/src" -v "$work/base:/base:ro" -v "$cache:/cache" \
		-e KW_BASE_OUT=/base -e KW_DISTRO_FORMATS=erofs -e KW_DEBIAN_INSTALL_CACHE=/cache -w /src kw-distro-build guest/build.sh distro debian
	cp vendor/build/distro/debian.erofs "$out/"
	# distros.json: the release's, with our Debian entry (same bundle, so the same abi and base).
	uv run --no-project python -I - "$work/distros.json" vendor/build/distro/distros.json "$out/distros.json" <<'EOF'
import json, sys
rel, ours, dst = json.load(open(sys.argv[1])), json.load(open(sys.argv[2])), sys.argv[3]
assert rel["abi"] == ours["abi"] and rel["base"] == ours["base"], (rel["abi"], ours["abi"], rel["base"], ours["base"])
deb = next(d for d in ours["distros"] if d["name"] == "debian")
rel["distros"] = [deb if d["name"] == "debian" else d for d in rel["distros"]]
open(dst, "w").write(json.dumps(rel, indent="\t") + "\n")
EOF
	(cd "$out" && sha256sum $files) > deploy/distro.sha256
	uv run --no-project python -I -c 'import json,sys; print(next(d["image"] for d in json.load(open(sys.argv[1]))["distros"] if d["name"] == "debian"))' "$out/distros.json" > deploy/distro.version
	cat deploy/distro.version deploy/distro.sha256
	;;
publish)
	check
	need_pkg publish
	h=$(auth)
	for f in $files; do curl -fsS ${h:+-H "$h"} --upload-file "$out/$f" "$pkg/$f"; done
	echo "published $(cat deploy/distro.version)"
	;;
*) echo "usage: deploy/distro.sh [fetch|build|publish]" >&2; exit 2 ;;
esac
