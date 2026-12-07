# infra/main: everything the platform runs on. Applied by infra.yml behind the production
# environment approval; never by hand once bootstrap has run. See docs/12-infrastructure.md.

locals {
  network_tag = "platform-vm"

  # Apex of the managed zone, derived from domain by dropping its first label. Null until a domain exists.
  dns_zone_domain = var.domain == null ? null : coalesce(var.dns_zone_domain, join(".", slice(split(".", var.domain), 1, length(split(".", var.domain)))))
}

data "google_compute_network" "vpc" {
  name = var.network
}
