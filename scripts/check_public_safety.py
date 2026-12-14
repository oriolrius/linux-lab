#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
"""Stop private data from reaching this public repository.

  check_public_safety.py FILE...          the given files, from the working tree
  check_public_safety.py --staged         every file of the index
  check_public_safety.py --all            every tracked file and every untracked file that is not ignored
  check_public_safety.py --history [REV]  every own commit reachable from REV (default HEAD): message,
                                          author, committer and tree
  check_public_safety.py --msg FILE       a commit message file (every line of it)

Only own names and own content are read. Public already, and skipped: a path name that some
upstream revision has, a blob that some upstream revision has, and a line that some upstream
version of the same file has (the upstream ref: --upstream, PUBLIC_SAFETY_UPSTREAM, default
refs/remotes/upstream/main). A name that starts with refs/ is that ref and no other: a branch
or a tag with a look-alike name cannot take its place.

Generic rules (the marker "public-safety: allow" on a line silences them for that line):
  host        the host of a URL or the domain of an e-mail address that the allow file does not have
  ip          an IPv4 address outside the allowed networks
  home-path   the home folder of a real account
  uuid        a UUID that is not a placeholder
  file-type   a file name that usually holds secrets (.env, .env.local, .pem, .key, id_rsa, ...)
  author      with --check-authors: an author or committer address that the allow file does not have

The allow file (public-safety-allow.txt, next to this script; --allow FILE) has one entry on
each line: domain NAME (the name and its subdomains), host NAME (that name only), net CIDR,
uuid VALUE, author PATTERN, file PATTERN (a path that may have a secret-like name).

The private denylist is never in the repository: .public-safety-denylist in the root
(git-ignored), the file that PUBLIC_SAFETY_DENYLIST_FILE names, and the content of
PUBLIC_SAFETY_DENYLIST. An entry is a regular expression (no case), or label<TAB>regex; a
label that ends with @text is not applied to binary files. The list is applied to own path
names, to content, to commit messages and to the names and addresses of authors and
committers. A finding never shows the entry, the matched text or the line.

For a public log (CI):
  --summary       print only how many findings each rule has: a position or a value in a log
                  is one more copy of the data, and it points at it. An error does not repeat
                  an argument either
  --private-only  apply the private denylist only
Give the denylist only to code that you trust: a pull request can change this script.
--require-denylist and --private-only need a denylist from outside the checkout (one of the
two environment variables): a file of the checkout cannot stand in for it. A denylist file
that is in the index, or in the commit that is checked out, stops the check (exit 2): its
text is public then, and not a rule of yours.

A file with a NUL byte in its first 8000 bytes is text only when it reads as UTF-16 or UTF-32
(git's own test for a binary file, and those two encodings). With a NUL byte further on, the
file is read as UTF-8 and also as UTF-16 or UTF-32 when it reads as such.

Not covered: credentials (gitleaks does that), IPv6 addresses, host names that are not in a
URL or an e-mail address, a private name in the path or the query of an approved host, tag
names and tag messages, the content of archives and of other binary files (the denylist reads
their bytes; the generic rules do not).

Exit 0: clean. Exit 1: findings. Exit 2: the check could not run.
"""

from __future__ import annotations

import argparse
import fnmatch
import hashlib
import ipaddress
import os
import re
import stat
import subprocess
import sys
import unicodedata
import warnings
from collections import Counter
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple

ALLOW_MARKER = "public-safety: allow"
DENYLIST_NAME = ".public-safety-denylist"
DEFAULT_UPSTREAM = "refs/remotes/upstream/main"
# A letter or a digit of any script: a host name can be in Unicode (an internationalised name).
ALNUM = r"[^\W_]"
# A host name, or a template of one. No underscore: a host name has none, and a file name
# that starts with an e-mail address goes on with one (name@host_1.webm).
NAME = r"(?:" + ALNUM + r"|[.*%$~-]|\{+[\w.-]+\}+|<[\w.-]+>)+"
LABELS = r"(?:(?:" + ALNUM + r"|-)+\.)+(?:[^\W\d_]{2,}|xn--[a-z0-9-]{2,})"
EMAIL = re.compile(r"(?<=[\w.%+\]\-])@(" + NAME + ")", re.I)
URL = re.compile(r"""\b[a-z][a-z0-9+.-]*://(?:[^/@\s?#"'(),]+@)?(""" + NAME + ")", re.I)
CONCAT = re.compile(r"""["']\s*\+""")
HOST = re.compile(LABELS, re.I)
# The literal end of a name that starts with a template: <name>.corp.example, %s.corp.example.
TAIL = re.compile(r"(?:[^\w.-]|_)\.?(" + LABELS + ")$", re.I)
# The other full stops that a browser takes as the separator of a host name's labels.
DOTS = {0x3002: ".", 0xFF0E: ".", 0xFF61: "."}
MAX_HOST = 253  # a longer name is not a host name: it is reported, never compared
IP = re.compile(r"(?<!\w)(?<!\d\.)(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?!\w|\.[0-9])", re.ASCII)
# The reduced version that a browser sends in its user agent string: Chrome/152.0.0.0.
BROWSER = re.compile(r"\b(?:Chrome|Chromium|HeadlessChrome|CriOS|Edg|EdgA|EdgiOS|OPR)/$")
# A Windows home folder too, also as it is in a string literal (two backslashes).
HOME = re.compile(r"(?:/home/|/Users/|[a-z]:\\{1,2}Users\\{1,2})([a-z0-9._-]+)", re.I | re.ASCII)
ACCOUNTS = {"user", "me", "runner", "username", "node", "root", "ubuntu", "linuxbrew", "app", "student"}
UUID = re.compile(r"\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b", re.I)
# No exception for "example" or "sample" in a name: such a file goes into the allow file.
SECRET_NAME = re.compile(
    r"\.env(?:rc)?(?:\..*)?"
    r"|.*\.(?:env|pem|key|p12|pfx|der|kdbx|session|jks|keystore|ppk|tfstate|tfvars)"
    r"|\.netrc|\.pgpass|\.htpasswd|id_(?:rsa|dsa|ecdsa|ed25519)", re.I | re.S)
# Loopback, the unspecified address, netmasks and the documentation networks; then the first
# address of each special-purpose block: it names the block (10.0.0.0/8), never a machine.
BUILTIN_NETS = ("127.0.0.0/8", "0.0.0.0/32", "255.0.0.0/8", "192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24",
                "10.0.0.0/32", "100.64.0.0/32", "169.254.0.0/32", "172.16.0.0/32", "192.168.0.0/32",
                "198.18.0.0/32", "224.0.0.0/32", "240.0.0.0/32")
LINES = re.compile(r"\r\n|\n|\r")
# The other characters that end a line for Python (str.splitlines) and for some editors.
BREAKS = re.compile("[\x0b\x0c\x1c-\x1e\x85\u2028\u2029]")
BOMS = ((b"\xff\xfe\0\0", "utf-32-le"), (b"\0\0\xfe\xff", "utf-32-be"),
        (b"\xff\xfe", "utf-16-le"), (b"\xfe\xff", "utf-16-be"))
WIDE = (("utf-32-le", 4), ("utf-32-be", 4), ("utf-16-le", 2), ("utf-16-be", 2))
KINDS = {"120000": "link", "160000": "gitlink"}  # every other git mode is a file


class InputError(Exception):
    """The check cannot run. The message is a fixed text; detail says where the problem is,
    and it does not go into a public log."""

    def __init__(self, message, detail=""):
        super().__init__(message)
        self.detail = detail


def git(*args, data=None, optional=False):
    # The objects as they are, and as a push sends them: no replace ref stands in for one.
    result = subprocess.run(["git", *args], input=data, capture_output=True,
                            env={**os.environ, "GIT_OPTIONAL_LOCKS": "0", "GIT_NO_REPLACE_OBJECTS": "1"})
    if result.returncode:
        if optional and result.returncode == 1:
            return b""
        raise InputError("git " + args[0] + " failed")
    return result.stdout


def resolve(ref):
    """The commit that a revision names, or "" when it names none."""
    if ref.startswith("refs/"):
        # This ref and no other. For `git rev-parse` a full name is also a short one: it
        # would take the branch refs/heads/refs/... when the ref itself is missing.
        listed = git("for-each-ref", "--format=%(objectname) %(refname)", ref).decode("utf-8", "surrogateescape")
        found = [line.partition(" ")[0] for line in listed.splitlines() if line.partition(" ")[2] == ref]
        if not found:
            return ""
        ref = found[0]
    return git("rev-parse", "--verify", "--quiet", "--end-of-options", ref + "^{commit}", optional=True).strip().decode()


def tree(commit):
    """The entries of a commit: path -> (kind, object id)."""
    entries = {}
    for entry in git("ls-tree", "-rz", commit).split(b"\0"):
        if entry:
            meta, name = entry.split(b"\t", 1)
            mode, _, oid = meta.split()
            entries[os.fsdecode(name)] = (KINDS.get(mode.decode(), "file"), oid.decode())
    return entries


def index_files():
    """The entries of the index: (path, kind, object id)."""
    for record in git("ls-files", "--stage", "-z").split(b"\0"):
        if record:
            info, path = record.split(b"\t", 1)
            mode, oid, stage = info.split()
            if stage != b"0":
                raise InputError("index contains an unresolved merge")
            yield os.fsdecode(path), KINDS.get(mode.decode(), "file"), oid.decode()


def text_share(sample):
    """How much of a string reads as text, and how much of it is ASCII (two numbers from 0 to 1).

    The replacement character is what a decoder gives for bytes that it cannot read: not text.
    """
    text = sum(ch in "\t\n\r\f" or ch != "\ufffd" and unicodedata.category(ch)[0] in "LMNPSZ" for ch in sample)
    plain = sum(ch in "\t\n\r" or " " <= ch <= "~" for ch in sample)
    return text / len(sample), plain / len(sample)


def wide(sample):
    """The codec (UTF-16 or UTF-32, a byte order) that reads these bytes as text, or None.

    When two byte orders qualify, the one that gives more ASCII is the right one.
    """
    best = None
    for codec, width in WIDE:
        text = sample[:len(sample) - len(sample) % width].decode(codec, "replace")
        if text:
            share, plain = text_share(text)
            if share >= 0.95 and (best is None or (plain, share) > best[:2]):
                best = (plain, share, codec)
    return best and best[2]


def decode(data):
    """The ways to read a file as text: none for a binary file, two when one is not sure."""
    for mark, codec in BOMS:
        if data.startswith(mark):
            return (data[len(mark):].decode(codec, "replace"),)
    at = data.find(b"\0")
    texts = []
    if not 0 <= at < 8000:
        # For git the file is text: its first 8000 bytes have no NUL.
        texts.append(data.removeprefix(b"\xef\xbb\xbf").decode("utf-8", "surrogateescape"))
    if at >= 0:
        # A NUL byte: UTF-16 or UTF-32 with no byte order mark, or a binary file. The 8000
        # bytes around the first NUL decide: a text of ideographs has no NUL byte before its
        # first Latin letter. The window starts on a multiple of four, as the characters of
        # the file do.
        start = max(0, at - 4000) & ~3
        codec = wide(data[start:start + 8000])
        if codec:
            texts.append(data.decode(codec, "replace"))
    return texts


def canon(host):
    """One spelling for a host name: lower case, and the ASCII form of a Unicode name."""
    host = host.lower().rstrip(".")
    try:
        return host.encode("idna").decode("ascii")
    except UnicodeError:
        return host


def secret_name(path):
    return bool(SECRET_NAME.fullmatch(path.rsplit("/", 1)[-1]))


class Upstream(NamedTuple):
    entries: frozenset  # (path, kind, object id) of every file of every upstream revision
    paths: frozenset
    blobs: frozenset
    versions: dict  # path -> the blob ids that the path had


NO_UPSTREAM = Upstream(frozenset(), frozenset(), frozenset(), {})


def upstream_content(tip):
    """What upstream's history holds: names and content that are public already.

    Read from git each time. A stored copy would be one more thing to trust.
    """
    # Every path that a commit adds, changes or removes; a merge is compared with each parent.
    raw = git("diff-tree", "--stdin", "--root", "-r", "-m", "--no-renames", "--no-commit-id", "--raw", "--no-abbrev",
              "-z", data=git("rev-list", tip)).split(b"\0")
    entries, versions = set(), {}
    for meta, name in zip(raw[0::2], raw[1::2]):
        fields = meta.split()
        if not meta.startswith(b":") or len(fields) != 5:
            raise InputError("cannot read upstream's history")
        path = os.fsdecode(name)
        for mode, oid in ((fields[0][1:], fields[2]), (fields[1], fields[3])):
            if mode != b"000000":
                kind = KINDS.get(mode.decode(), "file")
                entries.add((path, kind, oid.decode()))
                if kind != "gitlink":
                    versions.setdefault(path, set()).add(oid.decode())
    return Upstream(frozenset(entries), frozenset(path for path, _, _ in entries),
                    frozenset(oid for _, kind, oid in entries if kind != "gitlink"), versions)


class Allow:
    def __init__(self, path):
        self.names = {kind: set() for kind in ("domain", "host", "uuid", "author", "file")}
        self.nets = [ipaddress.IPv4Network(value) for value in BUILTIN_NETS]
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            fields = line.partition("#")[0].split()
            if not fields:
                continue
            try:
                kind, value = fields
                if kind == "net":
                    self.nets.append(ipaddress.IPv4Network(value))
                elif kind in ("domain", "host"):
                    self.names[kind].add(canon(value))
                elif kind == "file":
                    self.names[kind].add(value)
                else:
                    self.names[kind].add(value.lower())
            except (ValueError, KeyError):
                raise InputError("invalid allow file entry", f"entry {n}") from None

    def host_allowed(self, host):
        if len(host) > MAX_HOST:
            return False
        host = canon(host)
        if host in self.names["host"]:
            return True
        labels = host.split(".")
        return any(".".join(labels[i:]) in self.names["domain"] for i in range(len(labels)))

    def author_allowed(self, email):
        return any(fnmatch.fnmatchcase(email.lower(), pattern) for pattern in self.names["author"])

    def file_allowed(self, path):
        return any(fnmatch.fnmatchcase(path, pattern) for pattern in self.names["file"])

    def generic(self, line):
        if ALLOW_MARKER in line:
            return
        line = line.translate(DOTS)
        for marker, regex in (("@", EMAIL), ("://", URL)):
            if marker not in line:
                continue
            for match in regex.finditer(line):
                host = match[1].lower().rstrip(".")
                if match[1].endswith(".") and CONCAT.match(line, match.end()):
                    continue
                if len(host) > MAX_HOST:
                    yield "host", host[:40] + "..."
                    continue
                if HOST.fullmatch(host):
                    if not self.host_allowed(host):
                        yield "host", host
                    continue
                # A template hides the first labels only: the parent must be approved too.
                tail = TAIL.search(host)
                if tail and not self.host_allowed(tail[1]):
                    yield "host", "*." + tail[1]
        for match in IP.finditer(line):
            octets = [int(x) for x in match[0].split(".")]
            if max(octets) > 255:
                continue
            start = match.start()
            if octets[1:] == [0, 0, 0] and BROWSER.search(line[max(0, start - 20):start]):
                continue
            address = ipaddress.IPv4Address(bytes(octets))
            if not any(address in net for net in self.nets):
                yield "ip", match[0]
        for match in HOME.finditer(line):
            if match[1].lower() not in ACCOUNTS:
                yield "home-path", match[0]
        for match in UUID.finditer(line):
            value = match[0].lower()
            digits = value.replace("-", "")
            if not (len(set(digits)) == 1 or digits.startswith("00000000") or digits.count("0") >= 16
                    or value in self.names["uuid"]):
                yield "uuid", match[0]


class Rule(NamedTuple):
    label: str
    regex: re.Pattern
    text_only: bool


def denylist(private_files):
    """The private rules, and whether one of them comes from outside the checkout."""
    sources = []
    for path, source in private_files:
        if source != DENYLIST_NAME or path.exists() or path.is_symlink():
            sources.append((source, path.read_text(encoding="utf-8")))
    sources.append(("PUBLIC_SAFETY_DENYLIST", os.environ.get("PUBLIC_SAFETY_DENYLIST", "")))
    rules, external = [], False
    for source, content in sources:
        for n, line in enumerate(content.splitlines(), 1):
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            label, sep, pattern = line.partition("\t")
            if not sep:
                label, pattern = "", line
            label = label.strip()
            try:
                regex = re.compile(pattern.strip(), re.I)
            except (re.error, OverflowError, RecursionError):
                raise InputError(f"{source}: invalid entry", f"entry {n}") from None
            rules.append(Rule(label.removesuffix("@text"), regex, label.endswith("@text")))
            external = external or source != DENYLIST_NAME
    # Labels go into logs. Omit a label that itself contains private data.
    for i, rule in enumerate(rules):
        if rule.label and any(p.regex.search(rule.label) or p.regex.pattern == rule.label for p in rules):
            rules[i] = Rule("", rule.regex, rule.text_only)
    return rules, external


def tracked(private_files, root):
    """Whether one of the denylist files is a file of the repository (the working directory is the root).

    In the index or in the commit that is checked out: a file of that commit stays in the
    folder when the index loses it (git rm --cached, git reset).
    """
    names = {os.fsdecode(name) for name in git("ls-files", "-z").split(b"\0") if name}
    if resolve("HEAD"):
        listed = git("ls-tree", "-r", "-z", "--name-only", "HEAD")
        names |= {os.fsdecode(name) for name in listed.split(b"\0") if name}
    real = os.path.realpath(root)
    # The path as it is given, and the file that it leads to through symbolic links.
    return any(os.path.relpath(path, root) in names or os.path.relpath(os.path.realpath(path), real) in names
               for path, _ in private_files)


def displayed(value):
    # Keep one log record per line, even for unusual Git file names.
    return "".join(ch if ch.isprintable() else ascii(ch)[1:-1] for ch in value)


class Scan:
    def __init__(self, allow, rules, upstream, private_paths, generic=True):
        self.allow = allow
        self.rules = rules
        self.byte_rules = [rule for rule in rules if not rule.text_only]  # for the bytes of a binary file
        self.upstream = upstream
        self.private_paths = private_paths
        self.generic = generic
        self.base = {}  # the upstream revision that the checked one is built on: path -> (kind, id)
        self.findings = set()

    def labels(self, value, binary=False):
        rules = self.byte_rules if binary else self.rules
        found = {r.label for r in rules if r.regex.search(value)}
        if rules and not binary and BREAKS.search(value):
            # An entry that is anchored to a line (^, $) also sees the lines that the other
            # line separators make.
            for part in value.splitlines():
                found |= {r.label for r in rules if r.regex.search(part)}
        return found

    def record(self, location, number, rule, detail=""):
        self.findings.add((location, number, rule, displayed(detail)))

    def private(self, location, number, labels):
        for label in labels:
            rule = "denylist" + (":" + displayed(label) if label else "")
            self.record(location, number, rule)

    def location(self, path, prefix=""):
        if self.labels(path):
            token = hashlib.sha256(os.fsencode(path)).hexdigest()[:12]
            return prefix + f"<redacted-path-{token}>"
        return prefix + displayed(path)

    def line(self, location, number, value, path=None):
        """path: the upstream path that the line is from, when it is a line of a file."""
        labels = self.labels(value)
        found = list(self.allow.generic(value)) if self.generic else []
        if not labels and not found:
            return
        # Upstream's history is read only now: few lines have a finding.
        if path is not None and value in self.upstream_lines(path):
            return
        self.private(location, number, labels)
        for rule, detail in found:
            # A context-dependent private match can include a generic finding.
            self.record(location, number, rule, "<redacted>" if labels or self.labels(detail) else detail)

    @lru_cache(maxsize=128)
    def blob_lines(self, oid):
        return frozenset(line for text in decode(git("cat-file", "blob", oid)) for line in LINES.split(text))

    @lru_cache(maxsize=64)
    def upstream_lines(self, path):
        """The lines of every version that upstream had at exactly this path: public already."""
        lines = set()
        for oid in self.upstream.versions.get(path, ()):
            lines |= self.blob_lines(oid)
        return frozenset(lines)

    def file(self, path, kind, oid, data=None, prefix=""):
        """One entry of a tree, of the index or of the working tree. kind: file, link, gitlink."""
        if (path, kind, oid) in self.upstream.entries:
            return  # upstream's own file: this name, this type and this content in one revision
        known_path = path in self.upstream.paths
        known_blob = kind != "gitlink" and oid in self.upstream.blobs
        location = self.location(path, prefix)
        # The name is ours, also when the content is a copy of an upstream file (an empty one, ...).
        if not known_path:
            self.private(location, 1, self.labels(path))
        # A denylist in a tree is a finding in every mode: its text is the private data.
        config = path in self.private_paths or path.rsplit("/", 1)[-1] == DENYLIST_NAME
        if config or self.generic and secret_name(path) and not self.allow.file_allowed(path):
            self.record(location, 1, "file-type", location[len(prefix):])
        # No content to read: a submodule, upstream's bytes, and a denylist (a generic finding
        # would show its text).
        if kind == "gitlink" or known_blob or config:
            return
        if data is None:
            data = git("cat-file", "blob", oid)
        if self.rules and b"\0" in data:
            # Strings inside a binary file: as they are, and UTF-16 with its NUL bytes removed.
            # Wherever the first NUL is: a file can be binary after a long start of text.
            raw = data.decode("latin-1")
            self.private(location, 1, self.labels(raw, True) | self.labels(raw.replace("\0", ""), True))
        texts = decode(data)
        if not texts:
            return
        base = self.base.get(path)
        old = self.blob_lines(base[1]) if base and base[0] != "gitlink" else ()
        for text in texts:
            for number, line in enumerate(LINES.split(text), 1):
                if line not in old:
                    self.line(location, number, line, path if known_path else None)

    def history(self, rev, tip, check_authors):
        args = [rev, "^" + tip] if tip else [rev]
        log = git("log", "--reverse", "--abbrev=7", "--no-notes", "--no-show-signature", "--no-patch", "-z",
                  "--format=%H%x00%h%x00%an%x00%ae%x00%cn%x00%ce%x00%B", *args, "--")
        if not log:
            return 0
        fields = log.removesuffix(b"\0").decode("utf-8", "surrogateescape").split("\0")
        if len(fields) % 7:
            raise InputError("cannot read commit metadata")
        seen = set()
        for i in range(0, len(fields), 7):
            commit, short, author, author_mail, committer, committer_mail, message = fields[i:i + 7]
            prefix = short + ":"
            for n, value in enumerate(LINES.split(message), 1):
                self.line(prefix + "message", n, value)
            for role, name, email in (("author", author, author_mail), ("committer", committer, committer_mail)):
                labels = self.labels(name) | self.labels(email)
                self.private(prefix + role, 1, labels)
                if check_authors and self.generic and not self.allow.author_allowed(email):
                    self.record(prefix + role, 1, "author", "<redacted>" if labels else email)
            for path, (kind, oid) in tree(commit).items():
                if (path, kind, oid) not in seen:
                    seen.add((path, kind, oid))
                    self.file(path, kind, oid, prefix=prefix)
        return len(fields) // 7


def work_file(path):
    """(kind, bytes) of a file of the working tree. Never follows a link."""
    if any(p.is_symlink() for p in path.parents):
        raise InputError("file path crosses a symbolic link")
    mode = path.lstat().st_mode
    if stat.S_ISLNK(mode):
        return "link", os.fsencode(os.readlink(path))
    if not stat.S_ISREG(mode):
        raise InputError("expected a regular file or a symbolic link")
    return "file", path.read_bytes()


def check_message(scan, message, root):
    loc = scan.location(os.path.relpath(message, root))
    # Every line. git keeps a line that starts with "#" when the message comes from -m or -F,
    # and its cleanup mode decides what else stays: this check cannot know it. With
    # `git commit -v` the diff is read too.
    for n, line in enumerate(LINES.split(message.read_bytes().decode("utf-8", "surrogateescape")), 1):
        scan.line(loc, n, line)
    return 1


def check_index(scan):
    count = 0
    for path, kind, oid in index_files():
        scan.file(path, kind, oid)
        count += 1
    return count


def check_work_tree(scan, names):
    """The given paths, or (None) every tracked file and every untracked file that is not ignored."""
    every = names is None
    if every:
        paths = git("ls-files", "--cached", "--others", "--exclude-standard", "-z").split(b"\0")
        names = {os.fsdecode(p) for p in paths if p}
    links = {os.fsdecode(entry.split(b"\t", 1)[1]) for entry in git("ls-files", "--stage", "-z").split(b"\0")
             if entry.startswith(b"160000 ")}
    algorithm = git("rev-parse", "--show-object-format").strip().decode()
    count = 0
    for name in sorted(names):
        if name == ".." or name.startswith("../"):
            raise InputError("file outside repository")
        if name in links or name.endswith("/"):
            # A submodule, or another repository in a folder: a name, and no content of ours.
            scan.file(name.rstrip("/"), "gitlink", "")
            count += 1
            continue
        try:
            kind, data = work_file(Path(name))
        except FileNotFoundError:
            if every:
                continue
            raise
        digest = hashlib.new(algorithm, f"blob {len(data)}\0".encode())
        digest.update(data)
        scan.file(name, kind, digest.hexdigest(), data)
        count += 1
    return count


class Arguments(argparse.ArgumentParser):
    """With --summary an error does not repeat the arguments: the log is public."""

    def error(self, message):
        if any(word.split("=", 1)[0] == "--summary" for word in sys.argv[1:]):
            print("public-safety: invalid arguments", file=sys.stderr)
            sys.exit(2)
        super().error(message)


def parse_args():
    # No short form of an option: --summary is that word and no other.
    parser = Arguments(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--all", action="store_true", help="check tracked and non-ignored untracked files")
    mode.add_argument("--staged", action="store_true", help="check every index blob")
    mode.add_argument("--history", nargs="?", const="HEAD", metavar="REV", help="check downstream commits")
    mode.add_argument("--msg", type=Path, metavar="FILE", help="check a commit message file")
    parser.add_argument("--upstream", default=os.environ.get("PUBLIC_SAFETY_UPSTREAM", DEFAULT_UPSTREAM),
                        metavar="REF", help="use REF instead of PUBLIC_SAFETY_UPSTREAM or " + DEFAULT_UPSTREAM)
    parser.add_argument("--require-upstream", action="store_true", help="fail if the upstream ref is missing")
    parser.add_argument("--allow", type=Path, default=Path(__file__).with_name("public-safety-allow.txt"),
                        metavar="FILE", help="read public approvals from FILE")
    parser.add_argument("--require-denylist", action="store_true",
                        help="require a private denylist from outside the checkout")
    parser.add_argument("--check-authors", action="store_true", help="check history authors and committers")
    parser.add_argument("--summary", action="store_true",
                        help="print only the number of findings of each rule (for a public log)")
    parser.add_argument("--private-only", action="store_true",
                        help="apply the private denylist only (implies --require-denylist)")
    parser.add_argument("files", metavar="FILE", nargs="*")
    args = parser.parse_args()
    if bool(args.files) == bool(args.all or args.staged or args.history is not None or args.msg):
        parser.error("select one mode or give file names")
    if args.check_authors and args.history is None:
        parser.error("--check-authors requires --history")
    return args


def run(args):
    # The text of a warning about a regular expression can hold a part of it.
    warnings.simplefilter("ignore")
    cwd = Path.cwd()
    root = Path(os.fsdecode(git("rev-parse", "--show-toplevel").rstrip(b"\n")))
    allow = Allow(args.allow)
    private_files = [(root / DENYLIST_NAME, DENYLIST_NAME)]
    if "PUBLIC_SAFETY_DENYLIST_FILE" in os.environ:
        name = os.environ["PUBLIC_SAFETY_DENYLIST_FILE"]
        private_files.append((Path(os.path.abspath(name)), "PUBLIC_SAFETY_DENYLIST_FILE"))
    os.chdir(root)
    # Before the list is read: a tracked file is public (or will be), and anyone who can
    # change the tree can write it.
    if tracked(private_files, root):
        raise InputError("a private denylist is a tracked file")
    rules, external = denylist(private_files)
    if (args.require_denylist or args.private_only) and not external:
        raise InputError("private denylist required")
    if not rules:
        print("no private denylist: generic rules only", file=sys.stderr)
    try:
        limit = int(os.environ.get("PUBLIC_SAFETY_LIMIT", "200"))
        if limit < 0:
            raise ValueError
    except ValueError:
        raise InputError("invalid PUBLIC_SAFETY_LIMIT") from None
    tip = resolve(args.upstream)
    if tip:
        upstream = upstream_content(tip)
    elif args.require_upstream:
        raise InputError("upstream revision does not resolve")
    else:
        upstream = NO_UPSTREAM
        print("no upstream revision: checking all content", file=sys.stderr)
    scan = Scan(allow, rules, upstream, {os.path.relpath(p, root) for p, _ in private_files},
                generic=not args.private_only)
    if args.msg:
        count, unit = check_message(scan, cwd / args.msg, root), "message"
    else:
        # A shallow clone hides commits: a clean result would mean nothing.
        if args.history is not None and git("rev-parse", "--is-shallow-repository").strip() == b"true":
            raise InputError("history is shallow: fetch all of it")
        rev = resolve(args.history if args.history is not None else "HEAD")
        if args.history is not None and not rev:
            raise InputError("history revision does not resolve")
        if tip and rev:
            scan.base = tree(git("merge-base", rev, tip).strip().decode())
        if args.history is not None:
            count, unit = scan.history(rev, tip, args.check_authors), "commits"
        elif args.staged:
            count, unit = check_index(scan), "files"
        else:
            names = None if args.all else {os.path.relpath(cwd / p, root) for p in args.files}
            count, unit = check_work_tree(scan, names), "files"
    results = sorted(scan.findings)
    if args.summary:
        note = ", private denylist only" if args.private_only else ""
        if not results:
            print(f"public-safety: clean ({count} {unit}{note})")
            return 0
        # No label of the denylist either: all its rules are one number.
        rules = Counter("private" if rule.startswith("denylist") else rule for _, _, rule, _ in results)
        parts = ", ".join(f"{n} {rule}" for rule, n in sorted(rules.items()))
        print(f"public-safety: {len(results)} finding(s) in {count} {unit}{note}: {parts}. "
              "Run the check on your machine to see them.")
        return 1
    for path, n, rule, detail in results[:limit]:
        print(f"{path}:{n}: [{rule}]" + (" " + detail if detail else ""))
    if len(results) > limit:
        print(f"{len(results) - limit} more finding(s)")
    if results:
        scope = f" ({count} commits)" if args.history is not None else ""
        print(f"public-safety: {len(results)} finding(s){scope}")
        return 1
    print(f"public-safety: clean ({count} {unit})")
    return 0


if __name__ == "__main__":
    arguments = parse_args()
    try:
        sys.exit(run(arguments))
    except InputError as error:
        where = f" ({error.detail})" if error.detail and not arguments.summary else ""
        print(f"public-safety: {error}{where}", file=sys.stderr)
        sys.exit(2)
    except (OSError, UnicodeError):
        print("public-safety: cannot read a required input", file=sys.stderr)
        sys.exit(2)
    except Exception as error:  # the text of an error can hold what was read: show its kind only
        if os.environ.get("PUBLIC_SAFETY_DEBUG") and not arguments.summary:
            raise
        print(f"public-safety: internal error ({type(error).__name__})", file=sys.stderr)
        sys.exit(2)
