# Copy these into GitHub repository variables (Settings > Secrets and variables > Actions > Variables).

output "state_bucket" {
  description = "GitHub variable TF_STATE_BUCKET. Backend bucket for infra/main and, after migration, this module."
  value       = google_storage_bucket.tfstate.name
}

output "wif_provider" {
  description = "GitHub variable GCP_WIF_PROVIDER. Full resource name of the OIDC provider."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "terraform_ci_sa" {
  description = "GitHub variable GCP_TERRAFORM_SA."
  value       = google_service_account.terraform_ci.email
}

output "deployer_sa" {
  description = "GitHub variable GCP_DEPLOYER_SA."
  value       = google_service_account.deployer.email
}

output "project_id" {
  description = "GitHub variable GCP_PROJECT_ID."
  value       = var.project_id
}
