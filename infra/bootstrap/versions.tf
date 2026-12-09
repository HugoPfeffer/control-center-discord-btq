terraform {
  required_version = ">= 1.10, < 2.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }

  # This block is active because the bootstrap state already lives in the bucket. On a
  # fresh project the bucket does not exist yet: comment this block out for the first
  # apply, then restore it and run
  #   terraform init -migrate-state -backend-config="bucket=<state_bucket output>"
  # so the state that created the bucket moves into it. See infra/README.md.
  #
  backend "gcs" {
    prefix = "bootstrap"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}
