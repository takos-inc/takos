import { test } from "bun:test";
import { assertEquals, assertRejects, assertStringIncludes } from "@takos/test/assert";

import { CapabilityRegistry } from "../../capability-registry.ts";
import type { CapabilityDescriptor } from "../../capability-types.ts";
import { ToolExecutor } from "../../executor.ts";
import { buildPerRunCapabilityRegistry } from "../../executor-utils.ts";
import type { ToolResolver } from "../../resolver.ts";
import type {
  RegisteredTool,
  ToolContext,
  ToolDefinition,
} from "../../tool-definitions.ts";
import { parseToolAllowlist } from "../../tool-permission.ts";
import { TOOLBOX, toolboxHandler } from "../discovery.ts";

test("toolbox search hides router tools and points agents back to toolbox", async () => {
  const registry = new CapabilityRegistry();
  registry.registerAll(
    [
      {
        id: "tool:toolbox",
        kind: "tool",
        namespace: "discovery",
        name: "toolbox",
        summary: "Tool router.",
        tags: ["discovery"],
        family: "discovery.toolbox",
        risk_level: "medium",
        side_effects: true,
        source: "custom",
        discoverable: true,
        selectable: true,
      },
      {
        id: "skill:research-brief",
        kind: "skill",
        namespace: "web",
        name: "Research Brief",
        summary: "Research workflow manual.",
        instructions: "Gather facts before concluding.",
        tags: ["research", "sources"],
        triggers: ["research"],
        family: "skill.research",
        risk_level: "none",
        side_effects: false,
        source: "managed_skill",
        discoverable: true,
        selectable: false,
      },
      {
        id: "tool:sheet_create",
        kind: "tool",
        namespace: "mcp",
        name: "sheet_create",
        summary: "Create a spreadsheet.",
        tags: ["mcp", "mcp.excel-mcp", "sheet"],
        family: "mcp.excel-mcp",
        risk_level: "low",
        side_effects: true,
        source: "mcp",
        discoverable: true,
        selectable: true,
      },
    ] satisfies CapabilityDescriptor[],
  );

  const output = JSON.parse(
    await toolboxHandler(
      { action: "search", query: "spreadsheet research", limit: 3 },
      { capabilityRegistry: registry } as ToolContext,
    ),
  );

  assertEquals(
    output.results.some((result: { name: string }) =>
      result.name === "sheet_create"
    ),
    true,
  );
  assertEquals(
    output.results.some((result: { kind: string }) => result.kind === "manual"),
    true,
  );
  assertEquals(
    output.results.some((result: { name: string }) =>
      result.name === "toolbox"
    ),
    false,
  );
  assertStringIncludes(output.hint, "toolbox action=describe");
  assertStringIncludes(output.hint, "action=call");
});

test("toolbox describe returns manual instructions for skill descriptors", async () => {
  const registry = new CapabilityRegistry();
  registry.register({
    id: "skill:research-brief",
    kind: "skill",
    namespace: "web",
    name: "Research Brief",
    summary: "Research workflow manual.",
    instructions: "Gather facts before concluding.",
    recommended_tools: ["web_fetch"],
    output_modes: ["chat"],
    durable_output_hints: ["artifact"],
    tags: ["research"],
    triggers: ["research"],
    family: "skill.research",
    risk_level: "none",
    side_effects: false,
    source: "managed_skill",
    discoverable: true,
    selectable: false,
  });

  const output = JSON.parse(
    await toolboxHandler(
      { action: "describe", tool_name: "research-brief" },
      {
        capabilityRegistry: registry,
        _toolExecutor: {
          getAvailableTools: () => [],
          execute: async () => ({ output: "" }),
        },
      } as unknown as ToolContext,
    ),
  );

  assertEquals(output.tools, []);
  assertEquals(output.manuals[0].kind, "manual");
  assertEquals(output.manuals[0].recommended_tools, ["web_fetch"]);
  assertStringIncludes(output.manuals[0].instructions, "Gather facts");
});

test("toolbox describe returns full schemas for discovered tools", async () => {
  const tools: ToolDefinition[] = [
    {
      name: "slide_create",
      description: "Create a slide deck.",
      category: "mcp",
      namespace: "mcp",
      family: "mcp.slide-mcp",
      risk_level: "low",
      side_effects: true,
      parameters: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "Slide deck title.",
          },
        },
        required: ["title"],
      },
    },
  ];

  const output = JSON.parse(
    await toolboxHandler(
      { action: "describe", tool_names: ["slide_create", "missing_tool"] },
      {
        _toolExecutor: {
          getAvailableTools: () => tools,
          execute: async () => ({ output: "" }),
        },
      } as unknown as ToolContext,
    ),
  );

  assertEquals(output.tools[0].name, "slide_create");
  assertEquals(output.tools[0].available, true);
  assertEquals(output.tools[0].parameters.required, ["title"]);
  assertEquals(output.tools[1], { name: "missing_tool", available: false });
  assertStringIncludes(output.hint, "toolbox action=call");
});

test("toolbox call executes non-router tools", async () => {
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];

  const output = await toolboxHandler(
    {
      action: "call",
      tool_name: "slide_create",
      arguments: { title: "Quarterly Review" },
    },
    {
      _toolExecutor: {
        getAvailableTools: () => [{
          name: "slide_create",
          description: "Create a slide deck.",
          category: "mcp",
          parameters: { type: "object", properties: {} },
        }],
        execute: async (
          call: { name: string; arguments: Record<string, unknown> },
        ) => {
          calls.push({ name: call.name, arguments: call.arguments });
          return { output: JSON.stringify({ ok: true }) };
        },
      },
    } as unknown as ToolContext,
  );

  assertEquals(JSON.parse(output), { ok: true });
  assertEquals(calls, [
    { name: "slide_create", arguments: { title: "Quarterly Review" } },
  ]);
});

test("toolbox call rejects tools outside the available catalog", async () => {
  await assertRejects(
    () =>
      toolboxHandler(
        {
          action: "call",
          tool_name: "missing_tool",
          arguments: {},
        },
        {
          _toolExecutor: {
            getAvailableTools: () => [],
            execute: async () => ({ output: "" }),
          },
        } as unknown as ToolContext,
      ),
    Error,
    "not in the available tool catalog",
  );
});

test("toolbox call rejects tools missing capability descriptors when registry is attached", async () => {
  const registry = new CapabilityRegistry();
  await assertRejects(
    () =>
      toolboxHandler(
        {
          action: "call",
          tool_name: "slide_create",
          arguments: {},
        },
        {
          capabilityRegistry: registry,
          _toolExecutor: {
            getAvailableTools: () => [{
              name: "slide_create",
              description: "Create a slide deck.",
              category: "mcp",
              parameters: { type: "object", properties: {} },
            }],
            execute: async () => ({ output: "" }),
          },
        } as unknown as ToolContext,
      ),
    Error,
    "missing a capability descriptor",
  );
});

test("toolbox search, describe, and call enforce TAKOS_AGENT_TOOL_ALLOWLIST via ToolExecutor", async () => {
  const executed: string[] = [];
  const allowedTool: RegisteredTool = {
    custom: true,
    definition: {
      name: "allowed_tool",
      description: "Safe allowlisted tool.",
      category: "space",
      family: "space.safe",
      risk_level: "low",
      side_effects: false,
      parameters: { type: "object", properties: {} },
    },
    handler: async () => {
      executed.push("allowed_tool");
      return JSON.stringify({ ok: true, tool: "allowed_tool" });
    },
  };
  const excludedTool: RegisteredTool = {
    custom: true,
    definition: {
      name: "web_fetch",
      description: "Excluded network tool.",
      category: "web",
      namespace: "web",
      family: "web.fetch",
      risk_level: "high",
      side_effects: false,
      parameters: { type: "object", properties: {} },
    },
    handler: async () => {
      executed.push("web_fetch");
      return JSON.stringify({ ok: true, tool: "web_fetch" });
    },
  };
  const toolboxRegistered: RegisteredTool = {
    custom: true,
    definition: TOOLBOX,
    handler: toolboxHandler,
  };
  const allTools = new Map<string, RegisteredTool>([
    [TOOLBOX.name, toolboxRegistered],
    [allowedTool.definition.name, allowedTool],
    [excludedTool.definition.name, excludedTool],
  ]);

  const resolver = {
    getAvailableTools: () => Array.from(allTools.values()).map((t) => t.definition),
    resolve: (name: string) => allTools.get(name),
    mcpFailedServers: [],
  } as unknown as ToolResolver;

  const context: ToolContext = {
    spaceId: "space_1",
    threadId: "thread_1",
    runId: "run_1",
    userId: "user_1",
    toolPolicyTier: "owner",
    capabilities: ["egress.http", "storage.read"],
    toolAllowlist: parseToolAllowlist("toolbox, allowed_tool"),
    env: { TAKOS_AGENT_TOOL_ALLOWLIST: "toolbox, allowed_tool" } as ToolContext["env"],
    db: {} as ToolContext["db"],
  };

  const executor = new ToolExecutor(resolver, context);
  context.capabilityRegistry = buildPerRunCapabilityRegistry(executor, []);
  context._toolExecutor = executor;

  // Excluded tool is hidden from getAvailableTools(), search, and describe.
  assertEquals(
    executor.getAvailableTools().map((tool) => tool.name).sort(),
    ["allowed_tool", "toolbox"],
  );
  const searchResult = JSON.parse(
    await toolboxHandler({ action: "search", query: "network web_fetch safe" }, context),
  );
  assertEquals(
    searchResult.results.some((r: { name: string }) => r.name === "web_fetch"),
    false,
  );
  assertEquals(
    searchResult.results.some((r: { name: string }) => r.name === "allowed_tool"),
    true,
  );
  const describeResult = JSON.parse(
    await toolboxHandler({ action: "describe", tool_names: ["web_fetch", "allowed_tool"] }, context),
  );
  assertEquals(describeResult.tools[0], { name: "web_fetch", available: false });
  assertEquals(describeResult.tools[1].name, "allowed_tool");
  assertEquals(describeResult.tools[1].available, true);

  // Excluded tool cannot be invoked via toolbox action=call or direct executor.execute().
  await assertRejects(
    () =>
      toolboxHandler(
        { action: "call", tool_name: "web_fetch", arguments: {} },
        context,
      ),
    Error,
    "not in the available tool catalog",
  );
  const directBlocked = await executor.execute({
    id: "direct_blocked",
    name: "web_fetch",
    arguments: {},
  });
  assertEquals(directBlocked.error, "tool_not_permitted: web_fetch");

  // Positive control: allowlisted tool executes normally via toolbox action=call.
  const allowedOutput = await toolboxHandler(
    { action: "call", tool_name: "allowed_tool", arguments: {} },
    context,
  );
  assertEquals(JSON.parse(allowedOutput), { ok: true, tool: "allowed_tool" });
  assertEquals(executed, ["allowed_tool"]);
});
