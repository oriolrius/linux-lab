# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
"""Write one file of a Debian package to stdout: debfile.py DEB PATH.

The Debian image's build takes qemu-aarch64 out of Debian's qemu-user
package (build.sh, pins.sh) on hosts that may have no dpkg-deb. A .deb is
an ar archive whose data.tar member (xz, gzip, zstd or plain) holds the
files. PATH is as the archive names it, with or without the leading "./".
"""
import io
import subprocess
import sys
import tarfile


def members(data: bytes):
    if data[:8] != b"!<arch>\n":
        sys.exit("debfile: not an ar archive")
    pos = 8
    while pos + 60 <= len(data):
        h = data[pos:pos + 60]
        name = h[:16].decode().strip().rstrip("/")
        size = int(h[48:58].decode().strip())
        yield name, data[pos + 60:pos + 60 + size]
        pos += 60 + size + (size & 1)


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("usage: debfile.py DEB PATH")
    want = sys.argv[2].removeprefix("./")
    for name, body in members(open(sys.argv[1], "rb").read()):
        if not name.startswith("data.tar"):
            continue
        if name.endswith(".zst"):
            body = subprocess.run(["zstd", "-dcq"], input=body, stdout=subprocess.PIPE, check=True).stdout
        with tarfile.open(fileobj=io.BytesIO(body)) as tar:
            for m in tar:
                if m.isfile() and m.name.removeprefix("./") == want:
                    sys.stdout.buffer.write(tar.extractfile(m).read())
                    return
        sys.exit(f"debfile: {want}: not in the package")
    sys.exit("debfile: no data.tar member")


main()
