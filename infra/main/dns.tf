# Optional. When the domain's nameservers point at Cloud DNS, Terraform owns the A record.
resource "google_dns_managed_zone" "platform" {
  count = var.manage_dns ? 1 : 0

  name        = "platform"
  dns_name    = "${local.dns_zone_domain}."
  description = "Platform dashboard zone"
}

resource "google_dns_record_set" "dashboard" {
  count = var.manage_dns ? 1 : 0

  managed_zone = google_dns_managed_zone.platform[0].name
  name         = "${var.domain}."
  type         = "A"
  ttl          = 300
  rrdatas      = [google_compute_address.vm.address]
}
