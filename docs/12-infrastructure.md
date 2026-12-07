# Infrastructure as code

Last updated 2026-12-07. Terraform creates and owns every GCP resource the platform uses. Nothing is clicked in the console after the one-time bootstrap. Decisions D-29 to D-32 in [09-decision-log.md](09-decision-log.md).

## Shape

Two Terraform root modules under `infra/`, because the second cannot exist until the first has run:

| Module            | Applied by                                                                   | Creates                                                                                                                                                           | Runs                                                                                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `infra/bootstrap` | Hugo, locally, with `gcloud auth application-default login`                  | The GCS state bucket, the required APIs, the Workload Identity Federation pool and provider for GitHub Actions, and the two CI service accounts with their roles. | Once, and again only when CI identity or permissions change. State stored locally in the repo-ignored `infra/bootstrap/terraform.tfstate`, then migrated into the bucket it created. |
| `infra/main`      | GitHub Actions via WIF, plan on pull request, apply on `main` after approval | Everything else: VM, disk, static IP, firewall, VM service account, Artifact Registry repository, optional Cloud DNS zone and records.                            | On every change under `infra/main`.                                                                                                                                                  |

Only `infra/main` is on the normal pipeline. `infra/bootstrap` is deliberately manual so that the credentials that let CI act on the project are never themselves managed by CI.

## Resources in `infra/main`

| Resource                                     | Detail                                                                                                                                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `google_compute_instance.vm`                 | Name `platform-vm`. Machine type from `var.machine_type`, default `e2-small` (OD-01). Image from `var.os_image`, default `debian-cloud/debian-12` (OD-02). 30 GB `pd-balanced` boot disk. Deletion protection on. Shielded VM on. OS Login enabled via metadata. |
| Startup script                               | Idempotent. Installs Docker Engine and the compose plugin from Docker's apt repository, creates `/opt/platform` owned by a `deploy` group, enables Docker, and nothing else. The VM carries no application code until the first deploy.                          |
| `google_compute_address.vm`                  | Static external IPv4, so DNS and the OAuth redirect never change.                                                                                                                                                                                                |
| `google_compute_firewall.web`                | Ingress TCP 80 and 443 from `0.0.0.0/0` to the VM's network tag.                                                                                                                                                                                                 |
| `google_compute_firewall.iap_ssh`            | Ingress TCP 22 only from `35.235.240.0/20`, the IAP TCP forwarding range. There is no other way to SSH in.                                                                                                                                                       |
| `google_service_account.vm`                  | Attached to the VM. Roles: `roles/artifactregistry.reader` on the registry repository. Nothing else in stage 1. `roles/secretmanager.secretAccessor` is added when OD-11 closes.                                                                                 |
| `google_artifact_registry_repository.images` | Docker format, region `var.region`. Cleanup policy keeps the 10 most recent tags per image and deletes untagged images after 7 days.                                                                                                                             |
| `google_dns_managed_zone` and records        | Only when `var.manage_dns = true`. An `A` record for `var.domain` to the static IP. If the domain's DNS stays at the registrar, this is off and the A record is set there by hand, recorded in the open decision OD-05.                                          |

Outputs: `vm_name`, `vm_zone`, `external_ip`, `registry` (the `REGION-docker.pkg.dev/PROJECT/REPO` prefix). The deploy pipeline reads the last three from GitHub repository variables that are set from these outputs once.

## Resources in `infra/bootstrap`

| Resource                                                | Detail                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| APIs                                                    | `compute`, `artifactregistry`, `iam`, `iamcredentials`, `sts`, `dns` when managed, `cloudresourcemanager`.                                                                                                                                                                                           |
| `google_storage_bucket.tfstate`                         | Versioned, uniform access, no public access, region `var.region`. Backend for both modules.                                                                                                                                                                                                          |
| `google_iam_workload_identity_pool.github` and provider | Trusts `token.actions.githubusercontent.com`. Attribute condition restricts to `assertion.repository == "HugoPfeffer/control-center-discord-btq"`. No long-lived keys exist anywhere.                                                                                                                |
| `google_service_account.terraform_ci`                   | Impersonated by the `infra.yml` workflow. Roles: `roles/compute.admin`, `roles/iam.serviceAccountUser`, `roles/iam.serviceAccountAdmin` scoped to creating the VM SA, `roles/artifactregistry.admin`, `roles/dns.admin` when managed, `roles/storage.objectAdmin` on the state bucket.               |
| `google_service_account.deployer`                       | Impersonated by the deploy job in `ci.yml`. Roles: `roles/artifactregistry.writer` on the repository, `roles/compute.osAdminLogin` on the VM, `roles/iap.tunnelResourceAccessor` on the VM, `roles/compute.viewer`. It can push images and run commands on the VM, and cannot change infrastructure. |
| WIF bindings                                            | `roles/iam.workloadIdentityUser` on each SA for the pool's `attribute.repository` principal set.                                                                                                                                                                                                     |

Outputs: `wif_provider`, `terraform_ci_sa`, `deployer_sa`, `state_bucket`. These become GitHub repository variables.

## Layout

```
infra/
├── README.md                 # bring-up procedure, the only clicks allowed
├── bootstrap/
│   ├── main.tf  variables.tf  outputs.tf  versions.tf
│   └── terraform.tfvars.example
└── main/
    ├── backend.tf            # gcs backend, bucket from bootstrap output
    ├── main.tf  vm.tf  network.tf  registry.tf  dns.tf  iam.tf
    ├── variables.tf  outputs.tf  versions.tf
    ├── startup.sh            # VM startup script, templated into metadata
    └── terraform.tfvars.example
```

Provider and Terraform versions are pinned in `versions.tf` with a `.terraform.lock.hcl` committed. `tflint` with the GCP ruleset and `terraform fmt -check` run in CI.

## Variables that are still decisions

| Variable               | Default                        | Open decision                                                                         |
| ---------------------- | ------------------------------ | ------------------------------------------------------------------------------------- |
| `machine_type`         | `e2-small`                     | OD-01. Change the variable, apply.                                                    |
| `os_image`             | `debian-cloud/debian-12`       | OD-02. Switching to Rocky changes `startup.sh` too.                                   |
| `region`, `zone`       | `us-central1`, `us-central1-a` | Decided, D-33.                                                                        |
| `domain`, `manage_dns` | none, `false`                  | OD-05. `infra/main` refuses to apply without `domain`, since Caddy and OAuth need it. |

## Bring-up procedure (M6)

1. Install `gcloud` and `terraform` locally. `gcloud auth login` and `gcloud auth application-default login` with Hugo's account, which is owner of the project.
2. `cd infra/bootstrap && terraform init && terraform apply`. Review the plan. Copy the four outputs into GitHub repository variables: `GCP_WIF_PROVIDER`, `GCP_TERRAFORM_SA`, `GCP_DEPLOYER_SA`, `TF_STATE_BUCKET`, plus `GCP_PROJECT_ID`.
3. Migrate bootstrap state into the bucket: uncomment the backend block, `terraform init -migrate-state`.
4. Open a pull request that fills `infra/main/terraform.tfvars` with `project_id`, `domain`, and any non-default variable. The `infra.yml` workflow posts the plan in the job summary.
5. Merge. The apply job waits for approval on the `production` environment. Approve. Copy outputs `VM_NAME`, `VM_ZONE`, `PLATFORM_DOMAIN` and `IMAGE_PREFIX` into repository variables.
6. If `manage_dns` is false, set the A record at the registrar to `external_ip`.
7. The `infra.yml` verify job, which runs after apply, confirms over IAP SSH that Docker is active on the VM. M6 is done when it is green.

The VM now exists with Docker and an empty `/opt/platform`. Nothing is running yet. The first deploy (M7) brings the platform up.

## Destroying and rebuilding

`terraform destroy` on `infra/main` is blocked by deletion protection on the VM; remove it in a pull request first. The Postgres volume lives on the boot disk, so destroying the VM destroys all data. Until backups (OD-10) exist, treat the VM as the only copy and never destroy it casually.
