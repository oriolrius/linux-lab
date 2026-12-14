# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
# The console's shell for students: Ubuntu's aliases and a two-line prompt
# with Nerd Font icons (the page's terminal font, VictorMono Nerd Font Mono).
# Read after kw-prompt.sh (the kw-*.sh files go in name order), so its
# prompt replaces that one. Bash only: other shells keep kw-prompt.sh's.
#
# Aliases: the ones of Ubuntu's ~/.bashrc. Debian's /etc/skel/.bashrc sets
# the colour ones and LS_COLORS for login shells only, and leaves ll, la
# and l commented out; they are here for every interactive bash, root's too.
#
# Prompt:   user@host   folder   branch  ✓      (✗ (code) after a failure)
#           $
# It starts no program: the line is made in PROMPT_COMMAND with builtins
# (printf -v, read), the branch read from .git/HEAD, not from git. On the
# emulated CPU a program per prompt (git, oh-my-posh) costs much more than
# on a native one, and every command waits for it.

[ -n "${BASH_VERSION-}" ] || return 0

if [ -z "${LS_COLORS-}" ] && [ -x /usr/bin/dircolors ]; then
	eval "$(dircolors -b)"
fi
alias ls='ls --color=auto' dir='dir --color=auto' vdir='vdir --color=auto'
alias grep='grep --color=auto' fgrep='fgrep --color=auto' egrep='egrep --color=auto'
alias ll='ls -alF' la='ls -A' l='ls -CF'

# Icons (UTF-8 bytes, so the locale does not matter): user, folder, branch, error, ok.
_kw_iu=$'\357\213\200' _kw_if=$'\357\201\273' _kw_ib=$'\356\202\240'
_kw_ix=$'\357\200\215' _kw_iok=$'\357\220\256'

# The branch of the repository around $PWD into _kw_git ("" outside one),
# the first 7 characters of the commit when HEAD is detached.
_kw_branch() {
	_kw_git=
	local d=$PWD f= g h
	while :; do
		if [ -f "$d/.git/HEAD" ]; then f=$d/.git/HEAD; break; fi
		if [ -f "$d/.git" ]; then # a worktree or a submodule: "gitdir: <path>"
			read -r g <"$d/.git" || return
			g=${g#gitdir: }
			[ "${g#/}" = "$g" ] && g=$d/$g
			f=$g/HEAD; break
		fi
		[ -z "$d" ] || [ "$d" = / ] && return
		d=${d%/*}
	done
	read -r h <"$f" 2>/dev/null || return
	case $h in
	"ref: refs/heads/"*) _kw_git=${h#ref: refs/heads/} ;;
	*) _kw_git=${h:0:7} ;;
	esac
}

_kw_prompt() {
	local c=$? p
	case $PWD in
	"$HOME") p='~' ;;
	/) p=/ ;;
	*) p=${PWD##*/} ;;
	esac
	_kw_branch
	printf -v _kw_line '\033[97m %s  %s ' "$_kw_if" "$p"
	[ -n "$_kw_git" ] && printf -v _kw_line '%s \033[38;2;65;187;128m%s %s' "$_kw_line" "$_kw_ib" "$_kw_git"
	if [ "$c" -gt 0 ]; then printf -v _kw_line '%s \033[38;2;241;24;76m%s (%s) ' "$_kw_line" "$_kw_ix" "$c"
	else printf -v _kw_line '%s \033[38;2;67;153;46m%s ' "$_kw_line" "$_kw_iok"; fi
	return "$c"
}

# The colours of line 1 are outside \[ \] on purpose: bash counts only the
# last line's width, which is "$ ".
PS1='\[\033[38;2;237;255;71m\] '"$_kw_iu"' \u@\h ${_kw_line}\[\033[0m\]\n\$ '
case ${PROMPT_COMMAND-} in
*_kw_prompt*) ;;
*) PROMPT_COMMAND="_kw_prompt${PROMPT_COMMAND:+; $PROMPT_COMMAND}" ;;
esac
