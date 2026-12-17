# Deploying Linux Lab

Linux Lab is [unkernel](https://github.com/pithings/unkernel) (Linux in WebAssembly in the
browser) with a lab around it: a page for each student, a Wisp proxy, an instructor
backoffice and the docs site. This directory builds a deployment's images. The examples
use `lab.example.com` for the students' page, `backoffice.lab.example.com` for the
instructor and `idp.example.com` for the identity provider.

- Branch `main` starts at upstream tag `v0.3.0-261208-e33fa0c`; remote `upstream` is
  `pithings/unkernel`. The lab's changes stay in commits on top, so upstream merges stay easy.
- A deployment's own files (its brand pack, its real host names, its secrets, a wrapper
  that sets the build settings) do not belong in this repository: keep them in `overlay/`,
  which git ignores (see Brand packs and private files).
- To install the full stack on a server, read [INSTALL.md](INSTALL.md): Terraform for an AWS
  host (`terraform/aws/`) and Ansible for the install (`ansible/`).

## The images

- `web.Dockerfile`: builds `web/` (Nitro Node server) with the kernel, Alpine image, GL
  renderer and Vulkan translator of the pinned release (`release.sha256`, checked).
  A deployment hosts them itself: `mirror.unkernel.dev` refuses unknown origins (403).
- The Debian image replaces the release's: the same packages plus `iputils-ping`,
  `traceroute`, `mtr-tiny`, `git` and `kubectl` (`guest/distro/debian/build.sh`), so students
  have ping, traceroute, mtr, git and kubectl from the first boot (the default user too:
  the guest's rc opens `ping_group_range`); the AWS CLI (`awscli`), Docker with Compose (`docker.io`,
  `docker-compose`: `docker compose`; dockerd starts at the first `docker` command, not at
  boot, and the user is in the group `docker`) and Terraform (HashiCorp's arm64 build,
  `TERRAFORM_*` in `guest/distro/debian/pins.sh`); the SSH client (`openssh-client`: `ssh`,
  `scp`, `sftp`). Its bash has Ubuntu's aliases (`ll`, `la`, `l`, colour `ls` and `grep`) and a
  two-line prompt with Nerd Font icons (user@host, folder, git branch, exit code) that starts no
  program (`etc/profile.d/kw-shell.sh`); the page's terminals draw it with VictorMono Nerd Font
  Mono (`web/src/assets/fonts`). No web browser in the image: the launcher's
  Web window shows sites in the page (an iframe, so only sites that allow frames; the
  backoffice's `GET /api/student/frame` checks a site first: it calls public addresses only,
  and none of `FRAME_DENY`, where a deployment puts its own public addresses and a NAT64
  prefix of its network (`none` when it has none; while `FRAME_DENY` is empty there is no
  check);
  the window opens a refusing site in a new tab, and loads a site that gives the check no
  answer, as the deployment's own sites, without one), `xdg-open` opens a URL in a tab of the
  student's own browser, and Chromium, Firefox and Ladybird install on first launch
  (launcher's Browsers folder). Docs and Web are not in the Dock (they are in the launcher).
  `deploy/distro.sh build` builds it in a container (Zig 0.16, node 24)
  against the release's kernel bundle and writes `deploy/distro/` (`debian.erofs`, and
  `distros.json` with the release's Alpine entry), `distro.sha256` and `distro.version`
  (the image id). `deploy/distro.sh publish` uploads them to a generic package registry
  (`DISTRO_PACKAGE_URL`: Gitea or Forgejo, `<host>/api/packages/<owner>/generic/<package>`;
  `DISTRO_TOKEN` or `DISTRO_TOKEN_CMD`), and `deploy/distro.sh` fetches that version from
  there; without a registry, build the image on the machine that builds the web image.
  `deploy/build.sh` passes `deploy/distro/` to the web build as the context `distro`. Commit
  `distro.sha256` and `distro.version` with the change; a new image id makes the page update
  the root image (overlay kept).
  The package install runs the image's apt on the host (qemu-user under PRoot, about 7 min)
  and is cached in `DISTRO_CACHE` (default `~/.cache/linux-lab/debian-install`), keyed by the
  packages' layer only (the tarball, apt's configuration, the package lists and the install
  step of `build.sh`): a change to the kw files (`rootfs/`, kw-init, the docker shim) reuses it.
  A build takes about 19 min, 10 with the cache, most of it two `mkfs.erofs` passes
  (2026-12-09). The image keeps its dpkg database in `/usr/lib/kw-dpkg-status`:
  at boot `kw-dpkg-merge` adds the new image's packages to a database saved on the data disk.
- `wisp.Dockerfile` + `wisp/server.mjs`: the Wisp proxy at `/wisp/` (same origin; the
  page's default, `KW_WISP`, never `wisp.unkernel.dev`). Only the page's origin
  (`WISP_ALLOWED_ORIGINS`), no private or loopback targets, no SMTP (25).
- `../backoffice/`: the instructor's Go + Vue 3 app (see The backoffice).
- `docs.Dockerfile`: the docs site (`docs/`), for a deployment that serves its own copy.

## The page's build settings

The page is built for one deployment. `web.Dockerfile` takes these build args
(`deploy/build.sh` passes the ones set in its environment); `web/vite.config.ts` describes
each one.

- `web/src/config.ts` `DEFAULT_ROUTES` is empty: guest plain HTTP (apt) goes through Wisp.
- `KW_PRESENCE=/api/presence/`: the page posts a heartbeat every 30 s
  (`web/src/presence.ts`); the login proxy adds the user's email.
- `KW_STUDENT=/api/student/`: when the machine starts to boot, a welcome form
  (`web/src/welcome.ts`) shows the student's name and email and asks for the practice
  (the backoffice's `PRACTICES`: P1, P2, P3), in English; the backoffice stores the answers
  in SQLite (`DB_PATH`).
- One session per student (same `KW_STUDENT`; `web/src/seat.ts`, `backoffice/session.go`):
  before the machine boots, the page claims the student's session for its window. When another
  window (any browser) holds it, a dialog in the welcome form's style names it (browser,
  address, since when) and asks: **Use this window** (the other window saves its files, at most
  5 s, and goes to `/ended.html`, and this window boots once the other freed the data disk; the
  backoffice tells the other window on its control WebSocket and on its
  next heartbeat) or **Cancel** (this window goes to `/ended.html`). So a student's machine,
  tailnet node and keys are in one window at a time. Sessions are in the backoffice's memory: a
  closed page frees its session at once, a lost one after the presence TTL (90 s).
- Terminal streams (same `KW_STUDENT`): every terminal (`web/src/recorder.ts`, hooked in
  `boot.ts` for the console and `wterms.ts` for the sessions) streams its output, live, as
  asciicast v3 to the backoffice, which passes it to the student's own account on the asciinema
  server (found by email or created in its database; `backoffice/asciinema.go`, `streams.go`).
  The backoffice shows the live terminals, a page per student with the sessions grouped by
  practice (workshop), and plays streams and recordings.
- Terminal control (same `KW_STUDENT`): in a live terminal's player the instructor clicks
  **Take control** and types into the student's terminal, while the student types too (one pty,
  two keyboards; no tmux). The player's message box sends a whole text in one piece and then
  Enter (it takes control first when needed), so the text does not mix with the student's keys;
  a student's page has **Talk to Codewhale**, which opens the live terminal named `codewhale`
  with that box ready. Each page load keeps a WebSocket to the backoffice
  (`/api/student/control/ws`, `web/src/control.ts`); the instructor's keys go
  `/api/streams/{id}/control` → backoffice (`backoffice/control.go`) → page → the terminal's
  own input. The student is not asked: a toast on the desktop says that the instructor took
  control of a terminal, and another when the instructor lets go. What the instructor types
  shows in the stream and the recording as the terminal's echo; the backoffice logs each take
  and release.
- Desktop sessions (same `KW_STUDENT`): the page paints itself (wallpaper, top bar, Dock,
  every window and what it shows) once a second on a hidden canvas of 1920x1080, always: the
  page is stretched to it on each axis, whatever the student's window (`web/src/screencast.ts`,
  about 10 ms a frame). It sends it as WebRTC video (VP8, 1 fps, at most 400 kbit/s, no capture
  prompt) to a Kurento Media Server. It paints boxes, text, images, canvases, SVG and CSS-mask
  icons; blur, shadows and pseudo-elements are left out. WebGL contexts keep their drawing
  buffer (`preserveDrawingBuffer`, forced before any exists) so Wayland windows copy. The
  backoffice does the signalling (`/api/student/desktop/ws`, `backoffice/kurento.go`,
  `desktop.go`) and gives the page TURN servers. A reconnect is a new session.
- Desktop recordings live in object storage (S3 API: `DESKTOP_S3_ENDPOINT`,
  `DESKTOP_S3_BUCKET`, `DESKTOP_S3_ACCESS_KEY`, `DESKTOP_S3_SECRET_FILE`). KMS records each
  session in clips of at most 6 h (`DESKTOP_CLIP_MAX`): at that age a new recorder starts,
  overlapping the old one a moment so nothing is lost, and the old one stops. Each clip that
  ends is remuxed (ffmpeg `-c copy`, for duration and seeking) and uploaded as
  `desktops/<email>/<workshop>/<email>_<workshop>_<session>_<clip>_<clip start UTC>.webm`
  (`backoffice/clips.go`), two at a time (`DESKTOP_WORKERS`); then its local files are deleted.
  The media server's recordings directory only holds clips that record or wait for the
  upload; a failed upload stays there and is tried again every 5 minutes. The backoffice links
  every clip to its session and student (SQLite `desktop_clip`) and plays it from the bucket.
  Measured 2026-12-09 in production: 31 frames in 32.2 s at 1920x1080, about 70 kbit/s for a
  mostly still screen.
- Boot screen (same `KW_STUDENT`): the console's window starts with the lab's name (the
  brand pack's `name`, "Linux Lab" by default), not the engine's, and leaves out the engine's
  file names. Each workshop service writes a line when it connects (`web/src/services.ts`): the
  student signed in, the terminal recording (asciinema), the desktop stream (Kurento) and the
  workshop network (WireGuard, with the node's name and address). The summary under "Booted in"
  gives the state of each one; a service that fails after the boot shows a toast.
- `KW_VERSION` (set by `deploy/build.sh`): the release, `git describe` of the
  `console-v*` tags (`v1.0.0`, or `v1.0.0-2-g1a2b3c4` for commits after it), else the short
  commit. The top bar and the boot screen show it after the lab's name.
- `KW_APPS=system`: the app menu (launcher, Dock search) shows only the
  System group (Terminal, Web, Settings, System and Docs). The other groups (AI, Tools, Runtimes, Servers,
  Linux, Browsers, Desktop, Games, Media, Graphics) are left out; their pins do not show.
- `KW_DESKTOP_THEME=campus`: the desktop theme of a student who chose none is Campus
  (`web/src/themes/campus/`: a light top bar with the logo, the student and the workshop, a
  wallpaper, dark terminals; light only), in the colours, fonts, logo and wallpaper of the
  build's brand pack (`KW_BRAND`, see Brand packs and private files). The tab and the installed
  app take the pack's name and icons (served at `/brand/`; no unkernel.dev Open Graph tags).
  Settings, Desktop still offers the other themes. The student's name in the top bar opens the
  account menu: the name, email, workshop, what is recorded, and **Log out**. Log out asks
  first, saves the guest's file systems to the data disk (`KW.sync()`, at most 5 s), and goes to
  `/oauth2/sign_out?rd=/`. Leaving the page stops the machine. With oauth2-proxy's
  `--backend-logout-url` (with `{id_token}`) the proxy clears its cookie and ends the identity
  provider's session, so the next visit asks for a new login. The data disk stays in that
  browser. The desktop also shows an **AWS Sandbox** card (`AwsWidget.tsx`, foldable, top left;
  not on small screens): the student's Innovation Sandbox lease (status, time left, spend of the
  budget) and, for an active lease on an account where the instructor has a role, the spend of
  the last 14 days, by service, and the resources found. It reads `GET /api/student/aws`
  (`backoffice/student_aws.go`) every 60 s while the page shows; the backoffice answers from
  its ISB poll and scans (no AWS call per student). Without a lease it links to the ISB portal.
- Tailnet (`KW_TAILNET`: the login server's URL, its public key and, optionally, the default
  exit node; empty for none; the web container's environment variable `KW_TAILNET`, read when
  it runs, wins over the build's, so a published image serves any deployment): every console joins the deployment's
  [headscale](https://headscale.net) (for example `https://ts.lab.example.com`, with its
  embedded DERP relay; browsers use only WebSockets: `/ts2021` and `/derp`).
  Tailscale is on by default in the page (a student can turn it off in Settings). The page asks
  the backoffice (`POST /api/student/tailnet`, `backoffice/tailnet.go`) for the node's host name
  (the email's local part and 4 hex digits of its hash) and the student's node: one node per
  student, the same in every browser, so its name `<host>.<TAILNET_DOMAIN>` and its
  address stay. The backoffice keeps the node's identity (the page's Tailscale state, its
  private keys, table `tailnet_node`, `POST /api/student/tailnet/node`) and gives it at each
  boot; a student without one gets a one-use pre-auth key tagged `tag:student` (15 min, at most
  10 per student an hour), which goes to the node only, never to localStorage. Once the node
  runs, the backoffice deletes the student's other nodes (those made with that student's keys)
  and names it after the student. A node saved in a browser for another student is dropped, so
  no node carries two students. Log out in Settings forgets the node there too. A headscale
  policy that lets a group of instructors reach every node, and the students reach nothing,
  shows each student only the instructors. The backoffice's Tailnet page (`#/tailnet`) shows
  the tailnet's settings, the student machines (student, name, addresses, state, tags, join key,
  the kept identity's date, never the identity), the other machines (instructor, exit node) and
  the students without a machine; a student's page shows that student's machine.
  `TAILNET_PUBLIC_URL` and `TAILNET_DOMAIN` give that page the login server and the MagicDNS
  domain. An instructor joins with a real client: `tailscale up --login-server
  https://ts.lab.example.com --auth-key <key>` (a key from `headscale preauthkeys create`).
  Checked 2026-12-09 through a public URL with SDK clients: the instructor's pings reach a
  student over the embedded DERP region, and a student's netmap holds only the instructor.
- Exit node: `KW_TAILNET`'s third word is the page's default exit node, so all the guest's
  internet traffic goes through that node instead of Wisp: ping, traceroute, UDP (DNS to any
  server) and every TCP port work, from the exit node's address. Give the exit node a firewall
  that refuses private, CGNAT and link-local ranges (the host's Docker networks, its VPNs, the
  LAN) and SMTP (25), and that lets through, on the host's own addresses, only what students
  need. Choosing None in Settings lasts for that load only. Checked 2026-12-09 with a real
  tailscale client and with the SDK client: ping and traceroute to the internet, DNS over UDP,
  the allowed host names 200; the others, port 22, private addresses and SMTP refused.
- Coding agent: the Debian image has Codewhale (`codewhale`, and `codew`; the static arm64
  build, pinned by `CODEWHALE_*` in `guest/distro/debian/pins.sh`: a newer release is used
  only by changing the pin and building the image again). At each boot the page
  (`web/src/codewhale.ts`) asks the backoffice (`POST /api/student/codewhale`,
  `backoffice/codewhale.go`) for the student's own virtual key of the deployment's
  [LiteLLM](https://litellm.ai) gateway (alias `console-<email>`, `user_id` the email, the
  models of `LITELLM_MODELS`, the MCP servers of `LITELLM_MCP_SERVERS`, no budget and no
  expiry; made at the first boot and kept in the backoffice's SQLite, since LiteLLM keeps only
  its hash). The page writes it into `~/.codewhale` with `vm.exec` (stdin, never a terminal):
  provider `litellm`, full access without approvals, telemetry off, the TUI's mouse capture on,
  and a browser MCP server through `LITELLM_MCP_URL`. Only the keys it manages change; the
  student's others stay. Then the page opens Codewhale in a terminal tab named `codewhale` of
  the console's Terminal window (selected; when Codewhale ends, the tab is a login shell). The
  agent can work in terminals the student sees (`web/src/kwterm.ts`): the page adds the host
  command `kwterm` to the guest (`list`, `open`, `type`, `key`, `read`; the SDK's host commands:
  no network, no token, no kernel change) and writes `~/.codewhale/terminals-mcp.py`, a stdio
  MCP server over it (entry `terminals` in `mcp.json`: `list_terminals`, `open_terminal`,
  `type_in_terminal`, `press_key`, `read_terminal`). The agent's terminals open in a Terminal
  window of their own, the text is typed at a pace a person can follow, the student gets a
  toast, and `kwterm` refuses the agent's own terminal. Checked 2026-12-10 in a local Debian
  boot (Node, the page's terminals faked): `codewhale mcp tools` lists the five tools and
  `codewhale mcp call` types through them. The page also gives the agent its rules for teaching
  there (`TEACH_MD` in `web/src/kwterm.ts`): a block in `~/.codewhale/instructions.md`,
  Codewhale's global instructions, between two marker comments (the student's text around it
  stays). The rules: say what a command does, type one short command for each step, no chains,
  heredocs or one-liners, show the result, stop after about five steps, no secrets in a visible
  terminal. The backoffice's **LLM** page shows the usage of all the students' keys
  (requests, tokens, cost, by day and by student; LiteLLM's daily activity, by key) and each
  student's page shows theirs, with **Revoke key** (deleted in LiteLLM; the next boot makes a
  new one; a revoked key's usage stays the student's). Backoffice environment: `LITELLM_URL`,
  `LITELLM_MASTER_KEY_FILE`, `LITELLM_MODELS`, `LITELLM_MCP_SERVERS`, `LITELLM_MCP_URL`.

## The backoffice

`../backoffice/`: a Go + Vue 3 app for the instructors (for example at
`https://backoffice.lab.example.com`), in English. It has two listeners, each behind its own
oauth2-proxy: one for the instructors' page, one for the calls of the students' page (which
come through the page's login proxy, with the student's email). `backoffice/main.go` lists
every setting. A setting that names a deployment's hosts, realm, bucket or accounts has no
default: the backoffice stops at the start when the feature that needs it is on and the
setting is empty. `ALLOWED_USERS` names the users who may open it (empty: nobody).

The menu has four sections: Live overview, Students (tabs Directory, Groups, Import), Class
(tabs Now, Presentations, Polls, Attendance) and Services (tabs AWS sandbox, LLM usage,
Tailnet, Kurento). Each page keeps its address; `#/slides` opens Now.

- Live overview: students online (the heartbeats), live terminals and live desktops with
  **Watch live**, workshops, the identity provider's sessions of the page's client and its
  registered users (Keycloak: `KC_URL`, `KC_REALM`, a service account that reads them).
- Students: one row per student (terminals, desktops, last workshop, asciinema account), and a
  page per student with the workshop history: terminal and desktop sessions grouped by
  workshop, with live view and recording playback (asciinema player for terminals, `<video>`
  with download for desktops).
- Groups (`#/groups`, `backoffice/groups.go`): the list of students (those the lab knows and
  those added by hand) and the groups that a poll can go to. Create, rename and delete a
  group; add, edit, move, copy and take out students, one or several at a time; "Without a
  group" lists the others. A name given here wins over the login's; the email changes only
  for a student who never used the lab.
- Import (`#/groups/import`): a list of students, pasted or from a CSV, TSV or text file
  (a header with `email` and `name`, or `first name` and `last name`, also in Spanish or
  Catalan), into a new group or one that exists, after a preview of each row. A new group
  and its students are made in one step.
- Polls (`#/polls`, `backoffice/polls.go`): the polls that a Slidev deck launches with the
  independent npm package [`slidev-addon-linux-lab`](https://www.npmjs.com/package/slidev-addon-linux-lab)
  ([`slidev-addon/`](../slidev-addon/README.md)). The students of the group get the question in
  their **Web** window, over the control WebSocket. When the poll closes, the window shows the
  result and closes itself after 30 s (**Close now**, **Keep open**). The answers are anonymous: the database
  keeps a counter for each option, and apart from it, only while the poll is open, who got it
  and who answered (an HMAC of the email with a key of that poll). The close deletes the key
  and those rows and keeps the two totals. Decks call `/api/deck/` on the instructors'
  listener with the header `X-Deck-Token`; `DECK_TOKEN_FILE` names the file with the token (32
  characters or more; without it there is no `/api/deck/`). A deck has no login, so the
  instructors' oauth2-proxy needs `--skip-auth-route=^/api/deck/`; the rest stays behind the
  login. The token opens nothing else: the groups' names and sizes, the polls, and the broadcasts.
- Slides (`backoffice/slides.go`): with the same token, a deck broadcasts its
  slides. The deck uploads its build (`slidev build` without the speaker notes), which the
  backoffice keeps in `SLIDES_DIR` (default: `slides` beside `DB_PATH`) and serves to the
  students of the group only, at `/api/student/slides/<id>/`, while the broadcast is live. Each
  slide and click of the instructor goes to their **Web** window over the control WebSocket. The
  page Now shows each live broadcast with every student of its group: watching (the lab shows the
  slides), lab open without the slides, or offline; **Stop slides** ends it. The broadcasts
  are in the table `slide_broadcast`, so a restart keeps them; an ended one keeps its row (deck,
  group, times, the most students that watched at once) and loses its files. The build runs in
  the console's origin (a same-origin frame, for the login cookie): it is the instructor's code,
  and only a holder of the token can upload one. A build of addon 0.3 or later takes the answers
  of the deck's polls on their slide: the page gives the frame the deck's polls and sends the
  answers that it gives back.
- Class, Now and Presentations (`#/class`, `#/presentations`, `backoffice/presentations.go`): a
  presentation is one run of a deck for a group (table `presentation`). A broadcast or a poll
  joins the last presentation of its deck and group while that one is live (a broadcast live or
  a poll open) or less than one hour after its last activity; else it starts a new one. Now
  shows the live ones with their broadcast (a preview: the build, framed and moved as in a
  student's lab, served to the instructors at its base path; a build of addon 0.4 or later
  also says its number of slides, the slide's clicks and the titles) and students, their polls (**Close poll**) and the
  attendance session open for the group; Presentations shows the last 50 with their
  broadcasts, polls and the attendance sessions of their time, and deletes one that is not live.
- Attendance (`#/attendance`, `#/attendance/<id>`, `backoffice/attendance.go`): timed roll-call
  sessions for a group (or all students) with four timestamps (start, present until, late until,
  end; max 24 h; overlapping sessions for the same group are refused). While a session is active,
  the student's welcome form locks its workshop field to the session's name and takes a 640 px
  JPEG webcam photo (or allows `nophoto=1` when no camera is available); a 10 s background tick
  pushes `{type: "attendance"}` over the control WebSocket to students who already have the lab
  open. The first submit marks the student (`present`, `late`, or `absent` after the late
  window) and tags active streams with the session name; students who never arrive become
  `absent` after `lateUntil`. Photos are stored only in SQLite (`attendance_photo`), never in a
  public directory: **Confirm** records `verified_by` and deletes the photo immediately while
  keeping the mark; **New photo** (while the session is on, for one, selected, or all marked
  students) deletes the old photo and reopens the camera dialog without changing the mark;
  unconfirmed photos expire automatically after `ATTENDANCE_PHOTO_TTL` (default `48h`, minimum
  `1h`). Instructors can manually override states (`present`, `late`, `absent`, `excused`) with
  audit logging and export formula-safe CSV files (`GET /api/attendance/{id}/csv`).
- Links to the asciinema server, as the last tab of Services, and to the docs, in the menu
  (the brand pack's `asciinemaUrl` and `docsUrl`).
- Kurento (`#/kurento`, `backoffice/kurento_admin.go`): the media server's state now, from a
  sample each `KURENTO_SAMPLE` (15 s) of its ServerManager: version, CPU, memory, each desktop
  stream with its student, bit rate, lost packets, jitter, recorder and viewers, the stale
  pipelines and those of other applications, the recordings disk, and the stored clips by
  student (clips, video time and size from the database, next to the bucket's own listing,
  made each 10 minutes: a difference shows in red). A stale pipeline older than the
  backoffice's process is a restart's leftover: the sampler stops its recorder and releases
  it. A student's page shows that student's stored clips and their size. It links to a
  Grafana dashboard (`KURENTO_GRAFANA_URL`) and to the server's own page (`KURENTO_PAGE_URL`).
  The history comes from `GET /metrics` on `METRICS_ADDR` (`:9100`, not behind a proxy; totals
  only, no student data), for a Prometheus-compatible collector.
- AWS (Innovation Sandbox on AWS; `backoffice/isb.go`, `isb_login.go`,
  `awsscan.go`, `aws_routes.go`): the backoffice signs in as the instructor (`ISB_USERNAME`,
  `ISB_PASSWORD_FILE`, `ISB_TOTP_FILE` with the base32 MFA seed)
  in a headless browser that stays connected, so the hourly refresh of the ISB token reuses
  the Identity Center session (no password, no TOTP). The browser is a Lightpanda
  sidecar of the stack (`lightpanda serve`, CDP, `ISB_CDP_URL=ws://isb-browser:9222`, no
  published port, `--advertise-host isb-browser`), used by nothing else. Tested 2026-12-09
  with Lightpanda 1.0.7: sign-in 12 s, refresh 4 s, 26 MB of memory; it keeps
  `sessionStorage` between tabs, so the backoffice drops an ISB token
  with less than 10 min of life and the portal gives a new one. It polls every lease (role Manager), shows the lease requests
  with Approve and Deny, and, for the accounts where the instructor has a role
  (`ISB_MANAGER_ROLE`: `IsbManagersPS`, or `IsbUsersPS` on the instructor's own leases, each
  with or without a namespace prefix), the spend
  (Cost Explorer by service and region, USD 0.01 a read, every `COST_EVERY`), the billable
  resources in the ISB regions, `SCAN_REGIONS` and every region with spend (every
  `SCAN_EVERY`), CloudTrail write events, temporary credentials and a console link.
  - The ISB cannot make a lease for another user (`POST /api/leases` has no user):
    students request their lease in the ISB portal.
  - The accounts where the instructor has no role stay hidden. A role on every sandbox
    account is a matter for the administrators of the ISB.
  - For a local simulation (the demo stack's `docs/.docs/demo/stack/compose.aws.yaml`), five
    settings send the calls to other hosts. All are empty by default, and then the backoffice
    signs in with the browser and calls the AWS hosts as above.
    `ISB_TOKEN_FILE`: token mode, no browser sign-in. A JSON file
    `{"isb": "<ISB API token>", "sso": "<access portal token>"}`, read again when the ISB
    token has less than 5 min (its `exp`; 15 min without one) and after a 401; then
    `ISB_PASSWORD_FILE`, `ISB_TOTP_FILE` and a browser are not needed.
    `ISB_SSO_URL`: the access portal API (default
    `https://portal.sso.<ISB_SSO_REGION>.amazonaws.com`).
    `AWS_ENDPOINT_URL`: one host for every AWS service of the scan (Cost Explorer, EC2,
    CloudTrail and the others; the SigV4 scope of each request names the service and the
    region).
    `AWS_SIGNIN_URL`: the federation endpoint of the console link (default
    `https://signin.aws.amazon.com/federation`).
    `AWS_CONSOLE_URL`: the console the link opens, `{region}` replaced (default
    `https://{region}.console.aws.amazon.com`).
  - Without `ISB_USERNAME` the AWS part is off. Live sign-in check:
    `go test -tags live -run TestLiveLogin` with the same variables and `ISB_CDP_URL` (or
    `CHROME_PATH`); `ISB_LIVE_WAIT=20m` adds idle time before the refresh.
- `go test` and `npm run build` (in `web/`) before `go build`: the page is embedded. The image
  is Alpine with ffmpeg, user 65532.

## The docs site

`docs.Dockerfile` builds the documentation site (`docs/`, undocs, a Node server) for a
deployment that serves its own copy, for example behind an oauth2-proxy. It is the site of
the product ("Linux Lab", written for any institution):
`docs/0.product/` (features, benefits, use cases, specifications, security, deployment, pitch
kit), `docs/0.teaching/` (for students and instructors), `docs/1.sdk/` (upstream's pages) and
`docs/2.architecture/`, whose Systems and Flows pages have the systems and the flows of a
deployment. `/` is `docs/.docs/pages/index.vue`; `docs/.docs/components/` has its wall of
terminals and the site's own CSS, and `docs/.docs/public/icon.svg` is the site's mark. The
diagrams are PlantUML (`docs/.docs/diagrams/`); `render.sh` there renders them with a PlantUML
render service (`PLANTUML_API_BASE`) into `docs/.docs/public/diagrams/`: commit the `.puml`
with its `.svg`. The videos are not in git: `docs/.docs/media.sha256` names them and
`docs/.docs/media.sh` fetches them (from `MEDIA_SRC`, by default the public site) into
`docs/.docs/public/media/`; after a new video, `docs/.docs/media.sh update` writes the list.
Locally: `pnpm install && pnpm dev` in `docs/`, with Node 24 as in the image (Node 22 does not
find the `.navigation.yml` files, so each section shows the title of its first page). The
page's Docs window opens the upstream site (docs.unkernel.dev), not this one.

## Brand packs and private files

The look and the names of a deployment are a **brand pack**: a directory outside the code.

| File | For | What it holds |
| --- | --- | --- |
| `brand.json` | page | `name`, `shortName`, `description`, `color`, `background`; optional `themeName` (the Campus theme's name in Settings) and `organization` |
| `page.css` | page | the `--brand-*` custom properties of the Campus theme (`web/src/themes/campus/theme.css` lists them) and any `@font-face` |
| `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` | page | the tab's and the installed app's icons |
| `links.json` | page | optional: more bookmarks for the Web window, `[{title, url, desc}]` |
| `backoffice.json` | backoffice | `product`, `title`, `pageTitle`, `homeLabel`; optional `docsUrl`, `asciinemaUrl`, `litellmHost` |
| `backoffice.css` | backoffice | the `--brand-*` custom properties of the backoffice (`backoffice/web/src/style.css` has the defaults) and any `@font-face` |
| `logo.svg` | both | the logo |
| `wallpaper.*`, `fonts/` | both | optional: what the two stylesheets name with a relative `url()` |

The repository has a neutral pack for each part: `web/src/themes/campus/brand/` and
`backoffice/web/src/brand/` ("Linux Lab", navy and orange, system fonts, no photo). A build
takes another pack with `KW_BRAND=<dir>` (page, `web/vite.config.ts`), `BRAND_DIR=<dir>`
(backoffice, `backoffice/web/vite.config.ts`), or, for the images, the build context `brand`
(`docker build --build-context brand=<dir>`; `deploy/build.sh` does it with `BRAND=<dir>`).

Git ignores `overlay/` at the root of the repository: it is the place for a deployment's own
files, for example a private repository cloned there, with the brand pack, a wrapper that
sets the build settings of `deploy/build.sh`, the stack's notes and the videos' master
copies. Nothing in the tree reads `overlay/` by itself. Do not write a deployment's real
host names, realms, accounts, people or customers in this repository: use the example names
of this page.

## Release, build and publish

```sh
cz bump                    # next console-v<version> tag and deploy/CHANGELOG.md (commitizen, .cz.toml)
git push origin main console-v<version>
deploy/build.sh            # builds the images (web, wisp, backoffice, docs), prints their names
deploy/build.sh docs       # only the images named (web, wisp, backoffice, docs)
```

A release is a commitizen version: `cz bump` reads the Conventional Commits
since the last `console-v*` tag (feat: minor, fix: patch, `!`: major), adds them to
`deploy/CHANGELOG.md`, commits that and tags the commit. Then build from that commit.

Image name: `<REGISTRY>/<IMAGE_PREFIX>-<image>:<upstream release>-<commit>[-<TAG_SUFFIX>]`
(`deploy/build.sh` lists its settings). Build from a clean `main`: `deploy/build.sh` builds
from a detached worktree of that commit (commits made meanwhile stay out). `PUSH=1` pushes
the images. Do not push tags that start with `v` to this repository: they start upstream's
release workflow (`.github/workflows/release.yml`). To move to a newer upstream release:
merge the tag, update `UNKERNEL_RELEASE` in `web.Dockerfile` and `release.sha256`
(`gh api repos/pithings/unkernel/releases/tags/<tag> --jq '.assets[]|"\(.digest)  \(.name)"'`).

## Media: Kurento and TURN

For the desktop streams (WebRTC) next to the terminal streams. Both run outside this
repository.

- Kurento Media Server: its JSON-RPC endpoint is `wss://<host>/kurento` (`KURENTO_URL`), with
  a bearer token from an OpenID Connect client-credentials endpoint (`KURENTO_TOKEN_URL`,
  `KURENTO_CLIENT_ID`, `KURENTO_CLIENT_SECRET_FILE`); media on a range of UDP ports.
- TURN/STUN (for example coturn): `stun:`/`turn:` on 3478 (UDP and TCP) and `turns:` on 443
  (TLS, for networks that only let HTTPS out). Refuse relays to private ranges.
- Credentials are short-lived (TURN REST API, `use-auth-secret`): username
  `<expiry>:<label>`, password `base64(HMAC-SHA1(secret, username))`. Never put the shared
  secret in the page.
- `KURENTO_TURN_URL` is an endpoint that answers `{iceServers: [...]}` to the backoffice's
  bearer token. Students cannot call it: the backoffice calls it (`backoffice/desktop.go`
  `iceServers`) and passes `iceServers` to the page and the viewers in the signalling's
  `config` message. Without TURN, WebRTC fails on networks that block UDP (many campus and
  corporate Wi-Fi).

## Author and brand

Linux Lab is designed and built by Oriol Rius. The engine, unkernel, is
Pooya Parsa's (see above).

| Site | Use it for |
| --- | --- |
| <https://oriolrius.me> | Professional work and contact (the brand of the docs site) |
| <https://oriolrius.blog> | Articles and write-ups about the project |
| <https://oriolrius.cat> | Personal website |

The docs site (`docs/`) has the look and feel of oriolrius.me:
`docs/.docs/components/OriolriusTheme.vue` sets its fonts (Ubuntu, Yanone Kaffeesatz), its
palette (navy `#151652`, orange `#FF6600`) and its marks; the logos are in
`docs/.docs/public/brand/`, copied from the oriolrius.me site. The PlantUML diagrams use the
same palette (`docs/.docs/diagrams/puml-theme-oriolrius.puml`).

## Public docs site (GitHub Pages)

The docs site is public at **https://linuxlab.oriolrius.me**: GitHub Pages of the
repository `oriolrius/linux-lab-docs`. That repository is a copy of `docs/` (without
`docs/.docs/demo`, with the videos), which `docs/.docs/static/publish.sh` replaces
with one commit for each publication; its workflow (`docs/.docs/static/github/`) builds the
static site (`docs/.docs/static/build.sh`, Node 24) and deploys it.

```sh
git commit ...                    # publish.sh takes docs/ at a commit (default HEAD)
docs/.docs/static/publish.sh      # push the copy; the workflow deploys in about 2 min
```

The public pages describe the architecture in generic terms: keep a deployment's host names
out of `docs/`. DNS: `linuxlab.oriolrius.me` CNAME → `oriolrius.github.io`.
