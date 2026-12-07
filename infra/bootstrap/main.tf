# Bootstrap: the one module a human applies. It creates what CI needs in order to exist:
# the state bucket, the APIs, the Workload Identity Federation trust with GitHub, and the
# two CI service accounts. Everything else is in infra/main and goes through CI. D-30.

locals {
  state_bucket_name = coalesce(var.state_bucket_name, "${var.project_id}-tfstate")

  apis = concat([
    "cloudresourcemanager.googleapis.com",
    "serviceusage.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
    "compute.googleapis.com",
    "artifactregistry.googleapis.com",
    "storage.googleapis.com",
    "oslogin.googleapis.com",
    "iap.googleapis.com",
  ], var.manage_dns ? ["dns.googleapis.com"] : [])

  # Project-level roles for the identity that applies infra/main.
  terraform_ci_roles = concat([
    "roles/compute.admin",
    "roles/iam.serviceAccountAdmin",
    "roles/iam.serviceAccountUser",
    "roles/artifactregistry.admin",
    "roles/serviceusage.serviceUsageConsumer",
  ], var.manage_dns ? ["roles/dns.admin"] : [])

  # Project-level roles for the identity that pushes images and runs deploy.sh on the VM.
  # It can reach the VM and the registry; it cannot change infrastructure.
  deployer_roles = [
    "roles/artifactregistry.writer",
    "roles/compute.osAdminLogin",
    "roles/iap.tunnelResourceAccessor",
    "roles/compute.viewer",
    "roles/serviceusage.serviceUsageConsumer",
  ]
}

resource "google_project_service" "apis" {
  for_each = toset(local.apis)

  service            = each.value
  disable_on_destroy = false
}

# ---------------------------------------------------------------------------------------
# Terraform state
# ---------------------------------------------------------------------------------------

resource "google_storage_bucket" "tfstate" {
  name     = local.state_bucket_name
  location = var.region

  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  versioning {
    enabled = true
  }

  lifecycle_rule {
    condition {
      num_newer_versions = 20
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.apis]
}

# ---------------------------------------------------------------------------------------
# Workload Identity Federation: GitHub Actions -> GCP, no long-lived keys
# ---------------------------------------------------------------------------------------

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  display_name                       = "GitHub OIDC"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
    "attribute.actor"      = "assertion.actor"
  }

  # Only this repository may exchange tokens. Everything else is rejected at the STS.
  attribute_condition = "assertion.repository == \"${var.github_repository}\""

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

locals {
  github_principal_set = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}

# ---------------------------------------------------------------------------------------
# CI identity 1: applies infra/main
# ---------------------------------------------------------------------------------------

resource "google_service_account" "terraform_ci" {
  account_id   = "terraform-ci"
  display_name = "Terraform from GitHub Actions (infra.yml)"

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "terraform_ci" {
  for_each = toset(local.terraform_ci_roles)

  project = var.project_id
  role    = each.value
  member  = google_service_account.terraform_ci.member
}

resource "google_storage_bucket_iam_member" "terraform_ci_state" {
  bucket = google_storage_bucket.tfstate.name
  role   = "roles/storage.objectAdmin"
  member = google_service_account.terraform_ci.member
}

resource "google_service_account_iam_member" "terraform_ci_wif" {
  service_account_id = google_service_account.terraform_ci.name
  role               = "roles/iam.workloadIdentityUser"
  member             = local.github_principal_set
}

# ---------------------------------------------------------------------------------------
# CI identity 2: pushes images and runs deploy.sh on the VM (ci.yml)
# ---------------------------------------------------------------------------------------

resource "google_service_account" "deployer" {
  account_id   = "deployer"
  display_name = "Deploy from GitHub Actions (ci.yml)"

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "deployer" {
  for_each = toset(local.deployer_roles)

  project = var.project_id
  role    = each.value
  member  = google_service_account.deployer.member
}

resource "google_service_account_iam_member" "deployer_wif" {
  service_account_id = google_service_account.deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = local.github_principal_set
}
