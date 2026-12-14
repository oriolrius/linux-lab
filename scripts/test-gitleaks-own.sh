#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# Tests of gitleaks-own.sh, in new repositories in a temporary folder. The token in them is
# made up, and it is put together here: no file of this repository holds it.
#
#   scripts/test-gitleaks-own.sh
#
# With GITLEAKS_IMAGE the tests run gitleaks from that container image, as the Security
# workflow does. The cases that give gitleaks another git program need gitleaks on this
# machine: they are skipped then.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
wrapper=$here/gitleaks-own.sh
trusted=$here/../.gitleaks.toml
real_git=$(command -v git)
work=$(mktemp -d) || exit 2
trap 'rm -rf "$work"' EXIT

unset PUBLIC_SAFETY_UPSTREAM GITLEAKS_CONFIG
vars=$(git rev-parse --local-env-vars) || exit 2
# shellcheck disable=SC2086  # one name in each word
unset $vars
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=a@example.org GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=b@example.org
token="ghp_$(printf '%s' A1b2C3d4E5f6 G7h8I9j0K1l2 M3n4O5p6Q7r8)"
# What a public log must not have: the position of a finding, a line of git.
position='File:|Line:|Secret:|Finding:|Fingerprint:|Commit:|\.txt|\.dat|simulated'
passed=0
failed=0

repo() { # repo NAME: a new repository with one upstream commit and the rules of this one
	mkdir "$work/$1"
	cd "$work/$1" || exit 2
	git init -q -b main .
	cp "$trusted" .gitleaks.toml
	printf 'a\nb\n' >base.txt
	git add -A
	git commit -qm upstream
	git update-ref refs/remotes/upstream/main HEAD
}
own() { # own FILE CONTENT MESSAGE: one own commit
	printf '%s\n' "$2" >"$1"
	git add -A
	git commit -qm "$3"
}
expect() { # expect NAME STATUS MUST NEVER COMMAND...: the status and the output of a command
	local name=$1 want=$2 must=$3 never=$4 out code ok=1
	shift 4
	out=$("$@" 2>&1)
	code=$?
	[ "$code" -eq "$want" ] || ok=0
	if [ -n "$must" ] && ! printf '%s\n' "$out" | grep -Eq -- "$must"; then ok=0; fi
	if [ -n "$never" ] && printf '%s\n' "$out" | grep -Eq -- "$never"; then ok=0; fi
	if printf '%s\n' "$out" | grep -Fq -- "$token"; then ok=0; fi
	if [ "$ok" -eq 1 ]; then
		passed=$((passed + 1))
		return 0
	fi
	failed=$((failed + 1))
	echo "FAIL: $name (status $code, expected $want)"
	printf '%s\n' "$out" | sed "s/$token/<token>/g; s/^/    | /"
}

repo clean
own own.txt "nothing" "own work"
expect "a clean repository" 0 'the patch of each own commit: no leaks \(1 commits, 8 bytes read\)' 'NOT COMPLETE|leaks found' "$wrapper" --summary
expect "REV is a commit of upstream" 0 'the patch of each own commit: no leaks \(0 commits, 0 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary refs/remotes/upstream/main
left=$(printf 'one\ntwo\n' | { "$wrapper" --summary >/dev/null 2>&1; cat; })
expect "the standard input of the caller is not read" 0 '' '' test "$left" = "$(printf 'one\ntwo')"

# The numbers are those of gitleaks: the commits with a hunk in a file that stays, and the
# bytes of the added lines.
repo counts
git commit -q --allow-empty -m "an empty commit"
expect "an own commit that changes nothing" 0 'the difference between upstream and REV: no leaks \(0 commits, 0 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary
printf 'a\n' >base.txt
git add -A
git commit -qm "remove a line"
expect "an own commit that only removes a line" 0 'the patch of each own commit: no leaks \(1 commits, 0 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary
printf 'one\r\n' >one.txt
printf 'two' >two.txt
git add -A
git commit -qm "add two files"
git rm -q one.txt
git commit -qm "delete a file"
expect "lines added and removed, a file deleted" 0 'the patch of each own commit: no leaks \(2 commits, 8 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary
expect "the difference: what is left of the own commits" 0 'the difference between upstream and REV: no leaks \(1 commits, 3 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary
git rm -q two.txt
printf 'a\nb\n' >base.txt
git add -A
git commit -qm "back to the content of upstream"
expect "own commits that leave the content of upstream" 0 'the difference between upstream and REV: no leaks \(0 commits, 0 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary

# What the trees say that the patch must have: a change of the mode only and a new file with
# nothing in it have no hunk, and a file that becomes a link (or a link that becomes a file)
# is a deleted file and a new one.
repo kinds
: >empty.txt
chmod +x base.txt
ln -s base.txt first.lnk
printf 'target' >second.lnk
git add -A
git commit -qm "an empty file, a mode, a link"
expect "an empty file, a change of mode, a link" 0 'the patch of each own commit: no leaks \(1 commits, 14 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary
rm first.lnk second.lnk
printf 'now a file\n' >first.lnk
ln -s target second.lnk
git add -A
git commit -qm "a link becomes a file, a file becomes a link"
expect "a link becomes a file, a file becomes a link" 0 'the patch of each own commit: no leaks \(2 commits, 31 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary
expect "the difference after those changes" 0 'the difference between upstream and REV: no leaks \(1 commits, 17 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary

repo file
own own.txt "token = $token" "add a file"
expect "a token in a file" 1 'the patch of each own commit: leaks found: 1' '' "$wrapper"
expect "a public log has no position" 1 'leaks found: 1' "$position" "$wrapper" --summary
expect "the environment of a hook" 1 'leaks found: 1' '' env GIT_DIR=.git GIT_INDEX_FILE=.git/index "$wrapper" --summary
found=$(git rev-parse HEAD)
git replace "$found" refs/remotes/upstream/main
expect "a replace ref on the commit" 1 'the patch of each own commit: leaks found: 1' '' "$wrapper" --summary "$found"
git replace -d "$found" >/dev/null
git worktree add -q "$work/linked" HEAD 2>/dev/null
cd "$work/linked" || exit 2
expect "a linked worktree" 1 'leaks found: 1' '' "$wrapper" --summary
cd "$work/file" || exit 2
# Every finding of the repository in an ignore file: it changes nothing.
"$wrapper" 2>/dev/null | sed -n 's/^Fingerprint: //p' >.gitleaksignore
git add -A
git commit -qm "an ignore file"
expect "a .gitleaksignore file is not read" 1 'the patch of each own commit: leaks found: 1' '' "$wrapper" --summary
touch .git/.gitleaksignore
expect "an ignore file in the git folder" 2 'remove .gitleaksignore' '' "$wrapper" --summary

# The configuration of git changes the form of a log and of a patch. gitleaks 8 reads nothing,
# and says "no leaks found", when the patch has colours.
repo settings
own own.txt "token = $token" "add a file"
git init -q part
git -C part commit -q --allow-empty -m "a commit of another repository"
git add -A 2>/dev/null
git commit -qm "add a gitlink"
plain=$("$wrapper" --summary 2>&1)
expect "a token and a gitlink" 0 'the patch of each own commit: leaks found: 1' 'NOT COMPLETE' printf '%s\n' "$plain"
# The same result: the same findings and the same numbers.
for setting in color.ui=always format.pretty=oneline log.date=relative log.abbrevCommit=true diff.ignoreSubmodules=all \
	diff.orderFile=no-such-file i18n.logOutputEncoding=UTF-16; do
	git config "${setting%%=*}" "${setting#*=}"
	expect "git with $setting" 0 '' '' test "$("$wrapper" --summary 2>&1)" = "$plain"
	git config --unset "${setting%%=*}"
done
for setting in color.ui=always format.pretty=email log.date=relative log.abbrevCommit=true log.decorate=full \
	log.showSignature=true diff.noprefix=true diff.mnemonicPrefix=true diff.interHunkContext=3 diff.context=3 \
	diff.submodule=diff diff.ignoreSubmodules=all diff.relative=true diff.renames=copies diff.external=false \
	diff.orderFile=no-such-file log.showRoot=false i18n.logOutputEncoding=latin1; do
	git config "${setting%%=*}" "${setting#*=}"
done
git notes add -m "a note" HEAD
expect "git with all of these settings" 0 '' '' test "$("$wrapper" --summary 2>&1)" = "$plain"

# The history of another project, merged in: its first commit has no parent, and its merge
# commits have no common commit with upstream. git shows no patch for a first commit when
# log.showRoot is false.
repo root
git checkout -q --orphan other
git rm -rqf .
own import.txt "token = $token" "the first commit of another project"
git checkout -q -b part
own part.txt "nothing" "a part"
git checkout -q other
git rm -q import.txt
own kept.txt "nothing" "remove a file"
git merge -q --no-ff -m "merge a part" part
git checkout -q main
git merge -q --allow-unrelated-histories -m "merge another project" other
expect "a first commit of another history" 1 'the patch of each own commit: leaks found: 1' 'NOT COMPLETE' "$wrapper" --summary
expect "a merge commit of another history" 1 'the difference between upstream and an own merge commit: no leaks \(1 commits, 16 bytes read\)' 'NOT COMPLETE' "$wrapper" --summary
git config log.showRoot false
expect "a first commit, and git with log.showRoot=false" 1 'the patch of each own commit: leaks found: 1' 'NOT COMPLETE' "$wrapper" --summary

repo header
printf 'nothing\n' >own.txt
git add -A
perl -e 'print "subject\n\n", "m" x 70000, "\n"' | git commit -q -F -
# gitleaks 8.30 reads the file, and not the header of the commit: not complete. A version that
# reads the header gives a clean result.
out=$("$wrapper" --summary 2>&1)
code=$?
verdict=wrong
case "$code:$out" in
1:*'the patch of each own commit: NOT COMPLETE, gitleaks read 0 commits, 8 bytes of 1 commits, 8 bytes'*) verdict=known ;;
0:*'the patch of each own commit: no leaks (1 commits, 8 bytes read)'*) verdict=known ;;
esac
expect "a message with a line of 70000 bytes" 0 '' '' test "$verdict" = known

repo rules
own own.txt "token = $token" "add a file"
printf '[extend]\nuseDefault = true\n[[allowlists]]\nregexTarget = "match"\nregexes = [%s]\n' "'''ghp_'''" >.gitleaks.toml
git add -A
git commit -qm "weaker rules"
expect "the rules of the checkout" 0 'no leaks' '' "$wrapper" --summary
expect "the rules that the caller gives" 1 'leaks found: 1' '' env GITLEAKS_CONFIG="$trusted" "$wrapper" --summary
expect "a rules file that is missing" 2 'configuration is missing' 'none\.toml' env GITLEAKS_CONFIG="$work/none.toml" "$wrapper" --summary

repo merge
git checkout -q -b side
own side.txt "side" "side work"
git checkout -q main
own main.txt "main" "main work"
git merge -q --no-ff --no-commit side >/dev/null 2>&1
printf 'token = %s\n' "$token" >resolved.txt
git add -A
git commit -qm "merge side"
expect "a merge resolution: no patch has it" 1 'the patch of each own commit: no leaks \(2 commits, 10 bytes read\)' '' "$wrapper" --summary
expect "a merge resolution: the difference has it" 1 'the difference between upstream and REV: leaks found: 1' '' "$wrapper" --summary
# A public log does not say which commit has the finding. The terminal does.
ids=$(git rev-list HEAD --not refs/remotes/upstream/main | cut -c1-7 | paste -sd '|')
expect "a public log has no commit id" 1 'the difference between upstream and REV: leaks found: 1' "$ids" "$wrapper" --summary
expect "the terminal names the commit" 1 "the difference between upstream and $(git rev-parse --short HEAD): leaks found: 1" '' "$wrapper"

repo message
own own.txt "nothing" "$(printf 'subject\n\ntoken: %s' "$token")"
expect "a token in a commit message" 1 'the messages and the identities of the own commits: leaks found: 1' "$position" "$wrapper" --summary

repo tag
own own.txt "nothing" "own work"
git tag -a -m "release token: $token" inner HEAD
git -c advice.nestedTag=false tag -a -m "outer" outer inner
git tag -a -m "token: $token" old refs/remotes/upstream/main
expect "the commit of a tag" 0 'no leaks' '' "$wrapper" --summary
expect "a token in the message of a tag" 1 'the messages and the identities of the own commits: leaks found: 1' '' "$wrapper" --summary inner
expect "a tag of a tag" 1 'leaks found: 1' '' "$wrapper" --summary refs/tags/outer
expect "a tag on a commit of upstream" 1 'leaks found: 1' '' "$wrapper" --summary old

repo binary
printf 'x\0y\0token = %s\0z\n' "$token" >data.dat
git add -A
git commit -qm "a binary file"
expect "a token in a binary file" 1 'the patch of each own commit: leaks found: 1' '' "$wrapper" --summary

# A public log does not repeat what the caller gave.
repo refs
own own.txt "nothing" "own work"
expect "two arguments" 2 'usage' 'made-up' "$wrapper" made-up-one made-up-two
expect "a name that is no commit" 2 'REV is not a commit' 'made-up' "$wrapper" --summary made-up-name
expect "an upstream ref that is missing" 2 'the upstream ref is missing' 'made-up' \
	env PUBLIC_SAFETY_UPSTREAM=refs/remotes/made-up/main "$wrapper" --summary
git update-ref -d refs/remotes/upstream/main
git update-ref refs/heads/refs/remotes/upstream/main HEAD
git branch -q upstream/main HEAD
expect "no upstream ref, and branches with its name" 2 'the upstream ref is missing' 'refs/' "$wrapper" --summary

repo errors
printf 'nothing\n' >first.txt
own own.txt "token = $token" "add two files"
own more.txt "nothing" "more work"
mkdir "$work/broken" "$work/noise" "$work/short" "$work/cut" "$work/colour" "$work/hide"
# The script and gitleaks run `git -C FOLDER log -p ...`: gitleaks from a folder with the name
# "empty". The script also runs `git rev-list`.
# shellcheck disable=SC2016  # the text of six scripts: nothing expands here
{
	printf '#!/bin/sh\nif [ "$1" = rev-list ]; then echo "simulated: a line of git" >&2; exit 128; fi\nexec %s "$@"\n' "$real_git" >"$work/broken/git"
	printf '#!/bin/sh\ncase "$1:$3:$PWD" in -C:log:*/empty) echo "simulated: a line of git" >&2 ;; esac\nexec %s "$@"\n' "$real_git" >"$work/noise/git"
	printf '#!/bin/sh\ncase "$1:$3:$PWD" in -C:log:*/empty) exec %s "$@" --max-count=0 ;; esac\nexec %s "$@"\n' "$real_git" "$real_git" >"$work/short/git"
	printf '#!/bin/sh\ncase "$1:$3:$PWD" in -C:log:*/empty) %s "$@" | sed "\\$d"; exit ;; esac\nexec %s "$@"\n' "$real_git" "$real_git" >"$work/cut/git"
	printf '#!/bin/sh\ncase "$1:$3" in -C:log) exec %s "$@" --color=always ;; esac\nexec %s "$@"\n' "$real_git" "$real_git" >"$work/colour/git"
	printf '#!/bin/sh\ncase "$1:$3" in -C:log) exec %s "$@" --skip=1 ;; esac\nexec %s "$@"\n' "$real_git" "$real_git" >"$work/hide/git"
}
chmod +x "$work/broken/git" "$work/noise/git" "$work/short/git" "$work/cut/git" "$work/colour/git" "$work/hide/git"
expect "a git command of the script fails" 2 'a command failed: the check is NOT COMPLETE' "$position" \
	env PATH="$work/broken:$PATH" "$wrapper" --summary
if [ -n "${GITLEAKS_IMAGE:-}" ]; then
	echo "skipped: 5 cases that need gitleaks on this machine (GITLEAKS_IMAGE is set)"
else
	# gitleaks 8 gives "no leaks found" and status 0 for the first three.
	expect "git gives an error to gitleaks" 1 'NOT COMPLETE, gitleaks or git gave an error' "$position" \
		env PATH="$work/noise:$PATH" "$wrapper" --summary
	expect "git gives no commit to gitleaks" 1 'NOT COMPLETE, gitleaks read 0 commits, 0 bytes of 2 commits, 65 bytes' '' \
		env PATH="$work/short:$PATH" "$wrapper" --summary
	expect "gitleaks reads each commit and not each line" 1 'NOT COMPLETE, gitleaks read 2 commits, 16 bytes of 2 commits, 65 bytes' '' \
		env PATH="$work/cut:$PATH" "$wrapper" --summary
	expect "git gives a patch with colours" 2 'a patch in a form that this script does not know' "$position" \
		env PATH="$work/colour:$PATH" "$wrapper" --summary
	# The two readers of the patch agree, and the trees have one commit more.
	expect "git gives a patch without a commit" 1 'NOT COMPLETE, the patch of git has 1 commits, 2 files of 2 commits, 3 files' '' \
		env PATH="$work/hide:$PATH" "$wrapper" --summary
fi

echo "gitleaks-own tests: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
