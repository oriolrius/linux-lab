# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Oriol Rius
# Backoffice image: Vue 3 page (web/) built with Node, embedded in a static Go binary; ffmpeg remuxes
# the desktop recordings (desktop.go). The AWS Innovation Sandbox sign-in (isb_login.go) uses the Lightpanda
# sidecar of the stack (ISB_CDP_URL), so the image has no browser.
# The base images are pinned by digest: Dependabot proposes the new tags and digests (.github/dependabot.yml).

# The page's brand pack (web/vite.config.ts): the Linux Lab pack of the repository. A build context named
# brand takes the place of this stage, so another pack needs no change here:
#   docker build --build-context brand=<pack directory> .
FROM scratch AS brand
COPY web/src/brand/ /

FROM node:24.23-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
COPY --from=brand / /brand/
ENV BRAND_DIR=/brand
# The release shown under the product name (deploy/build.sh: git describe of the console-v* tags).
ARG VERSION=dev
ENV VITE_VERSION=$VERSION
RUN npm run build

FROM golang:1.26-bookworm@sha256:3b99e9aac875be108f84977411858dff8155b1ee26f154a4c025139f7b3353ff AS go
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY --from=web /web/dist web/dist
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /backoffice .

FROM alpine:3.25@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk add --no-cache ffmpeg ca-certificates tzdata
COPY --from=go /backoffice /backoffice
USER 65532:65532
EXPOSE 8080 8081
ENTRYPOINT ["/backoffice"]
