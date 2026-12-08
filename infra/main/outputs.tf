# Copy these into GitHub repository variables after the first apply.

output "vm_name" {
  description = "GitHub variable VM_NAME."
  value       = google_compute_instance.vm.name
}

output "vm_zone" {
  description = "GitHub variable VM_ZONE."
  value       = google_compute_instance.vm.zone
}

output "external_ip" {
  description = "Reserved external IPv4 for dashboard HTTPS and the Discord OAuth callback."
  value       = google_compute_address.vm.address
}

output "domain" {
  description = "Optional DNS hostname for deployments that manage DNS."
  value       = var.domain
}

output "dns_nameservers" {
  description = "When manage_dns is true, point the registrar at these."
  value       = var.manage_dns ? google_dns_managed_zone.platform[0].name_servers : []
}
