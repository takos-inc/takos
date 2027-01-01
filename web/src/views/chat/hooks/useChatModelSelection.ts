import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js";
import { exactRpc, rpcJson } from "../../../lib/rpc.ts";
import {
  DEFAULT_MODEL_ID,
  FALLBACK_MODELS,
  flattenAvailableModels,
  inferModelBackend,
  isModelBackend,
  type ModelBackend,
  type ModelSelectOption,
} from "../../../lib/modelCatalog.ts";

export interface UseChatModelSelectionOptions {
  spaceId: Accessor<string>;
  initialModel?: Accessor<string | undefined>;
}

export interface UseChatModelSelectionResult {
  availableModels: Accessor<ModelSelectOption[]>;
  selectedModel: Accessor<string>;
  selectedBackend: Accessor<ModelBackend>;
  configuredBackends: Accessor<ModelBackend[]>;
  allowsCustomModel: Accessor<boolean>;
  modelCredentialMissing: Accessor<boolean>;
  setSelectedModel: (model: string) => void;
  getBackendForModel: (modelId: string) => ModelBackend;
  fetchSpaceModels: () => Promise<void>;
}

export function useChatModelSelection({
  spaceId,
  initialModel,
}: UseChatModelSelectionOptions): UseChatModelSelectionResult {
  const [selectedModel, setSelectedModel] = createSignal<string>(
    initialModel?.() ?? DEFAULT_MODEL_ID,
  );
  const [selectedBackend, setSelectedBackend] = createSignal<ModelBackend>(
    inferModelBackend(initialModel?.() ?? DEFAULT_MODEL_ID),
  );
  const [configuredBackends, setConfiguredBackends] = createSignal<
    ModelBackend[]
  >([]);
  const [allowsCustomModel, setAllowsCustomModel] = createSignal<boolean>(true);
  const [modelCredentialMissing, setModelCredentialMissing] =
    createSignal<boolean>(false);
  const [availableModels, setAvailableModels] = createSignal<
    ModelSelectOption[]
  >([...FALLBACK_MODELS]);

  const getBackendForModel = (modelId: string): ModelBackend => {
    const match = availableModels().find((opt) => opt.id === modelId);
    if (match?.backend) return match.backend;
    return inferModelBackend(modelId);
  };

  const loadSpaceModels = async (
    currentSpaceId: string,
    seedModel?: string,
    isCancelled?: () => boolean,
  ): Promise<void> => {
    try {
      const res = await exactRpc.spaces[":spaceId"].model.$get({
        param: { spaceId: currentSpaceId },
      });
      const data = await rpcJson(res, { isCurrent: () => !isCancelled?.() });

      const activeBackend: ModelBackend = isModelBackend(data.model_backend)
        ? data.model_backend
        : "openai";
      const configured = (data.configured_backends ?? []).filter(
        isModelBackend,
      );
      const allowsCustom = data.allows_custom_model ?? true;

      const models = flattenAvailableModels(
        data.available_models,
        configured,
        activeBackend,
      );

      const resolvedModels = models.length > 0 ? models : [...FALLBACK_MODELS];
      const desiredModel = data.ai_model || data.model;
      if (
        desiredModel &&
        !resolvedModels.some((model) => model.id === desiredModel)
      ) {
        resolvedModels.unshift({
          id: desiredModel,
          label: desiredModel,
          backend: activeBackend,
          disabled: !allowsCustom,
        });
      }

      if (isCancelled?.()) return;
      setConfiguredBackends(configured);
      setAllowsCustomModel(allowsCustom);
      setModelCredentialMissing(data.model_credential_missing === true);
      setAvailableModels(resolvedModels);

      const resolvedIds = resolvedModels.map((model) => model.id);
      const selectableIds = resolvedModels
        .filter((model) => !model.disabled)
        .map((model) => model.id);
      if (seedModel && resolvedIds.includes(seedModel)) {
        if (isCancelled?.()) return;
        setSelectedModel(seedModel);
        setSelectedBackend(
          resolvedModels.find((m) => m.id === seedModel)?.backend ??
            activeBackend,
        );
      } else if (desiredModel && resolvedIds.includes(desiredModel)) {
        if (isCancelled?.()) return;
        setSelectedModel(desiredModel);
        setSelectedBackend(activeBackend);
      } else {
        if (isCancelled?.()) return;
        const nextModel = resolvedIds.includes(selectedModel())
          ? selectedModel()
          : (selectableIds[0] ?? resolvedModels[0].id);
        setSelectedModel(nextModel);
        setSelectedBackend(
          resolvedModels.find((m) => m.id === nextModel)?.backend ??
            activeBackend,
        );
      }
    } catch (err) {
      if (isCancelled?.()) return;
      console.error("Failed to fetch space models:", err);
      setModelCredentialMissing(false);
      setAvailableModels([...FALLBACK_MODELS]);
    }
  };

  const fetchSpaceModels = async () => {
    const currentSpaceId = spaceId();
    if (!currentSpaceId) return;
    await loadSpaceModels(currentSpaceId, initialModel?.());
  };

  createEffect(() => {
    const currentSpaceId = spaceId();
    const currentSeedModel = initialModel?.();
    if (!currentSpaceId) return;
    let cancelled = false;
    void loadSpaceModels(currentSpaceId, currentSeedModel, () => cancelled);
    onCleanup(() => {
      cancelled = true;
    });
  });

  return {
    availableModels,
    selectedModel,
    selectedBackend,
    configuredBackends,
    allowsCustomModel,
    modelCredentialMissing,
    setSelectedModel,
    getBackendForModel,
    fetchSpaceModels,
  };
}
