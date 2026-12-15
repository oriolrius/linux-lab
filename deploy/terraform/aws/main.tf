# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
#
# One host for Linux Lab (deploy/INSTALL.md): its own VPC with one public subnet, an Ubuntu
# 24.04 instance with a fixed public address, and the ports of the stack. Ansible
# (deploy/ansible) installs the stack on it; this writes the inventory for that.

data "aws_availability_zones" "here" {
  state = "available"
}

# Ubuntu 24.04 LTS from Canonical, the newest image.
data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"]
  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }
  filter {
    name   = "architecture"
    values = ["x86_64"]
  }
}

resource "aws_vpc" "lab" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
}

resource "aws_internet_gateway" "lab" {
  vpc_id = aws_vpc.lab.id
}

resource "aws_subnet" "public" {
  vpc_id            = aws_vpc.lab.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 8, 0)
  availability_zone = data.aws_availability_zones.here.names[0]
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.lab.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.lab.id
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "lab" {
  name        = "${var.name}-host"
  description = "Linux Lab: web, TURN, media, SSH from the admins"
  vpc_id      = aws_vpc.lab.id
}

locals {
  # Open to everyone: the sites (HTTP for the certificates, HTTPS and HTTP/3), TURN, and the
  # media server's and the TURN server's UDP ranges.
  public_rules = {
    http       = { proto = "tcp", from = 80, to = 80 }
    https      = { proto = "tcp", from = 443, to = 443 }
    http3      = { proto = "udp", from = 443, to = 443 }
    turn_udp   = { proto = "udp", from = 3478, to = 3478 }
    turn_tcp   = { proto = "tcp", from = 3478, to = 3478 }
    turn_tls   = { proto = "tcp", from = 5349, to = 5349 }
    kms_media  = { proto = "udp", from = var.kms_ports[0], to = var.kms_ports[1] }
    turn_relay = { proto = "udp", from = var.turn_relay_ports[0], to = var.turn_relay_ports[1] }
  }
}

resource "aws_vpc_security_group_ingress_rule" "public" {
  for_each          = local.public_rules
  security_group_id = aws_security_group.lab.id
  description       = each.key
  ip_protocol       = each.value.proto
  from_port         = each.value.from
  to_port           = each.value.to
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_ingress_rule" "ssh" {
  for_each          = toset(var.admin_cidrs)
  security_group_id = aws_security_group.lab.id
  description       = "ssh from an admin"
  ip_protocol       = "tcp"
  from_port         = 22
  to_port           = 22
  cidr_ipv4         = each.value
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.lab.id
  description       = "everything out"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_key_pair" "lab" {
  key_name   = "${var.name}-admin"
  public_key = var.ssh_public_key
}

resource "aws_instance" "lab" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.lab.id]
  key_name               = aws_key_pair.lab.key_name

  root_block_device {
    volume_type = "gp3"
    volume_size = var.disk_gb
    encrypted   = true
  }

  metadata_options {
    http_tokens                 = "required" # IMDSv2 only
    http_put_response_hop_limit = 1          # containers cannot reach the instance's metadata
  }

  lifecycle {
    ignore_changes = [ami] # a newer Ubuntu image does not replace the host
  }
}

resource "aws_eip" "lab" {
  domain     = "vpc"
  instance   = aws_instance.lab.id
  depends_on = [aws_internet_gateway.lab]
}

locals {
  domain = var.domain != "" ? var.domain : "lab.${replace(aws_eip.lab.public_ip, ".", "-")}.sslip.io"
}

resource "local_file" "inventory" {
  filename        = var.inventory_path
  file_permission = "0600"
  content = templatefile("${path.module}/inventory.yml.tftpl", {
    host            = aws_eip.lab.public_ip
    domain          = local.domain
    private_ip      = aws_instance.lab.private_ip
    kms_ports       = var.kms_ports
    turn_relay_port = var.turn_relay_ports
  })
}
