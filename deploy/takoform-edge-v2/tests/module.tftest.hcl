# Queue names come from the Host. These names share nothing with the resource
# names, so a module that guesses them fails below.
mock_provider "edge" {
  mock_resource "edge_worker" {
    defaults = {
      hostname = "v2-takosmock.apps.takoserver.com"
      url      = "https://v2-takosmock.apps.takoserver.com/"
    }
  }

  override_resource {
    target = edge_queue.runs
    values = { output_json = "{\"queueId\":\"id-1\",\"queueName\":\"host-q-a1\"}" }
  }
  override_resource {
    target = edge_queue.runs_dlq
    values = { output_json = "{\"queueId\":\"id-2\",\"queueName\":\"host-q-b2\"}" }
  }
  override_resource {
    target = edge_queue.index_jobs
    values = { output_json = "{\"queueId\":\"id-3\",\"queueName\":\"host-q-c3\"}" }
  }
  override_resource {
    target = edge_queue.index_jobs_dlq
    values = { output_json = "{\"queueId\":\"id-4\",\"queueName\":\"host-q-d4\"}" }
  }
  override_resource {
    target = edge_queue.notification_push
    values = { output_json = "{\"queueId\":\"id-5\",\"queueName\":\"host-q-e5\"}" }
  }
  override_resource {
    target = edge_queue.notification_push_dlq
    values = { output_json = "{\"queueId\":\"id-6\",\"queueName\":\"host-q-f6\"}" }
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
  worker_manifest_url    = "https://artifacts.takos.jp/edge-v2/v0.12.8/worker-manifest.json"
  worker_manifest_sha256 = "1111111111111111111111111111111111111111111111111111111111111111"
  schema_manifest_url    = "https://artifacts.takos.jp/edge-v2/v0.12.8/schema-manifest.json"
  schema_manifest_sha256 = "2222222222222222222222222222222222222222222222222222222222222222"
  assets_manifest_url    = "https://artifacts.takos.jp/edge-v2/v0.12.8/assets-manifest.json"
  assets_manifest_sha256 = "3333333333333333333333333333333333333333333333333333333333333333"
  encryption_key         = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  internal_api_secret    = "example-internal-api-secret-value"
  agent_start_token      = "example-agent-start-token-value"
  platform_private_key   = "-----BEGIN PRIVATE KEY-----\nMOCK\n-----END PRIVATE KEY-----"
  platform_public_key    = "-----BEGIN PUBLIC KEY-----\nMOCK\n-----END PUBLIC KEY-----"
}

# Before the first apply the Host has named no queue yet.
run "first_install_plans_before_the_host_names_the_queues" {
  command = plan

  assert {
    condition     = contains(keys(edge_worker.worker.spec.vars), "TAKOS_QUEUE_NAMES")
    error_message = "A first install must plan the Worker while the queue names are still unknown."
  }
}

run "deploys_all_edge_v2_resources_with_actors_and_multi_provider_ai_config" {
  command = apply

  variables {
    oidc_issuer_url    = "https://accounts.takos.jp"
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
    condition     = output.launch_url == "https://v2-takosmock.apps.takoserver.com/" && output.app_url == "https://v2-takosmock.apps.takoserver.com" && output.api_url == "https://v2-takosmock.apps.takoserver.com/api"
    error_message = "launch_url, app_url, and api_url must derive from edge_worker.worker.url when public_url is empty."
  }

  assert {
    condition = toset(edge_worker.worker.spec.required_secrets) == toset([
      "ANTHROPIC_API_KEY",
      "ENCRYPTION_KEY",
      "GOOGLE_API_KEY",
      "OPENAI_API_KEY",
      "PLATFORM_PRIVATE_KEY",
      "PLATFORM_PUBLIC_KEY",
      "TAKOS_AGENT_START_TOKEN",
      "TAKOS_INTERNAL_API_SECRET",
    ])
    error_message = "required_secrets must declare all required runtime secrets and configured AI provider keys."
  }

  assert {
    condition = (
      edge_worker.worker.spec.compatibility_date == "2026-04-01" &&
      toset(edge_worker.worker.spec.compatibility_flags) == toset([
        "global_fetch_strictly_public",
        "no_handle_cross_request_promise_resolution",
        "nodejs_compat",
      ]) &&
      edge_worker.worker.spec.vars["TAKOS_DEFAULT_MODEL"] == "claude-sonnet-4-6" &&
      edge_worker.worker.spec.vars["OPENAI_BASE_URL"] == "https://openrouter.ai/api/v1" &&
      edge_worker.worker.spec.vars["ANTHROPIC_BASE_URL"] == "https://api.anthropic.com" &&
      edge_worker.worker.spec.vars["GOOGLE_BASE_URL"] == "https://generativelanguage.googleapis.com" &&
      edge_worker.worker.spec.vars["TAKOS_SCHEMA_MANAGED_EXTERNALLY"] == "1" &&
      edge_worker.worker.spec.vars["APP_ORIGIN_SOURCE"] == "worker_endpoint"
    )
    error_message = "Compatibility flags, AI model defaults, schema flag, and worker_endpoint origin flag must be forwarded into spec.vars."
  }

  assert {
    condition = jsondecode(edge_worker.worker.spec.vars["TAKOS_QUEUE_NAMES"]) == {
      runs                  = "host-q-a1"
      runs_dlq              = "host-q-b2"
      index_jobs            = "host-q-c3"
      index_jobs_dlq        = "host-q-d4"
      notification_push     = "host-q-e5"
      notification_push_dlq = "host-q-f6"
    }
    error_message = "TAKOS_QUEUE_NAMES must carry the exact queueName from each queue's output_json."
  }

  assert {
    condition = (
      length(output.edge_resource_ids) == 28 &&
      output.edge_resource_ids.worker == edge_worker.worker.id &&
      output.edge_resource_ids.database == edge_sqlite_database.database.id &&
      output.edge_resource_ids.schema_migration == edge_sqlite_migration.schema.id &&
      edge_worker.worker.spec.assets.binding == "ASSETS" &&
      edge_worker.worker.spec.assets.run_worker_first == true &&
      edge_worker.worker.spec.assets.html_handling == "auto-trailing-slash" &&
      edge_worker.worker.spec.assets.not_found_handling == "single-page-application" &&
      edge_worker.worker.spec.bindings.sqlite["DB"].resource_uid == edge_sqlite_database.database.id &&
      edge_worker.worker.spec.bindings.kv["HOSTNAME_ROUTING"].resource_uid == edge_kv_namespace.hostname_routing.id &&
      edge_worker.worker.spec.bindings.actors["SESSION_DO"].resource_uid == edge_actor_namespace.session_do.id &&
      edge_worker.worker.spec.bindings.actors["RUN_NOTIFIER"].resource_uid == edge_actor_namespace.run_notifier.id &&
      edge_worker.worker.spec.bindings.actors["NOTIFICATION_NOTIFIER"].resource_uid == edge_actor_namespace.notification_notifier.id &&
      edge_worker.worker.spec.bindings.actors["RATE_LIMITER_DO"].resource_uid == edge_actor_namespace.rate_limiter_do.id &&
      edge_worker.worker.spec.bindings.actors["ROUTING_DO"].resource_uid == edge_actor_namespace.routing_do.id &&
      edge_queue_consumer.runs.spec.dead_letter_queue.resource_uid == edge_queue.runs_dlq.id &&
      edge_cron_trigger.maintenance.spec.cron == "3,18,33,48 * * * *" &&
      edge_cron_trigger.hourly.spec.cron == "5 * * * *" &&
      length(random_bytes.encryption_key) == 0 &&
      length(tls_private_key.platform) == 0
    )
    error_message = "All 28 Edge 2.0.0 resources must wire Host-assigned IDs, static assets, actors, DLQs, and cron schedules cleanly."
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
    oidc_issuer_url       = "https://accounts.takos.jp"
    oidc_client_id        = "takos-edge-client"
    oidc_owner_sub        = "user-owner-1"
    takosumi_accounts_url = "https://accounts.takos.jp"
  }

  assert {
    condition = (
      length(random_bytes.encryption_key) == 1 &&
      length(random_bytes.internal_api_secret) == 1 &&
      length(random_bytes.agent_start_token) == 1 &&
      length(tls_private_key.platform) == 1 &&
      edge_worker.worker.spec.vars["APP_ORIGIN_SOURCE"] == "worker_endpoint" &&
      edge_worker.worker.spec.vars["APP_CAPSULE_ID"] == "cap-takos-1" &&
      edge_worker.worker.spec.vars["OIDC_OWNER_SUB"] == "user-owner-1"
    )
    error_message = "1-tap installs with empty secret inputs must generate runtime secrets and forward Edge v2 OIDC/capsule vars."
  }
}

run "delivers_mcp_oauth_clients_as_a_private_input" {
  command = apply

  variables {
    mcp_oauth_preregistrations_json = "{\"https://mcp.example.com/mcp\":{\"client_id\":\"takos\",\"client_secret\":\"mock\"}}"
  }

  assert {
    condition = (
      contains(edge_worker.worker.spec.required_secrets, "TAKOS_MCP_OAUTH_PREREGISTRATIONS_JSON") &&
      !contains(keys(edge_worker.worker.spec.vars), "TAKOS_MCP_OAUTH_PREREGISTRATIONS_JSON")
    )
    error_message = "Hand-registered MCP OAuth clients can hold a secret, so they must be a private input and not a plain variable."
  }
}

run "rejects_mcp_oauth_clients_without_a_client_id" {
  command = plan

  variables {
    mcp_oauth_preregistrations_json = "{\"https://mcp.example.com/mcp\":{}}"
  }

  expect_failures = [var.mcp_oauth_preregistrations_json]
}

run "rejects_partial_platform_key_pair" {
  command = plan

  variables {
    platform_private_key = "-----BEGIN PRIVATE KEY-----\nONLY-ONE\n-----END PRIVATE KEY-----"
    platform_public_key  = ""
  }

  expect_failures = [
    edge_worker.worker,
  ]
}

run "rejects_partial_oidc_configuration" {
  command = plan

  variables {
    oidc_issuer_url = "https://accounts.takos.jp"
    oidc_client_id  = ""
  }

  expect_failures = [
    edge_worker.worker,
  ]
}

run "explicit_public_url_sets_domains_and_disables_worker_endpoint_derivation" {
  command = plan

  variables {
    private_inputs_version = "2"
    public_url             = "https://takos.jp"
  }

  assert {
    condition     = edge_worker.worker.private_inputs_wo_version == "2"
    error_message = "private_inputs_wo_version must reflect var.private_inputs_version."
  }

  assert {
    condition = (
      edge_worker.worker.spec.vars["AUTH_PUBLIC_BASE_URL"] == "https://takos.jp" &&
      edge_worker.worker.spec.vars["ADMIN_DOMAIN"] == "takos.jp" &&
      edge_worker.worker.spec.vars["TENANT_BASE_DOMAIN"] == "takos.jp" &&
      !contains(keys(edge_worker.worker.spec.vars), "APP_ORIGIN_SOURCE")
    )
    error_message = "Explicit var.public_url must populate ADMIN_DOMAIN, TENANT_BASE_DOMAIN, and AUTH_PUBLIC_BASE_URL while omitting APP_ORIGIN_SOURCE."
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
    edge_worker.worker,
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
