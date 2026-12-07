terraform {
  required_version = ">= 1.10, < 2.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }

  # Bootstrap state starts local. After the first apply, uncomment this block and run
  #   terraform init -migrate-state -backend-config="bucket=<state_bucket output>"
  # so the state that created the bucket lives in the bucket. See infra/README.md.
  #
  # backend "gcs" {
  #   prefix = "bootstrap"
  # }
}

provider "google" {
  project = var.project_id
  region  = var.region
}
