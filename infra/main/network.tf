resource "google_compute_address" "vm" {
  name         = "${var.vm_name}-ip"
  address_type = "EXTERNAL"
  network_tier = "STANDARD" # cheaper; the VM serves one person and talks to Discord
}

resource "google_compute_firewall" "web" {
  name    = "${var.vm_name}-allow-web"
  network = data.google_compute_network.vpc.name

  direction     = "INGRESS"
  source_ranges = ["0.0.0.0/0"]
  target_tags   = [local.network_tag]

  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }
}

# SSH only through IAP TCP forwarding. 35.235.240.0/20 is Google's fixed IAP range.
resource "google_compute_firewall" "iap_ssh" {
  name    = "${var.vm_name}-allow-iap-ssh"
  network = data.google_compute_network.vpc.name

  direction     = "INGRESS"
  source_ranges = ["35.235.240.0/20"]
  target_tags   = [local.network_tag]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
