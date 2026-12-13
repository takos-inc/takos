export type ModelBackend = "openai" | "anthropic" | "google";

export const MODEL_BACKENDS: readonly ModelBackend[] = [
  "openai",
  "anthropic",
  "google",
];

export const MODEL_BACKEND_LABELS: Readonly<Record<ModelBackend, string>> = {
  openai: "OpenAI / Compatible",
  anthropic: "Anthropic",
  google: "Google Gemini",
};

export type ModelSelectOption = {
  id: string;
  label: string;
  description?: string;
  backend?: ModelBackend;
  source?: "models_api" | "gateway" | "fallback";
  disabled?: boolean;
};

type ModelCatalogEntry = string | {
  id: string;
  name?: string;
  description?: string;
  source?: ModelSelectOption["source"];
  disabled?: boolean;
};

export function toModelSelectOption(
  entry: ModelCatalogEntry,
  backend?: ModelBackend,
): ModelSelectOption {
  if (typeof entry === "string") {
    return { id: entry, label: entry, ...(backend ? { backend } : {}) };
  }
  return {
    id: entry.id,
    label: entry.name || entry.id,
    description: entry.description,
    ...(backend ? { backend } : {}),
    source: entry.source,
    disabled: entry.disabled,
  };
}

export const OPENAI_MODEL_OPTIONS: ReadonlyArray<ModelSelectOption> = [
  {
    id: "gpt-5.4",
    label: "GPT-5.4",
    description: "Default OpenAI flagship model",
    backend: "openai",
  },
  {
    id: "gpt-5.4-mini",
    label: "GPT-5.4 Mini",
    description: "Fast, cost-efficient OpenAI model",
    backend: "openai",
  },
  {
    id: "gpt-4.1",
    label: "GPT-4.1",
    description: "Reliable general-purpose OpenAI model",
    backend: "openai",
  },
  {
    id: "gpt-4.1-mini",
    label: "GPT-4.1 Mini",
    description: "Lightweight OpenAI model",
    backend: "openai",
  },
  {
    id: "o4-mini",
    label: "o4-mini",
    description: "Reasoning-optimized OpenAI model",
    backend: "openai",
  },
];

export const ANTHROPIC_MODEL_OPTIONS: ReadonlyArray<ModelSelectOption> = [
  {
    id: "claude-opus-4-6",
    label: "Claude Opus 4.6",
    description: "Most capable Anthropic Claude model",
    backend: "anthropic",
  },
  {
    id: "claude-sonnet-4-6",
    label: "Claude Sonnet 4.6",
    description: "Balanced Anthropic Claude model",
    backend: "anthropic",
  },
  {
    id: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    description: "Fast, compact Anthropic Claude model",
    backend: "anthropic",
  },
];

export const GOOGLE_MODEL_OPTIONS: ReadonlyArray<ModelSelectOption> = [
  {
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    description: "Advanced Google Gemini reasoning model",
    backend: "google",
  },
  {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    description: "Fast multimodal Google Gemini model",
    backend: "google",
  },
];

export const FALLBACK_MODELS_BY_BACKEND: Readonly<
  Record<ModelBackend, ReadonlyArray<ModelSelectOption>>
> = {
  openai: OPENAI_MODEL_OPTIONS,
  anthropic: ANTHROPIC_MODEL_OPTIONS,
  google: GOOGLE_MODEL_OPTIONS,
};

export const DEFAULT_MODEL_ID = OPENAI_MODEL_OPTIONS[0].id;

export const FALLBACK_MODELS: ReadonlyArray<ModelSelectOption> =
  OPENAI_MODEL_OPTIONS;

export const MODEL_OPTIONS: ReadonlyArray<ModelSelectOption> = [
  ...OPENAI_MODEL_OPTIONS,
  ...ANTHROPIC_MODEL_OPTIONS,
  ...GOOGLE_MODEL_OPTIONS,
];

export function isModelBackend(value: unknown): value is ModelBackend {
  return value === "openai" || value === "anthropic" || value === "google";
}

export function inferModelBackend(modelId: string): ModelBackend {
  const normalized = modelId.toLowerCase().trim();
  if (normalized.startsWith("claude-")) return "anthropic";
  if (normalized.startsWith("gemini-")) return "google";
  return "openai";
}

export function getModelLabel(modelId: string): string {
  return MODEL_OPTIONS.find((m) => m.id === modelId)?.label ?? modelId;
}

export function flattenAvailableModels(
  availableModels: Partial<Record<ModelBackend, readonly ModelCatalogEntry[]>> | undefined,
  configuredBackends?: readonly ModelBackend[],
  activeBackend?: ModelBackend,
): ModelSelectOption[] {
  if (!availableModels) return [...FALLBACK_MODELS];

  const backendsToInclude: ModelBackend[] =
    configuredBackends && configuredBackends.length > 0
      ? [...configuredBackends]
      : activeBackend
        ? [activeBackend, ...MODEL_BACKENDS.filter((b) => b !== activeBackend)]
        : [...MODEL_BACKENDS];

  if (activeBackend && !backendsToInclude.includes(activeBackend)) {
    backendsToInclude.unshift(activeBackend);
  }

  const out: ModelSelectOption[] = [];
  const seen = new Set<string>();
  for (const backend of backendsToInclude) {
    const entries = availableModels[backend] ?? [];
    for (const entry of entries) {
      const option = toModelSelectOption(entry, backend);
      if (!option.id || seen.has(option.id)) continue;
      seen.add(option.id);
      out.push(option);
    }
  }
  return out;
}

export function ensureSelectedModelOption(
  options: readonly ModelSelectOption[],
  selectedModel: string,
): ModelSelectOption[] {
  const trimmed = selectedModel.trim();
  if (!trimmed || options.some((opt) => opt.id === trimmed)) {
    return [...options];
  }
  return [
    {
      id: trimmed,
      label: getModelLabel(trimmed),
      backend: inferModelBackend(trimmed),
    },
    ...options,
  ];
}

export function groupModelOptionsByBackend(
  options: readonly ModelSelectOption[],
): Array<{ key: string; label: string; options: ModelSelectOption[] }> | null {
  const byBackend = new Map<ModelBackend, ModelSelectOption[]>();
  const ungrouped: ModelSelectOption[] = [];
  for (const opt of options) {
    if (!opt.backend) {
      ungrouped.push(opt);
      continue;
    }
    const group = byBackend.get(opt.backend) ?? [];
    group.push(opt);
    byBackend.set(opt.backend, group);
  }
  if (byBackend.size <= 1) return null;
  const groups: Array<{
    key: string;
    label: string;
    options: ModelSelectOption[];
  }> = MODEL_BACKENDS
    .filter((backend) => (byBackend.get(backend)?.length ?? 0) > 0)
    .map((backend) => ({
      key: backend,
      label: MODEL_BACKEND_LABELS[backend],
      options: byBackend.get(backend) ?? [],
    }));
  if (ungrouped.length > 0) {
    groups.push({ key: "custom", label: "Custom", options: ungrouped });
  }
  return groups;
}
