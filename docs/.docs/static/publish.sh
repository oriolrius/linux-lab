#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Oriol Rius
#
# Publishes the docs site's source (docs/ at a commit, default HEAD) to its
# public GitHub repository, whose Actions workflow builds it and deploys it to
# GitHub Pages (https://linuxlab.oriolrius.me).
#
# The copy has docs/ at its root, without .docs/demo (the tooling of the demo
# videos, which the site does not need), with the videos (not in git here:
# .docs/media.sh fetches them), plus the workflow and the README of
# .docs/static/github. Each publication replaces the content of that
# repository with one new commit.
#
# Usage: docs/.docs/static/publish.sh [REV]
# Env:   DOCS_GITHUB_REPO (default oriolrius/linux-lab-docs)
#        DOCS_GITHUB_ACCOUNT (default oriolrius; the gh account that pushes)
#        MEDIA_SRC (where the videos come from; default: this checkout's
#        docs/.docs/public/media when it has them, else the public site)
set -euo pipefail

repo=${DOCS_GITHUB_REPO:-oriolrius/linux-lab-docs}
account=${DOCS_GITHUB_ACCOUNT:-oriolrius}
rev=${1:-HEAD}

here=$(cd "$(dirname "$0")" && pwd)
top=$(git -C "$here" rev-parse --show-toplevel)
sha=$(git -C "$top" rev-parse --short "$rev^{commit}")

GH_TOKEN=$(gh auth token -u "$account")
export GH_TOKEN
login=$(gh api user --jq .login)
if [ "$login" != "$account" ]; then
  echo "publish.sh: the token is for $login, not $account" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git -c credential.helper= -c credential.helper='!gh auth git-credential' \
  clone -q "https://github.com/$repo.git" "$work/repo"
find "$work/repo" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +

git -C "$top" archive "$rev:docs" | tar -x -C "$work/repo"
rm -rf "$work/repo/.docs/demo"
if [ -z "${MEDIA_SRC:-}" ] && ls "$top"/docs/.docs/public/media/*.mp4 >/dev/null 2>&1; then
  export MEDIA_SRC="$top/docs/.docs/public/media"
fi
"$work/repo/.docs/media.sh" fetch
mkdir -p "$work/repo/.github/workflows"
cp "$work/repo/.docs/static/github/workflows/pages.yml" "$work/repo/.github/workflows/pages.yml"
cp "$work/repo/.docs/static/github/README.md" "$work/repo/README.md"

cd "$work/repo"
git add -A
if git diff --cached --quiet; then
  echo "publish.sh: nothing changed since the last publication"
  exit 0
fi
git -c user.name="$(git -C "$top" config user.name)" -c user.email="$(git -C "$top" config user.email)" \
  commit -q -m "Publish the docs site from linux-lab $sha"
git -c credential.helper= -c credential.helper='!gh auth git-credential' \
  push -q origin HEAD:main
echo "publish.sh: published $sha to https://github.com/$repo"
