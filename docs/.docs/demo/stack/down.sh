#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# Stops the Linux Lab local demo stack. --reset also deletes its data: the asciinema
# database and recordings, the backoffice's SQLite, the desktop recordings, the S3 store,
# the local LiteLLM's database (the students' keys and usage), headscale's data and the tailnet
# clients' state (with their keys), and the stack's made secrets in
# $LLDEMO_SECRETS. The demo CA and server certificate (secrets/tls) and the owner's gateway
# files (upstream-litellm-*) stay. The students' machines (their data disks) live in the
# browser profiles, not here. Run it under `flock /var/tmp/linuxlab-demo/stack.lock`.
set -euo pipefail
cd "$(dirname "$0")"
. ./compose-files.sh
data=${LLDEMO_DATA:-/var/tmp/linuxlab-demo/data}
secrets=${LLDEMO_SECRETS:-/var/tmp/linuxlab-demo/secrets}
export LLDEMO_SECRETS=$secrets LLDEMO_DATA=$data
env=$secrets/compose.env
[ -s "$env" ] || env=/dev/null
dummy=(POSTGRES_PASSWORD=x SECRET_KEY_BASE=x S3_SECRET=x LITELLM_DB_PASSWORD=x)
if [ "${1:-}" = --reset ]; then
	env "${dummy[@]}" docker compose "${COMPOSE_FILES[@]}" --env-file "$env" down -v --remove-orphans
	# The recordings are files of uid 1000 (KMS and the backoffice).
	rm -rf "$data/backoffice" "$data/recordings"
	rm -f "$secrets/compose.env" "$secrets/asciinema_db" "$secrets/kc_reader" "$secrets/kurento_app" \
		"$secrets/s3_desktops" "$secrets/litellm_db" "$secrets/litellm_master_key" \
		"$secrets/headscale_api_key" "$secrets/ts_exit_authkey" "$secrets/ts_daniel_authkey"
	echo "stack stopped; data and made secrets deleted (secrets/tls and upstream-litellm-* stay)"
else
	env "${dummy[@]}" docker compose "${COMPOSE_FILES[@]}" --env-file "$env" down --remove-orphans
	echo "stack stopped; data kept (./down.sh --reset deletes it)"
fi
