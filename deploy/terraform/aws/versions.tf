# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Oriol Rius
terraform {
  required_version = ">= 1.6"
  required_providers {
    aws   = { source = "hashicorp/aws", version = "~> 6.0" }
    local = { source = "hashicorp/local", version = "~> 2.5" }
  }
  # The state holds the host's address and names: keep it out of git. Give its place with
  #   terraform init -backend-config=path=<file>
  backend "local" {}
}

provider "aws" {
  region = var.region
  default_tags {
    tags = merge({ Project = "linux-lab", Name = var.name }, var.tags)
  }
}
