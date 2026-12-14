#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# gitleaks on Linux Lab's own commits: those that REV (default HEAD) has and upstream does
# not. Upstream's history is public already, and its false positives are not ours to list.
#
#   scripts/gitleaks-own.sh [--summary] [REV]
#
# --summary  for a public log (CI): how many leaks gitleaks found, and not where. The
#            position of a finding points at the secret: no file, no line and no commit id.
#            No line of gitleaks or of git is shown either, and no text that the caller
#            gave: an error of git can name a file.
#
# Three passes:
#   1. the patch of each own commit;
#   2. the difference between upstream and REV, and between upstream and each own merge
#      commit. gitleaks reads `git log -p`, which shows no diff for a merge commit: the text
#      that a merge resolution adds is only there. Each difference is given to gitleaks as
#      the patch of one commit (made with `git commit-tree`, in no branch), so that a
#      finding has its file path and the rules about paths apply;
#   3. the message, the author and the committer of each own commit, and the annotated tag
#      that REV names: no patch has them.
# Passes 1 and 2 give binary files to gitleaks as text (`git log --text`): a key in a binary
# file is a leak too. No text conversion, no external diff program and no rename detection:
# the patch is the content, whatever .gitattributes says.
#
# A pass is clean only when gitleaks read all of it. gitleaks 8 ends with status 0 and
# "no leaks found" when git stops with an error, when git writes the patch in a form that
# the parser of gitleaks does not know (colours, another log format), and when that parser
# stops in the middle of the patch. So, for passes 1 and 2, three readers must agree:
#   - the trees: `git diff-tree` gives, for each own commit, the files that the commit
#     changes or adds. The patch must have a hunk for each one. No option and no
#     configuration of `git log` is in this count;
#   - the patch: this script asks git for the patch that gitleaks reads (the same program,
#     command and options), reads it with a strict parser of its own, and counts the commits
#     and the files that have a hunk, and the bytes of the lines that the hunks add;
#   - gitleaks: the commits and the bytes that its log reports.
# The pass fails when the patch does not have the commits and the files of the trees, when
# gitleaks reports other numbers than the patch has, and when the log of gitleaks has a line
# that an intact scan does not give. The options give one form of patch, whatever the
# configuration of git says. Pass 3 fails when gitleaks read another number of bytes than
# this script gave it.
#
# The rules, and every exception to them, are in one configuration file. A .gitleaksignore
# file is not read: gitleaks runs in an empty folder, on the git folder of the repository.
#
# Limits: gitleaks reads the lines that a commit adds, one patch at a time. A rule that needs
# an unchanged line next to an added one finds nothing. The default rules of gitleaks skip
# some file types by their name (images, fonts, PDF, .bin). gitleaks cannot read the header
# of a commit that has a line of more than 64 KiB in its message: pass 1 is not complete then.
#
# Env: PUBLIC_SAFETY_UPSTREAM  the upstream ref (default refs/remotes/upstream/main)
#      GITLEAKS_CONFIG         the rules (default: .gitleaks.toml of this checkout). A hook
#                              that checks commits of other people gives its own copy.
#      GITLEAKS_IMAGE          run gitleaks, and the git that it uses, from this container
#                              image, not from the PATH
# Exit 0: clean. Exit 1: a finding, or a scan that is not complete. Exit 2: the check could
# not start, or one of its commands failed.
set -euo pipefail

# Descriptor 3 is for the messages of this script. With --summary nothing else is shown:
# an error of git can name a file.
exec 3>&2
tmp=
planned=
finish() {
	[ -z "$tmp" ] || rm -rf "$tmp"
	if [ -z "$planned" ]; then
		echo "gitleaks-own: a command failed: the check is NOT COMPLETE" >&3
		exit 2
	fi
}
trap finish EXIT
# The texts of this script are fixed: they do not repeat an argument or a variable.
fail() {
	planned=1
	echo "gitleaks-own: $*" >&3
	exit 2
}
number() {
	case $1 in
	'' | *[!0-9]*) return 1 ;;
	esac
}

summary=
if [ "${1:-}" = --summary ]; then
	summary=1
	shift
	exec 2>/dev/null
fi
[ $# -le 1 ] || fail "usage: gitleaks-own.sh [--summary] [REV]"
rev=${1:-HEAD}
# The full name: a branch or a tag with the short name cannot take its place.
upstream=${PUBLIC_SAFETY_UPSTREAM:-refs/remotes/upstream/main}
command -v perl >/dev/null || fail "perl is not installed"

top=$(git rev-parse --show-toplevel) || fail "this is not a git checkout"
gitdir=$(git rev-parse --path-format=absolute --git-common-dir) || fail "this is not a git checkout"
config=$(realpath -- "${GITLEAKS_CONFIG:-$top/.gitleaks.toml}") || fail "the gitleaks configuration is missing"
[ -f "$config" ] || fail "the gitleaks configuration is missing"
[ ! -e "$gitdir/.gitleaksignore" ] || fail "remove .gitleaksignore from the git folder"

# The repository is the one of this checkout, whatever git gave to the hook that called this
# script. The objects are read as they are, and as a push sends them: no replace ref. No
# variable of the caller changes how git makes a patch.
vars=$(git rev-parse --local-env-vars) || fail "git cannot list its variables"
# shellcheck disable=SC2086  # one name in each word
unset $vars GIT_DIFF_OPTS GIT_EXTERNAL_DIFF
cd "$top"
export GIT_NO_REPLACE_OBJECTS=1 GIT_OPTIONAL_LOCKS=0

# The object that a name is. A name that starts with refs/ is that ref and no other: for
# `git rev-parse` it is also the short name of a branch (refs/heads/refs/...).
object() {
	case $1 in
	refs/*) git show-ref --verify --hash -- "$1" 2>/dev/null ;;
	*) git rev-parse --verify --quiet --end-of-options "$1" ;;
	esac
}
named=$(object "$rev") || fail "REV is not a commit"
tip=$(git rev-parse --verify --quiet "$named^{commit}") || fail "REV is not a commit"
up=$(object "$upstream") || fail "the upstream ref is missing"
up=$(git rev-parse --verify --quiet "$up^{commit}") || fail "the upstream ref is not a commit"
[ "$(git rev-parse --is-shallow-repository)" = false ] || fail "the history is shallow: fetch all of it"

tmp=$(mktemp -d)
mkdir "$tmp/empty"

# gl ARG...: gitleaks. gitlog ARG...: the command that gitleaks runs to read a patch, with
# the same git program.
if [ -n "${GITLEAKS_IMAGE:-}" ]; then
	command -v docker >/dev/null || fail "docker is not installed"
	# The image first: what docker says about a download is not a line of gitleaks.
	docker image inspect "$GITLEAKS_IMAGE" >/dev/null 2>&1 || docker pull --quiet "$GITLEAKS_IMAGE" >/dev/null ||
		fail "docker cannot get the image of gitleaks"
	# The container gets the git folder and the rules, read-only, and no network.
	box() {
		docker run --rm -i --network none -e GIT_NO_REPLACE_OBJECTS=1 -v "$gitdir:/repo.git:ro" \
			-v "$config:/gitleaks.toml:ro" -w /tmp "$@"
	}
	gl() { box "$GITLEAKS_IMAGE" "$@"; }
	gitlog() { box --entrypoint git "$GITLEAKS_IMAGE" -C /repo.git log -p -U0 "$@" </dev/null; }
	src=/repo.git
	rules=/gitleaks.toml
else
	command -v gitleaks >/dev/null || fail "gitleaks is not installed"
	gl() { (cd "$tmp/empty" && exec gitleaks "$@"); }
	gitlog() { git -C "$gitdir" log -p -U0 "$@"; }
	src=$gitdir
	rules=$config
fi
opts=(--no-banner --no-color --redact --exit-code 1 --config "$rules")
[ -n "$summary" ] || opts+=(--verbose)
# How git makes a patch, for gitleaks and for the count of this script. The first line: the
# content as it is, the first commit of a history as the patch of all its files, and no diff
# for a merge commit, also when the configuration of git says another thing (pass 2 reads
# what a merge adds). The other lines: one form of log and of patch, whatever the
# configuration of git says about colours, formats, dates, encodings, notes, signatures, ref
# names, prefixes, submodules and the order of the files. No option has a space: gitleaks
# splits them there.
patch=(--text --no-textconv --no-ext-diff --no-renames --no-diff-merges --root
	--no-color --pretty=medium --date=default --encoding=UTF-8 --no-notes --no-show-signature
	--no-decorate --no-abbrev-commit --src-prefix=a/ --dst-prefix=b/ --inter-hunk-context=0
	--submodule=short --ignore-submodules=none --no-relative -O/dev/null)

# The strict parser. It reads the output of `git log -p` with the options above, and prints
# three numbers: the commits that have a hunk in a file that the commit does not delete,
# those files, and the bytes of the lines that those hunks add. gitleaks counts the same
# commits and bytes when it reads all of the patch. A line that the options above cannot
# give stops the parser with status 3: the script does not know then what gitleaks made of
# it. In Perl, without a module: a patch can have any byte.
counter=$(
	cat <<'PERL'
binmode STDIN;
# $state: 0 before the first commit, 1 in the header and the message of a commit, 2 in its
# patch, 3 after the empty line that ends the patch.
my ($state, $commit, $deleted, $hunks, $files, $bytes, $held, %with) = (0, "", 0, 0, 0, 0);
sub take {
	my $line = $held;
	undef $held;
	return defined $line ? $line : scalar <STDIN>;
}
# "\ No newline at end of file": the line before it has no newline.
sub marker { return defined $_[0] && length($_[0]) >= 12 && substr($_[0], 0, 2) eq "\\ " }
while (defined(my $line = take())) {
	if ($line =~ /^commit ([0-9a-f]{40}(?:[0-9a-f]{24})?)\n\z/) {
		exit 3 if $state == 2;
		($state, $commit) = (1, $1);
	} elsif ($state == 1 && $line =~ /^(?:\n\z|    |Author: |Date:   |Merge: )/) {
	} elsif (($state == 1 || $state == 2) && $line =~ /^diff --git /) {
		($state, $deleted, $hunks) = (2, 0, 0);
	} elsif ($state == 2 && $line =~ /^(?:index |--- |\+\+\+ |old mode |new mode |new file mode )/) {
	} elsif ($state == 2 && $line =~ /^deleted file mode /) {
		$deleted = 1;
	} elsif ($state == 2 && $line =~ /^@@ -[0-9]+(?:,([0-9]+))? \+[0-9]+(?:,([0-9]+))? @@/) {
		# The header of a hunk gives the number of its lines: no line of a file is read as
		# a header.
		my ($old, $new) = (defined $1 ? $1 : 1, defined $2 ? $2 : 1);
		my ($changes, $ended) = (0, 0);    # $ended: the last line is an added one with a newline
		while ($old > 0 || $new > 0) {
			my $body = take();
			exit 3 unless defined $body;
			my $op = substr($body, 0, 1);
			if ($op eq "+" && $new > 0) {
				$new--;
				$changes++;
				$ended = substr($body, -1) eq "\n";
				$bytes += length($body) - 1 unless $deleted;
			} elsif ($op eq "-" && $old > 0) {
				$old--;
				$changes++;
				$ended = 0;
			} elsif (($op eq " " || $body eq "\n") && $old > 0 && $new > 0) {
				$old--;
				$new--;
				$ended = 0;
			} elsif (marker($body)) {
				$bytes-- if $ended && !$deleted;
				$ended = 0;
			} else {
				exit 3;
			}
		}
		exit 3 unless $changes;
		my $next = take();
		if (marker($next)) {
			$bytes-- if $ended && !$deleted;
		} else {
			$held = $next;
		}
		unless ($deleted) {
			$with{$commit} = 1;
			$files++ unless $hunks++;
		}
	} elsif ($state == 2 && $line eq "\n") {
		$state = 3;
	} else {
		exit 3;
	}
}
print scalar(keys %with), " $files $bytes\n";
PERL
)
count() { env -u PERL5OPT -u PERL5LIB -u PERLLIB perl -e "$counter"; }

# The reader of the trees. It reads `git diff-tree --stdin -r -z` (for each commit, the files
# that are not as its parent has them), and prints two numbers: the commits and the files
# that the patch must have a hunk for. That is each file that a commit changes or adds. A
# file that the commit deletes is not read by gitleaks, a change of the mode only has no
# hunk, and a new file with nothing in it has none either.
reader=$(
	cat <<'PERL'
binmode STDIN;
$/ = "\0";
my $empty = shift;    # the id of a blob with nothing in it
my ($commit, $files, %with) = ("", 0);
while (defined(my $item = <STDIN>)) {
	chomp $item;
	if ($item =~ /^:[0-7]{6} [0-7]{6} ([0-9a-f]+) ([0-9a-f]+) ([ADMT])\z/) {
		my ($old, $new, $kind) = ($1, $2, $3);
		exit 3 unless $commit ne "" && defined(scalar <STDIN>);    # the name of the file
		next if $kind eq "D";
		next if $kind eq "M" && $old eq $new;
		next if $kind ne "M" && $new eq $empty;
		$files++;
		$with{$commit} = 1;
	} elsif ($item =~ /^[0-9a-f]{40}(?:[0-9a-f]{24})?\z/) {
		$commit = $item;
	} else {
		exit 3;
	}
}
print scalar(keys %with), " $files\n";
PERL
)
empty=$(git hash-object -t blob --stdin </dev/null) || fail "git cannot name an empty file"
# changed REV...: the two numbers for the commits that `git log REV...` shows a patch for.
changed() {
	git rev-list --no-merges "$@" |
		git diff-tree --stdin --root -r --no-renames --ignore-submodules=none --no-abbrev -z |
		env -u PERL5OPT -u PERL5LIB -u PERLLIB perl -e "$reader" "$empty"
}

status=0
# The lines that the log of gitleaks has for an intact scan. Another line (an error, a
# warning, a line of another program) makes the pass not complete.
intact='^[^ ]+ (INF [0-9]+ commits scanned\.|INF scanned ~[0-9]+ bytes \(.*\) in .*|INF no leaks found|WRN leaks found: [0-9]+)$'
amount() { # amount COMMITS BYTES
	if [ "$1" = - ]; then
		echo "$2 bytes"
	else
		echo "$1 commits, $2 bytes"
	fi
}
# run NAME COMMITS BYTES ARG...: one pass of gitleaks, with ARG. The pass is complete when
# gitleaks read COMMITS commits (-: the input is not a patch) and BYTES bytes, no more and
# no less.
run() {
	local name=$1 commits=$2 bytes=$3 log="$tmp/log" code=0 text other got_commits got_bytes leaks clean
	shift 3
	if [ -n "$summary" ]; then
		gl "$@" >/dev/null 2>"$log" || code=$?
	else
		gl "$@" 2>"$log" || code=$?
		cat "$log" >&2
	fi
	text=$(sed 's/\x1b\[[0-9;]*m//g' "$log")
	other=$(printf '%s\n' "$text" | grep -Evc -e "$intact" -e '^$' || true)
	got_commits=$(printf '%s\n' "$text" | sed -n 's/^[^ ]* INF \([0-9][0-9]*\) commits scanned\.$/\1/p')
	got_bytes=$(printf '%s\n' "$text" | sed -n 's/^[^ ]* INF scanned ~\([0-9][0-9]*\) bytes .*$/\1/p')
	leaks=$(printf '%s\n' "$text" | sed -n 's/^[^ ]* WRN leaks found: \([0-9][0-9]*\)$/\1/p')
	clean=$(printf '%s\n' "$text" | grep -c ' INF no leaks found$' || true)
	[ "$commits" != - ] || got_commits=-
	if [ "$other" -ne 0 ]; then
		echo "gitleaks-own: $name: NOT COMPLETE, gitleaks or git gave an error"
	elif ! number "$got_bytes" || { [ "$commits" != - ] && ! number "$got_commits"; }; then
		echo "gitleaks-own: $name: NOT COMPLETE, gitleaks did not say how much it read"
	elif [ "$got_commits" != "$commits" ] || [ "$got_bytes" != "$bytes" ]; then
		echo "gitleaks-own: $name: NOT COMPLETE, gitleaks read $(amount "$got_commits" "$got_bytes") of $(amount "$commits" "$bytes")"
	elif [ "$code" -eq 0 ] && [ "$clean" -eq 1 ] && [ -z "$leaks" ]; then
		echo "gitleaks-own: $name: no leaks ($(amount "$commits" "$bytes") read)"
		return 0
	elif [ "$code" -eq 1 ] && [ "$clean" -eq 0 ] && number "$leaks" && [ "$leaks" -gt 0 ]; then
		echo "gitleaks-own: $name: leaks found: $leaks"
	else
		echo "gitleaks-own: $name: NOT COMPLETE, gitleaks ended with status $code"
	fi
	status=1
}
# pass NAME REV...: gitleaks on the patch of the commits that `git log REV...` shows.
pass() {
	local name=$1 want counts
	shift
	want=$(changed "$@") || fail "git cannot give the changes of the commits: the check is NOT COMPLETE"
	counts=$(gitlog "${patch[@]}" "$@" | count) ||
		fail "git gave no patch, or a patch in a form that this script does not know: the check is NOT COMPLETE"
	[[ $want =~ ^([0-9]+)\ ([0-9]+)$ ]] || fail "the trees gave no numbers to compare with: the check is NOT COMPLETE"
	local want_commits=${BASH_REMATCH[1]} want_files=${BASH_REMATCH[2]}
	[[ $counts =~ ^([0-9]+)\ ([0-9]+)\ ([0-9]+)$ ]] || fail "the patch gave no numbers to compare with: the check is NOT COMPLETE"
	local commits=${BASH_REMATCH[1]} files=${BASH_REMATCH[2]} bytes=${BASH_REMATCH[3]}
	if [ "$commits" != "$want_commits" ] || [ "$files" != "$want_files" ]; then
		echo "gitleaks-own: $name: NOT COMPLETE, the patch of git has $commits commits, $files files of $want_commits commits, $want_files files"
		status=1
		return 0
	fi
	run "$name" "$commits" "$bytes" git "${opts[@]}" --platform none --log-opts="${patch[*]} $*" "$src" </dev/null
}

# The difference between upstream and a commit, as the patch of one commit that no ref holds.
# A commit of a history that upstream has no part of (a merge of another project) has no
# common commit with upstream: all its content is own then.
delta() {
	local base code=0 parent=() one name
	base=$(git merge-base "$1" "$up") || code=$?
	case $code in
	0) parent=(-p "$base") ;;
	1) ;;
	*) fail "git cannot compare a commit with upstream" ;;
	esac
	[ "$base" != "$1" ] || return 0
	one=$(GIT_AUTHOR_NAME=gitleaks-own GIT_AUTHOR_EMAIL=gitleaks-own@localhost \
		GIT_COMMITTER_NAME=gitleaks-own GIT_COMMITTER_EMAIL=gitleaks-own@localhost \
		git commit-tree "$1^{tree}" ${parent[@]+"${parent[@]}"} -m "own content of $1") || fail "git commit-tree failed"
	# A public log does not say which commit has a finding.
	if [ -z "$summary" ]; then
		name="the difference between upstream and $(git rev-parse --short "$1")" || fail "git cannot name a commit"
	elif [ "$1" = "$tip" ]; then
		name="the difference between upstream and REV"
	else
		name="the difference between upstream and an own merge commit"
	fi
	pass "$name" -1 "$one"
}

# REV, then each own merge commit. A failure of git here stops the script (set -e). When REV
# is a commit of upstream, there is nothing to read but the tag that names it.
merges=$(git rev-list --merges "$tip" --not "$up")
ends=$(printf '%s\n' "$tip" "$merges" | awk 'NF && !seen[$0]++')

pass "the patch of each own commit" "$tip" --not "$up"
for end in $ends; do
	delta "$end"
done

# What no patch has. An annotated tag can name another one.
{
	git log --no-color --no-notes --no-show-signature --encoding=UTF-8 --format='%an <%ae>%n%cn <%ce>%n%B' "$tip" --not "$up"
	kind=$(git cat-file -t "$named")
	while [ "$kind" = tag ]; do
		git cat-file tag "$named"
		named=$(git cat-file tag "$named" | sed -n '1s/^object //p')
		kind=$(git cat-file -t "$named")
	done
} >"$tmp/messages"
size=$(wc -c <"$tmp/messages")
run "the messages and the identities of the own commits" - "$((size))" stdin "${opts[@]}" <"$tmp/messages"

if [ "$status" -ne 0 ] && [ -n "$summary" ]; then
	echo "gitleaks-own: run scripts/gitleaks-own.sh on your machine to see each finding or error"
fi
planned=1
exit "$status"
