## console-v2.7.0 (2026-12-16)

### Feat

- **backoffice**: preview the live slide on the page Now

## console-v2.6.0 (2026-12-16)

### Feat

- **slidev-addon**: controls in the navigation bar, poll answers on the slide
- **backoffice**: join slides and polls in presentations, in one Class section

## console-v2.5.0 (2026-12-16)

### Feat

- **backoffice**: show who watches the broadcast slides, and keep them across restarts
- **slidev-addon**: broadcast the slides of a deck to the students' lab

## console-v2.4.0 (2026-12-16)

### Feat

- **backoffice**: ask students for a new attendance photo, and act on many at once

## console-v2.3.0 (2026-12-16)

### Feat

- **backoffice**: move the asciinema link to the Services tabs
- **backoffice**: take attendance with a photo in the welcome form

## console-v2.2.0 (2026-12-15)

### Feat

- **web**: close the poll's window 30 s after the poll closes
- **backoffice**: group the menu and manage students and groups
- **polls**: live anonymous polls from a Slidev deck to the students' lab
- **docs**: link the public GitHub repository with its icon

## console-v2.1.0 (2026-12-15)

### Feat

- **deploy**: install the full stack with Terraform and Ansible
- **web**: read the deployment's tailnet when the server runs

### Fix

- **backoffice**: list all the realm's users when no email domain is set

## console-v2.0.2 (2026-12-15)

### Fix

- **backoffice**: send no referrer when the frame check follows a redirect

## console-v2.0.1 (2026-12-15)

### Fix

- **deploy**: make package.json of the Wisp image readable
- **backoffice**: keep the place of a check through the TLS handshake
- **backoffice**: limit the frame check and refuse more addresses
- **backoffice**: refuse more addresses in the frame check

## console-v2.0.0 (2026-12-14)

The first public release: the repository holds no deployment's names.

### BREAKING CHANGE

- **web**: the classroom desktop theme is `campus` (`KW_DESKTOP_THEME=campus`); a brand pack (`KW_BRAND`) gives it its colours, fonts, logo, wallpaper, names and icons
- **backoffice**: a brand pack (`BRAND_DIR`) gives the page its look and names; the settings that name a deployment's hosts, realm, bucket or accounts have no default
- **deploy**: `build.sh` takes the registry, the image prefix and the brand pack from the environment and pushes only with `PUSH=1`; `distro.sh` takes the package registry from `DISTRO_PACKAGE_URL`

### Feat

- **deploy**: neutral "Linux Lab" brand packs for the page and the backoffice
- **backoffice**: make the AWS endpoints configurable
- **docs**: make the docs the Linux Lab product site with the oriolrius.me look
- **docs**: publish the docs site on GitHub Pages
- **docs**: four complete tour videos, and a promotional video in the home page hero
- **docs**: fetch the site's videos at build time (`docs/.docs/media.sh`) instead of keeping them in git
- **docs**: publish the tooling of the demo videos

### Fix

- **web**: keep the credentialless attribute on the Web and Docs frames
- **docs**: keep PlantUML's copy of a diagram's source out of the rendered SVG

## console-v1.20.1 (2026-12-11)

### Fix

- **web**: make the terminals draw the Nerd Font icons

## console-v1.20.0 (2026-12-11)

### Feat

- **deploy**: give the Debian shell Ubuntu's aliases and an icon prompt
- **web**: give the terminals VictorMono Nerd Font Mono

## console-v1.19.1 (2026-12-10)

### Fix

- **web**: make browsers check the page for a new release on every load

## console-v1.19.0 (2026-12-10)

### Feat

- **web**: give Codewhale rules for teaching with simple commands

## console-v1.18.0 (2026-12-10)

### Feat

- **web**: let Codewhale work in terminals the student sees

## console-v1.17.0 (2026-12-10)

### Feat

- **deploy**: talk to a student's Codewhale from the backoffice

## console-v1.16.0 (2026-12-10)

### Feat

- **deploy**: link the docs site from the backoffice navigation

## console-v1.15.0 (2026-12-10)

### Feat

- **deploy**: show the recordings storage by student, release stale Kurento pipelines, select the Codewhale tab

## console-v1.14.0 (2026-12-10)

### Feat

- **web**: open Codewhale in a terminal tab of its own at boot

## console-v1.13.0 (2026-12-10)

### Feat

- **web**: turn the mouse on in Codewhale

## console-v1.12.0 (2026-12-10)

### Feat

- **deploy**: add a Kurento page and Prometheus metrics to the backoffice
- **deploy**: serve the documentation site of a deployment

## console-v1.11.1 (2026-12-10)

### Fix

- **deploy**: link the backoffice menu to the asciinema admin page

## console-v1.11.0 (2026-12-10)

### Feat

- **deploy**: add a Tailnet page to the backoffice with the network and machine metadata

## console-v1.10.0 (2026-12-10)

### Feat

- **deploy**: make the student page short: tabs, session filters and folding workshops

## console-v1.9.0 (2026-12-10)

### Feat

- **deploy**: one tailnet node per student, with the same name and address in every browser
- **deploy**: one console session per student, with a choice to move it to a new window

## console-v1.8.2 (2026-12-10)

### Fix

- **deploy**: show a tailnet node's student only while the node has that student's host name
- **web**: give each student their own tailnet node in a shared browser

## console-v1.8.1 (2026-12-10)

### Fix

- **web**: install Node before Codewhale needs it for its MCP tools

## console-v1.8.0 (2026-12-10)

### Feat

- **guest**: publish the Debian image debian-13.7-4093e754e5b1585f
- **guest**: add Codewhale to the Debian image
- **deploy**: give each student a LiteLLM key for Codewhale and show its usage

## console-v1.7.0 (2026-12-10)

### Feat

- **web**: take Web out of the Dock

## console-v1.6.1 (2026-12-10)

### Fix

- **deploy**: list a student's sessions with the live ones first, then the newest

## console-v1.6.0 (2026-12-10)

### Feat

- **guest**: publish the Debian image debian-13.7-69f81e0e1739a302
- **guest**: add the SSH client to the Debian image
- **guest**: remove the office apps from the image and the launcher

### Fix

- **guest**: keep the Debian image's .pyc files valid

## console-v1.5.0 (2026-12-10)

### Feat

- **deploy**: show each online student's live terminals and desktop in one table

## console-v1.4.1 (2026-12-10)

### Fix

- **deploy**: use less height for the backoffice overview's header

## console-v1.4.0 (2026-12-10)

### Feat

- **deploy**: show the release under the backoffice's product name

## console-v1.3.1 (2026-12-10)

### Fix

- **deploy**: fit the backoffice terminal player without a frame or a shift

## console-v1.3.0 (2026-12-10)

### Feat

- **web**: let the instructor type into a student's live terminal

## console-v1.2.0 (2026-12-09)

### Feat

- **guest**: add the new image's packages to a saved dpkg database

## console-v1.1.1 (2026-12-09)

### Fix

- **web**: start the office apps without a dpkg check

## console-v1.1.0 (2026-12-09)

### Feat

- **guest**: publish the Debian image debian-13.7-5d023f381e9ae226
- **web**: show the release version after the lab name in the top bar and the boot screen (KW_VERSION)
- **web**: Web window, a browser in the page for sites that allow frames
- **web**: Office folder with the office apps in the Dock, Docs out of it
- **guest**: office apps, AWS CLI, Docker with Compose and Terraform in our Debian image

### Fix

- **deploy**: show the Office group in the workshop build (KW_APPS=system,office)

## console-v1.0.0 (2026-12-09)

### Feat

- **guest**: git and kubectl in our Debian image
- **web**: show only the launcher groups a build names (KW_APPS); the workshop build shows System
- **deploy**: self-hosted build of the page
