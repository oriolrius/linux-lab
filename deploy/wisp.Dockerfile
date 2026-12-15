# syntax=docker/dockerfile:1.7
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# Origin-guarded Wisp proxy (deploy/wisp/server.mjs). Build context: deploy/wisp
# The base image is pinned by digest: Dependabot proposes the new tag and digest (.github/dependabot.yml).
FROM node:24.23-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ENV NODE_ENV=production PORT=5001 HOST=0.0.0.0
WORKDIR /app
# The mode of each file is set here: the files of a checkout have the modes that the builder's
# umask gave them, and Node stops when the user of the image cannot read package.json.
COPY --chmod=644 package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --chmod=644 server.mjs ./
USER node
EXPOSE 5001
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD node -e "fetch('http://127.0.0.1:5001/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
