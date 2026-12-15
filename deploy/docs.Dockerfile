# syntax=docker/dockerfile:1.7
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# The documentation site (docs/, undocs: a Nitro Node server), for a deployment that serves
# its own copy. The diagrams are the committed SVG files (docs/.docs/diagrams/render.sh makes
# them); the videos are not in git (docs/.docs/media.sh fetches them before the build).
# Build context: docs (docker build -f deploy/docs.Dockerfile docs).
# The base image is pinned by digest, the same one in each stage: Dependabot proposes the new tag and
# digest (.github/dependabot.yml).

FROM node:24.23-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:24.23-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /src/.output ./.output
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
