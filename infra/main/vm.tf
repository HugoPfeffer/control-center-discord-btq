resource "google_compute_instance" "vm" {
  name         = var.vm_name
  machine_type = var.machine_type
  zone         = var.zone

  tags = [local.network_tag]

  # The VM is the only copy of the Postgres data until OD-10 (backups) closes.
  deletion_protection       = true
  allow_stopping_for_update = true

  boot_disk {
    auto_delete = true
    initialize_params {
      image = var.os_image
      size  = var.boot_disk_gb
      type  = "pd-balanced"
    }
  }

  network_interface {
    network = data.google_compute_network.vpc.self_link
    access_config {
      nat_ip       = google_compute_address.vm.address
      network_tier = google_compute_address.vm.network_tier
    }
  }

  service_account {
    email  = google_service_account.vm.email
    scopes = ["cloud-platform"] # IAM roles, not scopes, limit what it can do
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    enable-oslogin         = "TRUE"
    block-project-ssh-keys = "TRUE"
  }

  metadata_startup_script = file("${path.module}/startup.sh")

  lifecycle {
    # Image updates are a deliberate rebuild, not a side effect of a provider bump.
    ignore_changes = [boot_disk[0].initialize_params[0].image]
  }
}
