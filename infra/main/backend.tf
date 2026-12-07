# Partial backend configuration. The bucket comes from the bootstrap output:
#   terraform init -backend-config="bucket=${TF_STATE_BUCKET}"
# CI passes it from the repository variable of the same name.
terraform {
  backend "gcs" {
    prefix = "main"
  }
}
