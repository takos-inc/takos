mock_provider "edge" {
  mock_resource "edge_worker_endpoint" {
    defaults = {
      hostname = "v1-takosmock.apps.takoserver.com"
      url      = "https://v1-takosmock.apps.takoserver.com/"
    }
  }
}

mock_provider "random" {
  mock_resource "random_bytes" {
    defaults = {
      hex = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    }
  }
}

mock_provider "tls" {
  mock_resource "tls_private_key" {
    defaults = {
      private_key_pem_pkcs8 = "-----BEGIN PRIVATE KEY-----\nGENERATED\n-----END PRIVATE KEY-----"
      public_key_pem        = "-----BEGIN PUBLIC KEY-----\nGENERATED\n-----END PUBLIC KEY-----"
    }
  }
}

variables {
  project_name           = "demo-takos"
  worker_manifest_url    = "https://artifacts.takos.example/edge-v1/v0.12.8/worker-manifest.json"
  worker_manifest_sha256 = "1111111111111111111111111111111111111111111111111111111111111111"
  schema_manifest_url    = "https://artifacts.takos.example/edge-v1/v0.12.8/schema-manifest.json"
  schema_manifest_sha256 = "2222222222222222222222222222222222222222222222222222222222222222"
  assets_manifest_url    = "https://artifacts.takos.example/edge-v1/v0.12.8/assets-manifest.json"
  assets_manifest_sha256 = "3333333333333333333333333333333333333333333333333333333333333333"
  encryption_key         = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  internal_api_secret    = "example-internal-api-secret-value"
  agent_start_token      = "example-agent-start-token-value"
  platform_private_key   = "-----BEGIN PRIVATE KEY-----\nMOCK\n-----END PRIVATE KEY-----"
  platform_public_key    = "-----BEGIN PUBLIC KEY-----\nMOCK\n-----END PUBLIC KEY-----"
}

run "deploys_all_edge_resources_with_multi_provider_ai_config" {
  command = apply

  variables {
    oidc_issuer_url    = "https://accounts.example.com"
    oidc_client_id     = "takos-edge-client"
    openai_api_key     = "sk-openai-mock"
    openai_base_url    = "https://openrouter.ai/api/v1"
    anthropic_api_key  = "sk-ant-mock"
    anthropic_base_url = "https://api.anthropic.com"
    google_api_key     = "AIza-google-mock"
    google_base_url    = "https://generativelanguage.googleapis.com"
    default_model      = "claude-sonnet-4-6"
  }

  assert {
    condition     = output.app_url == "https://v1-takosmock.apps.takoserver.com" && output.api_url == "https://v1-takosmock.apps.takoserver.com/api"
    error_message = "app_url and api_url must derive from edge_worker_endpoint.worker.url when public_url is empty."
  }

  assert {
    condition     = length(edge_worker_version.worker.name) <= 128
    error_message = "WorkerVersion resource name must stay within the 128-character Edge limit."
  }

  assert {
    condition = toset(edge_worker_version.worker.spec.required_sensitive_vars) == toset([
      "ANTHROPIC_API_KEY",
      "ENCRYPTION_KEY",
      "GOOGLE_API_KEY",
      "OPENAI_API_KEY",
      "PLATFORM_PRIVATE_KEY",
      "PLATFORM_PUBLIC_KEY",
      "TAKOS_AGENT_START_TOKEN",
      "TAKOS_INTERNAL_API_SECRET",
    ])
    error_message = "required_sensitive_vars must declare all required runtime secrets and configured AI provider keys."
  }

  assert {
    condition = (
      jsondecode(edge_worker_version.worker.spec.vars_json).TAKOS_DEFAULT_MODEL == "claude-sonnet-4-6" &&
      jsondecode(edge_worker_version.worker.spec.vars_json).OPENAI_BASE_URL == "https://openrouter.ai/api/v1" &&
      jsondecode(edge_worker_version.worker.spec.vars_json).ANTHROPIC_BASE_URL == "https://api.anthropic.com" &&
      jsondecode(edge_worker_version.worker.spec.vars_json).GOOGLE_BASE_URL == "https://generativelanguage.googleapis.com"
    )
    error_message = "AI model defaults and provider base URLs must be forwarded into vars_json."
  }

  assert {
    condition = (
      length(output.edge_resource_ids) == 29 &&
      output.edge_resource_ids.worker == edge_module_worker.worker.id &&
      output.edge_resource_ids.static_assets == edge_static_asset_bundle.assets.id &&
      output.edge_resource_ids.worker_endpoint == edge_worker_endpoint.worker.id &&
      edge_worker_version.worker.spec.assets.bundle.resource_uid == edge_static_asset_bundle.assets.id &&
      edge_worker_version.worker.spec.assets.run_worker_first == true &&
      one(edge_worker_deployment.worker.spec.versions).worker_version.resource_uid == edge_worker_version.worker.id &&
      one(edge_worker_deployment.worker.spec.versions).weight == 10000 &&
      edge_queue_consumer.runs.spec.dead_letter_queue.resource_uid == edge_at_least_once_queue.runs_dlq.id &&
      edge_worker_cron_trigger.maintenance.spec.cron == "3,18,33,48 * * * *" &&
      edge_worker_cron_trigger.hourly.spec.cron == "5 * * * *" &&
      length(random_bytes.encryption_key) == 0 &&
      length(tls_private_key.platform) == 0
    )
    error_message = "All 29 Edge 1.0.0 resources must wire Host-assigned IDs, static assets, DLQs, and cron schedules while keeping explicit-secret state free of generated resources."
  }
}

run "one_tap_install_generates_runtime_secrets_when_omitted" {
  command = apply

  variables {
    encryption_key        = ""
    internal_api_secret   = ""
    agent_start_token     = ""
    platform_private_key  = ""
    platform_public_key   = ""
    app_capsule_id        = "cap-takos-1"
    oidc_issuer_url       = "https://accounts.example.com"
    oidc_client_id        = "takos-edge-client"
    oidc_owner_sub        = "user-owner-1"
    takosumi_accounts_url = "https://accounts.example.com"
  }

  assert {
    condition = (
      length(random_bytes.encryption_key) == 1 &&
      length(random_bytes.internal_api_secret) == 1 &&
      length(random_bytes.agent_start_token) == 1 &&
      length(tls_private_key.platform) == 1 &&
      jsondecode(edge_worker_version.worker.spec.vars_json).TAKOS_RUNTIME_LANE == "edge-v1" &&
      jsondecode(edge_worker_version.worker.spec.vars_json).APP_CAPSULE_ID == "cap-takos-1" &&
      jsondecode(edge_worker_version.worker.spec.vars_json).OIDC_OWNER_SUB == "user-owner-1"
    )
    error_message = "1-tap installs with empty secret inputs must generate runtime secrets and forward edge-v1 OIDC/capsule vars."
  }
}

run "rejects_partial_platform_key_pair" {
  command = plan

  variables {
    platform_private_key = "-----BEGIN PRIVATE KEY-----\nONLY-ONE\n-----END PRIVATE KEY-----"
    platform_public_key  = ""
  }

  expect_failures = [
    edge_worker_version.worker,
  ]
}

run "rotating_private_inputs_version_creates_distinct_worker_version" {
  command = plan

  variables {
    private_inputs_version = "2"
    public_url             = "https://takos.example.com"
  }

  assert {
    condition     = edge_worker_version.worker.private_inputs_wo_version == "2"
    error_message = "private_inputs_wo_version must reflect var.private_inputs_version."
  }

  assert {
    condition     = jsondecode(edge_worker_version.worker.spec.vars_json).AUTH_PUBLIC_BASE_URL == "https://takos.example.com"
    error_message = "Explicit var.public_url must be forwarded into AUTH_PUBLIC_BASE_URL."
  }
}

run "rejects_private_artifact_url" {
  command = plan

  variables {
    worker_manifest_url = "https://artifacts.localhost/worker-manifest.json"
  }

  expect_failures = [
    var.worker_manifest_url,
  ]
}

run "rejects_push_gateway_token_without_url" {
  command = plan

  variables {
    notification_push_gateway_token = "push-secret-token"
  }

  expect_failures = [
    edge_worker_version.worker,
  ]
}

run "rejects_short_agent_start_token" {
  command = plan

  variables {
    agent_start_token = "too-short"
  }

  expect_failures = [
    var.agent_start_token,
  ]
}
