<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# Linux Lab local demo stack

A private, local copy of the deployment (deploy/README.md) for product demos and their
recording, with invented personas. Every module of the deployment runs here: the page, Wisp,
the backoffice, asciinema, Kurento with object storage, a LiteLLM, headscale with an exit node,
and a mock of the cloud sandbox. Only one thing leaves the machine: the local LiteLLM sends the
assistant's requests to the owner's gateway with one demo key (see The assistant). Nothing
else contacts a production service. Ports bind 127.0.0.1 only.

The scripts `../record/verify-*.mjs` check each part.

## What runs

| Container | Image | Job |
| --- | --- | --- |
| `lldemo-web` | `LLDEMO_WEB_IMAGE`, default `lldemo/linux-lab-web:catalogue` (`build-catalogue.sh`) | the student's page with the full app catalogue, kernel and Debian image (the takes: console v1.20.1 with the Web window's frame fix) |
| `lldemo-wisp` | `LLDEMO_WISP_IMAGE`, default `lldemo/linux-lab-wisp:local`, running `wisp-demo.mjs` | the guest's network (`/wisp/`); refuses private targets but `llm.campus.example` |
| `lldemo-backoffice` | `LLDEMO_BACKOFFICE_IMAGE`, default `lldemo/linux-lab-backoffice:local`; with `compose.aws.yaml`, `LLDEMO_BACKOFFICE_AWS_IMAGE` (`aws/README.md`) | presence, welcome form, streams, recordings, desktops, keys, tailnet, AWS |
| `lldemo-asciinema`, `lldemo-asciinema-db` | `asciinema-server:20261206`, `postgres:16-bookworm` | terminal streams and recordings |
| `lldemo-kurento` | `kurento/kurento-media-server:7.3.0` | the desktop video (WebRTC) and its recording |
| `lldemo-s3` | `rustfs/rustfs:1.0.4` | object storage of the desktop clips (bucket `LLDEMO_S3_BUCKET`, default `lab-desktops`) |
| `lldemo-litellm`, `lldemo-litellm-db` | `LLDEMO_LITELLM_IMAGE`, default `ghcr.io/berriai/litellm:v1.108.12` (pin the version that your gateway has), `postgres:16-bookworm` | the assistant's LiteLLM (`litellm.yaml`): the students' keys and usage |
| `lldemo-headscale` | `headscale/headscale:v0.29.8` | the tailnet's control server and DERP relay (`headscale/`) |
| `lldemo-ts-exit` | `tailscale/tailscale:v1.106.4` | the exit node `lab-exit` (`exit/firewall.sh`) |
| `lldemo-ts-daniel` | `tailscale/tailscale:v1.106.4` | Daniel's computer on the tailnet (`daniel-laptop`): an HTTP proxy on 127.0.0.1:4765 |
| `lldemo-dns` | `node:24.12-bookworm-slim` running `dns-demo.mjs` | the students' DNS server through the exit node |
| `lldemo-testsrv` | `node:24.12-bookworm-slim` | the test server behind the exit node (`server.campus.example`) |
| `lldemo-docs` | `LLDEMO_DOCS_IMAGE`, default `lldemo/linux-lab-docs:local` | the product's docs site (the backoffice's Docs link) |
| `lldemo-proxy` | `node:24.12-bookworm-slim` running `proxy.mjs` | stands in for oauth2-proxy and Keycloak (below) |
| `lldemo-awssim` | `node:24.12-bookworm-slim` running `aws/mock.mjs` (`compose.aws.yaml`) | the cloud sandbox mock and the backoffice's DNS server, which blocks every AWS host |

The takes ran the Wisp and backoffice images of the release console v1.20.1 and a catalogue
build of that release's page. The
`LLDEMO_*_IMAGE` variables name the images (`../README.md`, Environment); the defaults are
local builds of this repository.

`build-catalogue.sh [REF]` builds the page image from a commit of this repository (default:
the current one) with `deploy/web.Dockerfile` (`KW_APPS=` gives the full catalogue; `KW_TAILNET`
is a placeholder that `proxy.mjs` replaces). It applies the `catalogue-*.patch` files of this
directory first, when the commit lacks them. The takes used the tag `console-v1.20.1` with
`catalogue-credentialless.patch`, the fix of the Web and Docs windows' frames,
which v1.20.1 lacked; the version label stayed v1.20.1. Build the other images from the
repository root:

```sh
docker buildx build --load -f deploy/wisp.Dockerfile -t lldemo/linux-lab-wisp:local deploy/wisp
docker buildx build --load --build-arg VERSION=demo -t lldemo/linux-lab-backoffice:local backoffice
docker buildx build --load -f deploy/docs.Dockerfile -t lldemo/linux-lab-docs:local docs
```

### proxy.mjs

- One port per persona: identity headers on HTTP and WebSockets. Students: `/wisp/` to Wisp,
  `/api/presence/` and `/api/student/` to the backoffice, the rest to the page. Instructor:
  everything to the backoffice.
- Port 8180 (inside the network only): the Keycloak admin API calls of the backoffice and the
  token of its Kurento client. The accounts are the class and `accounts` of `personas.json`
  (20 in all); the class and four accounts have a sign-in session with an invented start.
- Log out (`/oauth2/sign_out` on a student's port) gives a plain "You are signed out" page.
- Changes in the page's HTML, JavaScript and manifest as it serves them (`REWRITES`):
  - the page's tailnet (`KW_TAILNET`) becomes the stack's: `https://ts.campus.example:4764`,
    headscale's key (read from headscale every 30 s), exit node `lab-exit`;
  - the pairs of `PAGE_REWRITES` (`LLDEMO_PAGE_REWRITES`: a JSON list of `["regular
    expression", "replacement"]`, default none), for a page that has a deployment's brand
    pack. In the takes they gave the product its plain name "Linux Lab" and the sign-in text
    "Email code", took the customer's name out of the description, named the desktop theme
    "Campus" in Settings, and put one link to the public docs site in place of the Web
    window's two links to the owner's hosts;
  - the Codewhale provider gets `allow_insecure_http = true` (the local LiteLLM is HTTP).
- More HTTPS ports with the demo certificate (`TLS_LISTENERS`, `TLS_STATIC`): Daniel 4760,
  Lena 4761, Aina 4762 (the same lab name in her own Chrome), the docs site 4763, headscale
  4764 (WebSockets: the control protocol and DERP).

## Personas and URLs

Use `localhost`, not `127.0.0.1`, in a browser: each origin has its own disk. In a browser of
your own, open a persona's URL in a new private window, never in your usual profile.

| Persona or service | URL |
| --- | --- |
| Daniel Reyes, daniel.reyes@campus.example, instructor | http://localhost:4750/ (https://backoffice.campus.example → 4760) |
| Lena Hoffmann, lena.hoffmann@campus.example | http://localhost:4751/ (https://lab.campus.example → 4761) |
| Aina Puig, aina.puig@campus.example | http://localhost:4752/ (https://lab.campus.example → 4762 in her Chrome) |
| Marc Soler, Yuki Tanaka, Omar Haddad | http://localhost:4753/ to :4755/ |
| local LiteLLM (master key in `$LLDEMO_SECRETS/litellm_master_key`) | http://localhost:4756/ |
| S3 store | http://localhost:4757/ |
| backoffice metrics (totals only) | http://localhost:4758/metrics |
| asciinema server | http://localhost:4759/ |
| docs site | https://docs.campus.example → 4763 |
| headscale | https://ts.campus.example:4764 |
| Daniel's tailnet HTTP proxy | http://127.0.0.1:4765 |
| cloud sandbox mock | http://localhost:4770/ (`aws/README.md`) |

The HTTPS names are known only to the recording browsers (`../record/rig.mjs`): they trust the
demo CA and map the names to the ports. The client addresses the backoffice shows are from the
documentation range 192.0.2.0/24.

The welcome form offers three workshops: "Linux shell", "Containers", "Networking"
(`PRACTICES`).

## Start, stop, reset

```sh
./up.sh              # first run: makes the secrets, the demo CA, the keys of headscale
./down.sh            # stop; keeps the data
./down.sh --reset    # stop and delete the data and the made secrets (the next ./up.sh starts clean)
```

Run each one under `flock /var/tmp/linuxlab-demo/stack.lock`: other agents share the stack.
`compose-files.sh` adds `compose.aws.yaml` when it exists (both scripts use it).

`up.sh` needs two files that it does not make, in `$LLDEMO_SECRETS` (default
`/var/tmp/linuxlab-demo/secrets`, outside the repository): `upstream-litellm-key` and
`upstream-litellm-url` (The assistant). It makes the others: `compose.env`, `asciinema_db`,
`kc_reader`, `kurento_app`, `s3_desktops`, `litellm_db`, `litellm_master_key`,
`headscale_api_key`, `ts_exit_authkey`, `ts_daniel_authkey`, and `tls/` (the CA and one server
certificate for lab, backoffice, docs and ts.campus.example). It starts headscale first, makes
its API key, the user `daniel` and the two one-use client keys, then the rest, and makes the
bucket. `--reset` deletes the Docker volumes, `$LLDEMO_DATA` (default
`/var/tmp/linuxlab-demo/data`: the backoffice's SQLite and the desktop recordings) and the made
secrets; `tls/` and `upstream-litellm-*` stay.

The repository's files are mode 600 under a umask of 077: a file that a container without
capabilities reads as root (headscale's config, `dns-demo.mjs`, `exit/firewall.sh`) must be 644.

## Class data

`../record/prepare-class.mjs` makes the class data through the product, on a fresh stack
(`./down.sh --reset`, `./up.sh`): each of the five students boots, chooses a workshop (two
"Linux shell", two "Containers", one "Networking"), types three commands and closes the page;
Lena comes last with "Containers" (the welcome form selects it next time), and her desktop
session ends with a stored clip. The AI requests need two UTC days: run the assistant one day
before the take of the backoffice part 2.

A student's machine (the data disk) lives in that persona's browser profile, not in the stack.

## Desktop video

The page sends its desktop frames (WebRTC) to the local Kurento; the backoffice's live player
and the clips work as in the deployment. Clips go to `$LLDEMO_DATA/recordings`, then to the S3
bucket; the backoffice lists the bucket every 10 minutes (Kurento page, storage block). No TURN:
one machine, the direct path connects. In WSL, Chrome needs
`--disable-features=WebRtcHideLocalIpsWithMdns` (`../record/lib.mjs` and `rig.mjs` set it).

## The assistant

The backoffice makes each student's key in the local LiteLLM (`LITELLM_URL`,
`LITELLM_MASTER_KEY_FILE`; alias `console-<email>`) and reads the usage there. The guest
reaches it as `http://llm.campus.example:4000`: through Wisp (`wisp-demo.mjs` lets this one
private name through) or through the exit node. The local LiteLLM forwards two models
(`LLDEMO_MODEL_1` and `LLDEMO_MODEL_2`: names that the gateway knows) to the owner's gateway
with one demo key (give it a budget); put your gateway's prices in `litellm.yaml`, so that the
costs are real.
Never put that key or the gateway's address in the repository or in a frame.

## Private network

The page joins the local headscale (proxy.mjs puts it in `KW_TAILNET`); the backoffice gives
each student a one-use key tagged `tag:student`, keeps the node identity and names the machine
`<user>-<4 hex>.tn.campus.example`. The policy (`headscale/policy.hujson`): the instructors
reach everything, the students reach only the internet and three addresses of the stack
through the exit node (the resolver, the test server, the LiteLLM), not each other.

- The students' internet goes through `lab-exit` by default (the page's exit node), not Wisp.
  `exit/firewall.sh` refuses the private ranges but the three addresses; the exit node
  advertises these three as routes (an exit node forwards to its own network only so).
- Their DNS through the exit node is `dns-demo.mjs` (headscale's `override_local_dns: true`
  puts it in the netmap's resolvers): `llm.campus.example`, `server.campus.example`, and the
  rest from the host.
- Daniel's Chrome sends only `*.tn.campus.example` to his client's proxy (a PAC rule in
  `rig.mjs`), so he opens a student's server by its machine name.
- The containers' clients use `https://ts.campus.example:4764` too (the proxy's alias): with a
  plain HTTP login server a client tries only port 443 after one failed dial.

## The flow, measured

Measured with the verify scripts (2026-12-11 and 2026-12-12) on a workstation with 24 CPUs:

| Step | Time |
| --- | --- |
| Page load to the welcome form | 0.4 to 0.5 s |
| Page load to the console's prompt | 2.0 to 2.4 s |
| Machine on the tailnet (backoffice: online) | 2.5 to 4 s after the prompt |
| `codewhale` tab, fresh profile, Wisp | 13 s after the boot; it takes the keyboard |
| `codewhale` tab, fresh profile, exit node | minutes: the page first installs Node.js (tens of MB from nodejs.org, about 1 MB/s over DERP); a kept profile: 3 to 4 s |
| First command that Codewhale types | 13 to 49 s after the question (median 23 s, 10 runs); a run 38 to 94 s, about 23 requests, about $0.03 |
| Talk to Codewhale (backoffice) to the typed command | 10.6 s |
| Desktop: a change to Daniel's player | 0.2 to 0.83 s; the viewers count follows the Kurento sample (15 s) |
| The same, five students and a 10-minute capture | median 1.12 s, max 1.53 s; the tailnet relay 11 of 11; the first typed command 30.8 s (one run) |
| htop from the launcher | 0.3 to 0.4 s; the editor l3afpad after 37 s (install) |
| First `docker run nginx:alpine` | 21 to 26 s (pull 13 to 18 s) |
| Recording ready after the tab ends | 2.5 to 6.6 s |
| Workshop name in the top bar | 30 s after the page load |

Two kinds of terminal: the console (terminal 0, boot screen and kernel messages, cannot close)
and a tab ("+" or Ctrl-A n: a clean login shell, "tty N"). The page keeps no window size or
position: set them after each load (`placeTerminal()` in `../record/lib.mjs`).

Docker Hub: the guest pulls without an account; the anonymous pull limit counts per public IP
address. Keep the number of fresh runs low.

The browser reaches only the stack (and, for Lena's recorded Chrome, the public docs site):
other requests fail and are listed. The page's random wallpaper (picsum.photos) is one of them.

Known limits:

- The Web window cannot frame a site (a product bug: `credentialless` is lost).
- The Kubernetes tile is dim only for a machine with 1 CPU (the page follows the host's CPUs).
