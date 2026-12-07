# infra/main: everything the platform runs on. Applied by infra.yml behind the production
# environment approval; never by hand once bootstrap has run. See docs/12-infrastructure.md.

locals {
  network_tag = "platform-vm"
  registry    = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"

  dns_zone_domain = coalesce(var.dns_zone_domain, join(".", slice(split(".", var.domain), 1, length(split(".", var.domain)))))
}

data "google_compute_network" "vpc" {
  name = var.network
}
