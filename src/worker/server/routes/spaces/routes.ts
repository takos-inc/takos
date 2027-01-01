import { type Context, Hono } from "hono";
import { z } from "zod";
import {
  type AuthenticatedRouteEnv,
  requireSpaceAccess,
  spaceAccess,
} from "../route-auth.ts";
import { zValidator } from "../zod-validator.ts";
import {
  createWorkspace,
  deleteWorkspace,
  getOrCreatePersonalWorkspace,
  getWorkspaceModelSettings,
  listWorkspacesForUser,
  updateWorkspace,
  updateWorkspaceModel,
} from "../../../application/services/identity/spaces.ts";
import {
  chooseWorkspaceModel,
  parseWorkspaceModelBackend,
  validateSelectableWorkspaceModel,
} from "../../../application/services/identity/space-models.ts";
import {
  getModelBackend as getModelBackendForModel,
  isModelBackend,
  isModelSelectable,
  type ModelBackend,
  normalizeModelId,
  resolveDefaultModel,
  resolveExecutionModel,
  resolveModelCatalog,
} from "../../../application/services/agent/model-catalog.ts";
import { isModelCredentialMissing } from "../../../application/services/agent/agent-runtime-credentials.ts";
import { resolveHistoryTokenBudget } from "../../../application/services/agent/prompt-budget.ts";
import { getUISidebarItems } from "../../../application/services/platform/ui-extensions.ts";
import { resolveRuntimeInterfaceAuthorization } from "../../../application/services/platform/runtime-interface-authorization.ts";
import { toWorkspaceResponse } from "../../../application/services/identity/response-formatters.ts";
import { processFeaturedAppPreinstallJobs } from "../../../application/services/source/featured-apps/featured-app-preinstall-jobs.ts";
import type { PreinstallCaller } from "../../../application/services/platform/operator-preinstall-authorization.ts";
import { getDb } from "../../../infra/db/index.ts";
import { and, desc, eq, ne } from "drizzle-orm";
import { threads } from "../../../infra/db/schema.ts";
import {
  AppError,
  AuthenticationError,
  BadRequestError,
  NotFoundError,
} from "@takos/worker-platform-utils/errors";
import { logWarn } from "../../../shared/utils/logger.ts";
import {
  MAX_WORKSPACE_DESCRIPTION_CHARACTERS,
  MAX_WORKSPACE_ID_CHARACTERS,
  MAX_WORKSPACE_NAME_CHARACTERS,
} from "../../../../core/workspaces/index.ts";

const VALID_SECURITY_POSTURES = ["standard", "restricted_egress"] as const;

function resolveModelBackendAlias(
  primary?: string | null,
  alias?: string | null,
): string | undefined {
  if (!primary) return alias ?? undefined;
  if (!alias) return primary;
  return primary.trim().toLowerCase() === alias.trim().toLowerCase()
    ? primary
    : "__conflicting_model_backend__";
}

async function buildModelSettingsResponse(
  env: AuthenticatedRouteEnv["Bindings"],
  userId: string,
  model: string,
  savedBackend?: ModelBackend,
) {
  const [catalog, modelCredentialMissing] = await Promise.all([
    resolveModelCatalog(env, {
      currentModel: model,
      currentBackend: savedBackend,
    }),
    isModelCredentialMissing(env, userId),
  ]);
  const selectable = isModelSelectable(catalog, model, savedBackend);
  const fallbackDefault = resolveDefaultModel(env);
  const effectiveModel = selectable
    ? model
    : resolveExecutionModel(env, fallbackDefault.model);
  const modelBackend: ModelBackend = selectable
    ? (savedBackend ?? getModelBackendForModel(effectiveModel))
    : fallbackDefault.backend;
  return {
    ai_model: effectiveModel,
    model: effectiveModel,
    model_backend: modelBackend,
    configured_backends: [...catalog.configuredBackends],
    allows_custom_model: catalog.allowsCustomModel,
    available_models: catalog.availableModelsByBackend,
    catalog_status: catalog.status,
    model_credential_missing: modelCredentialMissing,
    token_limit: resolveHistoryTokenBudget(
      effectiveModel,
      env.MODEL_CONTEXT_WINDOWS,
    ),
  };
}

function scheduleFeaturedAppPreinstallTick(
  c: Context<AuthenticatedRouteEnv>,
  spaceId: string,
): void {
  c.executionCtx?.waitUntil(
    processFeaturedAppPreinstallJobs(c.env, {
      limit: 3,
      spaceId,
    }).catch((error) => {
      logWarn("Featured app preinstall background tick failed", {
        module: "routes/spaces",
        error: error instanceof Error ? error.message : String(error),
      });
    }),
  );
}

function preinstallCaller(c: Context<AuthenticatedRouteEnv>): PreinstallCaller {
  return {
    accountsBearer: c.get("accounts_bearer"),
    bearerPresented: /^\s*Bearer\s+/iu.test(c.req.header("Authorization") ?? ""),
  };
}

export default new Hono<AuthenticatedRouteEnv>()
  .get("/", async (c) => {
    const user = c.get("user");

    let workspaces = await listWorkspacesForUser(c.env, user.id);

    const personalWorkspace = await getOrCreatePersonalWorkspace(
      c.env,
      user.id,
      preinstallCaller(c),
    );
    if (personalWorkspace) {
      if (
        !workspaces.some((workspace) => workspace.id === personalWorkspace.id)
      ) {
        workspaces = [
          personalWorkspace,
          ...workspaces.filter(
            (workspace) => workspace.id !== personalWorkspace.id,
          ),
        ];
      }
      scheduleFeaturedAppPreinstallTick(c, personalWorkspace.id);
    }

    return c.json({ spaces: workspaces.map(toWorkspaceResponse) });
  })
  .post(
    "/",
    zValidator(
      "json",
      z.object({
        name: z.string().trim().min(1).max(MAX_WORKSPACE_NAME_CHARACTERS),
        id: z.string().trim().min(1).max(MAX_WORKSPACE_ID_CHARACTERS).regex(
          /^[A-Za-z0-9_-]+$/,
        ).optional(),
        description: z.string().max(MAX_WORKSPACE_DESCRIPTION_CHARACTERS)
          .optional(),
        installFeaturedApps: z.boolean().optional(),
      }),
    ),
    async (c) => {
      const user = c.get("user");
      const body = c.req.valid("json");

      if (!body.name || body.name.trim().length === 0) {
        throw new BadRequestError("Name is required");
      }

      try {
        const workspace = await createWorkspace(
          c.env,
          user.id,
          body.name.trim(),
          {
            id: body.id,
            description: body.description,
            installFeaturedApps: body.installFeaturedApps ?? false,
            preinstallCaller: preinstallCaller(c),
          },
        );

        return c.json({ space: toWorkspaceResponse(workspace) }, 201);
      } catch (err) {
        if (err instanceof AppError) throw err;
        const message =
          err instanceof Error ? err.message : "Failed to create space";
        throw new BadRequestError(message);
      }
    },
  )
  .get("/me", async (c) => {
    const user = c.get("user");
    if (!(await getOrCreatePersonalWorkspace(c.env, user.id, preinstallCaller(c)))) {
      throw new NotFoundError("Personal space");
    }
    scheduleFeaturedAppPreinstallTick(c, user.id);

    const access = await requireSpaceAccess(c, "me", user.id);

    return c.json({
      space: toWorkspaceResponse(access.space),
    });
  })
  .get("/:spaceId", spaceAccess(), async (c) => {
    const { space } = c.get("access");

    return c.json({
      space: toWorkspaceResponse(space),
    });
  })
  .get("/:spaceId/export", spaceAccess(), async (c) => {
    const { space } = c.get("access");

    const db = getDb(c.env.DB);

    const threadRows = await db
      .select({
        id: threads.id,
        title: threads.title,
        status: threads.status,
        updatedAt: threads.updatedAt,
      })
      .from(threads)
      .where(
        and(eq(threads.accountId, space.id), ne(threads.status, "deleted")),
      )
      .orderBy(desc(threads.updatedAt))
      .all();

    const exportedAt = new Date().toISOString();

    return c.json({
      space: toWorkspaceResponse(space),
      exported_at: exportedAt,
      threads: threadRows.map((thread) => ({
        id: thread.id,
        title: thread.title,
        status: thread.status,
        updated_at: thread.updatedAt,
        export_url: `/api/threads/${thread.id}/export`,
        method: "GET" as const,
        formats: ["markdown", "json", "pdf"] as const,
      })),
      counts: {
        threads: threadRows.length,
      },
    });
  })
  .patch(
    "/:spaceId",
    spaceAccess(),
    zValidator(
      "json",
      z
        .object({
          name: z.string().trim().min(1).max(MAX_WORKSPACE_NAME_CHARACTERS)
            .optional(),
          description: z.string().max(MAX_WORKSPACE_DESCRIPTION_CHARACTERS)
            .nullable().optional(),
          ai_model: z.string().optional(),
          ai_provider: z.string().optional(),
          model_backend: z.string().optional(),
          security_posture: z.enum(VALID_SECURITY_POSTURES).optional(),
        })
        .strict(),
    ),
    async (c) => {
      const { space } = c.get("access");
      const user = c.get("user");
      const body = c.req.valid("json");
      const modelBackend = resolveModelBackendAlias(
        body.model_backend,
        body.ai_provider,
      );

      const updates: {
        name?: string;
        description?: string | null;
        ai_model?: string;
        model_backend?: string;
        security_posture?: "standard" | "restricted_egress";
      } = {};

      if (body.name && body.name.trim().length > 0) {
        updates.name = body.name.trim();
      }
      if (body.description !== undefined) {
        updates.description = body.description;
      }

      if (body.ai_model) {
        const { model, backend } = chooseWorkspaceModel(
          await validateSelectableWorkspaceModel(
            c.env,
            body.ai_model,
            modelBackend,
          ),
          modelBackend,
        );
        updates.ai_model = model;
        updates.model_backend = backend;
      } else if (modelBackend) {
        const normalizedModelBackend = parseWorkspaceModelBackend(modelBackend);
        const currentSettings = await getWorkspaceModelSettings(
          c.env.DB,
          space.id,
        );
        const existingModel =
          normalizeModelId(currentSettings?.ai_model) ||
          resolveDefaultModel(c.env).model;
        const catalog = await resolveModelCatalog(c.env, {
          currentModel: existingModel,
          currentBackend: normalizedModelBackend,
        });
        if (!isModelSelectable(catalog, existingModel, normalizedModelBackend)) {
          throw new BadRequestError("Model backend does not match model");
        }
        updates.model_backend = normalizedModelBackend;
      }

      if (body.security_posture) {
        updates.security_posture = body.security_posture;
      }

      if (Object.keys(updates).length === 0) {
        throw new BadRequestError("No valid updates provided");
      }

      const workspace = await updateWorkspace(
        c.env.DB,
        user.id,
        space.id,
        updates,
      );
      if (!workspace) {
        throw new BadRequestError("No valid updates provided");
      }

      return c.json({ space: toWorkspaceResponse(workspace) });
    },
  )
  .get("/:spaceId/model", spaceAccess(), async (c) => {
    const { space } = c.get("access");

    const workspace = await getWorkspaceModelSettings(c.env.DB, space.id);
    const defaultChoice = resolveDefaultModel(c.env);
    const model = normalizeModelId(workspace?.ai_model) || defaultChoice.model;
    const savedBackend = isModelBackend(workspace?.model_backend)
      ? workspace.model_backend
      : undefined;
    return c.json(
      await buildModelSettingsResponse(
        c.env,
        c.get("user").id,
        model,
        savedBackend,
      ),
    );
  })
  .patch(
    "/:spaceId/model",
    spaceAccess(),
    zValidator(
      "json",
      z
        .object({
          model: z.string().optional(),
          ai_model: z.string().optional(),
          provider: z.string().optional(),
          model_backend: z.string().optional(),
        })
        .strict(),
    ),
    async (c) => {
      const { space } = c.get("access");
      const body = c.req.valid("json");

      const requestedModel = body.model || body.ai_model;
      const requestedModelBackend = resolveModelBackendAlias(
        body.model_backend,
        body.provider,
      );

      if (!requestedModel) {
        throw new BadRequestError("Model is required");
      }

      const { model, catalog, backend: modelBackend } = chooseWorkspaceModel(
        await validateSelectableWorkspaceModel(
          c.env,
          requestedModel,
          requestedModelBackend,
        ),
        requestedModelBackend,
      );

      if (
        !(await updateWorkspaceModel(
          c.env.DB,
          c.get("user").id,
          space.id,
          model,
          modelBackend,
        ))
      ) {
        throw new NotFoundError("Workspace");
      }

      return c.json({
        ai_model: model,
        model,
        model_backend: modelBackend,
        configured_backends: [...catalog.configuredBackends],
        allows_custom_model: catalog.allowsCustomModel,
        available_models: catalog.availableModelsByBackend,
        catalog_status: catalog.status,
        token_limit: resolveHistoryTokenBudget(
          model,
          c.env.MODEL_CONTEXT_WINDOWS,
        ),
      });
    },
  )
  .delete(
    "/:spaceId",
    spaceAccess(),
    async (c) => {
      const { space } = c.get("access");
      const user = c.get("user");

      if (!(await deleteWorkspace(c.env, user.id, space.id))) {
        throw new NotFoundError("Workspace");
      }

      return c.json({ success: true });
    },
  )
  .get("/:spaceId/sidebar-items", spaceAccess(), async (c) => {
    const accountsBearer = c.get("accounts_bearer");
    const oauth = (c.get as (key: string) => unknown)("oauth");
    if (
      !accountsBearer &&
      (oauth || c.req.header("Authorization")?.startsWith("Bearer "))
    ) {
      throw new AuthenticationError(
        "Takosumi runtime Interface requires workspace-bound authorization",
      );
    }
    const authorization = await resolveRuntimeInterfaceAuthorization(
      c.env,
      c.get("user").id,
      accountsBearer,
    );
    const items = await getUISidebarItems(authorization);
    return c.json({ items });
  });
