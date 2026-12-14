# syntax=docker/dockerfile:1.7
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# Origin-guarded Wisp proxy (deploy/wisp/server.mjs). Build context: deploy/wisp
ARG NODE_IMAGE=node:24.12-bookworm-slim
FROM ${NODE_IMAGE}
ENV NODE_ENV=production PORT=5001 HOST=0.0.0.0
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --chmod=644 server.mjs ./
USER node
EXPOSE 5001
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s CMD node -e "fetch('http://127.0.0.1:5001/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
