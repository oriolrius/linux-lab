# syntax=docker/dockerfile:1.7
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# The documentation site (docs/, undocs: a Nitro Node server), for a deployment that serves
# its own copy. The diagrams are the committed SVG files (docs/.docs/diagrams/render.sh makes
# them); the videos are not in git (docs/.docs/media.sh fetches them before the build).
# Build context: docs (docker build -f deploy/docs.Dockerfile docs).
# The base image is pinned by digest, the same one in each stage: Dependabot proposes the new tag and
# digest (.github/dependabot.yml).

FROM node:24.24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:24.24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /src/.output ./.output
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
