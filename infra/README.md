# Infrastructure

Terraform for every GCP resource the platform uses. Design and resource list: [docs/12-infrastructure.md](../docs/12-infrastructure.md).

| Module       | Who applies                                              | When                                                     |
| ------------ | -------------------------------------------------------- | -------------------------------------------------------- |
| `bootstrap/` | Hugo, locally                                            | Once. Again only to change CI identities or permissions. |
| `main/`      | `infra.yml` behind the `production` environment approval | On every merged change under `infra/main`.               |

## Bring-up, once

Prerequisites: `gcloud` authenticated as a project owner with Application Default Credentials (`gcloud auth application-default login`), `terraform` 1.10 or newer. A domain (OD-05) is not needed for the infrastructure; it is needed before the first deploy (M7).

1. Bootstrap:

   ```bash
   cd infra/bootstrap
   cp terraform.tfvars.example terraform.tfvars   # set project_id; git-ignored
   terraform init
   terraform apply
   ```

2. Move bootstrap state into the bucket it just created. In `versions.tf`, uncomment the `backend "gcs"` block, then:

   ```bash
   terraform init -migrate-state -backend-config="bucket=$(terraform output -raw state_bucket)"
   ```

3. In GitHub, Settings > Secrets and variables > Actions > Variables, create from the bootstrap outputs: `GCP_PROJECT_ID`, `TF_STATE_BUCKET`, `GCP_WIF_PROVIDER`, `GCP_TERRAFORM_SA`, `GCP_DEPLOYER_SA`.

4. In GitHub, Settings > Environments, create `production` with yourself as a required reviewer. This is the approval gate for `terraform apply`.

5. Open a pull request that adds `infra/main/terraform.tfvars` (committed; it holds no secrets) with `project_id` and `deployer_sa_email` from the bootstrap output, and `domain` once you have one. Read the plan in the workflow summary. Merge, then approve the `apply` job.

6. From the apply job's outputs, create the variables `VM_NAME`, `VM_ZONE`, `PLATFORM_DOMAIN`. If `manage_dns` is false, create an `A` record for the domain pointing at `external_ip` at your registrar. If true, point the domain's nameservers at `dns_nameservers`.

7. Re-run the workflow (`workflow_dispatch`) so `verify` runs with the variables set. Green means the VM is up with Docker active.

## Everyday changes

Edit `infra/main`, open a pull request, read the plan, merge, approve. To change the machine type, edit `machine_type` in `terraform.tfvars`; the VM restarts during apply.

## Local checks

```bash
terraform fmt -recursive infra
terraform -chdir=infra/main init -backend=false && terraform -chdir=infra/main validate
tflint --init --config "$PWD/.tflint.hcl" && tflint --config "$PWD/.tflint.hcl" --chdir infra/main
```
