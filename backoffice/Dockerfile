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

FROM node:24.24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS web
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

FROM golang:1.26-bookworm@sha256:d82c8c8dab5c865232fec0667bc1d1e7796800739ec1cac0c9ba88dd744adeb0 AS go
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY --from=web /web/dist web/dist
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /backoffice .

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
RUN apk add --no-cache ffmpeg ca-certificates tzdata
COPY --from=go /backoffice /backoffice
USER 65532:65532
EXPOSE 8080 8081
ENTRYPOINT ["/backoffice"]
