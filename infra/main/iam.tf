# Identity the VM runs as. It holds no roles in stage 1: images are pulled anonymously from
# GitHub Container Registry (D-34) and secrets are env files (D-16). It exists so that OS Login
# has something to act as and so that Secret Manager access (OD-11) is one binding away.
resource "google_service_account" "vm" {
  account_id   = "platform-vm"
  display_name = "Platform VM"
}

# The deployer must be allowed to act as the VM's service account to SSH into it.
resource "google_service_account_iam_member" "deployer_acts_as_vm" {
  service_account_id = google_service_account.vm.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${var.deployer_sa_email}"
}
