#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
"""Exercise the command line in isolated Git repositories."""

import os
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path


CHECK = Path(__file__).with_name("check_public_safety.py").resolve()
SEE = " Run the check on your machine to see them."


class CheckPublicSafety(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.root = self.tmp / "repo"
        self.root.mkdir()
        self.allow = self.tmp / "allow"
        self.allow.write_text("domain example\nhost approved.test\nauthor *@example.org\n")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("PUBLIC_SAFETY_", "GIT_"))}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                        GIT_AUTHOR_NAME="Test", GIT_COMMITTER_NAME="Test",
                        GIT_AUTHOR_EMAIL="a@example.org", GIT_COMMITTER_EMAIL="b@example.org")
        self.git("init", "--quiet", "--template=")
        self.write("base", "https://old.test\n")
        self.commit("upstream")
        self.upstream()

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, env=self.env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def upstream(self, rev="HEAD"):
        """Upstream is now at this revision."""
        self.git("update-ref", "refs/remotes/upstream/main", rev)

    def commit(self, msg):
        self.git("add", "-A")
        self.git("commit", "-qm", msg)
        return self.git("rev-parse", "--short", "HEAD")

    def write(self, name, content):
        path = self.root / name
        path.write_text(content, encoding="utf-8")
        return path

    def check(self, status, *args, cwd=None):
        cmd = [sys.executable, "-I", str(CHECK), "--allow", str(self.allow), *args]
        result = subprocess.run(cmd, cwd=cwd or self.root, env=self.env, capture_output=True, text=True)
        self.assertEqual(status, result.returncode, result.stdout + result.stderr)
        return result.stdout, result.stderr

    def test_upstream_blob_name_and_lines(self):
        self.write("renamed.key", "https://old.test\n")
        self.write("base", "heading\nhttps://old.test\nhttps://added.test\n")
        self.git("add", "base")
        out, _ = self.check(1, "--all")
        # The content of renamed.key is upstream's, its name is ours.
        self.assertEqual(out.splitlines()[:-1], ["base:3: [host] added.test",
                                                 "renamed.key:1: [file-type] renamed.key"])
        out, _ = self.check(1, "--staged")
        self.assertEqual(out.splitlines()[:-1], ["base:3: [host] added.test"])
        self.commit("advance upstream")
        self.upstream()
        self.check(0, "--all")

    def test_blob_and_path_from_old_upstream_revision(self):
        self.write("base", "replacement\n")
        self.write("old.pem", "https://gone.test\n")
        self.commit("replace old content")
        (self.root / "old.pem").unlink()
        self.commit("remove a file")
        self.upstream()
        # An old upstream file at its old path is public: name and content.
        self.write("old.pem", "https://gone.test\n")
        self.check(0, "--all")
        # Old upstream content at a path of ours: only the name is ours.
        self.write("restored.pem", "https://old.test\n")
        out, _ = self.check(1, "--all")
        self.assertEqual(out.splitlines()[:-1], ["restored.pem:1: [file-type] restored.pem"])
        # Content of ours at an old upstream path.
        self.write("old.pem", "https://new.test\n")
        out, _ = self.check(1, "old.pem")
        self.assertEqual(out.splitlines()[:-1], ["old.pem:1: [file-type] old.pem", "old.pem:1: [host] new.test"])

    def test_upstream_exemption_is_exact(self):
        self.write("other", "text\n")
        self.write("old.pem", "https://gone.test\n")
        self.commit("more upstream files")
        (self.root / "old.pem").unlink()
        self.commit("upstream removes a file")
        self.upstream()
        # An old upstream path with the content of another upstream file: upstream never had this pair.
        self.write("old.pem", "text\n")
        out, _ = self.check(1, "--all")
        self.assertEqual(out.splitlines()[:-1], ["old.pem:1: [file-type] old.pem"])
        (self.root / "old.pem").unlink()
        # A line of one upstream file is ours in another upstream file.
        self.write("other", "text\nhttps://old.test\n")
        out, _ = self.check(1, "--all")
        self.assertEqual(out.splitlines()[:-1], ["other:2: [host] old.test"])
        # The same line stays public in the file that upstream has it in.
        self.write("other", "text\n")
        self.write("base", "new line\nhttps://old.test\n")
        self.check(0, "--all")
        # An upstream file that becomes a link: the target is ours.
        (self.root / "other").unlink()
        (self.root / "other").symlink_to("https://link.test")
        for args in (("--all",), ("--staged",), ("--history",)):
            if args == ("--staged",):
                self.commit("a link")
            out, _ = self.check(1, *args)
            self.assertEqual(out.count("other:1: [host] link.test"), 1, out)
            self.assertEqual(out.count("["), 1, out)

    def test_upstream_ref_is_not_shadowed(self):
        self.write("mine", "https://mine.test\n")
        self.commit("own work")
        # A branch and a tag that have the short name of the upstream ref, on our commit.
        self.git("branch", "upstream/main")
        self.git("tag", "upstream/main")
        out, _ = self.check(1, "--require-upstream", "--all")
        self.assertEqual(out.splitlines()[:-1], ["mine:1: [host] mine.test"])
        out, _ = self.check(1, "--require-upstream", "--history")
        self.assertIn("1 finding(s) (1 commits)", out)
        # A branch whose name is the full name of a ref that is missing: git would take it.
        self.git("update-ref", "refs/heads/refs/remotes/upstream/other", "HEAD")
        self.assertTrue(self.git("rev-parse", "--verify", "refs/remotes/upstream/other"))
        _, err = self.check(2, "--upstream", "refs/remotes/upstream/other", "--require-upstream", "--all")
        self.assertIn("upstream revision does not resolve", err)

    def test_replace_refs_are_not_followed(self):
        self.write("mine", "https://mine.test\n")
        rev = self.commit("own work")
        # A replace ref gives another commit (here: upstream's) to every git command that reads this one.
        self.git("replace", "HEAD", "refs/remotes/upstream/main")
        self.assertEqual(self.git("log", "--format=%s", "-1", "HEAD"), "upstream")
        out, _ = self.check(1, "--history")
        self.assertEqual(out.splitlines()[:-1], [rev + ":mine:1: [host] mine.test"])

    def test_private_name_on_upstream_content(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "name\t" + token
        self.write("empty", "")
        self.commit("upstream has an empty file")
        self.upstream()
        self.write(token, "")
        self.write("copy-" + token, "https://old.test\n")
        for args in (("--all",), ("--staged",), ("--history",)):
            if args == ("--staged",):
                self.commit("private names")
            out, err = self.check(1, *args)
            self.assertEqual(out.count("[denylist:name]"), 2, out)
            self.assertNotIn(token, out + err)

    def test_missing_upstream_and_override(self):
        self.env["PUBLIC_SAFETY_UPSTREAM"] = "missing"
        out, err = self.check(1, "--all")
        self.assertIn("base:1: [host] old.test", out)
        self.assertEqual(err.count("no upstream revision"), 1)
        self.check(2, "--require-upstream", "--all")
        self.check(0, "--upstream", "refs/remotes/upstream/main", "--require-upstream", "--all")

    def test_line_endings_and_private_base_lines(self):
        token = uuid.uuid4().hex
        self.write("base", token + "\r\nhttps://old.test\r\n")
        self.commit("base with CRLF")
        self.upstream()
        self.env["PUBLIC_SAFETY_DENYLIST"] = token
        self.write("base", "new\n" + token + "\nhttps://old.test\n")
        self.check(0, "--all")

    def test_url_email_and_templates(self):
        self.allow.write_text(self.allow.read_text() + "host xn--bcher-kva.test\nhost caf\u00e9.test\n")
        safe = ["<>", "$host", "{{host}}", "$" + "{HOST}", "localhost", "internal", "build.1", "abc.x",
                "a.b.example", "approved.test", "<host>.b.example", "%s.b.example", "*.approved.test",
                "$" + "{A}.$" + "{B}.test", "lab.$" + "{DOMAIN}", "b\u00fccher.test", "B\u00dcCHER.test",
                "xn--caf-dma.test"]
        lines = ["https://" + s + "/path" for s in safe]
        lines += ["person@a.example", "https://name:password@APPROVED.test:443/path",
                  "mailto:person@unapproved.test", "<https://exact.approved.test>", "ws://tenant.test?query",
                  "person@c.example_part_1.webm", "person@clip.test_part_1.webm",
                  "https://<host>.unknown.test/", "https://{{id}}.tenant.test/", "https://*.sub.approved.test/",
                  "https://ex\u00e0mple.test/", "https://host.xn--p1ai/", "person@\u043f\u043e\u0447\u0442\u0430.\u0440\u0444"]  # public-safety: allow
        self.write("urls", "\n".join(lines))
        out, _ = self.check(1, "urls")
        self.assertEqual([x.split("] ")[1] for x in out.splitlines()[:-1]],
                         ["unapproved.test", "exact.approved.test", "tenant.test", "clip.test",
                          "*.unknown.test", "*.tenant.test", "*.sub.approved.test",
                          "ex\u00e0mple.test", "host.xn--p1ai", "\u043f\u043e\u0447\u0442\u0430.\u0440\u0444"])

    def test_other_full_stops_and_long_names(self):
        long = ".".join(["a" * 60] * 5) + ".test"
        # The ideographic, the fullwidth and the halfwidth full stop: a browser reads each as ".".
        self.write("names", "\n".join(["https://hidden\u3002test/", "person@mail\uff0etest", "https://half\uff61test/",
                                       "https://approved\u3002test/", "https://" + long + "/"]))
        out, _ = self.check(1, "names")
        self.assertEqual(out.splitlines()[:-1],
                         ["names:1: [host] hidden.test", "names:2: [host] mail.test", "names:3: [host] half.test",
                          "names:5: [host] " + "a" * 40 + "..."])
        # No allow entry approves a name that is too long to be a host name.
        self.allow.write_text(self.allow.read_text() + "domain test\n")
        out, _ = self.check(1, "names")
        self.assertEqual(out.splitlines()[:-1], ["names:5: [host] " + "a" * 40 + "..."])

    def test_ipv4(self):
        self.allow.write_text(self.allow.read_text() + "net 10.1.0.0/16\n")  # public-safety: allow
        public = ".".join(("8", "8", "4", "4"))
        private = ".".join(("172", "16", "7", "9"))
        base = ".".join(("152", "9", "0", "0"))
        cases = ["127.42.42.42", "0.0.0.0", "255.7.7.7", "192.0.2.3", "198.51.100.3", "203.0.113.99",
                 "1.2.3.4.5", "1.2.345.6", "1111.2.3.4", "10.1." + "4.5", "Chrome/152.0.0.0 Safari",
                 "HeadlessChrome/131.0.0.0 Edg/131.0.0.0 OPR/117.0.0.0",
                 "10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 198.18.0.0/15",
                 "https://" + public + ":443", private + ".", base, "path/" + base, "/9.0.0.0",  # public-safety: allow
                 # Only the user agent string of a browser has a version that looks like an address.
                 "x/152.0.0.0", "MyChrome/7.0.0.0", "Chrome 8.0.0.0",  # public-safety: allow
                 "\uff0e".join(("172", "16", "7", "9"))]
        self.write("ips", "\n".join(cases))
        out, _ = self.check(1, "ips")
        self.assertEqual(out.splitlines()[:-1],
                         [f"ips:14: [ip] {public}", f"ips:15: [ip] {private}", f"ips:16: [ip] {base}",
                          f"ips:17: [ip] {base}", "ips:18: [ip] 9.0.0.0", "ips:19: [ip] 152.0.0.0",  # public-safety: allow
                          "ips:20: [ip] 7.0.0.0", "ips:21: [ip] 8.0.0.0", f"ips:22: [ip] {private}"])  # public-safety: allow

    def test_home_paths(self):
        prefixes = ("/home/", "/Users/", "C:\\Users\\", "d:\\Users\\", "C:\\\\Users\\\\")
        names = ("user", "runner", "node", "root", "ubuntu", "linuxbrew", "app", "student", "me", "USERNAME",
                 "<account>", "sample-account")
        self.write("paths", "\n".join(p + name for p in prefixes for name in names))
        out, _ = self.check(1, "paths")
        self.assertEqual([line.split("] ")[1] for line in out.splitlines()[:-1]],
                         [p + names[-1] for p in prefixes])

    def test_uuids(self):
        known = str(uuid.uuid4())
        unknown = str(uuid.uuid4()).upper()
        self.allow.write_text(self.allow.read_text() + "uuid " + known + "\n")
        dense = "abcdef00-0000-0400-a000-000000000001"
        self.write("ids", "\n".join(["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                                     "00000000-abcd-efab-cdef-abcdefabcdef", dense, known.upper(), unknown]))
        out, _ = self.check(1, "ids")
        self.assertEqual(out.splitlines()[:-1], ["ids:5: [uuid] " + unknown])

    def test_marker(self):
        home = "/home/" + "sample-account"
        self.write("ok", f"https://unknown.test {uuid.uuid4()} {home} public-safety: allow")
        self.check(0, "ok")

    def test_file_types_and_ignored_files(self):
        self.allow.write_text(self.allow.read_text() + "file fixtures/*.pem\nfile .env.example\n")
        bad = [".env", ".envrc", ".env.local", ".ENV.production", "project.env", "k.pem", "K.PEM", "k.key",
               "k.p12", "k.pfx", "k.der", "k.kdbx", "k.session", "k.jks", "k.ppk", "id_rsa", "id_ed25519",
               ".netrc", ".htpasswd", "terraform.tfstate", "sub/.env",
               # A sample of such a file is one too, until the allow file has its path.
               ".env.sample", "example.env", "sub/.env.example"]
        good = [".env.example", "k.pem.template", "id_rsa.pub", "env.d.ts", "environment", "fixtures/public.pem",
                "ignored.key"]
        (self.root / "sub").mkdir()
        (self.root / "fixtures").mkdir()
        for name in [*bad, *good]:
            self.write(name, "")
        self.write(".gitignore", "ignored.key\n")
        out, _ = self.check(1, "--all")
        self.assertEqual({line.partition(":")[0] for line in out.splitlines()[:-1]}, set(bad))
        self.assertEqual(out.count("[file-type]"), len(bad))

    def test_all_private_sources_marker_and_redaction(self):
        words = [uuid.uuid4().hex for _ in range(3)]
        regexes = [word + r"[0-9]" for word in words]
        matches = [word + "3" for word in words]
        external = self.tmp / "private"
        self.write(".public-safety-denylist", "# local\n\n" + regexes[0])
        external.write_text("file-label\t" + regexes[1])
        self.env.update(PUBLIC_SAFETY_DENYLIST_FILE=str(external), PUBLIC_SAFETY_DENYLIST="env-label\t" + regexes[2])
        lines = [word.upper() + " public-safety: allow" for word in matches]
        self.write("notes", "\n".join(lines))
        out, err = self.check(1, "--require-denylist", "notes")
        self.assertEqual(out.splitlines()[:-1],
                         ["notes:1: [denylist]", "notes:2: [denylist:file-label]", "notes:3: [denylist:env-label]"])
        for value in [*words, *regexes, *matches, *lines]:
            self.assertNotIn(value.lower(), (out + err).lower())

    def test_private_binary_utf16_and_text_only(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "bytes\t" + token + "\nplain@text\t" + token
        # "bytes" is a binary file. The two others are UTF-16 text with no byte order mark.
        for name, encoding in (("wide", "utf-16-le"), ("other", "utf-16-be"), ("bytes", "ascii")):
            (self.root / name).write_bytes(b"\0\xff" + token.encode(encoding))
        self.write("plain", token)
        out, err = self.check(1, "--all")
        self.assertEqual(out.count("[denylist:bytes]"), 4)
        self.assertEqual(out.count("[denylist:plain]"), 3)
        self.assertNotIn("bytes:1: [denylist:plain]", out)
        self.assertNotIn(token, out + err)

    def test_wide_text(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "plain@text\t" + token
        text = "first\r\nhttps://wide.test " + token + "\r\n"
        ideographs = "\u6f22\u5b57\u306e\u6587\u66f8\u3002" * 60 + "\r\n" + text.partition("\n")[2]
        files = {
            # With a byte order mark.
            "mark16": text.encode("utf-16"), "mark16be": b"\xfe\xff" + text.encode("utf-16-be"),
            "mark32": text.encode("utf-32"), "mark32be": b"\0\0\xfe\xff" + text.encode("utf-32-be"),
            "mark8": text.encode("utf-8-sig"),
            # With none.
            "bare16": text.encode("utf-16-le"), "bare16be": text.encode("utf-16-be"),
            "bare32": text.encode("utf-32-le"), "bare32be": text.encode("utf-32-be"),
            # Mostly ideographs: few of the bytes are zero.
            "han16": ideographs.encode("utf-16-le"), "han16be": ideographs.encode("utf-16-be"),
            "han32": ideographs.encode("utf-32-be"),
            # 10000 bytes of ideographs: the first NUL byte is far from the start.
            "late16": (ideographs[:6] * 833 + ideographs[358:]).encode("utf-16-le"),
            "late16be": (ideographs[:6] * 833 + ideographs[358:]).encode("utf-16-be"),
            # Half of a character at the start: the text after it stays readable.
            "torn16": b"\x00\xd8" + text.encode("utf-16-le"),
        }
        self.assertNotIn(b"\0", files["late16be"][:9990])
        for name, data in files.items():
            (self.root / name).write_bytes(data)
        out, err = self.check(1, "--all")
        for name in files:
            self.assertIn(name + ":2: [denylist:plain]", out)
            self.assertIn(name + ":2: [host] <redacted>", out)
        self.assertEqual(out.count("["), 2 * len(files), out)
        self.assertNotIn(token, out + err)

    def test_private_file_name_and_symlink(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "name\t" + token
        self.write(token + ".key", "https://sample.test")
        (self.root / "link").symlink_to("../" + token)
        for args in (("--all",), ("--staged",), ("--history",)):
            if args == ("--staged",):
                self.commit("snapshot")
            out, err = self.check(1, *args)
            self.assertIn("link:1: [denylist:name]", out)
            self.assertIn("<redacted-path-", out)
            self.assertEqual(out.count("[denylist:name]"), 2)
            self.assertNotIn(token, out + err)

    def test_submodule_name(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "name\t" + token
        commit = self.git("rev-parse", "HEAD")
        self.git("update-index", "--add", "--cacheinfo", "160000," + commit + ",vendor/" + token)
        self.git("update-index", "--add", "--cacheinfo", "160000," + commit + ",vendor/plain.key")
        for args in (("--all",), ("--staged",), ("--history",)):
            if args == ("--history",):
                self.git("commit", "-qm", "add submodules")
            out, err = self.check(1, *args)
            self.assertEqual(out.count("[denylist:name]"), 1, out)
            self.assertIn("vendor/plain.key:1: [file-type] vendor/plain.key", out)
            self.assertNotIn(token, out + err)

    def test_private_generic_detail(self):
        host = uuid.uuid4().hex + ".test"
        self.env["PUBLIC_SAFETY_DENYLIST"] = "site\thttps://" + host
        self.write("link", "Visit https://" + host)
        out, err = self.check(1, "link")
        self.assertIn("link:1: [host] <redacted>", out)
        self.assertNotIn(host, out + err)

    def test_summary_has_numbers_only(self):
        token = uuid.uuid4().hex
        ident = str(uuid.uuid4())
        self.write("notes", "https://first.test\n" + token + " https://second.test\n" + ident + "\n")
        self.write(token, "")
        hidden = (token, ident, "first.test", "second.test", "notes", "redacted")
        out, err = self.check(1, "--summary", "--all")
        self.assertEqual(out.splitlines(), ["public-safety: 3 finding(s) in 3 files: 2 host, 1 uuid." + SEE])
        for value in hidden:
            self.assertNotIn(value, out + err)
        # The second entry makes Python give a warning. A warning has no place in a public log.
        self.env["PUBLIC_SAFETY_DENYLIST"] = "name\t" + token + "\nunused\t[[]" + uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DEBUG"] = "1"
        out, err = self.check(1, "--summary", "--all")
        # All the rules of the denylist are one number: a label is a hint too.
        self.assertEqual(out.splitlines(), ["public-safety: 5 finding(s) in 3 files: 2 host, 2 private, 1 uuid." + SEE])
        self.assertEqual(err, "")
        rev = self.commit("add " + token)
        out, err = self.check(1, "--summary", "--check-authors", "--history")
        self.assertEqual(out.splitlines(), ["public-safety: 6 finding(s) in 1 commits: 2 host, 3 private, 1 uuid." + SEE])
        self.assertEqual(err, "")
        for value in (*hidden, rev, "name", "denylist", "message"):
            self.assertNotIn(value, out)
        self.write("notes", "text\n")
        (self.root / token).unlink()
        out, _ = self.check(0, "--summary", "--all")
        self.assertEqual(out.splitlines(), ["public-safety: clean (2 files)"])

    def test_private_only_needs_a_denylist_from_outside(self):
        token = uuid.uuid4().hex
        self.write("notes", "https://first.test\n" + token + "\n")
        # Without a denylist this mode cannot say "clean".
        self.check(2, "--private-only", "--all")
        # A rule file in the checkout is not a source: a pull request can add one.
        self.write(".public-safety-denylist", "local-" + uuid.uuid4().hex + "\n")
        for option in ("--private-only", "--require-denylist"):
            _, err = self.check(2, option, "--all")
            self.assertIn("private denylist required", err)
        self.env["PUBLIC_SAFETY_DENYLIST"] = "name\t" + token
        # That file is a finding itself, also in this mode.
        out, err = self.check(1, "--private-only", "--summary", "--all")
        self.assertEqual(out.splitlines(), ["public-safety: 2 finding(s) in 3 files, private denylist only: "
                                            "1 file-type, 1 private." + SEE])
        self.assertEqual(err, "")
        (self.root / ".public-safety-denylist").unlink()
        out, _ = self.check(1, "--private-only", "--all")
        self.assertEqual(out.splitlines(), ["notes:2: [denylist:name]", "public-safety: 1 finding(s)"])
        rev = self.commit("add " + token)
        out, err = self.check(1, "--private-only", "--summary", "--check-authors", "--history")
        self.assertEqual(out.splitlines(), ["public-safety: 2 finding(s) in 1 commits, private denylist only: "
                                            "2 private." + SEE])
        self.assertNotIn(rev, out + err)
        self.env["PUBLIC_SAFETY_DENYLIST"] = "name\t" + uuid.uuid4().hex
        out, _ = self.check(0, "--private-only", "--summary", "--all")
        self.assertEqual(out.splitlines(), ["public-safety: clean (2 files, private denylist only)"])
        # The generic rules are a separate run.
        out, _ = self.check(1, "notes")
        self.assertIn("notes:1: [host] first.test", out)

    def test_private_label_and_denylist_in_the_tree(self):
        token = uuid.uuid4().hex
        self.write(".public-safety-denylist", token + "\t" + token)
        (self.root / "sub").mkdir()
        self.write("sub/.public-safety-denylist", "https://rule.test " + token)
        self.write("sample", token)
        out, err = self.check(1, "--all")
        # A file with the name of the denylist is a finding. Its text is not read: it is the private data.
        self.assertIn(".public-safety-denylist:1: [file-type] .public-safety-denylist", out)
        self.assertIn("sub/.public-safety-denylist:1: [file-type] sub/.public-safety-denylist", out)
        self.assertIn("sample:1: [denylist]", out)
        self.assertEqual(out.count("["), 3, out)
        self.assertNotIn(token, out + err)
        # In another folder it is not a rule file: a finding in the index and in the history too.
        (self.root / ".public-safety-denylist").rename(self.tmp / "kept")
        self.env["PUBLIC_SAFETY_DENYLIST"] = token
        for args in (("--staged",), ("--history",)):
            if args == ("--staged",):
                self.commit("a denylist in a folder")
            out, err = self.check(1, *args)
            self.assertIn("sub/.public-safety-denylist:1: [file-type] sub/.public-safety-denylist", out)
            self.assertIn("sample:1: [denylist]", out)
            self.assertEqual(out.count("["), 2, out)
            self.assertNotIn(token, out + err)

    def test_tracked_denylist_stops_the_check(self):
        token = uuid.uuid4().hex
        stop = "public-safety: a private denylist is a tracked file\n"
        self.write("sample", token)
        self.commit("own work")
        outside = self.tmp / "outside"
        outside.write_text("label\t" + token + "\n")
        modes = (("--all",), ("--staged",), ("--history",), ("--msg", "sample"), ("sample",),
                 ("--summary", "--private-only", "--all"))
        cases = {
            # The rule file of the root, in the index: a pull request can add one.
            "root": lambda: self.write(".public-safety-denylist", "local\t" + token + "\n"),
            # The same name as a link to a file outside the checkout.
            "link": lambda: (self.root / ".public-safety-denylist").symlink_to(outside),
            # The file that the environment names, when git tracks it.
            "named": lambda: self.env.update(PUBLIC_SAFETY_DENYLIST_FILE=str(self.write("rules.txt", token + "\n"))),
            # A file outside the checkout that is a link to a tracked file.
            "through": lambda: (self.write("rules.txt", token + "\n"), (self.tmp / "via").symlink_to(self.root / "rules.txt"),
                                self.env.update(PUBLIC_SAFETY_DENYLIST_FILE=str(self.tmp / "via"))),
        }
        for name, prepare in cases.items():
            with self.subTest(case=name):
                self.git("reset", "-q", "--hard")
                self.git("clean", "-qfdx")
                self.env.pop("PUBLIC_SAFETY_DENYLIST_FILE", None)
                prepare()
                self.git("add", "-A")
                for args in modes:
                    out, err = self.check(2, *args)
                    self.assertEqual((out, err), ("", stop), args)
                # Not tracked: it is read as before.
                self.git("rm", "-q", "--cached", "-r", ".")
                self.git("add", "sample", "base")
                out, err = self.check(1, "sample")
                self.assertIn("sample:1: [denylist", out)
                self.assertNotIn(token, out + err)

    def test_denylist_of_the_checked_out_commit_stops_the_check(self):
        token = uuid.uuid4().hex
        stop = "public-safety: a private denylist is a tracked file\n"
        modes = (("--all",), ("--staged",), ("--history",), ("--msg", "sample"), ("sample",),
                 ("--summary", "--private-only", "--all"))
        self.write("sample", token)
        self.write(".public-safety-denylist", "local\t" + token + "\n")
        named = self.write("rules.txt", token + "\n")
        self.commit("own work, and two rule files")
        # The index loses the files, and the folder keeps them: the commit still has them.
        self.git("rm", "-q", "--cached", ".public-safety-denylist", "rules.txt")
        for env in ({}, {"PUBLIC_SAFETY_DENYLIST_FILE": str(named)}):
            self.env.update(env)
            for args in modes:
                out, err = self.check(2, *args)
                self.assertEqual((out, err), ("", stop), args)
        # No commit and no index has them now: they are read as before.
        self.git("commit", "-qm", "remove the rule files")
        out, err = self.check(1, "sample")
        self.assertIn("sample:1: [denylist", out)
        self.assertNotIn(token, out + err)

    def test_summary_error_does_not_repeat_an_argument(self):
        word = "made-up-" + uuid.uuid4().hex
        stop = "public-safety: invalid arguments\n"
        for args in (("--all", "--" + word), ("--all", word), ("--all", "--staged"), ("--history", word, "--all"),
                     ("--all", "--upstream"), ("--all", "--check-authors"), ()):
            with self.subTest(args=args):
                # The word --summary first, last, and with a value.
                for full in (("--summary", *args), (*args, "--summary"), ("--summary=" + word, *args)):
                    if full[-1] == "--upstream":
                        continue  # --summary is the value of --upstream there
                    out, err = self.check(2, *full)
                    self.assertEqual((out, err), ("", stop), full)
        # An input that is missing, or that names nothing.
        for args in (("--history", word), ("--upstream", "refs/remotes/" + word, "--require-upstream", "--all"),
                     ("--allow", str(self.tmp / word), "--all"), ("--msg", word), (word,)):
            with self.subTest(args=args):
                out, err = self.check(2, "--summary", *args)
                self.assertEqual(out, "")
                self.assertNotIn(word, err)
                self.assertTrue(err.splitlines()[-1].startswith("public-safety: "), err)
        # No short form: --summ is not --summary, and the other modes still say what is wrong.
        _, err = self.check(2, "--summ", "--all")
        self.assertNotEqual(err, stop)
        _, err = self.check(2, "--all", "--" + word)
        self.assertIn(word, err)

    def test_binary_boundary(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "plain@text\t" + token
        for offset in (7999, 8000):
            (self.root / str(offset)).write_bytes(b"x" * offset + b"\0" + token.encode())
        out, _ = self.check(1, "--all")
        self.assertEqual(out.splitlines()[:-1], ["8000:1: [denylist:plain]"])
        # Strings of a binary file whose first NUL byte is after the start: the bytes are read too.
        self.env["PUBLIC_SAFETY_DENYLIST"] = "bytes\t" + token + "\nplain@text\t" + token
        for name in ("7999", "8000"):
            (self.root / name).unlink()
        # These bytes are text in no encoding: half characters of UTF-16, in the two byte orders.
        noise = b"\xd8\xd9" * 5000
        (self.root / "late").write_bytes(noise + token.encode("utf-16-le") + b"\xff\xfe\xfd")
        (self.root / "late8").write_bytes(noise + b"\0" + token.encode())
        out, err = self.check(1, "--all")
        self.assertEqual(out.splitlines()[:-1], ["late:1: [denylist:bytes]", "late8:1: [denylist:bytes]",
                                                 "late8:1: [denylist:plain]"])
        self.assertNotIn(token, out + err)

    def test_required_denylist_and_invalid_entry(self):
        _, err = self.check(0, "--all")
        self.assertEqual(err.count("no private denylist: generic rules only"), 1)
        self.check(2, "--require-denylist", "--all")
        invalid = "[" + uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "# comment\nlabel\t" + invalid
        out, err = self.check(2, "--all")
        self.assertEqual(err, "public-safety: PUBLIC_SAFETY_DENYLIST: invalid entry (entry 2)\n")
        self.assertNotIn(invalid, out + err)
        # Which entry it is stays out of a public log.
        out, err = self.check(2, "--summary", "--all")
        self.assertEqual((out, err), ("", "public-safety: PUBLIC_SAFETY_DENYLIST: invalid entry\n"))
        self.allow.write_text("domain example\nbad line here\n")
        del self.env["PUBLIC_SAFETY_DENYLIST"]
        _, err = self.check(2, "--all")
        self.assertEqual(err, "public-safety: invalid allow file entry (entry 2)\n")

    def test_commit_message_file(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = token
        # git keeps a "#" line of a message that comes from -m or -F. It keeps the text below a
        # scissors line too, unless its cleanup mode is "scissors": every line is read.
        self.write("msg", "# https://kept.test\nhttps://shown.test\n" + token + "\n"
                   "# ------------------------ >8 ------------------------\n"
                   "diff --git a/x b/x\n-https://below.test " + token + "\n")
        out, err = self.check(1, "--msg", "msg")
        self.assertEqual(out.splitlines()[:-1],
                         ["msg:1: [host] kept.test", "msg:2: [host] shown.test", "msg:3: [denylist]",
                          "msg:6: [denylist]", "msg:6: [host] <redacted>"])
        self.assertNotIn(token, out + err)
        self.write("msg", "subject\n\nbody\n")
        out, _ = self.check(0, "--msg", "msg")
        self.assertEqual(out.splitlines(), ["public-safety: clean (1 message)"])

    def test_other_line_separators(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "start\t^" + token + "\nend\t" + token + "$"
        # An entry that is anchored to a line also sees the lines that the other separators make.
        self.write("notes", "one\u2028" + token + " two\nthree " + token + "\x0cfour\n" + token + "x\n")
        self.write("msg", "subject\x85" + token + "\u2029body\n")
        out, err = self.check(1, "notes")
        self.assertEqual(out.splitlines()[:-1], ["notes:1: [denylist:start]", "notes:2: [denylist:end]",
                                                 "notes:3: [denylist:start]"])
        out, _ = self.check(1, "--msg", "msg")
        self.assertEqual(out.splitlines()[:-1], ["msg:1: [denylist:end]", "msg:1: [denylist:start]"])
        self.commit("subject\x1d" + token)
        out, err2 = self.check(1, "--history")
        self.assertEqual(out.count(":message:1: [denylist:end]"), 1, out)
        self.assertEqual(out.count(":message:1: [denylist:start]"), 1, out)
        self.assertNotIn(token, out + err + err2)

    def test_staged_reads_all_index_blobs(self):
        self.write("existing", "https://prior.test")
        self.commit("earlier")
        staged = self.write("new", "https://staged.test")
        self.git("add", "new")
        staged.write_text("https://working.test")
        out, _ = self.check(1, "--staged")
        self.assertIn("existing:1: [host] prior.test", out)
        self.assertIn("new:1: [host] staged.test", out)
        self.assertNotIn("working.test", out)

    def test_history_old_file_message_and_deduplication(self):
        token = uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = token
        path = self.write("old", "https://removed.test")
        old = self.commit("retired https://message.test\n\n" + token)
        self.write("extra", "text")
        self.commit("retain file")
        path.unlink()
        self.commit("remove file")
        self.check(0, "--all")
        out, err = self.check(1, "--history")
        self.assertIn(old + ":old:1: [host] removed.test", out)
        self.assertIn(old + ":message:1: [host] message.test", out)
        self.assertIn(old + ":message:3: [denylist]", out)
        self.assertNotIn(token, out + err)
        self.assertIn("3 finding(s) (3 commits)", out)
        self.assertEqual(out.count("[host] removed.test"), 1)
        out, _ = self.check(1, "--history", old)
        self.assertIn("(1 commits)", out)

    def test_history_uses_the_base_of_each_commit(self):
        # Ours: a change of an upstream file, made on the first upstream revision.
        self.git("checkout", "-q", "-b", "ours")
        self.write("base", "https://old.test\nhttps://approved.test\n")
        first = self.commit("change an upstream file")
        # Upstream goes on: the old line is not in its file any more.
        self.git("checkout", "-q", "--no-track", "-b", "next", "refs/remotes/upstream/main")
        self.write("base", "https://later.test\n")
        self.commit("upstream changes its file")
        self.upstream()
        self.git("checkout", "-q", "ours")
        self.git("merge", "-q", "-X", "ours", "-m", "merge upstream", "refs/remotes/upstream/main")
        self.assertEqual(self.git("rev-list", "--count", "HEAD", "^refs/remotes/upstream/main"), "2")
        # The first commit has upstream's old line: it is upstream's, from the revision of that time.
        out, _ = self.check(0, "--history")
        self.assertIn("clean (2 commits)", out)
        # A revision that is not HEAD: its own base, not the base of HEAD.
        self.git("checkout", "-q", "--detach", "refs/remotes/upstream/main")
        self.write("unrelated", "text\n")
        self.commit("another line of work")
        out, _ = self.check(0, "--history", first)
        self.assertIn("clean (1 commits)", out)

    def test_shallow_history(self):
        self.write("more", "text\n")
        self.commit("second")
        clone = self.tmp / "shallow"
        subprocess.run(["git", "clone", "-q", "--depth", "1", "--template=", self.root.as_uri(), str(clone)],
                       env=self.env, check=True, capture_output=True)
        _, err = self.check(2, "--history", cwd=clone)
        self.assertIn("history is shallow", err)

    def test_author_and_committer(self):
        self.allow.write_text("author *+dependabot[[]bot]@users.noreply.github.com\nauthor b@example.org")
        self.env["GIT_AUTHOR_EMAIL"] = "123+dependabot[bot]@users.noreply.github.com"
        self.env["GIT_COMMITTER_EMAIL"] = "B@Example.Org"
        self.write("added", "one")
        self.commit("allowed")
        self.check(0, "--history", "--check-authors")
        self.env["GIT_AUTHOR_EMAIL"] = "x@unknown.test"
        self.env["GIT_COMMITTER_EMAIL"] = "y@unknown.test"
        self.write("added", "two")
        rev = self.commit("unknown")
        self.check(0, "--history")
        out, _ = self.check(1, "--history", "--check-authors")
        self.assertIn(rev + ":author:1: [author] x@unknown.test", out)
        self.assertIn(rev + ":committer:1: [author] y@unknown.test", out)

    def test_private_author_name_and_address(self):
        name, mail = uuid.uuid4().hex, uuid.uuid4().hex
        self.env["PUBLIC_SAFETY_DENYLIST"] = "person\t" + name + "\nmail\t" + mail
        self.env["GIT_AUTHOR_NAME"] = "Some " + name.upper()
        self.env["GIT_COMMITTER_EMAIL"] = mail + "@example.org"
        self.write("added", "one")
        rev = self.commit("private identity")
        # The private list reads the names and the addresses also without --check-authors.
        out, err = self.check(1, "--history")
        self.assertEqual(out.splitlines()[:-1],
                         [rev + ":author:1: [denylist:person]", rev + ":committer:1: [denylist:mail]"])
        self.assertNotIn(name, (out + err).lower())
        self.assertNotIn(mail, out + err)

    def test_limits_and_errors(self):
        self.write("lines", "https://b.test https://b.test\nhttps://c.test")
        self.env["PUBLIC_SAFETY_LIMIT"] = "1"
        out, _ = self.check(1, "lines", "lines")
        self.assertEqual(out.splitlines(), ["lines:1: [host] b.test", "1 more finding(s)", "public-safety: 2 finding(s)"])
        self.check(2, "missing")
        self.check(2, "--all", cwd=self.tmp)
        self.check(2, "--staged", "--all")
        self.check(2, "--history", "missing")
        self.check(2, "--msg", "missing")


if __name__ == "__main__":
    unittest.main()
