variable "project_id" {
  description = "GCP project that hosts the platform. Hugo's account must be owner for the bootstrap apply."
  type        = string
}

variable "region" {
  description = "Region for the state bucket. D-33."
  type        = string
  default     = "us-central1"
}

variable "github_repository" {
  description = "owner/name of the GitHub repository allowed to assume the CI identities through Workload Identity Federation."
  type        = string
  default     = "HugoPfeffer/control-center-discord-btq"

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "github_repository must be owner/name."
  }
}

variable "state_bucket_name" {
  description = "Name of the Terraform state bucket. Bucket names are global; the default appends the project id."
  type        = string
  default     = null
}

variable "manage_dns" {
  description = "Whether infra/main will manage a Cloud DNS zone. Enables the DNS API and grants dns.admin to the CI identity."
  type        = bool
  default     = false
}
