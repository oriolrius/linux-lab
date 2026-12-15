# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
output "public_ip" {
  description = "The host's fixed public address."
  value       = aws_eip.lab.public_ip
}

output "domain" {
  description = "The page's host name (lab_domain)."
  value       = local.domain
}

output "page_url" {
  value = "https://${local.domain}"
}

output "ssh" {
  value = "ssh ubuntu@${aws_eip.lab.public_ip}"
}

output "inventory" {
  description = "The Ansible inventory written for the host."
  value       = local_file.inventory.filename
}
