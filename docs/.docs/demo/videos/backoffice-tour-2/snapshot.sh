#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# Saves or restores the whole data of the demo stack (its Docker volumes, $LLDEMO_DATA and the
# made secrets), so that the class data of the first UTC day (prepare-day1.mjs) is still
# there for the take of "Run the service" on the next UTC day, after other takes reset the
# stack. Run under `flock /var/tmp/linuxlab-demo/stack.lock`.
#   snapshot.sh save    [DIR]   stops the stack (data kept) and saves it
#   snapshot.sh restore [DIR]   stops the stack, deletes its data, restores DIR; then ./up.sh
# DIR defaults to /var/tmp/linuxlab-demo/backoffice-tour-2/day1.
set -euo pipefail
cd "$(dirname "$0")/../../stack"
dir=${2:-/var/tmp/linuxlab-demo/backoffice-tour-2/day1}
data=${LLDEMO_DATA:-/var/tmp/linuxlab-demo/data}
secrets=${LLDEMO_SECRETS:-/var/tmp/linuxlab-demo/secrets}
vols=(lldemo-asciinema-pg lldemo-asciinema-data lldemo-asciinema-cache lldemo-s3 lldemo-litellm-pg lldemo-headscale lldemo-ts-exit lldemo-ts-daniel)
made=(compose.env asciinema_db kc_reader kurento_app s3_desktops litellm_db litellm_master_key headscale_api_key ts_exit_authkey ts_daniel_authkey)
case "${1:-}" in
save)
	./down.sh
	rm -rf "$dir"; mkdir -p "$dir/vol" "$dir/secrets"
	for v in "${vols[@]}"; do
		docker run --rm -v "$v:/v:ro" -v "$dir/vol:/out" alpine:3.20 tar -C /v -cf "/out/$v.tar" .
	done
	docker run --rm -v "$data:/d:ro" -v "$dir:/out" alpine:3.20 tar -C /d -cf /out/data.tar .
	for f in "${made[@]}"; do cp -p "$secrets/$f" "$dir/secrets/"; done
	du -sh "$dir"
	;;
restore)
	[ -d "$dir/vol" ] || { echo "no snapshot in $dir" >&2; exit 1; }
	./down.sh --reset
	for v in "${vols[@]}"; do
		docker volume create "$v" >/dev/null
		docker run --rm -v "$v:/v" -v "$dir/vol:/in:ro" alpine:3.20 sh -c "tar -C /v -xpf /in/$v.tar"
	done
	mkdir -p "$data"
	docker run --rm -v "$data:/d" -v "$dir:/in:ro" alpine:3.20 sh -c "tar -C /d -xpf /in/data.tar"
	for f in "${made[@]}"; do cp -p "$dir/secrets/$f" "$secrets/"; done
	echo "restored from $dir; now ./up.sh"
	;;
*) echo "usage: snapshot.sh save|restore [DIR]" >&2; exit 2 ;;
esac
