variable "project_name" {
  description = "Short lowercase DNS-safe prefix for all Edge resources in this Takos deployment."
  type        = string
  default     = "takos"
  nullable    = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,36}[a-z0-9]$", var.project_name))
    error_message = "project_name must be 3-38 lowercase ASCII letters, digits, or hyphens, starting with a letter and ending with a letter or digit."
  }
}

variable "app_capsule_id" {
  description = "Optional Takosumi Capsule ID bound to APP_CAPSULE_ID so installed app OIDC claims match this installation."
  type        = string
  default     = ""
  nullable    = false
}

variable "environment" {
  description = "Runtime environment label passed to the Takos Worker (production, staging, or development)."
  type        = string
  default     = "production"
  nullable    = false

  validation {
    condition     = contains(["production", "staging", "development"], var.environment)
    error_message = "environment must be one of production, staging, or development."
  }
}

variable "public_url" {
  description = "Optional explicit public HTTPS origin for Takos. Leave empty to derive from edge_worker.worker.url."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = var.public_url == "" || can(regex("^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.public_url))
    error_message = "public_url must be empty or a lowercase https origin without port, path, query, fragment, or trailing slash."
  }
}

variable "admin_domain" {
  description = "Optional Takos admin hostname (e.g. app.example.com)."
  type        = string
  default     = ""
  nullable    = false
}

variable "tenant_base_domain" {
  description = "Optional base hostname for tenant routes (e.g. app.example.com)."
  type        = string
  default     = ""
  nullable    = false
}

# ---------------------------------------------------------------------------
# Pinned Edge Forms 2.0.0 artifact manifests
# ---------------------------------------------------------------------------

variable "worker_manifest_url" {
  description = "Direct HTTP 200 (no redirects, identity encoding) HTTPS URL to the Takos Worker/2.0.0 code JSON manifest."
  type        = string
  default     = "https://raw.githubusercontent.com/takos-inc/takos/034718b08a1a8bde935080180a7ee6f1bb09a3b3/deploy/takoform-edge-v2/artifacts/worker-manifest.json"
  nullable    = false

  validation {
    condition = (
      length(var.worker_manifest_url) <= 8192 &&
      can(regex("^https://[A-Za-z0-9][A-Za-z0-9.-]*\\.[A-Za-z0-9-]+/[^[:space:]#?]+$", var.worker_manifest_url)) &&
      !can(regex("^https://[0-9]+(\\.[0-9]+){3}(/|$)", var.worker_manifest_url)) &&
      !can(regex("^https://[^/:?#]+\\.(localhost|local|internal|lan|home\\.arpa|test|invalid|example)(/|$)", lower(var.worker_manifest_url)))
    )
    error_message = "worker_manifest_url must be a public-DNS https URL with a path and no port, credentials, query, or fragment."
  }
}

variable "worker_manifest_sha256" {
  description = "64-character lowercase SHA-256 hex digest of the Worker/2.0.0 code manifest JSON."
  type        = string
  default     = "bd0f3b11ef388746916f5ab76089df49fce7a38fec53a490be1313b98634007d"
  nullable    = false

  validation {
    condition     = can(regex("^[a-f0-9]{64}$", var.worker_manifest_sha256))
    error_message = "worker_manifest_sha256 must be a 64-character lowercase hex SHA-256 digest."
  }
}

variable "schema_manifest_url" {
  description = "Direct HTTP 200 (no redirects, identity encoding) HTTPS URL to the Takos SQLiteMigration/2.0.0 JSON manifest."
  type        = string
  default     = "https://raw.githubusercontent.com/takos-inc/takos/034718b08a1a8bde935080180a7ee6f1bb09a3b3/deploy/takoform-edge-v2/artifacts/schema-manifest.json"
  nullable    = false

  validation {
    condition = (
      length(var.schema_manifest_url) <= 8192 &&
      can(regex("^https://[A-Za-z0-9][A-Za-z0-9.-]*\\.[A-Za-z0-9-]+/[^[:space:]#?]+$", var.schema_manifest_url)) &&
      !can(regex("^https://[0-9]+(\\.[0-9]+){3}(/|$)", var.schema_manifest_url)) &&
      !can(regex("^https://[^/:?#]+\\.(localhost|local|internal|lan|home\\.arpa|test|invalid|example)(/|$)", lower(var.schema_manifest_url)))
    )
    error_message = "schema_manifest_url must be a public-DNS https URL with a path and no port, credentials, query, or fragment."
  }
}

variable "schema_manifest_sha256" {
  description = "64-character lowercase SHA-256 hex digest of the SQLiteMigration/2.0.0 manifest JSON."
  type        = string
  default     = "0e5ee6aa36fbe816682ac3d9aaed24fb5e123535b210aa5de3d8b87ee5f5d895"
  nullable    = false

  validation {
    condition     = can(regex("^[a-f0-9]{64}$", var.schema_manifest_sha256))
    error_message = "schema_manifest_sha256 must be a 64-character lowercase hex SHA-256 digest."
  }
}

variable "assets_manifest_url" {
  description = "Direct HTTP 200 (no redirects, identity encoding) HTTPS URL to the Takos Worker/2.0.0 static assets JSON manifest."
  type        = string
  default     = "https://raw.githubusercontent.com/takos-inc/takos/034718b08a1a8bde935080180a7ee6f1bb09a3b3/deploy/takoform-edge-v2/artifacts/assets-manifest.json"
  nullable    = false

  validation {
    condition = (
      length(var.assets_manifest_url) <= 8192 &&
      can(regex("^https://[A-Za-z0-9][A-Za-z0-9.-]*\\.[A-Za-z0-9-]+/[^[:space:]#?]+$", var.assets_manifest_url)) &&
      !can(regex("^https://[0-9]+(\\.[0-9]+){3}(/|$)", var.assets_manifest_url)) &&
      !can(regex("^https://[^/:?#]+\\.(localhost|local|internal|lan|home\\.arpa|test|invalid|example)(/|$)", lower(var.assets_manifest_url)))
    )
    error_message = "assets_manifest_url must be a public-DNS https URL with a path and no port, credentials, query, or fragment."
  }
}

variable "assets_manifest_sha256" {
  description = "64-character lowercase SHA-256 hex digest of the Worker/2.0.0 static assets manifest JSON."
  type        = string
  default     = "878e8cc49f896ac7e96425713447262a499e32f5608b8bdb39bf7b6162efb97c"
  nullable    = false

  validation {
    condition     = can(regex("^[a-f0-9]{64}$", var.assets_manifest_sha256))
    error_message = "assets_manifest_sha256 must be a 64-character lowercase hex SHA-256 digest."
  }
}

# ---------------------------------------------------------------------------
# Write-only runtime secrets (never persisted in OpenTofu state when supplied)
# ---------------------------------------------------------------------------

variable "private_inputs_version" {
  description = "Opaque rotation token bound to edge_worker.private_inputs_wo_version. Bump whenever rotating any secret."
  type        = string
  default     = "1"
  nullable    = false

  validation {
    condition     = trimspace(var.private_inputs_version) != "" && length(var.private_inputs_version) <= 128
    error_message = "private_inputs_version must be a non-empty string of at most 128 characters."
  }
}

variable "encryption_key" {
  description = "Optional ENCRYPTION_KEY (64 lowercase hex chars for AES-256-GCM). Leave empty to generate automatically; pass explicitly for zero-secret state."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false

  validation {
    condition     = var.encryption_key == "" || can(regex("^[a-f0-9]{64}$", var.encryption_key))
    error_message = "encryption_key must be empty or a 64-character lowercase hex key."
  }
}

variable "internal_api_secret" {
  description = "Optional TAKOS_INTERNAL_API_SECRET for authenticating /internal/* requests. Leave empty to generate automatically; pass explicitly for zero-secret state."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false

  validation {
    condition     = var.internal_api_secret == "" || length(trimspace(var.internal_api_secret)) >= 16
    error_message = "internal_api_secret must be empty or at least 16 non-whitespace characters."
  }
}

variable "agent_start_token" {
  description = "Optional TAKOS_AGENT_START_TOKEN opaque random secret (at least 16 non-whitespace characters). Leave empty to generate automatically; pass explicitly for zero-secret state."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false

  validation {
    condition     = var.agent_start_token == "" || length(trimspace(var.agent_start_token)) >= 16
    error_message = "agent_start_token must be empty or at least 16 non-whitespace characters."
  }
}

variable "platform_private_key" {
  description = "Optional RSA-2048 PKCS#8 PEM private key (PLATFORM_PRIVATE_KEY). Leave both platform key variables empty to generate an RSA-2048 pair automatically."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "platform_public_key" {
  description = "Optional RSA-2048 SPKI PEM public key (PLATFORM_PUBLIC_KEY). Leave both platform key variables empty to generate an RSA-2048 pair automatically."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

# ---------------------------------------------------------------------------
# OIDC / Takosumi Accounts configuration
# ---------------------------------------------------------------------------

variable "oidc_issuer_url" {
  description = "Optional OIDC issuer URL (e.g. Takosumi Accounts origin)."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = var.oidc_issuer_url == "" || can(regex("^https://[^[:space:]]+$", var.oidc_issuer_url))
    error_message = "oidc_issuer_url must be empty or an https URL."
  }
}

variable "oidc_client_id" {
  description = "Optional OIDC client ID registered at oidc_issuer_url."
  type        = string
  default     = ""
  nullable    = false
}

variable "oidc_owner_sub" {
  description = "Optional OIDC subject identifier of the installing owner."
  type        = string
  default     = ""
  nullable    = false
}

variable "oidc_client_secret" {
  description = "Optional confidential OIDC client secret. Delivered write-only."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "oidc_redirect_uri" {
  description = "Optional explicit OIDC callback URL (<public_url>/auth/oidc/callback)."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = var.oidc_redirect_uri == "" || can(regex("^https://[^[:space:]]+$", var.oidc_redirect_uri))
    error_message = "oidc_redirect_uri must be empty or an https URL."
  }
}

variable "takosumi_accounts_url" {
  description = "Optional Takosumi Accounts API origin."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = var.takosumi_accounts_url == "" || can(regex("^https://[^[:space:]]+$", var.takosumi_accounts_url))
    error_message = "takosumi_accounts_url must be empty or an https URL."
  }
}

variable "takosumi_accounts_token" {
  description = "Optional server-to-server Takosumi Accounts bearer token. Delivered write-only."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

# ---------------------------------------------------------------------------
# AI Model Providers (OpenAI / Compatible, Anthropic, Google Gemini)
# ---------------------------------------------------------------------------

variable "openai_api_key" {
  description = "Optional OpenAI or OpenAI-compatible API key (OpenRouter, LiteLLM, Ollama proxy). Delivered write-only."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "openai_base_url" {
  description = "Optional OpenAI-compatible base URL (e.g. https://openrouter.ai/api/v1)."
  type        = string
  default     = ""
  nullable    = false
}

variable "anthropic_api_key" {
  description = "Optional Anthropic Claude API key. Delivered write-only."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "anthropic_base_url" {
  description = "Optional custom Anthropic Messages API base URL."
  type        = string
  default     = ""
  nullable    = false
}

variable "google_api_key" {
  description = "Optional Google Gemini API key. Delivered write-only."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "google_base_url" {
  description = "Optional custom Google Generative Language API base URL."
  type        = string
  default     = ""
  nullable    = false
}

variable "default_model" {
  description = "Default AI model ID when no workspace model is chosen (forwarded as TAKOS_DEFAULT_MODEL)."
  type        = string
  default     = "gpt-5.4"
  nullable    = false
}

variable "allowed_models" {
  description = "Optional comma-separated or JSON array allowlist of selectable model IDs (TAKOS_ALLOWED_MODELS). Leave empty to allow custom model IDs."
  type        = string
  default     = ""
  nullable    = false
}

variable "model_context_windows" {
  description = "Optional JSON map overriding per-model context windows (MODEL_CONTEXT_WINDOWS)."
  type        = string
  default     = ""
  nullable    = false
}

variable "agent_tool_allowlist" {
  description = "Optional comma-separated allowlist of agent tool names (TAKOS_AGENT_TOOL_ALLOWLIST)."
  type        = string
  default     = ""
  nullable    = false
}

variable "mcp_oauth_preregistrations_json" {
  description = "Optional JSON object of OAuth clients registered by hand, for MCP servers that accept no automatic registration. Each key is an MCP server URL or its OAuth issuer; each value has client_id, and may have client_secret and token_endpoint_auth_method. Delivered write-only."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false

  validation {
    condition = var.mcp_oauth_preregistrations_json == "" || can([
      for client in values(jsondecode(var.mcp_oauth_preregistrations_json)) : client.client_id
    ])
    error_message = "mcp_oauth_preregistrations_json must be empty or a JSON object whose values each have a client_id."
  }
}

# ---------------------------------------------------------------------------
# Optional native push gateway
# ---------------------------------------------------------------------------

variable "notification_push_gateway_url" {
  description = "Optional public HTTPS push gateway endpoint for native mobile push notifications."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition = var.notification_push_gateway_url == "" || (
      can(regex("^https://[A-Za-z0-9][A-Za-z0-9.-]*\\.[A-Za-z0-9-]+(:443)?(/[^[:space:]#]*)?(\\?[^[:space:]#]*)?$", var.notification_push_gateway_url)) &&
      !can(regex("^https://[0-9]+(\\.[0-9]+){3}(:443)?(/|$)", var.notification_push_gateway_url)) &&
      !can(regex("^https://[^/:?#]+\\.(localhost|local|internal|home|lan)(:443)?(/|$)", lower(var.notification_push_gateway_url)))
    )
    error_message = "notification_push_gateway_url must be empty or a public-DNS https URL on port 443."
  }
}

variable "notification_push_gateway_token" {
  description = "Optional bearer token for notification_push_gateway_url. Delivered write-only."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}
