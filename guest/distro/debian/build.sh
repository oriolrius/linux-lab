#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# The Debian distro image: vendor/build/distro/debian.erofs and debian.ext4
# (guest/lib/image.sh), the read-only root that the base initramfs mounts
# under the root overlay: the debian:trixie-slim arm64 root file system,
# Debian's own builds, with apt and debconf set up for a slow CPU and
# nobody at the prompt, and a bash PID 1. The kw guest tools and the
# runtime its init calls (/usr/lib/kw/: mounts, network by DHCP, welcome,
# shutdown) come from the base's kw layer. No pre-overlay hook. The files
# unkernel adds are in rootfs/, at their installed paths
# (guest/lib/stage.sh: install_tree).
#
#   /sbin/init                -> /usr/local/sbin/kw-init (bash; Debian's
#                             /sbin is a link to /usr/sbin): the kw layer's
#                             rc, welcome and net, a login shell on hvc0 and
#                             kwtty serve (respawned); poweroff, halt and
#                             reboot in /usr/local/sbin signal it, and it
#                             runs the layer's shutdown, then reboot(2);
#                             services: sysv-rc's runlevels 2, then 0 or 6
#                             (/usr/sbin/runlevel; no policy-rc.d)
#   /usr/lib/kw-distro        "debian"
#   /usr/lib/kw-image         debian-<version>-<hash of the tree>
#   /var/lib/apt/lists        the package lists of the image's date, as
#                             apt-get update would leave them (pinned)
#   /var/cache/apt/srcpkgcache.bin  apt's source cache of those lists, made
#                             by the image's apt at build time
#   curl, wget, ca-certificates, unzip, procps, less, vim-tiny, xz-utils, zstd,
#   iproute2, htop, tmux, sudo, libatomic1, sysv-rc, dbus-daemon,
#   iputils-ping, traceroute, mtr-tiny, git, kubectl, libxkbcommon0,
#   libvulkan1, libwayland-client0, xdg-desktop-portal, xdg-desktop-portal-gtk,
#   awscli, docker.io, docker-cli, docker-compose, crun and openssh-client
#   installed
#                             (DEBIAN_PACKAGES, below; the build runs the
#                             image's apt on an x86-64 host)
#   /usr/local/bin/terraform  HashiCorp's build (pins.sh)
#   /usr/local/bin/codewhale  the coding agent, Codewhale's static build, and
#                             codew, its short name (pins.sh)
#   /usr/lib/kw-dpkg-status   the image's dpkg database, for kw-dpkg-merge
#                             (kw-init: after an image update, the image's
#                             new packages in the data disk's database)
#   /usr/lib/kw-commands      "NAME PACKAGE" per command of main, for
#                             kw-apt-install (command not found:
#                             etc/profile.d/kw-apt.sh; tools/commands.py)
#   /usr/local/bin/docker     the docker shim: installs docker.io, docker-cli
#                             and crun where missing (the image has them),
#                             writes daemon.json for
#                             this kernel, starts the service, and defaults
#                             to IPv4 bridge networking; its runtime is
#                             /usr/local/libexec/kw-docker-runtime (crun
#                             without a device cgroup)
#   /usr/local/libexec/kw-binfmt  binfmt_misc's interpreter for x86_64 and
#                             i386 binaries (box64), which kw-init
#                             registers; installs box64 on first use
#   /usr/lib/kw/wlandr        wland's relay, a release binary pinned in
#                             pins.sh, which the kw layer's bin/wland starts
#                             (Wayland apps as windows in the page)
#   /usr/lib/kw/xwayland-satellite  rootless Xwayland for wland (Fedora's
#                             build, pinned in pins.sh), which the relay
#                             starts for the first X client
#   user                      the default user of the console and kwtty
#                             sessions (uid 1000, bash, /home/user with
#                             /etc/skel's files and the README), in sudo,
#                             audio, video, input (a group the build adds:
#                             udev would) and users; sudo without a password
#                             (/etc/sudoers.d/kw-user). /etc/skel/.bashrc
#                             leaves the prompt to kw-prompt.sh, and
#                             /etc/bash.bashrc sources /usr/lib/kw/shrc, so
#                             that every interactive shell gets the kw
#                             profile files, not only login shells
#
# The tree is the tarball's in full: glibc's gconv modules (19 MiB, which an
# initramfs would keep resident) and dpkg's and debconf's -old backups stay. An image is paged in on demand, so
# they cost no RAM, and their share of the download is small: 2.1 of the
# erofs image's 25.0 MiB, 1.3 of 18.8 MiB for the ext4 image with zstd -19
# without the package lists and the cache (2026-11-19); with them the erofs
# image is 56.9 MiB (lists 15.6, cache 16.3), the ext4 one 45.5 MiB with
# zstd -19. Booting to the prompt reads neither (4 MiB of the erofs image
# over HTTP, laid out in front by guest/lib/image.sh); apt reads the cache
# lazily (below). iconv to other charsets works as on Debian.
# DEBIAN_TARBALL=file overrides the pinned image (pins.sh);
# KW_DEBIAN_APT_CACHE=0 leaves the cache out.
# KW_WLANDR=<file>: a local static aarch64 wlandr (e.g. a wland checkout's
# zig-out/release/wlandr-link-linux-arm64) instead of the pinned release's,
# for development against an unreleased wland (.agents/web.md, Wayland
# desktop); refused with KW_RELEASE=1.
set -euo pipefail

. "$(dirname "$0")/../../lib/env.sh"   # root, build, guest, dl, base_bundle, fetch_verified
. "$guest/lib/stage.sh"                # distro_unpack, install_tree, install_common
. "$guest/lib/image.sh"                # distro_images, distro_out
. "$guest/distro/debian/pins.sh"       # DEBIAN_*, WLANDR_*, XWS_*, TERRAFORM_*, CODEWHALE_*
umask 022
here="$guest/distro/debian"

distro_unpack debian DEBIAN   # $stage, $DEBIAN_TARBALL

# apt (no recommends, no pdiffs, no pty: rootfs/etc/apt/apt.conf.d/90kw,
# installed below) and debconf: it asks nothing (DEBIAN_FRONTEND=
# noninteractive for every program, also those kwtty starts without a
# shell), set in its database, not /etc/debconf.conf (a conffile).
sed -i '/^Name: debconf\/frontend$/,/^$/ s/^Value: .*/Value: Noninteractive/' "$stage/var/cache/debconf/config.dat"
grep -q '^Value: Noninteractive$' "$stage/var/cache/debconf/config.dat" ||
	{ echo "debian: could not set debconf/frontend" >&2; exit 1; }

# --- apt: package lists and source cache -----------------------------------------
# apt's source cache (/var/cache/apt/srcpkgcache.bin, the parsed package
# lists) on: the image's docker-clean turns both binary caches off and
# deletes them after every dpkg run and update, so that every apt command
# parses all package lists again (12 s here). The image comes with
# srcpkgcache.bin (below). The other cache, pkgcache.bin (the same plus
# dpkg's status), stays off: apt makes it in memory from srcpkgcache.bin
# each time, which costs 0.11 s (apt-cache policy bash 0.23 instead of 0.12
# s, apt-get install -s htop 7.7 s either way), where on disk it would be
# another 45 MB (15 MiB compressed) in the image, rewritten into the upper
# layer (RAM without a data disk) after every dpkg run (2026-11-19). The
# Post-Invoke hooks keep deleting downloaded .deb files. Exact lines, so that
# a change upstream fails the build instead of going unnoticed.
python3 -I - "$stage/etc/apt/apt.conf.d/docker-clean" <<'EOF'
import sys
f = sys.argv[1]
bins = " /var/cache/apt/*.bin"
hooks = [f'{k} {{ "rm -f /var/cache/apt/archives/*.deb /var/cache/apt/archives/partial/*.deb{bins} || true"; }};'
         for k in ("DPkg::Post-Invoke", "APT::Update::Post-Invoke")]
off = ['Dir::Cache::pkgcache "";', 'Dir::Cache::srcpkgcache "";']
lines = open(f).read().split("\n")
for l in hooks + off:
    if lines.count(l) != 1:
        sys.exit(f"debian: {f}: expected the line {l!r} once (upstream changed it?)")
out = []
for l in lines:
    if l in hooks:
        out.append(l.replace(bins, ""))
    elif l == off[1]:
        out.append("# unkernel: the source cache stays on and")
        out.append("# the image comes with it.")
    else:
        out.append(l)
text = "\n".join(out)
if ".bin" in text or "srcpkgcache" in text or text.count("Dir::Cache") != 1:
    sys.exit(f"debian: {f}: the edit went wrong")
open(f, "w").write(text)
EOF

# The package lists, so that apt can install without an apt-get update first:
# main/binary-arm64 of the image's three suites as snapshot.debian.org has
# them at the image's date (DEBIAN_LISTS in pins.sh, SHA-256 pinned),
# stored as apt stores what it fetches from the deb.debian.org URIs of
# debian.sources: InRelease as is, Packages decompressed and verified against
# InRelease, then lz4 as apt writes it (apt-lz4.c), root:root 0644, with the
# mtime apt sets from the server's Last-Modified (mktree.py --keep-mtime
# keeps it). A later apt-get update sees them as its own: Hit for an
# unchanged suite, a normal replacement otherwise.
grep -qxF "# http://snapshot.debian.org/archive/debian/$DEBIAN_LISTS_SNAPSHOT" "$stage/etc/apt/sources.list.d/debian.sources" &&
	grep -qxF "# http://snapshot.debian.org/archive/debian-security/$DEBIAN_LISTS_SNAPSHOT" "$stage/etc/apt/sources.list.d/debian.sources" ||
	{ echo "debian: debian.sources does not name the snapshot $DEBIAN_LISTS_SNAPSHOT (DEBIAN_LISTS_SNAPSHOT in pins.sh)" >&2; exit 1; }
lz4=$("$here/tools/apt-lz4.sh")
lists="$stage/var/lib/apt/lists"
keyring="$stage/usr/share/keyrings/debian-archive-keyring.pgp"
command -v gpgv >/dev/null || echo "debian: no gpgv on this host: the InRelease files are checked by their pinned SHA-256 only" >&2
while read -r archive suite path sum mtime; do
	[ -n "$archive" ] || continue
	file="$dl/debian-lists/$DEBIAN_LISTS_SNAPSHOT/$archive/$suite/$path"
	fetch_verified "https://snapshot.debian.org/archive/$archive/$DEBIAN_LISTS_SNAPSHOT/dists/$suite/$path" "$file" "$sum"
	name="deb.debian.org_${archive}_dists_${suite}_${path//\//_}"
	case $path in
	InRelease)
		if command -v gpgv >/dev/null; then
			gpgv --keyring "$keyring" "$file" 2>/dev/null ||
				{ echo "debian: $file: no good signature by $keyring" >&2; exit 1; }
		fi
		cp "$file" "$lists/$name"
		release="$lists/$name"
		;;
	*.xz)
		# What InRelease (the one just before it) says of the uncompressed file.
		read -r want size < <(awk -v p="${path%.xz}" '/^[^ ]/ { s = ($1 == "SHA256:") } s && $3 == p { print $1, $2 }' "$release")
		xz -dc "$file" > "$file.plain"
		[ "$(sha256sum < "$file.plain" | cut -d' ' -f1)" = "${want:-}" ] && [ "$(stat -c %s "$file.plain")" = "${size:-}" ] ||
			{ echo "debian: $file does not match ${path%.xz} in $release" >&2; exit 1; }
		name="${name%.xz}.lz4"
		"$lz4" < "$file.plain" > "$lists/$name"
		rm -f "$file.plain"
		;;
	*) echo "debian: DEBIAN_LISTS: $path: InRelease or *.xz only" >&2; exit 1 ;;
	esac
	touch -d "@$mtime" "$lists/$name"
done <<< "$DEBIAN_LISTS"

# --- the packages ----------------------------------------------------------------
# The build has two layers. This one, the packages, is the tarball's tree
# with apt set up (above) and apt's configuration and pins from rootfs/
# (etc/apt), with the packages installed; the install cache below keeps it
# between builds, keyed by its inputs only. The other, the kw files, goes on
# top after it (from "command not found" on): they are not in the key, so
# that a change to them rebuilds no install. Debian's packages never read
# them (Debian Policy keeps packages out of /usr/local).
install_tree "$here/rootfs/etc/apt" "$stage/etc/apt"

# The packages the image comes with, on top of the tarball's (with their
# dependencies, no recommends). Adding one is adding its name here.
# libatomic1: the official Node.js build links it (the kw layer's node shim).
# sysv-rc (with insserv and startpar): the service runner kw-init drives
# (below, and rootfs/usr/local/sbin/kw-init).
# dbus-daemon: session buses for desktop apps (dbus-run-session); nothing
# starts at boot (the system bus is the package dbus).
# libxcb-cursor0, libfontconfig1: xwayland-satellite's libraries (with
# fontconfig's DejaVu fonts, about 7 MiB installed).
# iputils-ping, traceroute, mtr-tiny: network checks from the first boot
# (the workshops; through the tailnet's exit node they reach the
# internet).
# git, kubectl: the workshops' tools (Debian's kubectl, trixie's 1.32).
# awscli, docker.io, docker-cli, docker-compose, crun: the AWS CLI and Docker
# with Compose (`docker compose`) from the first boot (the workshops).
# Docker's services do not start at boot (disabled below): the docker shim
# (rootfs/usr/local/bin/docker) writes daemon.json and starts dockerd at its
# first use; the user is in the group docker.
# openssh-client: ssh, scp and sftp (no server).
DEBIAN_PACKAGES="curl wget ca-certificates unzip procps less vim-tiny xz-utils zstd iproute2 htop tmux sudo libatomic1 sysv-rc dbus-daemon libxcb-cursor0 libfontconfig1 iputils-ping traceroute mtr-tiny git kubectl awscli docker.io docker-cli docker-compose crun openssh-client"
# DEBIAN_EXTRA_DEBS (pins.sh): .deb files from outside Debian, checked
# against their pinned SHA-256 and put in /kw-extra of the install's build
# image; dpkg -i installs them after apt has installed DEBIAN_PACKAGES,
# which must hold their dependencies (apt refuses local .deb files with
# --no-download). /kw-extra is not in the final tree.
extra=() extra_names=() extra_pkgs=()
while read -r url sum; do
	[ -n "$url" ] || continue
	name=${url##*/}
	fetch_verified "$url" "$dl/extra-debs/$name" "$sum"
	extra+=("$dl/extra-debs/$name") extra_names+=("/kw-extra/$name") extra_pkgs+=("${name%%-[0-9]*}")
done <<< "${DEBIAN_EXTRA_DEBS:-}"

# The install runs the image's own apt and dpkg on the build host (x86-64):
# Debian's qemu-aarch64 under PRoot (pins.sh), proot -0, so that they run as
# root to themselves, with no root, user namespace or binfmt_misc on the
# host, in a copy of the tree (in_root). 6-8 minutes where the emulated CPU
# took 20-30 (2026-12-09). The copy's tree is the same as it would be in a
# VM on the image: no file of the packages differed from one, the fontconfig
# caches aside (below).
#
# 1. srcpkgcache.bin (apt-cache gencaches). apt checks the cache against the
#    size and mtime of every list (and its own mtime against
#    debian.sources'), and these are the same in the final image: mktree.py
#    keeps the lists' mtimes and gives the cache the upstream epoch, the
#    mtime of debian.sources. Without it the first apt command parses the
#    lists (12 s) and writes it to the upper layer. apt then names the .deb
#    files the packages need (--print-uris; the closure follows from the
#    pinned lists and tarball).
# 2. The packages. The host fetches those .deb files from
#    snapshot.debian.org, checked against the SHA-256 that the baked (pinned)
#    lists give them, and puts them in /kw-debs (apt's archive directory for
#    that run; the tarball has no /var/cache/apt/archives), and apt installs
#    them with --no-download (maintainer scripts included:
#    update-ca-certificates fills /etc/ssl/certs, update-alternatives
#    /etc/alternatives). fc-cache then remakes fontconfig's caches with the
#    font directories at the upstream epoch, the mtime mktree.py gives them,
#    so that the caches are valid in the image and the same in every build
#    (they hold the directories' mtimes). tools/pyc-epoch.py does the same
#    for Python's .pyc files (they hold their .py's mtime): without it
#    Python finds each one stale in the image and compiles the module on
#    every start. What the install created or
#    changed (ctime after a stamp; not /var/log, /tmp, /run, ldconfig's
#    aux-cache with its inode numbers, D-Bus's random machine id (kw-init
#    makes one per machine), apt's caches or the .debs) becomes a tar, and
#    what it deleted a list; both go into the tree, and mktree.py then gives
#    the new files root:root, their modes and the upstream epoch, so a
#    rebuild is identical.
# The install cache: the result depends only on the inputs. The key is the
# SHA-256 of the tree at this point (paths, types, modes, link targets and
# contents), DEBIAN_PACKAGES, DEBIAN_EXTRA_DEBS, KW_DEBIAN_APT_CACHE, the
# pinned qemu-user and PRoot, this section's text and tools/pyc-epoch.py. A key found in
# $KW_DEBIAN_INSTALL_CACHE (default vendor/cache/debian-install;
# deploy/distro.sh keeps it in ~/.cache/linux-lab) gives srcpkgcache.bin,
# the install's tar and its deletions without an install; an install stores
# them there (the newest 4 keys stay). KW_DEBIAN_INSTALL_CACHE=0 turns it
# off.
gen=debian-aptgen
epoch=$(python3 -I -c 'import sys, tarfile; print(max(m.mtime for m in tarfile.open(sys.argv[1])))' "$DEBIAN_TARBALL")
install_cache=${KW_DEBIAN_INSTALL_CACHE:-$vendor/cache/debian-install} install_key=
if [ "$install_cache" != 0 ]; then
	install_key=$( (
		cd "$stage"
		find . -printf '%p %y %m %l\n' | LC_ALL=C sort
		find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum
		printf '%s\n' "$DEBIAN_PACKAGES" "${DEBIAN_EXTRA_DEBS:-}" "${KW_DEBIAN_APT_CACHE:-1}" "$QEMU_USER_SHA256" "$PROOT_SHA256"
		sed -n '/^# --- the packages ---/,/^# --- command not found/p' "$here/build.sh"
		cat "$here/tools/pyc-epoch.py"
	) | sha256sum | cut -c1-16)
fi
layer="$install_cache/$install_key"
if [ -n "$install_key" ] && [ -f "$layer/pkgs.tar" ]; then
	echo "debian: the install of $DEBIAN_PACKAGES ${extra_pkgs[*]} from the cache ($layer)" >&2
else
	[ "$(uname -m)" = x86_64 ] ||
		{ echo "debian: the package install runs on an x86-64 build host (qemu-user and PRoot in pins.sh), not $(uname -m)" >&2; exit 1; }
	tools="$vendor/toolchain/debian-install"
	fetch_verified "$QEMU_USER_URL" "$dl/$QEMU_USER_DEB" "$QEMU_USER_SHA256"
	fetch_verified "$PROOT_URL" "$dl/proot-$PROOT_VERSION" "$PROOT_SHA256"
	if [ "$(cat "$tools/qemu-aarch64.sha256" 2>/dev/null)" != "$QEMU_USER_SHA256" ]; then
		mkdir -p "$tools"
		python3 -I "$here/tools/debfile.py" "$dl/$QEMU_USER_DEB" ./usr/bin/qemu-aarch64 > "$tools/qemu-aarch64"
		chmod 755 "$tools/qemu-aarch64"
		echo "$QEMU_USER_SHA256" > "$tools/qemu-aarch64.sha256"
	fi
	install -m 755 "$dl/proot-$PROOT_VERSION" "$tools/proot"
	# in_root TREE SCRIPT: SCRIPT run by TREE's /bin/sh as root, with TREE as /.
	in_root() {
		"$tools/proot" -0 -q "$tools/qemu-aarch64" -r "$1" -b /dev -b /proc -b /sys -w / \
			/usr/bin/env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root \
			DEBIAN_FRONTEND=noninteractive /bin/sh -c "$2"
	}
	work="$distro_out/$gen-root" out="$distro_out/$gen"
	[ ! -e "$work" ] || { chmod -R u+rwX "$work" && rm -rf "$work"; }
	rm -rf "$out" && mkdir "$out"
	cp -a "$stage" "$work"
	(cd "$work" && find . -mindepth 1 | LC_ALL=C sort) > "$out/before"
	script='set -e'
	[ "${KW_DEBIAN_APT_CACHE:-1}" = 0 ] || script+='; apt-cache gencaches; [ ! -e /var/cache/apt/pkgcache.bin ]'
	script+="; apt-get install -qq --print-uris --no-install-recommends $DEBIAN_PACKAGES > /tmp/kw-uris"
	in_root "$work" "$script" || { echo "debian: apt-cache gencaches or apt-get --print-uris failed" >&2; exit 1; }
	if [ "${KW_DEBIAN_APT_CACHE:-1}" = 0 ]; then
		echo "debian: KW_DEBIAN_APT_CACHE=0: no apt cache in the image" >&2
	else
		cp "$work/var/cache/apt/srcpkgcache.bin" "$out/srcpkgcache.bin"
	fi

	# "ARCHIVE POOL-PATH SHA256" of every package in the baked lists.
	while read -r archive suite path sum mtime; do
		case $path in *Packages.xz) ;; *) continue ;; esac
		xz -dc "$dl/debian-lists/$DEBIAN_LISTS_SNAPSHOT/$archive/$suite/$path" |
			awk -v a="$archive" '/^Filename: / { f = $2 } /^SHA256: / { s = $2 } /^$/ { if (f != "") print a, f, s; f = "" }'
	done <<< "$DEBIAN_LISTS" > "$out/sums"
	mkdir "$work/kw-debs"
	n=0
	while read -r url name _; do
		url=${url//\'/}
		rest=${url#http://deb.debian.org/}
		archive=${rest%%/*}
		path=${rest#*/}
		path=${path//%/\\x}; printf -v path '%b' "$path"   # %2b -> +
		sum=$(awk -v a="$archive" -v p="$path" '$1 == a && $2 == p { print $3; exit }' "$out/sums")
		[ -n "$sum" ] || { echo "debian: $url is in none of the baked package lists" >&2; exit 1; }
		file="$dl/debian-pool/$archive/$path"
		fetch_verified "https://snapshot.debian.org/archive/$archive/$DEBIAN_LISTS_SNAPSHOT/$path" "$file" "$sum"
		cp "$file" "$work/kw-debs/$name"
		n=$((n + 1))
	done < "$work/tmp/kw-uris"
	echo "debian: installing $DEBIAN_PACKAGES ($n packages) ${extra_pkgs[*]}" >&2
	if [ ${#extra[@]} -gt 0 ]; then mkdir "$work/kw-extra" && cp "${extra[@]}" "$work/kw-extra/"; fi
	touch "$out/stamp"
	in_root "$work" "
		set -e
		apt-get install -y -q --no-download --no-install-recommends -o Dir::Cache::Archives=/kw-debs/ \
			$DEBIAN_PACKAGES > /tmp/kw-log 2>&1 ||
			{ cat /tmp/kw-log; exit 1; }
		[ -z \"${extra_names[*]}\" ] || dpkg -i ${extra_names[*]} >> /tmp/kw-log 2>&1 ||
			{ cat /tmp/kw-log; exit 1; }
		[ \"\$(dpkg-query -W -f '\${db:Status-Abbrev}\n' $DEBIAN_PACKAGES ${extra_pkgs[*]} | sort -u)\" = 'ii ' ]
		update-rc.d sudo disable >> /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }
		for s in docker containerd; do [ ! -e /etc/init.d/\$s ] || update-rc.d \$s disable >> /tmp/kw-log 2>&1 || { cat /tmp/kw-log; exit 1; }; done
		if [ -d /usr/share/fonts ] && command -v fc-cache >/dev/null; then
			find /usr/share/fonts -exec touch -h -d @$epoch {} +
			fc-cache -s -f
		fi" ||
		{ echo "debian: installing $DEBIAN_PACKAGES failed" >&2; exit 1; }
	echo "debian: $(python3 -I "$here/tools/pyc-epoch.py" "$work" "$epoch") .pyc files set to the upstream epoch" >&2
	(cd "$work" && find . -mindepth 1 | LC_ALL=C sort) > "$out/after"
	LC_ALL=C comm -23 "$out/before" "$out/after" > "$out/gone"
	(cd "$work" && find . -mindepth 1 -cnewer "$out/stamp" ! -path './var/log/*' ! -path './tmp/*' ! -path './run/*' \
		! -path ./var/cache/ldconfig/aux-cache ! -path ./var/lib/dbus/machine-id ! -path './var/cache/apt/*' \
		! -path './kw-debs*' ! -path './kw-extra*' | LC_ALL=C sort) > "$out/list"
	tar -C "$work" -cf - --no-recursion --numeric-owner -T "$out/list" | zstd -1 -q -o "$out/pkgs.tar"
	chmod -R u+rwX "$work" && rm -rf "$work"
	rm -f "$out"/{before,after,list,sums,stamp}
	layer=$out
	if [ -n "$install_key" ]; then
		c="$install_cache/$install_key"
		rm -rf "$c.part" && mkdir -p "$c.part"
		cp "$out"/* "$c.part/"
		rm -rf "$c" && mv "$c.part" "$c"
		ls -1dt "$install_cache"/*/ | tail -n +5 | xargs -r rm -rf
		echo "debian: the install stored in the cache ($c)" >&2
	fi
fi
[ ! -f "$layer/srcpkgcache.bin" ] || install -m 644 "$layer/srcpkgcache.bin" "$stage/var/cache/apt/srcpkgcache.bin"
while read -r p; do rm -rf "${stage:?}/${p#./}"; done < "$layer/gone"
tar --zstd -xpf "$layer/pkgs.tar" -C "$stage" --no-same-owner
rm -rf "$distro_out/$gen"

# --- command not found: the command -> package map ----------------------------
# /usr/lib/kw-commands for kw-apt-install (rootfs/usr/local/sbin), from
# trixie main's Contents files at the same snapshot (DEBIAN_CONTENTS in
# pins.sh), limited to the packages of its Packages list (tools/commands.py).
# 1.1 MiB, ~0.3 MiB in the erofs image (2026-11-19).
contents=()
while read -r path sum; do
	[ -n "$path" ] || continue
	file="$dl/debian-lists/$DEBIAN_LISTS_SNAPSHOT/debian/trixie/$path"
	fetch_verified "https://snapshot.debian.org/archive/debian/$DEBIAN_LISTS_SNAPSHOT/dists/trixie/$path" "$file" "$sum"
	contents+=("$file")
done <<< "$DEBIAN_CONTENTS"
python3 -I "$here/tools/commands.py" \
	<(xz -dc "$dl/debian-lists/$DEBIAN_LISTS_SNAPSHOT/debian/trixie/main/binary-arm64/Packages.xz") \
	"${contents[@]}" > "$stage/usr/lib/kw-commands"
grep -qx 'rg ripgrep' "$stage/usr/lib/kw-commands" ||
	{ echo "debian: /usr/lib/kw-commands has no rg -> ripgrep" >&2; exit 1; }

# --- boot ---------------------------------------------------------------------
# The hostname (the kw layer's rc sets it from /etc/hostname); DNS comes
# with the DHCP lease (/usr/lib/kw/udhcpc writes /etc/resolv.conf).
echo unkernel > "$stage/etc/hostname"
printf '127.0.0.1\tlocalhost\n127.0.1.1\tunkernel\n::1\tlocalhost ip6-localhost ip6-loopback\n' > "$stage/etc/hosts"

# /sbin/init -> /usr/local/sbin/kw-init (rootfs/usr/sbin/init), poweroff,
# halt and reboot for it, and the shell's prompt.
[ -L "$stage/sbin" ] && [ ! -e "$stage/usr/sbin/init" ] && [ ! -L "$stage/usr/sbin/init" ] ||
	{ echo "debian: expected /sbin -> usr/sbin and no /usr/sbin/init" >&2; exit 1; }
install_tree "$here/rootfs" "$stage"
chmod 440 "$stage/etc/sudoers.d/kw-user"
install_common "$stage"
# wland's relay (pins.sh), for the kw layer's /usr/lib/kw/bin/wland: Wayland
# apps as windows in the page. The layer has no /usr/lib/kw/wlandr, so this
# one shows through its /usr/lib/kw in the merged root.
mkdir -p "$stage/usr/lib/kw"
if [ -n "${KW_WLANDR:-}" ]; then
	[ "${KW_RELEASE:-}" != 1 ] || { echo "KW_WLANDR is for development: a release carries the pinned relay (pins.sh)" >&2; exit 1; }
	[ -f "$KW_WLANDR" ] || { echo "KW_WLANDR=$KW_WLANDR: no such file" >&2; exit 1; }
	echo "debian: wlandr from KW_WLANDR=$KW_WLANDR (not the pinned $WLANDR_VERSION)" >&2
	cp "$KW_WLANDR" "$stage/usr/lib/kw/wlandr"
else
	fetch_verified "$WLANDR_URL" "$dl/$WLANDR_TARBALL" "$WLANDR_SHA256"
	tar -xzf "$dl/$WLANDR_TARBALL" -O wlandr > "$stage/usr/lib/kw/wlandr"
fi
chmod 755 "$stage/usr/lib/kw/wlandr"
# xwayland-satellite (pins.sh), out of Fedora's RPM: X apps as windows in
# the page, through the relay.
fetch_verified "$XWS_URL" "$dl/$XWS_RPM" "$XWS_SHA256"
python3 -I "$here/tools/rpmfile.py" "$dl/$XWS_RPM" ./usr/bin/xwayland-satellite > "$stage/usr/lib/kw/xwayland-satellite"
chmod 755 "$stage/usr/lib/kw/xwayland-satellite"
# Terraform (pins.sh): HashiCorp's linux_arm64 binary out of its zip.
fetch_verified "$TERRAFORM_URL" "$dl/$TERRAFORM_ZIP" "$TERRAFORM_SHA256"
python3 -I -c 'import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("terraform"))' \
	"$dl/$TERRAFORM_ZIP" > "$stage/usr/local/bin/terraform"
chmod 755 "$stage/usr/local/bin/terraform"
# Codewhale (pins.sh): the static binary, and codew (the same program).
fetch_verified "$CODEWHALE_URL" "$dl/codewhale-$CODEWHALE_VERSION-linux-arm64" "$CODEWHALE_SHA256"
install -m 755 "$dl/codewhale-$CODEWHALE_VERSION-linux-arm64" "$stage/usr/local/bin/codewhale"
ln -sf codewhale "$stage/usr/local/bin/codew"

# The image's own dpkg database, for kw-dpkg-merge (rootfs/usr/local/sbin):
# after an image update it adds the image's new packages to a database the
# data disk kept.
cp "$stage/var/lib/dpkg/status" "$stage/usr/lib/kw-dpkg-status"

# --- services ------------------------------------------------------------------
# Debian's packages enable their init scripts (update-rc.d: insserv's links
# in /etc/rcN.d) and start them (invoke-rc.d), and kw-init runs runlevel 2
# at boot. The image's policy-rc.d (docker's: exit 101, start nothing) goes,
# so that an apt-get install starts its service as on a Debian system; it
# stays for the build's own install above. sudo's script (enabled by the
# build, disabled above) only clears /run/sudo, which is new at every boot.
policy="$stage/usr/sbin/policy-rc.d"
[ ! -e "$policy" ] || { grep -qx 'exit 101' "$policy" && rm "$policy"; } ||
	{ echo "debian: $policy is not docker's exit 101 (upstream changed it?)" >&2; exit 1; }

# --- the user -------------------------------------------------------------------
# After the packages, whose scripts may add system users and groups. The
# group input, which udev's package would add (the kw layer's rc gives it
# the input devices), then the account (guest/lib/stage.sh). The user's
# ~/.bashrc (from /etc/skel) would set Debian's prompt over kw-prompt.sh's
# in every shell: the two exact lines become no-ops, so that a change
# upstream fails the build.
grep -q '^input:' "$stage/etc/group" || {
	# The rc uses the name: the first free system gid from 101 (the packages
	# take some: Docker's group).
	gid=$(awk -F: '{ t[$3] = 1 } END { for (g = 101; g < 1000 && (g in t); g++); print g }' "$stage/etc/group")
	[ "$gid" -lt 1000 ] || { echo "debian: no free system gid for the input group" >&2; exit 1; }
	echo "input:x:$gid:" >> "$stage/etc/group"
	echo "input:!::" >> "$stage/etc/gshadow"
}
python3 -I - "$stage/etc/skel/.bashrc" <<'EOF'
import sys
f = sys.argv[1]
lines = open(f).read().split("\n")
ps1 = ["    PS1='${debian_chroot:+($debian_chroot)}\\[\\033[01;32m\\]\\u@\\h\\[\\033[00m\\]:\\[\\033[01;34m\\]\\w\\[\\033[00m\\]\\$ '",
       "    PS1='${debian_chroot:+($debian_chroot)}\\u@\\h:\\w\\$ '"]
for l in ps1:
    if lines.count(l) != 1:
        sys.exit(f"debian: {f}: expected the line {l!r} once (upstream changed it?)")
lines = ["    :  # unkernel: the prompt is /etc/profile.d/kw-prompt.sh's" if l in ps1 else l for l in lines]
open(f, "w").write("\n".join(lines))
EOF
printf '\n%s\n%s\n' '# unkernel: the kw profile files in interactive shells that are not login shells too' \
	'[ -r /usr/lib/kw/shrc ] && . /usr/lib/kw/shrc' >> "$stage/etc/bash.bashrc"
# Without sudo (no bundle or node: no packages) every session stays root's.
if [ -x "$stage/usr/bin/sudo" ]; then
	install_user "$stage" /bin/bash sudo audio video input users $(grep -q '^docker:' "$stage/etc/group" && echo docker)
	install_readme "$stage" debian NAME=Debian USERLAND="glibc, GNU coreutils, bash" PKG="apt install" \
		MIRROR="Debian's" AUTO=KW_AUTO_APT DISTRO=debian REPO=https://github.com/pithings/unkernel
fi

# The command map without the commands the image has (/usr/local: the
# kw-init's poweroff, halt and reboot).
awk 'NR == FNR { have[$0]; next } !($1 in have)' \
	<(find "$stage/usr/bin" "$stage/usr/sbin" "$stage/usr/local/bin" "$stage/usr/local/sbin" -maxdepth 1 ! -type d -printf '%f\n') \
	"$stage/usr/lib/kw-commands" > "$stage/usr/lib/kw-commands.new"
mv "$stage/usr/lib/kw-commands.new" "$stage/usr/lib/kw-commands"

# The warm set (guest/lib/image.sh): what apt reads offline, fetched in the
# background once the guest first reads one of its files: apt's programs and
# libraries and dpkg's state (about 7 MiB of the image), not srcpkgcache.bin
# (16.3 MiB, which would triple it; read lazily, with read-ahead) nor the
# package lists (another 15.6 MiB, of which apt-cache show reads only up to
# a package's record). Plus apt's http method and dpkg's unpackers, which an
# install runs and no offline trace reaches.
KW_WARM_SCRIPT='apt-cache show bash >/dev/null; apt-cache policy >/dev/null; apt show bash >/dev/null 2>&1; apt-get -s install git >/dev/null; dpkg -l >/dev/null'
KW_WARM_EXCLUDE='var/lib/apt/lists/* var/cache/apt/*.bin'
KW_WARM_FILES='usr/lib/apt/methods/http usr/bin/dpkg-deb usr/bin/dpkg-split'
mktree_opts=(--keep-mtime var/lib/apt/lists)
distro_images debian "$stage" "$DEBIAN_TARBALL" "debian-$DEBIAN_VERSION" "${mktree_opts[@]}" "${user_owner[@]}"
# apt in each final image takes the cache as it is: a new one would have
# been written to the upper layer, with a new mtime.
# Needs the base bundle and node: else left unchecked.
kernel="$base_bundle"
if [ -f "$stage/var/cache/apt/srcpkgcache.bin" ] && { [ ! -f "$kernel" ] || ! command -v node >/dev/null; }; then
	echo "debian: WARNING: no $kernel (kernel/build.sh base) or no node: apt's srcpkgcache.bin in the image is not checked" >&2
elif [ -f "$stage/var/cache/apt/srcpkgcache.bin" ]; then
	for fmt in $KW_DISTRO_FORMATS; do
		node "$guest/tools/vm-run.ts" "$kernel" "$distro_out/debian.$fmt" --timeout 120 \
			'apt-cache policy bash >/dev/null && c=/var/cache/apt/srcpkgcache.bin &&
			[ "$(stat -c %Y $c)" = "$(stat -c %Y /etc/apt/sources.list.d/debian.sources)" ]' ||
			{ echo "debian: apt in debian.$fmt does not take its srcpkgcache.bin" >&2; exit 1; }
	done
fi
