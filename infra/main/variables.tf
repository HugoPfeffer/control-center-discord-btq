variable "project_id" {
  description = "GCP project that hosts the platform."
  type        = string
}

variable "region" {
  description = "Region for regional resources. D-33."
  type        = string
  default     = "us-central1"
}

variable "zone" {
  description = "Zone for the VM. D-33."
  type        = string
  default     = "us-central1-a"
}

variable "vm_name" {
  description = "Compute instance name. Also the GitHub variable VM_NAME."
  type        = string
  default     = "platform-vm"
}

variable "machine_type" {
  description = "VM machine type. OD-01: e2-small until Python bots or more than four bots arrive, then e2-medium."
  type        = string
  default     = "e2-small"

  validation {
    condition     = var.machine_type != "e2-micro"
    error_message = "e2-micro cannot run Postgres, the control plane, Caddy and two bots. Use e2-small or larger (OD-01)."
  }
}

variable "os_image" {
  description = "Boot image. OD-02: Debian 12. The startup script assumes apt."
  type        = string
  default     = "debian-cloud/debian-12"
}

variable "boot_disk_gb" {
  description = "Boot disk size. Holds the Postgres volume and pulled images."
  type        = number
  default     = 30
}

variable "network" {
  description = "VPC network the VM attaches to."
  type        = string
  default     = "default"
}

variable "domain" {
  description = "Public hostname of the dashboard. Optional for the infrastructure itself; needed before M7 because Caddy's certificate and the Discord OAuth2 redirect depend on it (OD-05)."
  type        = string
  default     = null

  validation {
    condition     = var.domain == null || can(regex("^[a-z0-9.-]+\\.[a-z]{2,}$", var.domain))
    error_message = "domain must be a bare hostname such as bots.example.dev (OD-05)."
  }
}

variable "manage_dns" {
  description = "Create a Cloud DNS zone for dns_zone_domain and the A record for domain. Requires domain. If false, set the A record at the registrar."
  type        = bool
  default     = false

  validation {
    condition     = !var.manage_dns || var.domain != null
    error_message = "manage_dns requires domain to be set."
  }
}

variable "dns_zone_domain" {
  description = "Apex domain of the managed zone when manage_dns is true, for example example.dev. Defaults to domain with the first label removed."
  type        = string
  default     = null
}

variable "deployer_sa_email" {
  description = "Email of the deployer service account from infra/bootstrap. Granted serviceAccountUser on the VM service account so it can SSH over IAP with OS Login."
  type        = string
}
