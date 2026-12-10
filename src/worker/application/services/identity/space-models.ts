import type { SqlDatabaseBinding } from "../../../shared/types/bindings.ts";
import { updateSqlWorkspaceModelSettings } from "../../../adapters/workspaces/index.ts";
import { BadRequestError } from "@takos/worker-platform-utils/errors";
import {
  getModelBackend,
  isModelSelectable,
  MODEL_BACKENDS,
  type ModelBackend,
  type ModelCatalog,
  normalizeModelId,
  resolveModelCatalog,
} from "../agent/model-catalog.ts";

export { getWorkspaceModelSettings, spaceModelDeps } from "./space-crud-read.ts";

interface SelectableWorkspaceModel {
  model: string;
  backend: ModelBackend;
  catalog: ModelCatalog;
}

export function parseWorkspaceModelBackend(input: string): ModelBackend {
  const backend = input.toLowerCase().trim() as ModelBackend;
  if (!MODEL_BACKENDS.includes(backend)) {
    throw new BadRequestError("Invalid model backend");
  }
  return backend;
}

export async function validateSelectableWorkspaceModel(
  env: Parameters<typeof resolveModelCatalog>[0],
  requestedModel: string,
  requestedBackend?: string,
): Promise<SelectableWorkspaceModel> {
  const model = normalizeModelId(requestedModel);
  if (!model) {
    throw new BadRequestError("Invalid model");
  }
  const explicitBackend = requestedBackend
    ? parseWorkspaceModelBackend(requestedBackend)
    : undefined;
  const catalog = await resolveModelCatalog(env, {
    currentModel: model,
    currentBackend: explicitBackend,
  });

  const targetBackend = explicitBackend ??
    MODEL_BACKENDS.find((candidate) =>
      catalog.availableModelsByBackend[candidate].some(
        (opt) => opt.id === model && !opt.disabled,
      ) &&
      (catalog.configuredBackends.length === 0 ||
        catalog.configuredBackends.includes(candidate)),
    ) ??
    getModelBackend(model);

  if (!isModelSelectable(catalog, model, targetBackend)) {
    throw new BadRequestError("Model is not available");
  }
  return { model, backend: targetBackend, catalog };
}

export function chooseWorkspaceModel(
  selection: SelectableWorkspaceModel,
  requestedBackend?: string,
): SelectableWorkspaceModel {
  if (!requestedBackend) {
    return selection;
  }
  const backend = parseWorkspaceModelBackend(requestedBackend);
  if (!isModelSelectable(selection.catalog, selection.model, backend)) {
    throw new BadRequestError("Model is not available for selected backend");
  }
  return { ...selection, backend };
}

export async function updateWorkspaceModel(
  db: SqlDatabaseBinding,
  principalId: string,
  spaceId: string,
  model: string,
  modelBackend: string,
): Promise<boolean> {
  return await updateSqlWorkspaceModelSettings(db, principalId, spaceId, {
    model,
    backend: modelBackend,
    updatedAt: new Date().toISOString(),
  });
}
