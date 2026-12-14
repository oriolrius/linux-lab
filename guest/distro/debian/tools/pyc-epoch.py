# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
"""pyc-epoch.py ROOT EPOCH: keep Python's bytecode caches valid in the image.

A timestamp .pyc (PEP 552, flags 0) holds the mtime and size of its .py,
and Python compiles the .py again when they differ from the file's. The
image gives the packages' files the upstream epoch (mktree.py), so every
.pyc that the install compiled would be stale there: Python then compiles
the modules on every start (`aws --version`: 76 s in place of 10 s under
kwemu, 2026-12-10), and a user who is not root cannot write the result.
For each such .pyc under ROOT that matches its .py now, this sets the .py's
mtime to EPOCH and writes EPOCH into the .pyc. Prints the count. A .py
that is a symlink (sitecustomize.py, _sysconfigdata) counts by its target
in ROOT, which Python stats; two .py can share one target, so each
target is compared by its stat from before this script changed it.
"""
import os
import struct
import sys

root, epoch = os.path.normpath(sys.argv[1]), int(sys.argv[2])


def resolve(p):
	"""p with its symlinks followed inside ROOT, or None."""
	for _ in range(40):
		if not os.path.islink(p):
			return p
		t = os.readlink(p)
		p = os.path.normpath(os.path.join(root, t.lstrip("/")) if t.startswith("/") else os.path.join(os.path.dirname(p), t))
		if not p.startswith(root + "/"):
			return None
	return None


n = 0
old = {}  # target: (mtime, size) before this script set its mtime
for d, dirs, files in os.walk(root):
	if os.path.basename(d) != "__pycache__":
		continue
	for f in files:
		if not f.endswith(".pyc"):
			continue
		pyc = os.path.join(d, f)
		src = resolve(os.path.join(os.path.dirname(d), f.split(".", 1)[0] + ".py"))
		if os.path.islink(pyc) or src is None or not os.path.isfile(src):
			continue
		with open(pyc, "r+b") as fh:
			head = fh.read(16)
			if len(head) < 16:
				continue
			flags, mtime, size = struct.unpack("<III", head[4:16])
			if src not in old:
				st = os.stat(src)
				old[src] = (int(st.st_mtime) & 0xFFFFFFFF, st.st_size & 0xFFFFFFFF)
			if flags != 0 or (mtime, size) != old[src]:
				continue
			fh.seek(8)
			fh.write(struct.pack("<I", epoch & 0xFFFFFFFF))
		os.utime(src, (epoch, epoch))
		n += 1
print(n)
