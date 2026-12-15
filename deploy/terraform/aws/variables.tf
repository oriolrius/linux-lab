# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius

variable "region" {
  description = "The AWS region."
  type        = string
}

variable "name" {
  description = "The name of the deployment: the Name tag and the prefix of every resource."
  type        = string
  default     = "linux-lab"
}

variable "tags" {
  description = "More tags for every resource."
  type        = map(string)
  default     = {}
}

variable "instance_type" {
  description = "The instance type. The stack (media server, identity provider, page, tailnet) wants 4 vCPU and 16 GiB for a class."
  type        = string
  default     = "t3.xlarge"
}

variable "disk_gb" {
  description = "The root disk (images, recordings until they move to object storage, databases)."
  type        = number
  default     = 40
}

variable "vpc_cidr" {
  description = "The new VPC's range (one public subnet: its first /24)."
  type        = string
  default     = "10.88.0.0/16"
}

variable "ssh_public_key" {
  description = "The SSH public key that Ansible uses (the user is ubuntu)."
  type        = string
}

variable "admin_cidrs" {
  description = "The ranges that may open SSH to the host (Ansible). Use your own address, for example [\"198.51.100.7/32\"]."
  type        = list(string)
}

variable "domain" {
  description = "The page's host name (lab_domain). Empty: lab.<address with dashes>.sslip.io, which needs no DNS change. With your own name, point it and its subdomains (*.<name>) at the output public_ip before the playbook runs."
  type        = string
  default     = ""
}

variable "inventory_path" {
  description = "Where to write the Ansible inventory of the host (it names the host: keep it out of git)."
  type        = string
  default     = "inventory.yml"
}

variable "kms_ports" {
  description = "The media server's UDP range (lab_kms_ports)."
  type        = list(number)
  default     = [40000, 40499]
}

variable "turn_relay_ports" {
  description = "The TURN server's relay UDP range (lab_turn_relay_ports)."
  type        = list(number)
  default     = [50000, 50999]
}
