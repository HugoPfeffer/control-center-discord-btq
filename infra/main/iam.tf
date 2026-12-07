# Identity the VM runs as. It pulls images and nothing else in stage 1 (D-16, OD-11).
resource "google_service_account" "vm" {
  account_id   = "platform-vm"
  display_name = "Platform VM"
}

resource "google_artifact_registry_repository_iam_member" "vm_pull" {
  location   = google_artifact_registry_repository.images.location
  repository = google_artifact_registry_repository.images.name
  role       = "roles/artifactregistry.reader"
  member     = google_service_account.vm.member
}

# The deployer must be allowed to act as the VM's service account to SSH into it.
resource "google_service_account_iam_member" "deployer_acts_as_vm" {
  service_account_id = google_service_account.vm.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${var.deployer_sa_email}"
}
