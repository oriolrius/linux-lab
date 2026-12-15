# syntax=docker/dockerfile:1.7
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# The Linux Lab page: the web/ build (Nitro Node server) with the kernel, Alpine image, GL
# renderer and Vulkan translator of a pinned unkernel release and the deployment's Debian image,
# served from the deployment's own origin (mirror.unkernel.dev refuses unknown origins).
# Build from the repository root (deploy/build.sh does):
#   docker build -f deploy/web.Dockerfile --build-context distro=deploy/distro [--build-context brand=<pack>] .
# The base image is pinned by digest, the same one in each stage: Dependabot proposes the new tag and
# digest (.github/dependabot.yml).

FROM node:24.23-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS assets
ARG UNKERNEL_RELEASE=v0.3.0-261208-e33fa0c
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /assets
COPY deploy/release.sha256 ./
RUN set -eu; base="https://github.com/pithings/unkernel/releases/download/${UNKERNEL_RELEASE}"; \
    for f in $(awk '{print $2}' release.sha256); do curl -fsSL --retry 3 -o "$f" "$base/$f"; done; \
    sha256sum -c release.sha256; \
    mkdir -p kernel distros gl vk; \
    mv unkernel.wasm kernel/; mv debian.erofs alpine.erofs distros.json distros/; \
    mv virgl.mjs virgl.wasm gl/; mv kwvk-naga.wasm vk/
# The Debian image (iputils-ping, traceroute and mtr-tiny on top of the release's packages), built
# against the release's kernel bundle, and distros.json with it next to the release's Alpine image:
# the build context `distro` (deploy/build.sh passes deploy/distro/, fetched by deploy/distro.sh),
# checked against deploy/distro.sha256.
COPY deploy/distro.sha256 ./
COPY --from=distro debian.erofs distros.json distros/
RUN cd distros && sha256sum -c ../distro.sha256

# The brand pack of the build (web/vite.config.ts, KW_BRAND): the campus theme's own, unless the
# build context `brand` names another directory.
FROM scratch AS brand
COPY web/src/themes/campus/brand/ /

FROM node:24.23-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
ARG KW_WISP=/wisp/
ARG KW_PRESENCE=/api/presence/
ARG KW_STUDENT=/api/student/
ARG KW_DESKTOP_THEME=campus
# The launcher shows only the System group (Terminal, Web, Settings, System, Docs).
ARG KW_APPS=system
# The release (deploy/build.sh: git describe of the console-v* tags, e.g. v1.0.0).
ARG KW_VERSION=
# The deployment's tailnet: "<login server URL> <mkey:public key of the server> [exit node]"
# (headscale answers the key at GET <login server>/key). Empty: no tailnet. The container's
# environment variable KW_TAILNET, read when it runs, wins over it (web/server/runtime.ts), so one
# image serves any deployment.
ARG KW_TAILNET=
ENV CI=1 KW_LOCAL=0 KW_WISP=${KW_WISP} KW_PRESENCE=${KW_PRESENCE} KW_STUDENT=${KW_STUDENT} KW_DESKTOP_THEME=${KW_DESKTOP_THEME} KW_APPS=${KW_APPS} KW_VERSION=${KW_VERSION} KW_TAILNET="${KW_TAILNET}" \
    KW_KERNEL=/assets/kernel/unkernel.wasm KW_DISTROS=/assets/distros KW_GL=/assets/gl KW_VK=/assets/vk \
    KW_BRAND=/brand
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json web/
RUN pnpm install --frozen-lockfile
COPY . .
COPY --from=assets /assets /assets
COPY --from=brand / /brand/
RUN pnpm -C web build

FROM node:24.23-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /src/web/.output ./.output
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
