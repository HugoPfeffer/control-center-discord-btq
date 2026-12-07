---
paths:
  - 'infra/**'
  - 'deploy/**'
  - '.github/workflows/infra.yml'
---

# Infrastructure and deploy

Full text: `docs/12-infrastructure.md` and `docs/13-deploy-pipeline.md`.

- `infra/bootstrap` is applied by a human, once. Never wire it into a workflow.
- `infra/main` changes go through a pull request; `infra.yml` plans on the PR and applies on `main` behind the `production` environment approval. Never apply `infra/main` by hand once bootstrap exists.
- No cloud credentials in GitHub secrets. Authentication is Workload Identity Federation only.
- Keep `deletion_protection = true` on the VM. The Postgres data lives on its disk.
- The VM has no git checkout and builds nothing. `startup.sh` installs Docker and prepares `/opt/platform`, nothing else. Application code arrives only through `deploy.sh`.
- Pin `required_providers` versions and commit `.terraform.lock.hcl`.
- Before pushing: `terraform fmt -recursive infra` and `tflint --config "$PWD/.tflint.hcl" --chdir infra/main` (the config path must be absolute when using `--chdir`).
