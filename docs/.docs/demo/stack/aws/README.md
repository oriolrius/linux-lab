<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# The cloud sandbox of the demo stack (local simulation)

Stack item W6, variant B (scenes O5 and R8 of the tours). The
backoffice's AWS module runs with its real handlers against a local mock of the AWS
Innovation Sandbox (ISB) and of the AWS services. **No real AWS account, invented amounts.**
No call goes to a real AWS host: the mock blocks them and counts them, and the count is zero.

| File | What it is |
| --- | --- |
| `../compose.aws.yaml` | the container `lldemo-awssim` and the backoffice's settings; `up.sh` adds it (`../compose-files.sh`) |
| `mock.mjs` | the mock: ISB API, access portal API, AWS services, console link pages, the take steps, the DNS block |
| `data.mjs` | the invented world: accounts, templates, leases, and for each lease its cost by day, resources and events |
| `tokens.json` | the two invented bearer tokens (the backoffice's token mode reads them; the mock accepts only them) |
| `step.sh` | the steps of the takes (reset to a scene, prepare, Lena's active lease, the block log) |
| `verify.mjs` | the W6 verification on the running stack |

## The product change

The backoffice has five new settings, all empty by default (deploy/README.md, AWS). With
them empty, it signs in with the browser and calls the AWS hosts as before.

| Setting | In the demo | What it does |
| --- | --- | --- |
| `ISB_TOKEN_FILE` | `/run/isb/tokens.json` | token mode: both bearer tokens from a JSON file, no browser sign-in (no password, no TOTP seed) |
| `ISB_SSO_URL` | `http://awssim:4770/sso` | the access portal API (accounts, roles, credentials) |
| `AWS_ENDPOINT_URL` | `http://awssim:4770` | one host for every AWS service of the scan |
| `AWS_SIGNIN_URL` | `http://awssim:4770/federation` | the federation endpoint of the console link |
| `AWS_CONSOLE_URL` | `http://awssim:4770/console/{region}` | the console that the link opens |

The other settings exist already: `ISB_PORTAL=http://awssim:4770` (the ISB API is
`<portal>/api`), `ISB_ACCESS_PORTAL`, `ISB_MANAGER_ROLE=IsbManagersPS`, `SCAN_REGIONS=eu-west-1`.

## The image

`../compose.aws.yaml` runs the backoffice image of `LLDEMO_BACKOFFICE_AWS_IMAGE` (default: the
stack's own, `LLDEMO_BACKOFFICE_IMAGE`). The five settings are in the product, so a build of
this repository has them (from the repository root):

```sh
docker buildx build --load --build-arg VERSION=demo -t lldemo/linux-lab-backoffice:local backoffice
```

The takes used a demo build, local only and **never pushed**: the backoffice of console
v1.20.1 plus this change, which was not in a release then. Its page shows the version
`v1.20.1+demo-aws`. The build runs the Go tests (Dockerfile).

## The invented world

Times are relative to the mock's start or to a reset, so each history ends today.

| Persona | Lease | Account | The instructor's role | What the backoffice shows |
| --- | --- | --- | --- | --- |
| Marc Soler | "Cloud basics" ($50, 14 days), active for 9 days | `100000000001` sandbox-01 | yes | the scanned account: cost by day, by service (EC2, VPC, Route 53, CloudWatch, S3) and by region (eu-west-1, us-east-1, global), one running instance `course-site`, a bucket, a function, a topic, write events (one denied `RunInstances`) |
| Aina Puig | "Machine learning lab" ($30, 7 days), active for 5 days | `100000000002` sandbox-02 | no | the count line on the AWS page; on her card the total against the budget and the note on the spend only |
| Yuki Tanaka | "Cloud basics", expired 35 days ago | sandbox-01 | yes | "ended leases" on the AWS page and the account page |
| Lena Hoffmann | scene `backoffice`: a request for "Cloud basics" that waits; after Approve, active on `100000000003` | sandbox-03 | yes | O5: the request, then "Active" on her card |
| Lena Hoffmann | scene `console`: no lease; `step.sh lena-active`: active for 26 hours | sandbox-03 | yes | R8: spend of the budget, by service, one running instance, the scan time |

`sandbox-04` is a second free account. The templates have budget thresholds (alert at 80 %,
freeze at 100 %). Account numbers, keys (`ASIASIM…`, "simulated" secrets) and the instances'
addresses (203.0.113.0/24) are invented. The personas' leases cost what `data.mjs` says; the
ISB total of each lease is the sum of its Cost Explorer days.

## Steps of the takes

```sh
aws/step.sh reset backoffice   # Lena's request waits (start of backoffice-tour-2)
aws/step.sh prepare            # once before the backoffice takes: Marc's account scanned, and
                               # Daniel's credentials request in "Your actions on this account"
aws/step.sh reset console      # Lena has no lease (console files)
aws/step.sh lena-active        # R8, during the cut with a label: her lease is active with history
aws/step.sh state              # the mock's leases
aws/step.sh blocked            # the block log: {"dnsQueries":0,"connections":0,...}
```

The steps of the backoffice go through the instructor's port (`http://127.0.0.1:4750`), to the
routes that the AWS page calls. The mock's own steps are on `http://127.0.0.1:4770/_demo/`.

Clocks: the student card polls every 60 s; the AWS page every 20 s; the backoffice reads the
leases every 2 min (and at once after Approve or Deny), the accounts every 10 min, and scans
the accounts with an active lease and a role every 15 min (the first time 30 s after its start).

### Before the takes

- Start from clean data (`./down.sh --reset && ./up.sh`): the backoffice's database keeps the
  scans of each account, the lease cost history and the audit. A scan of sandbox-03 left from
  a console take or a check shows on Lena's card right after the approval of a backoffice take.
- Then `aws/step.sh prepare`, and check `aws/step.sh blocked` (zero and zero).
- Do not press "Credentials" or "Open console" on a take: the credentials are simulated but
  look like keys, and the console link goes to `http://awssim:4770`, a name that only the
  stack knows.

## The block

The backoffice's DNS server is the mock (`dns: [10.47.0.50]` in `../compose.aws.yaml`; Docker's
resolver forwards to it every name that is not a container). The mock answers every AWS name
(`amazonaws.com`, `amazon.com`, `aws`, `awsapps.com`, `cloudfront.net` and their subdomains)
with its own address and forwards the other names to Docker's resolver. A connection to its
ports 80 or 443 is a call to AWS that the settings missed: the mock logs it (`BLOCK`, with the
TLS server name or the Host header) and closes it. `GET /_demo/blocked` counts the AWS names
asked and the connections since the mock's process started. `docker logs lldemo-awssim` also
keeps the lines of earlier runs of the same container. The mock logs each AWS call it answers
(`aws: <service>@<region> <operation> account <id>`).

## Integration

For the stack lead (files that this item does not edit):

- `up.sh` and `down.sh` already take `compose.aws.yaml` through `compose-files.sh`. Nothing
  else is needed. `up.sh` could print one line: "Cloud sandbox mock: http://127.0.0.1:4770/
  (local simulation)".
- `compose.yaml`, header comment: "Left out: … the AWS sandbox: their variables stay unset"
  is no longer true when `compose.aws.yaml` is in. Suggested text: "the AWS sandbox is a local
  mock in compose.aws.yaml".
- Reserved: the address 10.47.0.50 (`lldemo-awssim`) and the port 127.0.0.1:4770.
- The backoffice's outside names (the public docs site of W1) resolve through the mock. If
  `lldemo-awssim` stops, the backoffice resolves only container names.
- W1 capture rules: the AWS page's "ISB portal" link and the card's "Request one in the
  Innovation Sandbox" link (the card with no lease, console files before R8) point to
  `http://awssim:4770`. The console link carries the product's issuer name in its URL (not on
  the screen). The backoffice shows the version `v1.20.1+demo-aws`.
- `verify.mjs` changes the state (an approval, scans, a credentials request) and leaves the
  scene `backoffice`: run it before the clean reset of the takes, not after.

## Verification (2026-12-12)

On this machine, the stack of the stack lead running (compose.yaml of that day) plus
`compose.aws.yaml`, started with `flock /var/tmp/linuxlab-demo/stack.lock docker compose … up -d
--no-deps awssim backoffice`.

Go (`backoffice/`, `go test ./...` and `go vet ./...`, also with `-tags live`): all pass. The 23
tests of the commit before the change pass unchanged with the new settings empty (the same list,
run on that commit and on the change). Six new tests: `TestReadTokenFile`, `TestEndpointSettings` (empty
settings: no endpoint in the SDK, the AWS hosts), `TestTokenModeISB` (poll, accounts,
credentials and a review against a stand-in, with the tokens of a file), `TestTokenModeNoFile`
(no browser starts), `TestScanEndpoint` (a whole scan: every service at the endpoint, signed
with the role's key), `TestConsoleURLEndpoint`. Each test's HTTP client refuses every host but
its stand-in.

`node verify.mjs`, 20 checks, all pass (third run, 08:57 UTC):

| Check | Result |
| --- | --- |
| Lena's card before the approval | `PendingApproval`, "Cloud basics" |
| AWS page, session | signed in with no browser (token mode), "Daniel Reyes (Manager)" |
| Lena's request | "Cloud basics", budget $50.00, 336 h, with her comment |
| Aina's lease | not in Daniel's table; the count line says 1 |
| Approve (the route of the button) | the lease is active on sandbox-03; the card's own call (`GET /api/student/aws` through Lena's port) gives "Active" at the first call after the approval, because the approval re-reads the leases. The card shows it at its next poll (60 s). |
| AWS page after it | the request left the list; Lena's lease is in the active leases |
| Audit table (a read of the SQLite file) | `daniel.reyes approve lease:<uuid> (lena.hoffmann@campus.example · Cloud basics)` |
| Marc's account | 31 days of cost, 9 with spend, this month $7.96; by service EC2 $6.09, VPC $0.98, Route 53 $0.50, CloudWatch $0.27, S3 $0.13; by region eu-west-1 $5.53, us-east-1 $1.92, global $0.50; scan and cost times; one resource that bills (EC2 `course-site`, 4 in all); 7 write events; no scan error; Daniel's credentials request in "Your actions on this account" |
| Aina's card | $5.45 of $30.00, no detail (the note on the spend only) |
| Console files | Lena has no lease; after `lena-active`: $0.41 of $50.00, by service (EC2, VPC, S3), 1 running instance, the scan time |
| AWS calls | 68 in the run, all answered by the mock |
| Block log | 0 AWS names asked and 0 connections in the run, and since the mock started |

Positive control of the block, after the zero reading: from the backoffice container,
`nslookup ce.us-east-1.amazonaws.com` gave the mock's address and `wget
https://portal.sso.eu-west-1.amazonaws.com/` was cut; the log then had 4 names and 1 connection
(`portal.sso.eu-west-1.amazonaws.com` on 443), all from the backoffice's address. The mock was
restarted to set the count to zero before the third run. A name that is not AWS
(`linuxlab.oriolrius.me`) resolved through the mock. Memory: `lldemo-awssim` 20 MiB, the
backoffice 21 MiB.

Not checked: the card in a browser (Lena's page was in use by another session of the stack
work). The card renders the answer of `GET /api/student/aws` (web/src/themes/campus/AwsWidget.tsx).
