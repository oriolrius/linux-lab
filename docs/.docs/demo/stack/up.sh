#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# Starts the Linux Lab local demo stack. The first run makes the local secrets in
# $LLDEMO_SECRETS (default /var/tmp/linuxlab-demo/secrets, outside the repository), the
# demo CA and the server certificate of the HTTPS names (secrets/tls), and the data folders.
# Headscale starts first: up.sh makes its API key for the backoffice, its user "daniel" (the
# instructor's client) and the one-use keys of the exit node and of Daniel's client.
# It needs two files that it does not make: upstream-litellm-key (the owner's demo key of
# the gateway) and upstream-litellm-url (the gateway's address), both in $LLDEMO_SECRETS.
# Other agents share this stack: run it under `flock /var/tmp/linuxlab-demo/stack.lock`.
# Arguments go to `docker compose up -d` (for example one service name).
# The shell's environment goes on to compose.yaml (its header lists the LLDEMO_* variables:
# the images, the model names, the page's text changes). LLDEMO_S3_BUCKET is also read here:
# the bucket of the desktop clips (default lab-desktops).
set -euo pipefail
cd "$(dirname "$0")"
. ./compose-files.sh
data=${LLDEMO_DATA:-/var/tmp/linuxlab-demo/data}
secrets=${LLDEMO_SECRETS:-/var/tmp/linuxlab-demo/secrets}
mkdir -p "$secrets" "$data/backoffice" "$data/recordings"
chmod 700 "$secrets"
for f in upstream-litellm-key upstream-litellm-url; do
	[ -s "$secrets/$f" ] || { echo "missing $secrets/$f (the owner's gateway: see README.md, The assistant)" >&2; exit 1; }
done
# One secret file each, made when it is missing (secret NAME [MODE] COMMAND...).
secret() {
	local f=$secrets/$1 mode=$2
	shift 2
	[ -s "$f" ] || { "$@" >"$f"; chmod "$mode" "$f"; }
}
if [ ! -s "$secrets/compose.env" ]; then
	pg=$(openssl rand -hex 24)
	{
		echo "POSTGRES_PASSWORD=$pg"
		echo "SECRET_KEY_BASE=$(openssl rand -hex 64)"
	} >"$secrets/compose.env"
	echo "postgresql://asciinema:$pg@asciinema-db/asciinema?sslmode=disable" >"$secrets/asciinema_db"
	chmod 600 "$secrets/compose.env"
	chmod 644 "$secrets/asciinema_db"   # read by the backoffice's user (uid 1000)
fi
# Values added to compose.env after the first version of the stack.
grep -q '^S3_SECRET=' "$secrets/compose.env" || echo "S3_SECRET=$(openssl rand -hex 24)" >>"$secrets/compose.env"
grep -q '^LITELLM_DB_PASSWORD=' "$secrets/compose.env" || echo "LITELLM_DB_PASSWORD=$(openssl rand -hex 24)" >>"$secrets/compose.env"
# shellcheck disable=SC1091
. "$secrets/compose.env"
secret kc_reader 644 openssl rand -hex 16
secret kurento_app 644 openssl rand -hex 16
secret s3_desktops 644 printf '%s\n' "$S3_SECRET"
secret litellm_db 600 printf '%s\n' "$LITELLM_DB_PASSWORD"
secret litellm_master_key 644 sh -c 'echo "sk-lldemo-$(openssl rand -hex 24)"'   # this stack only
# The demo CA and one server certificate for the stack's HTTPS names (proxy.mjs, TLS ports
# 4760 and 4761). Only the recording browsers trust the CA (their own NSS database,
# ../record/README.md). A name added to `names` makes a new server certificate.
tls=$secrets/tls
names="lab.campus.example backoffice.campus.example docs.campus.example ts.campus.example"
if [ ! -s "$tls/ca.crt" ]; then
	mkdir -p "$tls"
	openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 \
		-subj "/O=Linux Lab demo/CN=Linux Lab demo CA" \
		-addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
		-keyout "$tls/ca.key" -out "$tls/ca.crt" 2>/dev/null
fi
san=$(printf 'DNS:%s,' $names); san=${san%,}
if [ ! -s "$tls/server.crt" ] || ! openssl x509 -in "$tls/server.crt" -noout -ext subjectAltName 2>/dev/null | grep -q "${names##* }"; then
	openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
		-subj "/O=Linux Lab demo/CN=lab.campus.example" -keyout "$tls/server.key" -out "$tls/server.csr" 2>/dev/null
	printf '%s\n' "basicConstraints=critical,CA:FALSE" "keyUsage=critical,digitalSignature" \
		"extendedKeyUsage=serverAuth" "subjectAltName=$san" >"$tls/server.ext"
	openssl x509 -req -in "$tls/server.csr" -CA "$tls/ca.crt" -CAkey "$tls/ca.key" -CAcreateserial \
		-days 365 -extfile "$tls/server.ext" -out "$tls/server.crt" 2>/dev/null
	rm -f "$tls/server.csr" "$tls/server.ext" "$tls/ca.srl"
	chmod 600 "$tls/ca.key" "$tls/server.key"
	chmod 644 "$tls/ca.crt" "$tls/server.crt"
fi
export LLDEMO_DATA=$data LLDEMO_SECRETS=$secrets LLDEMO_S3_BUCKET=${LLDEMO_S3_BUCKET:-lab-desktops}
compose() { docker compose "${COMPOSE_FILES[@]}" --env-file "$secrets/compose.env" "$@"; }
# The private network: headscale, then its keys (a file only when it is missing; the clients
# read their key at the first login only, down.sh --reset deletes them with headscale's data;
# mode 644: root without capabilities in the clients reads them).
for f in headscale_api_key ts_exit_authkey ts_daniel_authkey; do [ -e "$secrets/$f" ] || : >"$secrets/$f"; done
compose up -d --wait headscale
hs() { docker exec lldemo-headscale headscale --config /etc/headscale/config.yaml "$@"; }
[ -s "$secrets/headscale_api_key" ] || { hs apikeys create --expiration 3650d >"$secrets/headscale_api_key"; chmod 644 "$secrets/headscale_api_key"; }
hs users list -o json | grep -q '"name": *"daniel"' || hs users create daniel >/dev/null
daniel=$(hs users list -o json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).find(u=>u.name==="daniel").id))')
[ -s "$secrets/ts_exit_authkey" ] || { hs preauthkeys create --tags tag:exit --expiration 1h -o json |
	node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).key))' >"$secrets/ts_exit_authkey"; chmod 644 "$secrets/ts_exit_authkey"; }
[ -s "$secrets/ts_daniel_authkey" ] || { hs preauthkeys create --user "$daniel" --expiration 1h -o json |
	node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).key))' >"$secrets/ts_daniel_authkey"; chmod 644 "$secrets/ts_daniel_authkey"; }
compose up -d "$@"
echo "waiting for the backoffice, the asciinema server and the S3 store..."
for _ in $(seq 90); do
	if curl -fsS -o /dev/null http://127.0.0.1:4750/healthz 2>/dev/null &&
		curl -fsS -o /dev/null http://127.0.0.1:4759/ 2>/dev/null &&
		curl -sS -o /dev/null http://127.0.0.1:4757/ 2>/dev/null; then
		ok=1
		break
	fi
	sleep 2
done
# The desktop clips' bucket (an existing one is kept).
docker run --rm --network lldemo -e S3_ACCESS_KEY=lldemo-desktops -e S3_SECRET="$S3_SECRET" \
	-v "$PWD/s3-bucket.mjs:/s3-bucket.mjs:ro" node:24.12-bookworm-slim \
	node /s3-bucket.mjs make http://s3:9000 "$LLDEMO_S3_BUCKET" || ok=
compose ps --format 'table {{.Name}}\t{{.Status}}\t{{.Ports}}'
[ "${ok:-}" = 1 ] || { echo "not ready: see docker compose logs" >&2; exit 1; }
cat <<EOT

Instructor (Daniel Reyes):  http://localhost:4750/  (https://backoffice.campus.example -> :4760)
Student Lena Hoffmann:      http://localhost:4751/  (https://lab.campus.example -> :4761)
Students Aina, Marc, Yuki, Omar: http://localhost:4752/ .. :4755/
asciinema server:           http://localhost:4759/
LiteLLM (master key):       http://localhost:4756/   S3: http://localhost:4757/   metrics: http://localhost:4758/metrics
headscale:                  https://ts.campus.example:4764 (-> :4764)   Daniel's tailnet proxy: http://127.0.0.1:4765
EOT
