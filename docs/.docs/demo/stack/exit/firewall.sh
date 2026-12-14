#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# The demo exit node's firewall (service ts-exit), in its own network namespace, before
# containerboot (tailscaled runs with --netfilter-mode=off, so these are the only rules):
# the deployment's rules with the stack's addresses. Students' traffic comes in on tailscale0.
#   - Internet: forwarded and masqueraded (TCP, UDP, ICMP: ping and traceroute work), except
#     SMTP (25).
#   - The stack's network: only the test server (ping, traceroute, HTTP), the local LiteLLM
#     (TCP 4000, the assistant) and the demo resolver (DNS).
#   - Every other private, CGNAT, link-local and multicast range: refused.
#   - This container: only ping from tailscale0.
set -eu
TEST=10.47.0.35
LLM=10.47.0.40
DNS=10.47.0.33
PRIVATE=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,169.254.0.0/16,127.0.0.0/8,224.0.0.0/4,240.0.0.0/4,0.0.0.0/8
ipt() { iptables "$@"; }
ipt -F; ipt -t nat -F
ipt -t nat -A POSTROUTING -o eth0 -j MASQUERADE

ipt -P FORWARD DROP
ipt -A FORWARD -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
ipt -A FORWARD -i tailscale0 -o eth0 -d $TEST -j ACCEPT
ipt -A FORWARD -i tailscale0 -o eth0 -d $LLM -p tcp --dport 4000 -j ACCEPT
ipt -A FORWARD -i tailscale0 -o eth0 -d $DNS -p udp --dport 53 -j ACCEPT
ipt -A FORWARD -i tailscale0 -o eth0 -d $DNS -p tcp --dport 53 -j ACCEPT
ipt -A FORWARD -i tailscale0 -o eth0 -d $PRIVATE -p tcp -j REJECT --reject-with tcp-reset
ipt -A FORWARD -i tailscale0 -o eth0 -d $PRIVATE -j REJECT --reject-with icmp-net-prohibited
ipt -A FORWARD -i tailscale0 -o eth0 -p tcp --dport 25 -j REJECT --reject-with tcp-reset
ipt -A FORWARD -i tailscale0 -o eth0 -j ACCEPT

ipt -A INPUT -i tailscale0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
ipt -A INPUT -i tailscale0 -p icmp -j ACCEPT
ipt -A INPUT -i tailscale0 -p tcp -j REJECT --reject-with tcp-reset
ipt -A INPUT -i tailscale0 -j DROP

# No IPv6 through the exit node (the guests are IPv4 only).
ip6tables -P FORWARD DROP 2>/dev/null || echo "firewall: no ip6tables filter table" >&2
