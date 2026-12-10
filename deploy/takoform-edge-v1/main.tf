terraform {
  required_version = ">= 1.11.0"

  required_providers {
    edge = {
      source  = "registry.opentofu.org/takos-inc/edge"
      version = "~> 1.0"
    }
    random = {
      source  = "registry.opentofu.org/hashicorp/random"
      version = "= 3.9.0"
    }
    tls = {
      source  = "registry.opentofu.org/hashicorp/tls"
      version = "= 4.3.0"
    }
  }
}

locals {
  worker_artifact = {
    url    = var.worker_manifest_url
    sha256 = var.worker_manifest_sha256
  }
  schema_artifact = {
    url    = var.schema_manifest_url
    sha256 = var.schema_manifest_sha256
  }
  assets_artifact = {
    url    = var.assets_manifest_url
    sha256 = var.assets_manifest_sha256
  }

  runs_queue_name              = "${var.project_name}-runs"
  runs_dlq_name                = "${var.project_name}-runs-dlq"
  index_queue_name             = "${var.project_name}-index-jobs"
  index_dlq_name               = "${var.project_name}-index-jobs-dlq"
  notification_push_queue_name = "${var.project_name}-notification-push"
  notification_push_dlq_name   = "${var.project_name}-notification-push-dlq"

  # Only boolean presence flags (never secret values) are unwrapped with
  # nonsensitive() so required_sensitive_vars and version naming stay known
  # without exposing secret material in OpenTofu plans or state.
  has_encryption_key        = nonsensitive(var.encryption_key != "")
  has_internal_api_secret   = nonsensitive(var.internal_api_secret != "")
  has_agent_start_token     = nonsensitive(var.agent_start_token != "")
  has_platform_private_key  = nonsensitive(var.platform_private_key != "")
  has_platform_public_key   = nonsensitive(var.platform_public_key != "")
  has_oidc_client_secret    = nonsensitive(var.oidc_client_secret != "")
  has_takosumi_accounts_tok = nonsensitive(var.takosumi_accounts_token != "")
  has_openai_api_key        = nonsensitive(var.openai_api_key != "")
  has_anthropic_api_key     = nonsensitive(var.anthropic_api_key != "")
  has_google_api_key        = nonsensitive(var.google_api_key != "")
  has_push_gateway_token    = nonsensitive(var.notification_push_gateway_token != "")
  has_oidc                  = var.oidc_issuer_url != "" && var.oidc_client_id != ""
  app_capsule_id            = trimspace(var.app_capsule_id)
  oidc_owner_sub            = trimspace(var.oidc_owner_sub)
  push_gateway_host         = try(regex("^https://([^/:?#]+)", var.notification_push_gateway_url)[0], "")

  allocate_platform_keys = !local.has_platform_private_key && !local.has_platform_public_key

  effective_encryption_key       = local.has_encryption_key ? var.encryption_key : random_bytes.encryption_key[0].hex
  effective_internal_api_secret  = local.has_internal_api_secret ? var.internal_api_secret : random_bytes.internal_api_secret[0].hex
  effective_agent_start_token    = local.has_agent_start_token ? var.agent_start_token : random_bytes.agent_start_token[0].hex
  effective_platform_private_key = local.allocate_platform_keys ? tls_private_key.platform[0].private_key_pem_pkcs8 : var.platform_private_key
  effective_platform_public_key  = local.allocate_platform_keys ? tls_private_key.platform[0].public_key_pem : var.platform_public_key

  worker_handlers = ["fetch", "queue", "scheduled"]

  worker_vars = merge(
    {
      ENVIRONMENT         = var.environment
      TAKOS_DEFAULT_MODEL = var.default_model
      TAKOS_RUNTIME_LANE  = "edge-v1"
    },
    var.admin_domain != "" ? { ADMIN_DOMAIN = var.admin_domain } : {},
    var.tenant_base_domain != "" ? { TENANT_BASE_DOMAIN = var.tenant_base_domain } : {},
    var.public_url != "" ? {
      AUTH_PUBLIC_BASE_URL             = var.public_url
      PROXY_BASE_URL                   = var.public_url
      TAKOS_AGENT_CONTROL_RPC_BASE_URL = var.public_url
    } : {},
    local.app_capsule_id != "" ? { APP_CAPSULE_ID = local.app_capsule_id } : {},
    local.has_oidc ? {
      OIDC_ISSUER_URL = var.oidc_issuer_url
      OIDC_CLIENT_ID  = var.oidc_client_id
    } : {},
    local.has_oidc && local.oidc_owner_sub != "" ? { OIDC_OWNER_SUB = local.oidc_owner_sub } : {},
    var.oidc_redirect_uri != "" ? { OIDC_REDIRECT_URI = var.oidc_redirect_uri } : {},
    var.takosumi_accounts_url != "" ? { TAKOSUMI_ACCOUNTS_URL = var.takosumi_accounts_url } : {},
    var.openai_base_url != "" ? { OPENAI_BASE_URL = var.openai_base_url } : {},
    var.anthropic_base_url != "" ? { ANTHROPIC_BASE_URL = var.anthropic_base_url } : {},
    var.google_base_url != "" ? { GOOGLE_BASE_URL = var.google_base_url } : {},
    var.allowed_models != "" ? { TAKOS_ALLOWED_MODELS = var.allowed_models } : {},
    var.model_context_windows != "" ? { MODEL_CONTEXT_WINDOWS = var.model_context_windows } : {},
    var.agent_tool_allowlist != "" ? { TAKOS_AGENT_TOOL_ALLOWLIST = var.agent_tool_allowlist } : {},
    var.notification_push_gateway_url != "" ? {
      TAKOS_NOTIFICATION_PUSH_GATEWAY_URL           = var.notification_push_gateway_url
      TAKOS_NOTIFICATION_PUSH_GATEWAY_ALLOWED_HOSTS = local.push_gateway_host
    } : {},
  )

  worker_private_names = sort(concat(
    [
      "ENCRYPTION_KEY",
      "TAKOS_INTERNAL_API_SECRET",
      "TAKOS_AGENT_START_TOKEN",
      "PLATFORM_PRIVATE_KEY",
      "PLATFORM_PUBLIC_KEY",
    ],
    local.has_oidc_client_secret ? ["OIDC_CLIENT_SECRET"] : [],
    local.has_takosumi_accounts_tok ? ["TAKOSUMI_ACCOUNTS_TOKEN"] : [],
    local.has_openai_api_key ? ["OPENAI_API_KEY"] : [],
    local.has_anthropic_api_key ? ["ANTHROPIC_API_KEY"] : [],
    local.has_google_api_key ? ["GOOGLE_API_KEY"] : [],
    local.has_push_gateway_token ? ["TAKOS_NOTIFICATION_PUSH_GATEWAY_TOKEN"] : [],
  ))

  worker_private_inputs = merge(
    {
      ENCRYPTION_KEY            = local.effective_encryption_key
      TAKOS_INTERNAL_API_SECRET = local.effective_internal_api_secret
      TAKOS_AGENT_START_TOKEN   = local.effective_agent_start_token
      PLATFORM_PRIVATE_KEY      = local.effective_platform_private_key
      PLATFORM_PUBLIC_KEY       = local.effective_platform_public_key
    },
    local.has_oidc_client_secret ? { OIDC_CLIENT_SECRET = var.oidc_client_secret } : {},
    local.has_takosumi_accounts_tok ? { TAKOSUMI_ACCOUNTS_TOKEN = var.takosumi_accounts_token } : {},
    local.has_openai_api_key ? { OPENAI_API_KEY = var.openai_api_key } : {},
    local.has_anthropic_api_key ? { ANTHROPIC_API_KEY = var.anthropic_api_key } : {},
    local.has_google_api_key ? { GOOGLE_API_KEY = var.google_api_key } : {},
    local.has_push_gateway_token ? {
      TAKOS_NOTIFICATION_PUSH_GATEWAY_TOKEN = var.notification_push_gateway_token
    } : {},
  )

  bindings = {
    sqlite = { DB = "${var.project_name}-db" }
    kv     = { HOSTNAME_ROUTING = "${var.project_name}-routing-kv" }
    bucket = {
      TAKOS_OFFLOAD  = "${var.project_name}-offload"
      GIT_OBJECTS    = "${var.project_name}-git-objects"
      TENANT_SOURCE  = "${var.project_name}-tenant-source"
      WORKER_BUNDLES = "${var.project_name}-worker-bundles"
      TENANT_BUILDS  = "${var.project_name}-tenant-builds"
    }
    queue = {
      RUN_QUEUE                     = local.runs_queue_name
      RUN_DLQ                       = local.runs_dlq_name
      INDEX_QUEUE                   = local.index_queue_name
      INDEX_DLQ                     = local.index_dlq_name
      TAKOS_NOTIFICATION_PUSH_QUEUE = local.notification_push_queue_name
      TAKOS_NOTIFICATION_PUSH_DLQ   = local.notification_push_dlq_name
    }
  }

  worker_bundle_revision = substr(sha256(jsonencode(local.worker_artifact)), 0, 16)
  schema_revision        = substr(sha256(jsonencode(local.schema_artifact)), 0, 16)
  assets_revision        = substr(sha256(jsonencode(local.assets_artifact)), 0, 16)

  worker_version_name = "${var.project_name}-ver-${substr(sha256(jsonencode({
    bundle                 = local.worker_bundle_revision
    schema                 = local.schema_revision
    assets                 = local.assets_revision
    handlers               = local.worker_handlers
    vars                   = local.worker_vars
    private_names          = local.worker_private_names
    private_inputs_version = var.private_inputs_version
    bindings               = local.bindings
  })), 0, 16)}"
}

# Only created when the corresponding runtime secret is not supplied externally.
# Pass explicit values via variables for zero-secret OpenTofu state.
resource "random_bytes" "encryption_key" {
  count  = local.has_encryption_key ? 0 : 1
  length = 32
}

resource "random_bytes" "internal_api_secret" {
  count  = local.has_internal_api_secret ? 0 : 1
  length = 32
}

resource "random_bytes" "agent_start_token" {
  count  = local.has_agent_start_token ? 0 : 1
  length = 32
}

resource "tls_private_key" "platform" {
  count     = local.allocate_platform_keys ? 1 : 0
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "edge_module_worker" "worker" {
  name = var.project_name
}

resource "edge_sqlite_database" "database" {
  name = local.bindings.sqlite.DB
}

resource "edge_sqlite_migration_set" "schema" {
  name = "${var.project_name}-schema-${local.schema_revision}"
  spec = {
    artifact = local.schema_artifact
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "edge_sqlite_migration_application" "schema" {
  name = "${var.project_name}-apply-${local.schema_revision}"
  spec = {
    database = {
      resource_uid = edge_sqlite_database.database.id
    }
    migration_set = {
      resource_uid = edge_sqlite_migration_set.schema.id
    }
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "edge_kv_namespace" "hostname_routing" {
  name = local.bindings.kv.HOSTNAME_ROUTING
}

resource "edge_object_bucket" "takos_offload" {
  name = local.bindings.bucket.TAKOS_OFFLOAD
}

resource "edge_object_bucket" "git_objects" {
  name = local.bindings.bucket.GIT_OBJECTS
}

resource "edge_object_bucket" "tenant_source" {
  name = local.bindings.bucket.TENANT_SOURCE
}

resource "edge_object_bucket" "worker_bundles" {
  name = local.bindings.bucket.WORKER_BUNDLES
}

resource "edge_object_bucket" "tenant_builds" {
  name = local.bindings.bucket.TENANT_BUILDS
}

resource "edge_at_least_once_queue" "runs" {
  name = local.runs_queue_name
  spec = {
    message_retention_seconds = 345600
  }
}

resource "edge_at_least_once_queue" "runs_dlq" {
  name = local.runs_dlq_name
  spec = {
    message_retention_seconds = 1209600
  }
}

resource "edge_at_least_once_queue" "index_jobs" {
  name = local.index_queue_name
  spec = {
    message_retention_seconds = 345600
  }
}

resource "edge_at_least_once_queue" "index_jobs_dlq" {
  name = local.index_dlq_name
  spec = {
    message_retention_seconds = 1209600
  }
}

resource "edge_at_least_once_queue" "notification_push" {
  name = local.notification_push_queue_name
  spec = {
    message_retention_seconds = 345600
  }
}

resource "edge_at_least_once_queue" "notification_push_dlq" {
  name = local.notification_push_dlq_name
  spec = {
    message_retention_seconds = 1209600
  }
}

resource "edge_worker_bundle" "worker" {
  name = "${var.project_name}-bundle-${local.worker_bundle_revision}"
  spec = {
    artifact = local.worker_artifact
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "edge_static_asset_bundle" "assets" {
  name = "${var.project_name}-assets-${local.assets_revision}"
  spec = {
    artifact = local.assets_artifact
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "edge_worker_version" "worker" {
  name                      = local.worker_version_name
  private_inputs_wo         = local.worker_private_inputs
  private_inputs_wo_version = var.private_inputs_version

  spec = {
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    bundle = {
      resource_uid = edge_worker_bundle.worker.id
    }
    handlers                = local.worker_handlers
    vars_json               = jsonencode(local.worker_vars)
    required_sensitive_vars = local.worker_private_names
    assets = {
      bundle = {
        resource_uid = edge_static_asset_bundle.assets.id
      }
      run_worker_first   = true
      not_found_handling = "single_page_application"
    }
    sqlite_bindings = [{
      name     = "DB"
      resource = { resource_uid = edge_sqlite_database.database.id }
    }]
    kv_bindings = [{
      name     = "HOSTNAME_ROUTING"
      resource = { resource_uid = edge_kv_namespace.hostname_routing.id }
    }]
    bucket_bindings = [
      {
        name     = "TAKOS_OFFLOAD"
        resource = { resource_uid = edge_object_bucket.takos_offload.id }
      },
      {
        name     = "GIT_OBJECTS"
        resource = { resource_uid = edge_object_bucket.git_objects.id }
      },
      {
        name     = "TENANT_SOURCE"
        resource = { resource_uid = edge_object_bucket.tenant_source.id }
      },
      {
        name     = "WORKER_BUNDLES"
        resource = { resource_uid = edge_object_bucket.worker_bundles.id }
      },
      {
        name     = "TENANT_BUILDS"
        resource = { resource_uid = edge_object_bucket.tenant_builds.id }
      },
    ]
    queue_producer_bindings = [
      {
        name     = "RUN_QUEUE"
        resource = { resource_uid = edge_at_least_once_queue.runs.id }
      },
      {
        name     = "INDEX_QUEUE"
        resource = { resource_uid = edge_at_least_once_queue.index_jobs.id }
      },
      {
        name     = "TAKOS_NOTIFICATION_PUSH_QUEUE"
        resource = { resource_uid = edge_at_least_once_queue.notification_push.id }
      },
    ]
  }

  depends_on = [edge_sqlite_migration_application.schema]

  lifecycle {
    create_before_destroy = true

    precondition {
      condition     = local.has_platform_private_key == local.has_platform_public_key
      error_message = "Provide both platform_private_key and platform_public_key together, or leave both empty to generate an RSA-2048 key pair automatically."
    }

    precondition {
      condition     = !local.has_push_gateway_token || var.notification_push_gateway_url != ""
      error_message = "notification_push_gateway_token requires notification_push_gateway_url."
    }
  }
}

resource "edge_worker_deployment" "worker" {
  name = "${var.project_name}-deployment"
  spec = {
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    versions = [{
      worker_version = {
        resource_uid = edge_worker_version.worker.id
      }
      weight = 10000
    }]
  }
}

resource "edge_worker_endpoint" "worker" {
  name = "${var.project_name}-endpoint"
  spec = {
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_queue_consumer" "runs" {
  name = "${var.project_name}-runs-consumer"
  spec = {
    queue = {
      resource_uid = edge_at_least_once_queue.runs.id
    }
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    max_batch_size            = 1
    max_batch_timeout_seconds = 1
    max_retries               = 5
    retry_delay_seconds       = 5
    dead_letter_queue = {
      resource_uid = edge_at_least_once_queue.runs_dlq.id
    }
    max_concurrency = 5
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_queue_consumer" "runs_dlq" {
  name = "${var.project_name}-runs-dlq-consumer"
  spec = {
    queue = {
      resource_uid = edge_at_least_once_queue.runs_dlq.id
    }
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    max_batch_size            = 10
    max_batch_timeout_seconds = 60
    max_retries               = 100
    retry_delay_seconds       = 5
    max_concurrency           = 5
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_queue_consumer" "index_jobs" {
  name = "${var.project_name}-index-jobs-consumer"
  spec = {
    queue = {
      resource_uid = edge_at_least_once_queue.index_jobs.id
    }
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    max_batch_size            = 5
    max_batch_timeout_seconds = 60
    max_retries               = 2
    retry_delay_seconds       = 5
    dead_letter_queue = {
      resource_uid = edge_at_least_once_queue.index_jobs_dlq.id
    }
    max_concurrency = 5
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_queue_consumer" "index_jobs_dlq" {
  name = "${var.project_name}-index-jobs-dlq-consumer"
  spec = {
    queue = {
      resource_uid = edge_at_least_once_queue.index_jobs_dlq.id
    }
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    max_batch_size            = 10
    max_batch_timeout_seconds = 60
    max_retries               = 100
    retry_delay_seconds       = 5
    max_concurrency           = 5
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_queue_consumer" "notification_push" {
  name = "${var.project_name}-notification-push-consumer"
  spec = {
    queue = {
      resource_uid = edge_at_least_once_queue.notification_push.id
    }
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    max_batch_size            = 5
    max_batch_timeout_seconds = 5
    max_retries               = 5
    retry_delay_seconds       = 5
    dead_letter_queue = {
      resource_uid = edge_at_least_once_queue.notification_push_dlq.id
    }
    max_concurrency = 5
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_queue_consumer" "notification_push_dlq" {
  name = "${var.project_name}-notification-push-dlq-consumer"
  spec = {
    queue = {
      resource_uid = edge_at_least_once_queue.notification_push_dlq.id
    }
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    max_batch_size            = 10
    max_batch_timeout_seconds = 60
    max_retries               = 100
    retry_delay_seconds       = 600
    max_concurrency           = 5
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_worker_cron_trigger" "maintenance" {
  name = "${var.project_name}-maintenance"
  spec = {
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    cron = "3,18,33,48 * * * *"
  }

  depends_on = [edge_worker_deployment.worker]
}

resource "edge_worker_cron_trigger" "hourly" {
  name = "${var.project_name}-hourly"
  spec = {
    worker = {
      resource_uid = edge_module_worker.worker.id
    }
    cron = "5 * * * *"
  }

  depends_on = [edge_worker_deployment.worker]
}
