/**
 * In-process Workspace skill resolution and prompt rendering for the pure
 * JS/TS agent loop.
 *
 * Evaluates activated managed & custom skills directly against the current
 * tool catalog, MCP servers, and templates, sanitizes custom skill content
 * against prompt injection, and renders the active skill system block.
 */

import type { Env } from "../../../shared/types/index.ts";
import { logWarn } from "../../../shared/utils/logger.ts";
import { listMcpServers } from "../platform/mcp.ts";
import { listSkillTemplates } from "../skills/skill-templates.ts";
import type { AgentMessage } from "./agent-models.ts";
import { sanitizeSkillContent } from "./injection-detector.ts";
import {
  evaluateSkillAvailability,
  resolveSkillPlanForRun,
  type SkillContext,
} from "./skills.ts";

const MAX_SKILL_NAME_LENGTH = 200;
const MAX_SKILL_INSTRUCTIONS_LENGTH = 50_000;

export interface LoadedSkillContext {
  readonly manualCount: number;
  readonly renderedContext: string | null;
}

/**
 * Filter available skills and render their instructions as an active
 * Workspace skills context section. Custom skills are sanitized through
 * `sanitizeSkillContent` to mitigate prompt-injection payloads.
 */
export function renderAvailableSkillContext(
  skills: readonly SkillContext[],
  options: {
    readonly availableToolNames: readonly string[];
    readonly availableMcpServerNames: readonly string[];
    readonly availableTemplateIds: readonly string[];
    readonly spaceId?: string;
  },
): LoadedSkillContext {
  const availabilityCtx = {
    availableToolNames: [...options.availableToolNames],
    availableMcpServerNames: [...options.availableMcpServerNames],
    availableTemplateIds: [...options.availableTemplateIds],
  };

  const sections: string[] = [];
  let manualCount = 0;

  for (const skill of skills) {
    const evaluated = evaluateSkillAvailability(skill, availabilityCtx);
    if (evaluated.availability === "unavailable") continue;
    manualCount += 1;

    const rawInstructions = skill.instructions.trim();
    if (!rawInstructions) continue;

    const isCustom = skill.source === "custom";
    const safeName = isCustom
      ? sanitizeSkillContent(
          skill.name,
          MAX_SKILL_NAME_LENGTH,
          `${skill.id.slice(0, 20)}.name`,
          options.spaceId,
        )
      : skill.name.trim();
    const safeInstructions = isCustom
      ? sanitizeSkillContent(
          rawInstructions,
          MAX_SKILL_INSTRUCTIONS_LENGTH,
          `${skill.id.slice(0, 20)}.instructions`,
          options.spaceId,
        )
      : rawInstructions;

    if (!safeInstructions) continue;
    sections.push(`## ${safeName} (${skill.id})\n${safeInstructions}`);
  }

  if (sections.length === 0) {
    return { manualCount, renderedContext: null };
  }

  return {
    manualCount,
    renderedContext: `Active Workspace skills supplied by Takos Worker:\n\n${sections.join("\n\n")}`,
  };
}

/**
 * Load and render active Workspace skills in-process for a single run.
 * Non-fatal: returns empty context on skill-lookup error so the run can still
 * proceed with the core system prompt.
 */
export async function loadInProcessSkillContext(input: {
  readonly env: Env;
  readonly runId: string;
  readonly threadId: string;
  readonly spaceId: string;
  readonly agentType: string;
  readonly history: readonly AgentMessage[];
  readonly availableToolNames: readonly string[];
}): Promise<LoadedSkillContext> {
  try {
    const [plan, mcpServers] = await Promise.all([
      resolveSkillPlanForRun(input.env.DB, {
        runId: input.runId,
        threadId: input.threadId,
        spaceId: input.spaceId,
        agentType: input.agentType || "default",
        history: [...input.history],
        availableToolNames: [...input.availableToolNames],
      }),
      listMcpServers(input.env.DB, input.spaceId),
    ]);

    return renderAvailableSkillContext(plan.activatedSkills, {
      availableToolNames: input.availableToolNames,
      availableMcpServerNames: mcpServers
        .filter((server) => server.enabled)
        .map((server) => server.name),
      availableTemplateIds: listSkillTemplates().map((template) => template.id),
      spaceId: input.spaceId,
    });
  } catch (error) {
    logWarn("In-process skill context resolution failed; continuing without skills", {
      module: "services/agent/agent-skills-context",
      runId: input.runId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { manualCount: 0, renderedContext: null };
  }
}
