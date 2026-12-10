# Infrastructure

Terraform for every GCP resource the platform uses. Design and resource list: [docs/12-infrastructure.md](../docs/12-infrastructure.md).

| Module       | Who applies                                              | When                                                     |
| ------------ | -------------------------------------------------------- | -------------------------------------------------------- |
| `bootstrap/` | Hugo, locally                                            | Once. Again only to change CI identities or permissions. |
| `main/`      | `infra.yml` behind the `production` environment approval | On every merged change under `infra/main`.               |

## Bring-up, once

Prerequisites: `gcloud` authenticated as a project owner with Application Default Credentials (`gcloud auth application-default login`), `terraform` 1.10 or newer. Stage 1 uses the reserved external IPv4 address for HTTPS (D-41).

1. Bootstrap. On a fresh project the `backend "gcs"` block in `versions.tf` must be commented out for this step, because the bucket does not exist yet and `init` would fail on it:

   ```bash
   cd infra/bootstrap
   cp terraform.tfvars.example terraform.tfvars   # set project_id; git-ignored
   # comment out the backend "gcs" block in versions.tf, then:
   terraform init
   terraform apply
   ```

2. Move bootstrap state into the bucket it just created. Read the bucket name while the backend is still local, then restore the `backend "gcs"` block in `versions.tf` and migrate:

   ```bash
   bucket=$(terraform output -raw state_bucket)
   # restore the backend "gcs" block in versions.tf, then:
   terraform init -migrate-state -backend-config="bucket=$bucket"
   ```

   The repository's `infra/bootstrap` state has already been migrated, so the block is active there and `terraform init -backend-config=bucket=<state bucket>` is all a re-apply needs.

3. In GitHub, Settings > Secrets and variables > Actions > Variables, create from the bootstrap outputs: `GCP_PROJECT_ID`, `TF_STATE_BUCKET`, `GCP_WIF_PROVIDER`, `GCP_TERRAFORM_SA`, `GCP_DEPLOYER_SA`.

4. In GitHub, Settings > Environments, create `production` with yourself as a required reviewer. This is the approval gate for `terraform apply`.

5. Open a pull request that adds `infra/main/terraform.tfvars` (committed; it holds no secrets) with `project_id` and `deployer_sa_email` from the bootstrap output. Read the plan in the workflow summary. Merge, then approve the `apply` job.

6. From the apply job's outputs, create the variables `VM_NAME` and `VM_ZONE`. Register `https://<external_ip>/auth/callback` in the Discord application.

7. Re-run the workflow (`workflow_dispatch`) so `verify` runs with the variables set. Green means the VM is up with Docker active.

## Everyday changes

Edit `infra/main`, open a pull request, read the plan, merge, approve. To change the machine type, edit `machine_type` in `terraform.tfvars`; the VM restarts during apply.

`infra/main/startup.sh` is not applied by Terraform. `metadata_startup_script` is in `lifecycle.ignore_changes`, because in the google provider a changed startup script forces the VM to be replaced, and its boot disk holds the only copy of the Postgres data. A plan that shows `google_compute_instance.vm` as replaced must never be applied. To apply a `startup.sh` edit, set the metadata on the running VM and reboot it:

```bash
gcloud compute instances add-metadata platform-vm --zone <zone> --metadata-from-file startup-script=infra/main/startup.sh
gcloud compute instances stop platform-vm --zone <zone>
gcloud compute instances start platform-vm --zone <zone>   # the script runs on boot
```

## Local checks

```bash
terraform fmt -recursive infra
terraform -chdir=infra/main init -backend=false && terraform -chdir=infra/main validate
tflint --init --config "$PWD/.tflint.hcl" && tflint --config "$PWD/.tflint.hcl" --chdir infra/main
```
