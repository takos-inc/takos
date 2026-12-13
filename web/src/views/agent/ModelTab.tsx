import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { useI18n } from "../../store/i18n.ts";
import { useToast } from "../../store/toast.ts";
import { exactRpc, rpcJson } from "../../lib/rpc.ts";
import { Icons } from "../../lib/Icons.tsx";
import {
  DEFAULT_MODEL_ID,
  FALLBACK_MODELS_BY_BACKEND,
  isModelBackend,
  MODEL_BACKENDS,
  type ModelBackend,
  type ModelSelectOption,
  toModelSelectOption,
} from "../../lib/modelCatalog.ts";

export function ModelTab(props: { spaceId: string }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [selectedBackend, setSelectedBackend] = createSignal<ModelBackend>(
    "openai",
  );
  const [selectedModel, setSelectedModel] = createSignal(DEFAULT_MODEL_ID);
  const [customModelId, setCustomModelId] = createSignal("");
  const [configuredBackends, setConfiguredBackends] = createSignal<
    ModelBackend[]
  >([]);
  const [allowsCustomModel, setAllowsCustomModel] = createSignal(true);
  const [modelsByBackend, setModelsByBackend] = createSignal<
    Record<ModelBackend, ModelSelectOption[]>
  >({
    openai: [...FALLBACK_MODELS_BY_BACKEND.openai],
    anthropic: [...FALLBACK_MODELS_BY_BACKEND.anthropic],
    google: [...FALLBACK_MODELS_BY_BACKEND.google],
  });
  const [tokenLimit, setContextWindow] = createSignal<number | null>(null);
  let modelSettingsSeq = 0;

  createEffect(() => {
    void fetchModelSettings(props.spaceId);
  });

  const providerLabel = (backend: ModelBackend): string => {
    switch (backend) {
      case "openai":
        return t("modelProviderOpenai");
      case "anthropic":
        return t("modelProviderAnthropic");
      case "google":
        return t("modelProviderGoogle");
    }
  };

  const applyResponse = (data: {
    ai_model?: string;
    model?: string;
    model_backend?: string;
    configured_backends?: string[];
    allows_custom_model?: boolean;
    available_models?: Partial<
      Record<
        ModelBackend,
        ReadonlyArray<{
          id: string;
          name?: string;
          description?: string;
          source?: "models_api" | "gateway" | "fallback";
          disabled?: boolean;
        }>
      >
    >;
    token_limit?: number;
  }) => {
    const nextByBackend: Record<ModelBackend, ModelSelectOption[]> = {
      openai: [],
      anthropic: [],
      google: [],
    };
    for (const backend of MODEL_BACKENDS) {
      const raw = data.available_models?.[backend] ?? [];
      const parsed = raw
        .map((entry) => toModelSelectOption(entry, backend))
        .filter((entry) => entry.id);
      nextByBackend[backend] = parsed.length > 0
        ? parsed
        : [...FALLBACK_MODELS_BY_BACKEND[backend]];
    }
    setModelsByBackend(nextByBackend);

    const configured = (data.configured_backends ?? []).filter(isModelBackend);
    setConfiguredBackends(configured);
    setAllowsCustomModel(data.allows_custom_model ?? true);

    const backend: ModelBackend = isModelBackend(data.model_backend)
      ? data.model_backend
      : (configured[0] ?? "openai");
    setSelectedBackend(backend);

    const model = data.ai_model || data.model || "";
    const backendModels = nextByBackend[backend];
    if (model) {
      const isPreset = backendModels.some((opt) => opt.id === model);
      setSelectedModel(isPreset ? model : "");
      setCustomModelId(isPreset ? "" : model);
    } else {
      const fallback =
        backendModels.find((opt) => !opt.disabled)?.id ??
        backendModels[0]?.id ??
        DEFAULT_MODEL_ID;
      setSelectedModel(fallback);
      setCustomModelId("");
    }

    if (typeof data.token_limit === "number") {
      setContextWindow(data.token_limit);
    }
  };

  const fetchModelSettings = async (spaceId = props.spaceId) => {
    const seq = ++modelSettingsSeq;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await exactRpc.spaces[":spaceId"].model.$get({
        param: { spaceId },
      });
      const data = await rpcJson(res);
      if (seq !== modelSettingsSeq || spaceId !== props.spaceId) return;
      applyResponse(data);
    } catch (err) {
      if (seq !== modelSettingsSeq || spaceId !== props.spaceId) return;
      console.error("Failed to fetch model settings:", err);
      setLoadError(
        err instanceof Error && err.message ? err.message : t("failedToLoad"),
      );
    } finally {
      if (seq === modelSettingsSeq && spaceId === props.spaceId) {
        setLoading(false);
      }
    }
  };

  const activeBackendModels = createMemo(
    () => modelsByBackend()[selectedBackend()] ?? [],
  );

  const isBackendConfigured = (backend: ModelBackend): boolean => {
    const configured = configuredBackends();
    return configured.length === 0 || configured.includes(backend);
  };

  const activeModelToSave = createMemo(() => {
    const custom = customModelId().trim();
    return custom || selectedModel().trim();
  });

  const handleSelectBackend = (backend: ModelBackend) => {
    setSelectedBackend(backend);
    setCustomModelId("");
    const options = modelsByBackend()[backend] ?? [];
    if (!options.some((opt) => opt.id === selectedModel())) {
      const next =
        options.find((opt) => !opt.disabled)?.id ?? options[0]?.id ?? "";
      setSelectedModel(next);
    }
  };

  const handleSelectPreset = (modelId: string) => {
    setSelectedModel(modelId);
    setCustomModelId("");
  };

  const handleCustomModelInput = (value: string) => {
    setCustomModelId(value);
  };

  const handleSave = async () => {
    const model = activeModelToSave();
    if (!model) return;
    setSaving(true);
    try {
      const res = await exactRpc.spaces[":spaceId"].model.$patch({
        param: { spaceId: props.spaceId },
        json: { model, model_backend: selectedBackend() },
      });
      const data = await rpcJson(res);
      applyResponse(data);
      showToast("success", t("modelSettingsSaved"));
    } catch (err) {
      showToast(
        "error",
        err instanceof Error && err.message
          ? err.message
          : t("modelSettingsFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const canSave = createMemo(() => {
    if (saving()) return false;
    if (!activeModelToSave()) return false;
    if (
      configuredBackends().length > 0 &&
      !configuredBackends().includes(selectedBackend())
    ) {
      return false;
    }
    return true;
  });

  return (
    <Show
      when={!loading()}
      fallback={
        <div
          role="status"
          aria-live="polite"
          class="flex flex-col items-center justify-center py-12 text-zinc-600 dark:text-zinc-300 gap-3"
        >
          <Icons.Loader class="w-5 h-5 animate-spin" aria-hidden="true" />
          <p>{t("loading")}</p>
        </div>
      }
    >
      <form
        class="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave()) void handleSave();
        }}
      >
        <Show when={loadError()}>
          {(err) => (
            <div
              role="alert"
              class="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200"
            >
              <span class="min-w-0 flex-1">{err()}</span>
              <button
                type="button"
                class="min-h-[44px] sm:min-h-0 rounded-lg border border-red-300 dark:border-red-800 px-3 py-1.5 text-xs font-medium hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors"
                onClick={() => void fetchModelSettings()}
              >
                {t("retry")}
              </button>
            </div>
          )}
        </Show>

        <div class="bg-zinc-100 dark:bg-zinc-800 rounded-lg p-4 border border-zinc-200 dark:border-zinc-700 flex flex-col gap-5">
          <div>
            <h3 class="text-sm font-medium text-zinc-900 dark:text-zinc-100 mb-3">
              {t("modelProvider")}
            </h3>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <For each={MODEL_BACKENDS}>
                {(backend) => {
                  const configured = () =>
                    configuredBackends().includes(backend);
                  const active = () => selectedBackend() === backend;
                  return (
                    <button
                      type="button"
                      aria-pressed={active()}
                      class={`min-h-[44px] flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border text-left transition-colors ${
                        active()
                          ? "border-zinc-900 dark:border-zinc-100 bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100"
                          : "border-zinc-200 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/60 hover:border-zinc-900/50 dark:hover:border-zinc-400 text-zinc-700 dark:text-zinc-200"
                      }`}
                      onClick={() => handleSelectBackend(backend)}
                      disabled={saving()}
                    >
                      <span class="text-sm font-medium truncate">
                        {providerLabel(backend)}
                      </span>
                      <span
                        class={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          configured()
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                            : "bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300"
                        }`}
                      >
                        {configured()
                          ? t("providerConfigured")
                          : t("providerNotConfigured")}
                      </span>
                    </button>
                  );
                }}
              </For>
            </div>
            <Show when={!isBackendConfigured(selectedBackend())}>
              <p class="mt-2 text-xs text-amber-700 dark:text-amber-300">
                {t("providerNotConfiguredHint")}
              </p>
            </Show>
          </div>

          <div>
            <h4 class="text-sm font-medium text-zinc-900 dark:text-zinc-100 mb-3">
              {t("presetModels")}
            </h4>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <For each={activeBackendModels()}>
                {(opt) => {
                  const isSelected = () =>
                    !customModelId().trim() && selectedModel() === opt.id;
                  return (
                    <button
                      type="button"
                      aria-pressed={isSelected()}
                      class={`min-h-[44px] flex flex-col items-start gap-1 p-4 rounded-lg border transition-colors text-left ${
                        isSelected()
                          ? "border-zinc-900 dark:border-zinc-100 bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100"
                          : "border-zinc-200 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/60 hover:border-zinc-900/50 dark:hover:border-zinc-400 text-zinc-700 dark:text-zinc-200 hover:text-zinc-900 dark:hover:text-zinc-100"
                      }`}
                      onClick={() => handleSelectPreset(opt.id)}
                      disabled={saving() || opt.disabled}
                    >
                      <span class="text-base font-semibold break-all">
                        {opt.label}
                      </span>
                      <span class="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 break-all">
                        {opt.id}
                      </span>
                      <Show when={opt.description}>
                        <span class="text-xs text-zinc-600 dark:text-zinc-300">
                          {opt.description}
                        </span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>
          </div>

          <div class="border-t border-zinc-200 dark:border-zinc-700 pt-4">
            <label
              for="custom-model-id-input"
              class="block text-sm font-medium text-zinc-900 dark:text-zinc-100 mb-1.5"
            >
              {t("customModelId")}
            </label>
            <Show
              when={allowsCustomModel()}
              fallback={
                <p class="text-xs text-zinc-600 dark:text-zinc-300">
                  {t("customModelRestrictedHint")}
                </p>
              }
            >
              <input
                id="custom-model-id-input"
                type="text"
                value={customModelId()}
                onInput={(e) => handleCustomModelInput(e.currentTarget.value)}
                placeholder={t("customModelPlaceholder")}
                disabled={saving()}
                class="w-full min-h-[44px] rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 px-3 py-2 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:focus-visible:ring-zinc-100 disabled:opacity-50"
              />
              <p class="mt-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                {t("customModelHint")}
              </p>
            </Show>
          </div>

          <Show when={tokenLimit() !== null}>
            <p class="text-xs text-zinc-600 dark:text-zinc-300">
              {t("tokenLimitLabel")}: {t("tokenLimitValue", {
                count: (tokenLimit()! / 1000).toFixed(0),
              })}
            </p>
          </Show>
        </div>

        <button
          type="submit"
          class="min-h-[44px] w-full py-3 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 rounded-lg hover:bg-zinc-700 dark:hover:bg-zinc-300 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          disabled={!canSave()}
        >
          {saving()
            ? (
              <>
                <Icons.Loader class="w-5 h-5 animate-spin" />
                <span>{t("saving")}</span>
              </>
            )
            : <span>{t("saveModelSettings")}</span>}
        </button>
      </form>
    </Show>
  );
}
