#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# The steps of the takes for the cloud sandbox (local simulation, README.md). The mock's
# own steps go to http://127.0.0.1:4770/_demo/...; the backoffice's go through the
# instructor's port of proxy.mjs (http://127.0.0.1:4750, Daniel's identity), to the
# backoffice's own routes, the ones its AWS page calls.
#
#   step.sh state                  the mock's leases (status, account, spend, budget)
#   step.sh blocked                the block log: calls to real AWS hosts (must be 0 and 0)
#   step.sh reset backoffice       Lena's request waits (the backoffice files, O5)
#   step.sh reset console          Lena has no lease (the console files, before R8)
#   step.sh prepare                before the backoffice takes: the backoffice reads the
#                                  leases again, scans Marc's account, and Daniel asks for
#                                  credentials of it once ("Your actions on this account")
#   step.sh lena-active            R8: Lena's lease is active with 26 hours of history; the
#                                  backoffice reads the leases and scans her account at once
#                                  (her card shows it at its next poll, within 1 minute)
set -euo pipefail
mock=${AWSSIM_URL:-http://127.0.0.1:4770}
bo=${BACKOFFICE_URL:-http://127.0.0.1:4750}
marc=100000000001
lena=100000000003

say() { printf '%s\n' "$*" >&2; }
post() { curl -fsS -X POST "$@"; }
refresh() { post -o /dev/null "$bo/api/aws/refresh" && say "backoffice: leases and accounts read again"; }
scan() { post -o /dev/null "$bo/api/aws/accounts/$1/scan" && say "backoffice: account $1 scanned"; }

case ${1:-} in
state) curl -fsS "$mock/_demo/state" ;;
blocked) curl -fsS "$mock/_demo/blocked" ;;
reset)
	post "$mock/_demo/reset?scene=${2:?backoffice or console}" >/dev/null && say "mock: scene ${2}"
	refresh ;;
prepare)
	refresh
	scan "$marc"
	# The answer has the simulated credentials: keep it off the screen and out of logs.
	post -o /dev/null -H 'Content-Type: application/json' -d '{}' "$bo/api/aws/accounts/$marc/credentials" &&
		say "backoffice: Daniel asked for credentials of account $marc (audit entry)" ;;
lena-active)
	post "$mock/_demo/lena-active" >/dev/null && say "mock: Lena's lease is active"
	refresh
	scan "$lena" ;;
*) sed -n '10,19p' "$0" >&2; exit 2 ;;
esac
