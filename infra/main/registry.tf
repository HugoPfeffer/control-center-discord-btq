resource "google_artifact_registry_repository" "images" {
  repository_id = var.registry_repository
  location      = var.region
  format        = "DOCKER"
  description   = "Platform services and bot images, tagged by commit SHA."

  cleanup_policy_dry_run = false

  cleanup_policies {
    id     = "keep-recent-tagged"
    action = "KEEP"
    most_recent_versions {
      keep_count = 10
    }
  }

  cleanup_policies {
    id     = "delete-untagged"
    action = "DELETE"
    condition {
      tag_state  = "UNTAGGED"
      older_than = "604800s" # 7 days
    }
  }
}
