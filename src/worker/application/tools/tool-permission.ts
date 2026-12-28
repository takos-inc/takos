/**
 * Permission checks for tool execution.
 *
 * Centralises capability gating and compatibility filtering for historical
 * tool-policy tiers. Tiers do not represent Workspace membership authority.
 */

import type { ToolContext, ToolDefinition } from "./tool-definitions.ts";
import {
  canLegacyToolPolicyTierAccessTool,
  filterToolsForLegacyPolicyTier,
} from "./tool-policy.ts";
import { ErrorCodes, ToolError } from "./tool-error-classifier.ts";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Parse comma-separated `TAKOS_AGENT_TOOL_ALLOWLIST` into an exact-name set (`null` = unrestricted). */
export function parseToolAllowlist(
  raw: string | undefined,
): ReadonlySet<string> | null {
  if (!raw || !raw.trim()) return null;
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0 || entries.includes("*")) return null;
  return new Set(entries);
}

/** Check whether a tool name is permitted by the deployment allowlist. */
export function isToolPermittedByAllowlist(
  toolName: string,
  allowlist: ReadonlySet<string> | null | undefined,
): boolean {
  if (!allowlist) return true;
  return allowlist.has(toolName);
}

/** Resolve the effective deployment allowlist from ToolContext. */
export function resolveContextToolAllowlist(
  context: Pick<ToolContext, "toolAllowlist"> & {
    env?: { TAKOS_AGENT_TOOL_ALLOWLIST?: string };
  },
): ReadonlySet<string> | null {
  if (context.toolAllowlist !== undefined) {
    return context.toolAllowlist;
  }
  return parseToolAllowlist(context.env?.TAKOS_AGENT_TOOL_ALLOWLIST);
}

/** Read the capabilities authored on the tool definition itself. */
export function getAllRequiredCapabilities(tool: {
  required_capabilities?: string[];
}): string[] {
  return Array.from(new Set(tool.required_capabilities || []));
}

/** Apply a historical tool definition's compatibility-tier filter. */
export function canLegacyToolPolicyTierAccessExposedTool(
  policyTier: ToolContext["toolPolicyTier"],
  tool: { required_tool_policy_tiers?: string[] },
): boolean {
  if (
    !tool.required_tool_policy_tiers ||
    tool.required_tool_policy_tiers.length === 0
  ) {
    return true;
  }
  if (!policyTier) {
    return false;
  }
  return tool.required_tool_policy_tiers.includes(policyTier);
}

/** Check whether the granted capabilities cover all that the tool requires. */
export function canUseToolCapabilities(
  capabilities: readonly string[],
  tool: { name: string; required_capabilities?: string[] },
): boolean {
  const granted = new Set(capabilities);
  return getAllRequiredCapabilities(tool).every((cap) => granted.has(cap));
}

// ---------------------------------------------------------------------------
// Composite check used during execution
// ---------------------------------------------------------------------------

/**
 * Run all permission checks for a single tool call.
 *
 * Throws a `ToolError` with `ErrorCodes.PERMISSION_DENIED` when access is not
 * allowed. Returns normally when the call is permitted.
 */
export function assertToolPermission(
  toolName: string,
  toolDefinition: ToolDefinition,
  context: Pick<ToolContext, "toolPolicyTier" | "capabilities" | "toolAllowlist"> & {
    env?: { TAKOS_AGENT_TOOL_ALLOWLIST?: string };
  },
): void {
  const allowlist = resolveContextToolAllowlist(context);
  if (!isToolPermittedByAllowlist(toolName, allowlist)) {
    throw new ToolError(
      `Permission denied for tool "${toolName}": tool is not permitted by TAKOS_AGENT_TOOL_ALLOWLIST`,
      ErrorCodes.PERMISSION_DENIED,
    );
  }

  if (
    context.toolPolicyTier &&
    !canLegacyToolPolicyTierAccessTool(
      context.toolPolicyTier,
      toolDefinition,
    )
  ) {
    throw new ToolError(
      `Permission denied for tool "${toolName}": legacy tool-policy tier "${context.toolPolicyTier}" cannot use this operation`,
      ErrorCodes.PERMISSION_DENIED,
    );
  }

  if (
    !canLegacyToolPolicyTierAccessExposedTool(
      context.toolPolicyTier,
      toolDefinition,
    )
  ) {
    throw new ToolError(
      `Permission denied for tool "${toolName}": legacy tool-policy tier "${context.toolPolicyTier}" is not allowed`,
      ErrorCodes.PERMISSION_DENIED,
    );
  }

  const requiredCapabilities = getAllRequiredCapabilities(toolDefinition);
  if (requiredCapabilities.length > 0) {
    const granted = new Set(context.capabilities || []);
    const missing = requiredCapabilities.filter((cap) => !granted.has(cap));
    if (missing.length > 0) {
      throw new ToolError(
        `Permission denied for tool "${toolName}": missing capabilities: ${missing.join(
          ", ",
        )}`,
        ErrorCodes.PERMISSION_DENIED,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Filtering for getAvailableTools
// ---------------------------------------------------------------------------

/** Filter tools by compatibility-tier metadata, granted capabilities, and deployment allowlist. */
export function filterAccessibleTools(
  tools: ToolDefinition[],
  policyTier: ToolContext["toolPolicyTier"],
  capabilities: readonly string[],
  allowlist?: ReadonlySet<string> | null,
): ToolDefinition[] {
  return filterToolsForLegacyPolicyTier(tools, policyTier)
    .filter((tool) =>
      canLegacyToolPolicyTierAccessExposedTool(policyTier, tool)
    )
    .filter((tool) => canUseToolCapabilities(capabilities, tool))
    .filter((tool) => isToolPermittedByAllowlist(tool.name, allowlist));
}
