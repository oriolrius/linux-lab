# Linux Lab

[![Security](https://github.com/oriolrius/linux-lab/actions/workflows/security.yml/badge.svg)](https://github.com/oriolrius/linux-lab/actions/workflows/security.yml)
[![Tests](https://github.com/oriolrius/linux-lab/actions/workflows/tests.yml/badge.svg)](https://github.com/oriolrius/linux-lab/actions/workflows/tests.yml)
[![CodeQL](https://github.com/oriolrius/linux-lab/actions/workflows/codeql.yml/badge.svg)](https://github.com/oriolrius/linux-lab/actions/workflows/codeql.yml)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18194/badge)](https://www.bestpractices.dev/projects/18194)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/oriolrius/linux-lab/badge)](https://scorecard.dev/viewer/?uri=github.com/oriolrius/linux-lab)

> A real Linux machine for every student, in a browser tab, and a live view of the whole
> class for the instructor.

**Site and documentation: <https://linuxlab.oriolrius.me>** (features, a demo video, the
architecture, how to deploy it).

A student opens a web address and signs in. A real Linux machine (Debian, with its package
manager and its usual tools) then starts on the student's own device, in that tab. Nothing
is installed, and nobody rents a machine. The instructor sees each terminal and each desktop
live, types in a student's terminal to help, and replays the session later.

The engine is [unkernel](https://github.com/pithings/unkernel) by Pooya Parsa: a Linux
kernel compiled to WebAssembly, with a software AArch64 CPU that runs unmodified arm64
Linux programs. Linux Lab is the lab around it.

## What is in this repository

| Part | Where | What it is |
| --- | --- | --- |
| The lab page | `web/` | The student's desktop in the browser: terminals, windows, the Campus theme, the welcome form, the recordings' senders, the tailnet client, the AI assistant's setup |
| The backoffice | `backoffice/` | The instructor's app (Go + Vue 3): who is online, live terminals and desktops, terminal control, recordings, the tailnet, the assistant's keys, the cloud sandbox view |
| The system image | `guest/` | The Debian image of the lab, with the workshop tools |
| The Slidev addon | `slidev-addon/` | Anonymous live polls from an instructor's deck to the students' labs |
| The deployment tooling | `deploy/` | The images of a deployment (page, Wisp proxy, backoffice, docs), how to build them, and the install: Terraform for an AWS host, Ansible for the stack |
| The docs site | `docs/` | The source of <https://linuxlab.oriolrius.me>, and the tooling of its demo videos (`docs/.docs/demo/`) |
| The engine | `src/`, `kernel/`, `js/`, `include/`, `gl/`, `vk/`, `va/` | unkernel: the kernel patches, the CPU, the SDK and the device back ends |

[ENGINE.md](ENGINE.md) is the engine's own overview (unkernel's README): how it works, how
to build it and how to run it in Node or a browser. [AGENTS.md](AGENTS.md) and `.agents/`
hold the working notes of each area.

## Deploying it

### Install

**[deploy/INSTALL.md](deploy/INSTALL.md) installs the whole stack on one server**, from zero:
the students' page, the backoffice, the docs, the login (Keycloak), the terminal recorder,
the media server with TURN and the class network with its exit node.

- On AWS, Terraform (`deploy/terraform/aws`) makes the server (network, firewall rules,
  public address, and a `sslip.io` name when you have no domain).
- On any Ubuntu or Debian server, Ansible (`deploy/ansible`) installs the stack from the
  public images on `ghcr.io/oriolrius/linux-lab-*`. A second run changes nothing, so the same
  playbook changes a setting or updates the stack.

```sh
cd deploy/terraform/aws && terraform init && terraform apply     # AWS only: the server
cd ../../ansible && ansible-playbook -i inventory.yml -e @my-lab.yml site.yml
ansible-playbook -i inventory.yml -e @my-lab.yml verify.yml      # checks the sites
```

### How a deployment is made

[deploy/README.md](deploy/README.md) describes a deployment: the images, the build
settings of the page, the backoffice and its services (an OpenID Connect login in front
of both, asciinema for terminal recordings, Kurento and TURN for desktop streams, headscale
for the class network, a LiteLLM gateway for the assistant, AWS Innovation Sandbox for the
cloud accounts). Each service is optional: a setting left empty turns its feature off.

A deployment's look and names are a **brand pack**, a directory outside the code (colours,
fonts, logo, wallpaper, names). The repository has a neutral "Linux Lab" pack; a school
builds with its own. A deployment's private files (its brand pack, its host names, its
secrets) stay out of this repository, in the git-ignored `overlay/` directory.

## State

Linux Lab is young. The first deployment is in production for the cloud workshops of a
business school. The engine is an active project that changes fast. Plan a pilot before a
large adoption. Releases have a version (`console-v*` tags) and a change log
([deploy/CHANGELOG.md](deploy/CHANGELOG.md)).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to report a bug, send a change and run the tests.

## Security

[SECURITY.md](SECURITY.md) says how to report a vulnerability, and what keeps secrets and
private data out of this repository.

## Licence

Each file carries its licence in its SPDX header: GPL-2.0-only for the kernel patches,
GPL-2.0-or-later for the engine and the deployment tooling ([LICENSE](LICENSE)), MIT for
the JavaScript, the lab page and the backoffice ([LICENSE-MIT](LICENSE-MIT)).
[THIRD-PARTY.md](THIRD-PARTY.md) lists the third-party parts.

## Author

Linux Lab is designed and built by Oriol Rius. unkernel is Pooya Parsa's work.

- <https://oriolrius.me>: professional work and contact
- <https://oriolrius.blog>: articles and write-ups about the project
- <https://oriolrius.cat>: personal website
