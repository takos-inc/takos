import { logWarn } from "../../../shared/utils/logger.ts";

export type ModelBackend = "openai" | "anthropic" | "google";

export const MODEL_BACKENDS: readonly ModelBackend[] = [
  "openai",
  "anthropic",
  "google",
];

export type ModelOption = {
  id: string;
  name: string;
  description?: string;
  source?: ModelCatalogSource;
  disabled?: boolean;
};

export type ModelCatalogSource = "models_api" | "gateway" | "fallback";
export type ModelCatalogStatus =
  | "fresh"
  | "cached"
  | "fallback"
  | "unconfigured";

export type AvailableModelsByBackend = Readonly<
  Record<ModelBackend, ReadonlyArray<ModelOption>>
>;

export type ModelCatalog = {
  status: ModelCatalogStatus;
  configuredBackends: ReadonlyArray<ModelBackend>;
  allowsCustomModel: boolean;
  availableModelsByBackend: AvailableModelsByBackend;
};

export type ModelCatalogEnv = {
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_BASE_URL?: string;
  GOOGLE_API_KEY?: string;
  GOOGLE_BASE_URL?: string;
  TAKOS_DEFAULT_MODEL?: string;
  TAKOS_ALLOWED_MODELS?: string;
  OIDC_ISSUER_URL?: string;
  OIDC_CLIENT_ID?: string;
  ENCRYPTION_KEY?: string;
  TAKOSUMI_ACCOUNTS_URL?: string;
  TAKOSUMI_ACCOUNTS_INTERNAL_URL?: string;
};

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type ResolveModelCatalogOptions = {
  currentModel?: string | null;
  currentBackend?: ModelBackend | null;
  fetchImpl?: FetchLike;
  now?: number;
};

export const TAKOSUMI_GATEWAY_DEFAULT_MODEL_ID = "takoserver-text";

const TAKOSUMI_GATEWAY_DEFAULT_OPTION: ModelOption = {
  id: TAKOSUMI_GATEWAY_DEFAULT_MODEL_ID,
  name: "Takosumi Default",
  description: "Operator-selected model through Takosumi AI Gateway",
};

export const OPENAI_DEFAULT_MODELS: ReadonlyArray<ModelOption> = [
  {
    id: "gpt-5.4",
    name: "GPT-5.4",
    description: "Default OpenAI flagship model",
  },
  {
    id: "gpt-5.4-mini",
    name: "GPT-5.4 Mini",
    description: "Fast, cost-efficient OpenAI model",
  },
  {
    id: "gpt-4.1",
    name: "GPT-4.1",
    description: "Reliable general-purpose OpenAI model",
  },
  {
    id: "gpt-4.1-mini",
    name: "GPT-4.1 Mini",
    description: "Lightweight OpenAI model",
  },
  {
    id: "o4-mini",
    name: "o4-mini",
    description: "Reasoning-optimized OpenAI model",
  },
];

export const ANTHROPIC_DEFAULT_MODELS: ReadonlyArray<ModelOption> = [
  {
    id: "claude-opus-4-6",
    name: "Claude Opus 4.6",
    description: "Most capable Anthropic Claude model",
  },
  {
    id: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6",
    description: "Balanced Anthropic Claude model",
  },
  {
    id: "claude-haiku-4-5",
    name: "Claude Haiku 4.5",
    description: "Fast, compact Anthropic Claude model",
  },
];

export const GOOGLE_DEFAULT_MODELS: ReadonlyArray<ModelOption> = [
  {
    id: "gemini-2.5-pro",
    name: "Gemini 2.5 Pro",
    description: "Advanced Google Gemini reasoning model",
  },
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    description: "Fast multimodal Google Gemini model",
  },
];

export const OPENAI_COMPATIBLE_MODELS = OPENAI_DEFAULT_MODELS;
export const OPENAI_MODELS = OPENAI_DEFAULT_MODELS;
export const ANTHROPIC_MODELS = ANTHROPIC_DEFAULT_MODELS;
export const GOOGLE_MODELS = GOOGLE_DEFAULT_MODELS;

export const AVAILABLE_MODELS_BY_BACKEND: AvailableModelsByBackend = {
  openai: OPENAI_DEFAULT_MODELS,
  anthropic: ANTHROPIC_DEFAULT_MODELS,
  google: GOOGLE_DEFAULT_MODELS,
};

const ALL_KNOWN_MODEL_OPTIONS: ReadonlyArray<ModelOption> = [
  ...OPENAI_DEFAULT_MODELS,
  ...ANTHROPIC_DEFAULT_MODELS,
  ...GOOGLE_DEFAULT_MODELS,
  TAKOSUMI_GATEWAY_DEFAULT_OPTION,
];

export const SUPPORTED_MODEL_IDS = [
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-4.1",
  "gpt-4.1-mini",
  "o4-mini",
  "claude-opus-4-6",
  "claude-sonnet-4-6",
  "claude-haiku-4-5",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "takoserver-text",
] as const;
export type SupportedModelId = (typeof SUPPORTED_MODEL_IDS)[number];

export const DEFAULT_MODEL_ID = OPENAI_DEFAULT_MODELS[0].id;

export function normalizeModelId(model?: string | null): string | null {
  if (!model) return null;
  const normalized = model.toLowerCase().trim();
  return /^[a-z0-9][a-z0-9._:/-]{0,127}$/.test(normalized) ? normalized : null;
}

export function isModelBackend(value: unknown): value is ModelBackend {
  return (
    value === "openai" ||
    value === "anthropic" ||
    value === "google"
  );
}

export function getModelBackend(model: string): ModelBackend {
  const normalized = model.toLowerCase().trim();
  if (normalized.startsWith("gpt-") || /^o[0-9]/.test(normalized)) {
    return "openai";
  }
  if (normalized.startsWith("claude-")) {
    return "anthropic";
  }
  if (normalized.startsWith("gemini-")) {
    return "google";
  }
  return "openai";
}

function nonEmpty(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function hasDirectProviderKey(env: ModelCatalogEnv): boolean {
  return (
    nonEmpty(env.OPENAI_API_KEY) ||
    nonEmpty(env.ANTHROPIC_API_KEY) ||
    nonEmpty(env.GOOGLE_API_KEY)
  );
}

/**
 * True when runs obtain a short-lived credential from Takosumi Accounts
 * because no direct provider API keys are configured.
 */
export function usesTakosumiManagedAiGateway(env: ModelCatalogEnv): boolean {
  return (
    !hasDirectProviderKey(env) &&
    nonEmpty(env.OIDC_ISSUER_URL) &&
    nonEmpty(env.OIDC_CLIENT_ID) &&
    nonEmpty(env.ENCRYPTION_KEY) &&
    (nonEmpty(env.TAKOSUMI_ACCOUNTS_URL) ||
      nonEmpty(env.TAKOSUMI_ACCOUNTS_INTERNAL_URL) ||
      nonEmpty(env.OIDC_ISSUER_URL))
  );
}

export function getConfiguredBackends(env: ModelCatalogEnv): ModelBackend[] {
  const configured: ModelBackend[] = [];
  if (nonEmpty(env.OPENAI_API_KEY) || usesTakosumiManagedAiGateway(env)) {
    configured.push("openai");
  }
  if (nonEmpty(env.ANTHROPIC_API_KEY)) {
    configured.push("anthropic");
  }
  if (nonEmpty(env.GOOGLE_API_KEY)) {
    configured.push("google");
  }
  return configured;
}

export function allowsCustomModels(env: ModelCatalogEnv): boolean {
  return (
    !parseAllowedModels(env.TAKOS_ALLOWED_MODELS) &&
    !usesTakosumiManagedAiGateway(env)
  );
}

function parseAllowedModels(value?: string | null): Set<string> | null {
  if (!value?.trim()) return null;
  const raw = value.trim();
  let parts: unknown[];
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      parts = Array.isArray(parsed) ? parsed : [];
    } catch {
      parts = [];
    }
  } else {
    parts = raw.split(",");
  }

  const allowed = new Set<string>();
  for (const part of parts) {
    if (typeof part !== "string") continue;
    const normalized = normalizeModelId(part);
    if (normalized) allowed.add(normalized);
  }
  return allowed;
}

export function resolveDefaultModel(env: ModelCatalogEnv): {
  model: string;
  backend: ModelBackend;
} {
  const allowed = parseAllowedModels(env.TAKOS_ALLOWED_MODELS);
  const configured = getConfiguredBackends(env);
  const envDefault = normalizeModelId(env.TAKOS_DEFAULT_MODEL);

  if (usesTakosumiManagedAiGateway(env)) {
    if (envDefault && (envDefault === TAKOSUMI_GATEWAY_DEFAULT_MODEL_ID || allowed?.has(envDefault))) {
      return { model: envDefault, backend: "openai" };
    }
    return { model: TAKOSUMI_GATEWAY_DEFAULT_MODEL_ID, backend: "openai" };
  }

  if (allowed) {
    if (allowed.size === 0) {
      throw new Error("TAKOS_ALLOWED_MODELS contains no valid model IDs");
    }
    if (envDefault && allowed.has(envDefault)) {
      const inferred = getModelBackend(envDefault);
      const backend = configured.length === 0 || configured.includes(inferred)
        ? inferred
        : configured[0];
      return { model: envDefault, backend };
    }
    const firstAllowed = allowed.values().next().value ?? DEFAULT_MODEL_ID;
    const inferred = getModelBackend(firstAllowed);
    const backend = configured.length === 0 || configured.includes(inferred)
      ? inferred
      : configured[0];
    return { model: firstAllowed, backend };
  }

  if (envDefault) {
    const inferred = getModelBackend(envDefault);
    const backend = configured.length === 0 || configured.includes(inferred)
      ? inferred
      : configured[0];
    return { model: envDefault, backend };
  }

  if (configured.includes("openai") || configured.length === 0) {
    return { model: OPENAI_DEFAULT_MODELS[0].id, backend: "openai" };
  }
  if (configured.includes("anthropic")) {
    return { model: "claude-sonnet-4-6", backend: "anthropic" };
  }
  return { model: GOOGLE_DEFAULT_MODELS[0].id, backend: "google" };
}

/** Resolve a saved/requested model against the credential path used at run time. */
export function resolveExecutionModel(
  env: ModelCatalogEnv,
  requestedModel?: string | null,
): string {
  const defaultChoice = resolveDefaultModel(env);
  const normalized = normalizeModelId(requestedModel) ?? defaultChoice.model;
  const allowed = parseAllowedModels(env.TAKOS_ALLOWED_MODELS);
  if (usesTakosumiManagedAiGateway(env)) {
    if (normalized === TAKOSUMI_GATEWAY_DEFAULT_MODEL_ID) return normalized;
    return allowed?.has(normalized)
      ? normalized
      : TAKOSUMI_GATEWAY_DEFAULT_MODEL_ID;
  }

  if (!allowed) return normalized;
  if (allowed.size === 0) {
    throw new Error("TAKOS_ALLOWED_MODELS contains no valid model IDs");
  }
  if (allowed.has(normalized)) return normalized;
  // Preserve configured order so an operator can choose the fallback without
  // a second environment field.
  return allowed.values().next().value ?? defaultChoice.model;
}

const MODEL_CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const modelCatalogCache = new Map<
  string,
  { expiresAt: number; catalog: ModelCatalog }
>();

export function clearModelCatalogCacheForTests(): void {
  modelCatalogCache.clear();
}

function modelCatalogCacheKey(env: ModelCatalogEnv): string {
  return JSON.stringify({
    hasOpenAi: nonEmpty(env.OPENAI_API_KEY),
    openAiBaseUrl: env.OPENAI_BASE_URL?.trim() || "",
    hasAnthropic: nonEmpty(env.ANTHROPIC_API_KEY),
    anthropicBaseUrl: env.ANTHROPIC_BASE_URL?.trim() || "",
    hasGoogle: nonEmpty(env.GOOGLE_API_KEY),
    googleBaseUrl: env.GOOGLE_BASE_URL?.trim() || "",
    managedGateway: usesTakosumiManagedAiGateway(env),
    allowed: env.TAKOS_ALLOWED_MODELS?.trim() || "",
    defaultModel: env.TAKOS_DEFAULT_MODEL?.trim() || "",
  });
}

function withSource(
  option: ModelOption,
  source: ModelCatalogSource = "fallback",
): ModelOption {
  return { ...option, source };
}

function modelDisplayName(modelId: string): string {
  const known = ALL_KNOWN_MODEL_OPTIONS.find((model) => model.id === modelId);
  if (known) return known.name;
  return modelId
    .split(/[._:/-]+/)
    .filter(Boolean)
    .map((part) =>
      part.length <= 3
        ? part.toUpperCase()
        : part[0].toUpperCase() + part.slice(1),
    )
    .join(" ");
}

function allowedOptionsForBackend(
  backend: ModelBackend,
  allowed: Set<string>,
  hasOpenAiGateway: boolean,
): ModelOption[] {
  const out: ModelOption[] = [];
  for (const id of allowed) {
    const inferred = getModelBackend(id);
    const belongs =
      inferred === backend ||
      (backend === "openai" && hasOpenAiGateway && inferred !== "openai");
    if (!belongs) continue;
    const known = ALL_KNOWN_MODEL_OPTIONS.find((option) => option.id === id);
    out.push(
      withSource(
        known ?? {
          id,
          name: modelDisplayName(id),
          description: "Operator-allowed model",
        },
        "fallback",
      ),
    );
  }
  return out;
}

function fallbackModelsForBackend(
  backend: ModelBackend,
  env: ModelCatalogEnv,
  allowed: Set<string> | null,
): ModelOption[] {
  if (usesTakosumiManagedAiGateway(env)) {
    if (backend !== "openai") return [];
    const ids = new Set<string>([TAKOSUMI_GATEWAY_DEFAULT_MODEL_ID]);
    for (const id of allowed ?? []) ids.add(id);
    return [...ids].map((id) =>
      withSource(
        ALL_KNOWN_MODEL_OPTIONS.find((option) => option.id === id) ?? {
          id,
          name: modelDisplayName(id),
          description: "Operator-allowed gateway model alias",
        },
        "fallback",
      ),
    );
  }

  if (allowed) {
    if (allowed.size === 0) {
      throw new Error("TAKOS_ALLOWED_MODELS contains no valid model IDs");
    }
    return allowedOptionsForBackend(
      backend,
      allowed,
      nonEmpty(env.OPENAI_BASE_URL),
    );
  }

  return AVAILABLE_MODELS_BY_BACKEND[backend].map((option) =>
    withSource(option, "fallback"),
  );
}

function fallbackModelCatalog(
  status: ModelCatalogStatus,
  env: ModelCatalogEnv,
): ModelCatalog {
  const allowed = parseAllowedModels(env.TAKOS_ALLOWED_MODELS);
  return {
    status,
    configuredBackends: getConfiguredBackends(env),
    allowsCustomModel: allowsCustomModels(env),
    availableModelsByBackend: {
      openai: fallbackModelsForBackend("openai", env, allowed),
      anthropic: fallbackModelsForBackend("anthropic", env, allowed),
      google: fallbackModelsForBackend("google", env, allowed),
    },
  };
}

/**
 * Validate and normalize a custom provider base URL (stripping trailing slashes).
 * Enforces http/https scheme, rejects embedded credentials, and rejects query
 * parameters or fragments that would corrupt appended API paths.
 */
export function normalizeProviderBaseUrl(
  baseUrl: string,
  envVarName: string,
): string {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`${envVarName} must use http or https`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${envVarName} must not embed credentials`);
  }
  if (
    parsed.search ||
    parsed.hash ||
    parsed.href.includes("?") ||
    parsed.href.includes("#")
  ) {
    throw new Error(
      `${envVarName} must not include query parameters or fragments`,
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

export function openAiModelsUrl(baseUrl?: string): string {
  const trimmed = baseUrl?.trim();
  if (!trimmed) return "https://api.openai.com/v1/models";

  const normalized = normalizeProviderBaseUrl(trimmed, "OPENAI_BASE_URL");
  if (normalized.endsWith("/chat/completions")) {
    return `${normalized.slice(0, -"/chat/completions".length)}/models`;
  }
  if (normalized.endsWith("/models")) {
    return normalized;
  }
  return `${normalized}/models`;
}

export function anthropicModelsUrl(baseUrl?: string): string {
  const trimmed = baseUrl?.trim();
  if (!trimmed) return "https://api.anthropic.com/v1/models";

  const normalized = normalizeProviderBaseUrl(trimmed, "ANTHROPIC_BASE_URL");
  if (normalized.endsWith("/messages")) {
    return `${normalized.slice(0, -"/messages".length)}/models`;
  }
  if (normalized.endsWith("/models")) {
    return normalized;
  }
  if (normalized.endsWith("/v1")) {
    return `${normalized}/models`;
  }
  return `${normalized}/v1/models`;
}

export function googleModelsUrl(baseUrl?: string): string {
  const trimmed = baseUrl?.trim();
  if (!trimmed) return "https://generativelanguage.googleapis.com/v1beta/models";

  const normalized = normalizeProviderBaseUrl(trimmed, "GOOGLE_BASE_URL");
  if (normalized.endsWith("/models")) {
    return normalized;
  }
  if (normalized.endsWith("/v1beta") || normalized.endsWith("/v1")) {
    return `${normalized}/models`;
  }
  return `${normalized}/v1beta/models`;
}

function isDirectOpenAiChatModel(modelId: string): boolean {
  const normalized = modelId.toLowerCase();
  if (
    normalized.includes("embedding") ||
    normalized.includes("moderation") ||
    normalized.includes("tts") ||
    normalized.includes("transcribe") ||
    normalized.includes("whisper") ||
    normalized.includes("image") ||
    normalized.includes("realtime")
  ) {
    return false;
  }
  return (
    normalized.startsWith("gpt-") ||
    /^o[0-9]/.test(normalized) ||
    normalized.startsWith("chatgpt-")
  );
}

function normalizeOpenAiFetchedModels(
  body: unknown,
  source: ModelCatalogSource,
  allowedModels: Set<string> | null,
  trustGatewayCatalog: boolean,
): ModelOption[] {
  const data = (body as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];

  const seen = new Set<string>();
  const out: ModelOption[] = [];
  for (const entry of data) {
    const rawId =
      typeof entry === "string" ? entry : (entry as { id?: unknown })?.id;
    const id = normalizeModelId(typeof rawId === "string" ? rawId : null);
    if (!id || seen.has(id)) continue;
    if (allowedModels && !allowedModels.has(id)) continue;
    if (!trustGatewayCatalog && !isDirectOpenAiChatModel(id)) continue;
    seen.add(id);
    const known = ALL_KNOWN_MODEL_OPTIONS.find((option) => option.id === id);
    out.push({
      id,
      name: known?.name ?? modelDisplayName(id),
      ...(known?.description ? { description: known.description } : {}),
      source,
    });
  }
  return out;
}

function normalizeAnthropicFetchedModels(
  body: unknown,
  source: ModelCatalogSource,
  allowedModels: Set<string> | null,
): ModelOption[] {
  const data = (body as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];

  const seen = new Set<string>();
  const out: ModelOption[] = [];
  for (const entry of data) {
    const obj =
      typeof entry === "object" && entry !== null
        ? (entry as { id?: unknown; display_name?: unknown })
        : null;
    const rawId = typeof entry === "string" ? entry : obj?.id;
    const id = normalizeModelId(typeof rawId === "string" ? rawId : null);
    if (!id || seen.has(id)) continue;
    if (allowedModels && !allowedModels.has(id)) continue;
    seen.add(id);
    const known = ALL_KNOWN_MODEL_OPTIONS.find((option) => option.id === id);
    const displayName =
      typeof obj?.display_name === "string" && obj.display_name.trim()
        ? obj.display_name.trim()
        : undefined;
    out.push({
      id,
      name: displayName ?? known?.name ?? modelDisplayName(id),
      ...(known?.description ? { description: known.description } : {}),
      source,
    });
  }
  return out;
}

function normalizeGoogleFetchedModels(
  body: unknown,
  source: ModelCatalogSource,
  allowedModels: Set<string> | null,
): ModelOption[] {
  const models = (body as { models?: unknown })?.models;
  if (!Array.isArray(models)) return [];

  const seen = new Set<string>();
  const out: ModelOption[] = [];
  for (const entry of models) {
    const obj =
      typeof entry === "object" && entry !== null
        ? (entry as {
            name?: unknown;
            id?: unknown;
            displayName?: unknown;
            supportedGenerationMethods?: unknown;
          })
        : null;
    const rawName =
      typeof entry === "string"
        ? entry
        : typeof obj?.name === "string"
          ? obj.name
          : typeof obj?.id === "string"
            ? obj.id
            : null;
    if (!rawName) continue;
    const stripped = rawName.replace(/^models\//i, "");
    const id = normalizeModelId(stripped);
    if (!id || seen.has(id)) continue;
    if (allowedModels && !allowedModels.has(id)) continue;
    if (Array.isArray(obj?.supportedGenerationMethods)) {
      if (!obj.supportedGenerationMethods.includes("generateContent")) {
        continue;
      }
    } else if (
      id.includes("embedding") ||
      id.includes("aqa") ||
      id.includes("imagen") ||
      id.includes("veo")
    ) {
      continue;
    }
    seen.add(id);
    const known = ALL_KNOWN_MODEL_OPTIONS.find((option) => option.id === id);
    const displayName =
      typeof obj?.displayName === "string" && obj.displayName.trim()
        ? obj.displayName.trim()
        : undefined;
    out.push({
      id,
      name: displayName ?? known?.name ?? modelDisplayName(id),
      ...(known?.description ? { description: known.description } : {}),
      source,
    });
  }
  return out;
}

async function fetchBackendModels(
  backend: ModelBackend,
  env: ModelCatalogEnv,
  allowedModels: Set<string> | null,
  fetchImpl: FetchLike,
): Promise<{ ok: true; models: ModelOption[] } | { ok: false }> {
  try {
    if (backend === "openai") {
      if (!nonEmpty(env.OPENAI_API_KEY)) return { ok: false };
      const trustGatewayCatalog = nonEmpty(env.OPENAI_BASE_URL);
      const source: ModelCatalogSource = trustGatewayCatalog
        ? "gateway"
        : "models_api";
      const response = await fetchImpl(openAiModelsUrl(env.OPENAI_BASE_URL), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${env.OPENAI_API_KEY!.trim()}`,
          Accept: "application/json",
        },
      });
      if (!response.ok) {
        throw new Error(`OpenAI models API returned ${response.status}`);
      }
      const models = normalizeOpenAiFetchedModels(
        await response.json(),
        source,
        allowedModels,
        trustGatewayCatalog,
      );
      if (models.length === 0) {
        throw new Error("OpenAI models API returned no selectable models");
      }
      return { ok: true, models };
    }

    if (backend === "anthropic") {
      if (!nonEmpty(env.ANTHROPIC_API_KEY)) return { ok: false };
      const source: ModelCatalogSource = nonEmpty(env.ANTHROPIC_BASE_URL)
        ? "gateway"
        : "models_api";
      const response = await fetchImpl(
        anthropicModelsUrl(env.ANTHROPIC_BASE_URL),
        {
          method: "GET",
          headers: {
            "x-api-key": env.ANTHROPIC_API_KEY!.trim(),
            "anthropic-version": "2023-06-01",
            Accept: "application/json",
          },
        },
      );
      if (!response.ok) {
        throw new Error(`Anthropic models API returned ${response.status}`);
      }
      const models = normalizeAnthropicFetchedModels(
        await response.json(),
        source,
        allowedModels,
      );
      if (models.length === 0) {
        throw new Error("Anthropic models API returned no selectable models");
      }
      return { ok: true, models };
    }

    if (!nonEmpty(env.GOOGLE_API_KEY)) return { ok: false };
    const source: ModelCatalogSource = nonEmpty(env.GOOGLE_BASE_URL)
      ? "gateway"
      : "models_api";
    const response = await fetchImpl(googleModelsUrl(env.GOOGLE_BASE_URL), {
      method: "GET",
      headers: {
        "x-goog-api-key": env.GOOGLE_API_KEY!.trim(),
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      throw new Error(`Google models API returned ${response.status}`);
    }
    const models = normalizeGoogleFetchedModels(
      await response.json(),
      source,
      allowedModels,
    );
    if (models.length === 0) {
      throw new Error("Google models API returned no selectable models");
    }
    return { ok: true, models };
  } catch (error) {
    logWarn("Model catalog fetch failed for backend; using fallback catalog", {
      module: "services/agent/model-catalog",
      backend,
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false };
  }
}

function findBackendWithModel(
  catalog: Pick<ModelCatalog, "availableModelsByBackend">,
  modelId: string,
): ModelBackend | undefined {
  for (const backend of MODEL_BACKENDS) {
    if (catalog.availableModelsByBackend[backend].some((opt) => opt.id === modelId)) {
      return backend;
    }
  }
  return undefined;
}

function withCurrentModel(
  catalog: ModelCatalog,
  currentModel?: string | null,
  currentBackend?: ModelBackend | null,
): ModelCatalog {
  const model = normalizeModelId(currentModel);
  if (!model) return catalog;

  const targetBackend =
    (currentBackend && isModelBackend(currentBackend) ? currentBackend : undefined) ??
    findBackendWithModel(catalog, model) ??
    getModelBackend(model);

  const models = catalog.availableModelsByBackend[targetBackend];
  if (models.some((option) => option.id === model)) return catalog;

  const backendUsable =
    catalog.configuredBackends.length === 0 ||
    catalog.configuredBackends.includes(targetBackend);
  const selectable = catalog.allowsCustomModel && backendUsable;

  return {
    ...catalog,
    availableModelsByBackend: {
      ...catalog.availableModelsByBackend,
      [targetBackend]: [
        {
          id: model,
          name: modelDisplayName(model),
          description: selectable
            ? "Custom model ID"
            : "Saved model is not in the current model catalog",
          source: "fallback",
          ...(selectable ? {} : { disabled: true }),
        },
        ...models,
      ],
    },
  };
}

export async function resolveModelCatalog(
  env: ModelCatalogEnv,
  options: ResolveModelCatalogOptions = {},
): Promise<ModelCatalog> {
  const now = options.now ?? Date.now();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const key = modelCatalogCacheKey(env);
  const cached = modelCatalogCache.get(key);
  const withCurrent = (catalog: ModelCatalog) =>
    withCurrentModel(catalog, options.currentModel, options.currentBackend);

  if (cached && cached.expiresAt > now) {
    return withCurrent({ ...cached.catalog, status: "cached" });
  }

  const configuredBackends = getConfiguredBackends(env);
  if (configuredBackends.length === 0) {
    return withCurrent(fallbackModelCatalog("unconfigured", env));
  }

  if (usesTakosumiManagedAiGateway(env)) {
    return withCurrent(fallbackModelCatalog("fallback", env));
  }

  const allowedModels = parseAllowedModels(env.TAKOS_ALLOWED_MODELS);
  if (allowedModels && allowedModels.size === 0) {
    throw new Error("TAKOS_ALLOWED_MODELS contains no valid model IDs");
  }

  const results = await Promise.all(
    MODEL_BACKENDS.map(async (backend) => {
      if (!configuredBackends.includes(backend)) {
        return {
          backend,
          fetched: false,
          models: fallbackModelsForBackend(backend, env, allowedModels),
        };
      }
      const res = await fetchBackendModels(
        backend,
        env,
        allowedModels,
        fetchImpl,
      );
      if (res.ok) {
        return { backend, fetched: true, models: res.models };
      }
      return {
        backend,
        fetched: false,
        models: fallbackModelsForBackend(backend, env, allowedModels),
      };
    }),
  );

  const anyFetched = results.some((r) => r.fetched);
  if (!anyFetched) {
    if (cached) {
      return withCurrent({ ...cached.catalog, status: "cached" });
    }
    return withCurrent(fallbackModelCatalog("fallback", env));
  }

  const byBackend: Record<ModelBackend, ReadonlyArray<ModelOption>> = {
    openai: [],
    anthropic: [],
    google: [],
  };
  for (const r of results) {
    byBackend[r.backend] = r.models;
  }

  const catalog: ModelCatalog = {
    status: "fresh",
    configuredBackends,
    allowsCustomModel: allowsCustomModels(env),
    availableModelsByBackend: byBackend,
  };
  modelCatalogCache.set(key, {
    expiresAt: now + MODEL_CATALOG_CACHE_TTL_MS,
    catalog,
  });
  return withCurrent(catalog);
}

export function isModelSelectable(
  catalog: Pick<
    ModelCatalog,
    "availableModelsByBackend"
  > & Partial<Pick<ModelCatalog, "configuredBackends" | "allowsCustomModel">>,
  model: string,
  backend?: ModelBackend,
): boolean {
  const normalized = normalizeModelId(model);
  if (!normalized) return false;

  const configured = catalog.configuredBackends ?? [];
  const allowsCustom = catalog.allowsCustomModel ?? false;

  const targetBackend =
    backend ??
    findBackendWithModel(catalog, normalized) ??
    getModelBackend(normalized);

  if (configured.length > 0 && !configured.includes(targetBackend)) {
    return false;
  }

  const existing = catalog.availableModelsByBackend[targetBackend]?.find(
    (option) => option.id === normalized,
  );
  if (existing) {
    return !existing.disabled;
  }

  return allowsCustom;
}

export {
  getModelTokenLimit,
  MODEL_TOKEN_LIMITS,
  resolveHistoryTokenBudget,
} from "./prompt-budget.ts";
