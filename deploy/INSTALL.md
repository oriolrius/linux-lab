<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# Installing Linux Lab

This guide installs the whole Linux Lab stack on one Linux host, from zero, with Ansible
(`deploy/ansible`). On AWS, Terraform (`deploy/terraform/aws`) makes the host first.
A second run of the playbook with the same settings changes nothing, so you also use it to
change a setting or to update the stack.

`deploy/README.md` tells what each part does and lists every setting of the images. This
guide tells how to install them.

## What you get

| Site | What it is | Service |
| --- | --- | --- |
| `https://<domain>` | The students' page (Linux in the browser), after a login | `auth` (oauth2-proxy), `web`, `wisp` |
| `https://backoffice.<domain>` | The instructors' backoffice | `backoffice-auth`, `backoffice` |
| `https://docs.<domain>` | The docs site, for the instructors | `docs-auth`, `docs` |
| `https://idp.<domain>` | The identity provider (Keycloak, realm `lab`) | `keycloak`, `postgres` |
| `https://ts.<domain>` | The tailnet's login server and relay (headscale) | `headscale`, `ts-exit`, `exit-filter` |
| `https://cast.<domain>` | The terminal streams and recordings (asciinema) | `asciinema` |
| `turn.<domain>` | TURN for the desktop streams (UDP and TCP 3478, TLS 5349) | `coturn`, `turncreds` |
| (none) | The media server for the desktop streams | `kms`, `kurento-auth` |

`caddy` serves every site and gets their certificates. All services run in Docker Compose
in `/opt/linux-lab` on the host. The images of Linux Lab come from
`ghcr.io/oriolrius/linux-lab-*` (the Images workflow); the others are pinned by digest in
`deploy/ansible/roles/lab/defaults/main.yml`.

Not in the stack: a LiteLLM gateway for the coding agent (give its URL and key, see
Settings) and the AWS Innovation Sandbox module of the backoffice.

## What you need

- A host with Ubuntu 24.04 (or Debian 12 or 13), 4 vCPU, 16 GiB of memory and 40 GiB of
  disk for a class, with a public IPv4 address. A cloud host behind 1:1 NAT works.
- These ports open to everyone: TCP 80 and 443, UDP 443, UDP and TCP 3478, TCP 5349, UDP
  40000-40499 (media server), UDP 50000-50999 (TURN relays). SSH (TCP 22) from your machine.
- DNS: the page's name and its subdomains (`*.<domain>`) point at the host's public address
  before the first run. The certificates need them. With no DNS of your own, use
  `lab.<address with dashes>.sslip.io` (for example `lab.203-0-113-10.sslip.io`): it
  resolves to that address with no setup. sslip.io names share the certificate
  authority's limits with every other user of sslip.io, so use them for tests.
- On your machine: Ansible 2.17 or newer and SSH access to the host as a user with sudo.
  For AWS: Terraform 1.6 or newer and AWS credentials.

## 1. The host

### On AWS, with Terraform

`deploy/terraform/aws` makes a VPC with one public subnet, a security group with the ports
above, an Ubuntu 24.04 instance (`t3.xlarge`, 40 GiB) with a fixed public address, and an
Ansible inventory for it.

```sh
cd deploy/terraform/aws
cp terraform.tfvars.example terraform.tfvars      # region, your SSH key, your address
terraform init -backend-config=path=$HOME/lab-aws.tfstate
terraform apply
terraform output                                   # public_ip, domain, page_url, inventory
```

Keep the state file out of git: it names your host. `domain` is empty by default: the
host then gets an sslip.io name. With your own name, set `domain` and point its DNS
records at `public_ip` before step 3.

### On another host

Make the inventory from the example and give the host's public address and the page's
name:

```sh
cd deploy/ansible
cp inventory.example.yml inventory.yml
```

## 2. The settings

Put your settings in a file of your own (not in git: it names people). The least:

```yaml
# my-lab.yml
lab_acme_email: admin@example.com          # optional
lab_instructors:
  - { username: instructor, email: instructor@example.com, first_name: Ada, last_name: Lovelace }
lab_students:                              # test students (optional)
  - { username: student1, email: student1@example.com, first_name: Alan, last_name: Turing }
```

`deploy/ansible/roles/lab/defaults/main.yml` lists every setting with what it does. The
ones you change most:

| Setting | Default | What it does |
| --- | --- | --- |
| `lab_domain`, `lab_public_ipv4` | (Terraform writes them) | the page's name and the host's address |
| `lab_instructors` | none: give one at least | backoffice and docs users; tailnet group `instructors` |
| `lab_students` | none | test students made in Keycloak |
| `lab_email_domains` | `["*"]` | the email domains that may open the page |
| `lab_practices` | `[P1, P2, P3]` | the workshops of the welcome form |
| `lab_version` | `latest` | the tag of the Linux Lab images (for example `2.1.0`) |
| `lab_tailnet`, `lab_desktops`, `lab_terminals` | `true` | turn off a part (tailnet, desktop streams, terminal streams) |
| `lab_desktop_s3_*` | empty | object storage for the desktop clips; empty: they stay on the host |
| `lab_litellm_*` | empty | an existing LiteLLM gateway for the coding agent |

## 3. Install

```sh
cd deploy/ansible
ansible-galaxy collection install -r requirements.yml -p .collections
ansible-playbook -i inventory.yml -e @my-lab.yml site.yml
```

With Terraform, the inventory is the file of its output `inventory`
(`-i ../terraform/aws/inventory.yml`).

The first run takes about 10 minutes. It installs Docker, makes the secrets, starts the
database, Keycloak, caddy (which gets the certificates), asciinema and headscale, then sets
up the realm, its clients and users, the database roles and the tailnet's keys, and starts
the rest. At the end it prints the sites.

## 4. Check

```sh
ansible-playbook -i inventory.yml -e @my-lab.yml verify.yml
```

It checks from your machine that each site answers with a valid certificate, that the
login goes to the lab's identity provider, that the tailnet's login server gives its key,
and on the host that every container runs and is healthy.

Then in a browser:

1. Read the instructor's password on the host:
   `sudo cat /opt/linux-lab/secrets/users/<username>`.
2. Open `https://backoffice.<domain>` and sign in as the instructor.
3. In another browser (or a private window), open `https://<domain>` and sign in as a
   student. The machine boots, the welcome form asks for the workshop, and the boot screen
   says that the terminal recording, the desktop stream and the workshop network connect.
4. In the backoffice, the student is online, with a live terminal and a live desktop.

## Operations

- **Change a setting or update**: change the settings file (for example `lab_version`) and
  run `site.yml` again. Compose replaces only the containers that changed.
- **Users**: the realm is a normal Keycloak realm. Add users there, or add an identity
  provider to it. The admin password is in `/opt/linux-lab/secrets/env/keycloak_admin_password`.
  A user in the group `instructors` opens the backoffice and the docs only when the
  backoffice's `ALLOWED_USERS` (from `lab_instructors`) names them too.
- **Slidev slides and polls**: the decks' token is in `/opt/linux-lab/secrets/deck_token`
  (mounted as `DECK_TOKEN_FILE`, with `--skip-auth-route=^/api/deck/` already configured on
  `backoffice-auth`). Install [`slidev-addon-linux-lab`](https://www.npmjs.com/package/slidev-addon-linux-lab)
  from npm in your Slidev deck and put the backoffice URL and token in `.env.local`
  ([slidev-addon/README.md](../slidev-addon/README.md)).
- **Attendance**: schedule photo-verified sessions in Backoffice → **Class → Attendance**;
  photos are kept in SQLite only until confirmed or `ATTENDANCE_PHOTO_TTL` (default `48h`).
- **Backups**: `/opt/linux-lab/secrets` (all the secrets: without them the data is useless)
  and `/opt/linux-lab/data` (databases, recordings, the tailnet's keys). The students' Linux
  disks live in their browsers, not on the host.
- **Remove**: on AWS, `terraform destroy`. Elsewhere, `docker compose down` in
  `/opt/linux-lab`, then delete the folder.

## Notes

- The TURN server's TLS port is 5349, not 443 (caddy has 443): a network that lets only
  HTTPS out cannot reach it, but such networks still reach the page.
- caddy renews the certificates; a weekly cron job makes coturn read its new certificate.
- The first instructor owns the exit node's key in the tailnet. The exit node logs in once;
  its state stays in `/opt/linux-lab/data/ts-exit`.
- The media server's control socket listens only on the host's address on the stack's
  network (the gateway of `lab_net_edge`), never on the public interface.
