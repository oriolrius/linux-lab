#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Oriol Rius
#
# Builds the docs site as static files, for GitHub Pages or any static host.
# Output: docs/.output/public. Needs Node 24 (Node 22 loses the section titles)
# and the docs dependencies (pnpm install in docs/).
#
# Usage: docs/.docs/static/build.sh [--domain docs.example.com]
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
docs=$(cd "$here/../.." && pwd)

major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 24 ]; then
  echo "build.sh: Node 24 or newer is needed (found $(node --version))" >&2
  exit 1
fi

cd "$docs"
NITRO_PRESET=static ./node_modules/.bin/undocs build
node "$here/finish.mjs" "$docs/.output/public" "$docs/.config/docs.yaml" "$@"
