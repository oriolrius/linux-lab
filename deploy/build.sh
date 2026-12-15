#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# Build the images of a deployment: web (the page), wisp (the Wisp proxy), backoffice and docs.
# Arguments: the images to build (web wisp backoffice docs); none: all of them. Prints their names.
# A clean tree builds from a detached worktree of HEAD, so commits made meanwhile (other sessions)
# do not reach the images. Tag: <upstream release>-<commit>[-<TAG_SUFFIX>], with -dirty for a
# tree with changes.
#
# Settings (environment):
#   REGISTRY       registry and namespace of the images, for example registry.example.com/lab;
#                  required with PUSH=1. Without it the images are local: <IMAGE_PREFIX>-<name>:<tag>.
#   IMAGE_PREFIX   <REGISTRY>/<IMAGE_PREFIX>-<name>:<tag> (default linux-lab)
#   TAG_SUFFIX     added to the tag after the commit (the revision of a deployment's own files)
#   BRAND          a brand pack directory for the page and the backoffice (deploy/README.md, Brand
#                  packs); default: the packs in the tree
#   KW_DESKTOP_THEME KW_APPS KW_TAILNET KW_WISP KW_PRESENCE KW_STUDENT
#                  the page's build settings (deploy/web.Dockerfile has the defaults)
#   MEDIA_SRC      where the docs site's videos come from (docs/.docs/media.sh)
#   PUSH=1         push the images
#   IMAGE_SOURCE   the source repository's URL, as the images' label org.opencontainers.image.source
set -euo pipefail
images=${*:-web wisp backoffice docs}
for i in $images; do case $i in web|wisp|backoffice|docs) ;; *) echo "unknown image: $i" >&2; exit 2 ;; esac; done
cd "$(dirname "$0")/.."
top=$PWD
prefix=${IMAGE_PREFIX:-linux-lab}
if [ "${PUSH:-0}" = 1 ] && [ -z "${REGISTRY:-}" ]; then echo "build.sh: PUSH=1 needs REGISTRY" >&2; exit 2; fi
name() { printf '%s%s-%s:%s\n' "${REGISTRY:+$REGISTRY/}" "$prefix" "$1" "$tag"; }
brand=()
labels=()
if [ -n "${IMAGE_SOURCE:-}" ]; then labels=(--label "org.opencontainers.image.source=$IMAGE_SOURCE"); fi
if [ -n "${BRAND:-}" ]; then
	brand_dir=$(cd "$BRAND" && pwd)
	brand=(--build-context "brand=$brand_dir")
fi
release=$(sed -n 's/^ARG UNKERNEL_RELEASE=//p' deploy/web.Dockerfile)
commit=$(git rev-parse HEAD)
src=.
if git diff --quiet HEAD; then
	tag="${release}-${commit:0:7}${TAG_SUFFIX:+-$TAG_SUFFIX}"
	src=$(mktemp -d)
	trap 'git -C "$top" worktree remove --force "$src"' EXIT
	git worktree add -q --detach "$src" "$commit"
	[ -d deploy/distro ] && cp -a deploy/distro "$src/deploy/"
else
	tag="${release}-${commit:0:7}${TAG_SUFFIX:+-$TAG_SUFFIX}-dirty"
fi
# The page's version (KW_VERSION) and the backoffice's (VERSION): the console-v* release, with how far past it and -dirty, else the short commit.
version=$(git -C "$src" describe --tags --match 'console-v*' --dirty 2>/dev/null | sed 's/^console-//' || true)
version=${version:-${commit:0:7}}
cd "$src"
# The page's build settings that are set in the environment, as build args.
args=()
for v in KW_DESKTOP_THEME KW_APPS KW_TAILNET KW_WISP KW_PRESENCE KW_STUDENT; do
	if [ -n "${!v+x}" ]; then args+=(--build-arg "$v=${!v}"); fi
done
build() {
	case $1 in
	web)
		deploy/distro.sh   # deploy/distro/: the Debian image and distros.json (checked)
		docker build -f deploy/web.Dockerfile --build-context distro=deploy/distro "${brand[@]}" "${labels[@]}" "${args[@]}" --build-arg KW_VERSION="$version" -t "$(name web)" . ;;
	wisp) docker build -f deploy/wisp.Dockerfile "${labels[@]}" -t "$(name wisp)" deploy/wisp ;;
	backoffice) docker build "${brand[@]}" "${labels[@]}" --build-arg VERSION="$version" -t "$(name backoffice)" backoffice ;;
	docs)
		# The videos are not in git: from MEDIA_SRC, else this checkout's copies, else the public site.
		if [ -z "${MEDIA_SRC:-}" ] && ls "$top"/docs/.docs/public/media/*.mp4 >/dev/null 2>&1; then export MEDIA_SRC="$top/docs/.docs/public/media"; fi
		docs/.docs/media.sh fetch
		docker build -f deploy/docs.Dockerfile "${labels[@]}" -t "$(name docs)" docs ;;
	esac
}
for i in $images; do build "$i"; done
if [ "${PUSH:-0}" = 1 ]; then
	for i in $images; do docker push -q "$(name "$i")"; done
fi
for i in $images; do name "$i"; done
