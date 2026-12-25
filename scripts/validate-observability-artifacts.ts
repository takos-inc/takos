#!/usr/bin/env -S bun
import * as runtime from "./runtime.ts";

const dashboardDir = 'deploy/observability/grafana';
const costDashboardPath = `${dashboardDir}/takos-cost-attribution.json`;
const costRunbookPath = parseOptionalFlagValue(runtime.args, '--cost-runbook');

const dashboardFiles: string[] = [];
for (const entry of runtime.readDirSync(dashboardDir)) {
  if (entry.isFile && entry.name.endsWith('.json')) {
    dashboardFiles.push(`${dashboardDir}/${entry.name}`);
  }
}

if (!dashboardFiles.includes(costDashboardPath)) {
  fail(`missing required dashboard: ${costDashboardPath}`);
}

for (const path of dashboardFiles.toSorted()) {
  validateDashboard(path);
}

if (costRunbookPath !== undefined) {
  if (!exists(costRunbookPath)) {
    fail(`missing explicitly requested cost runbook: ${costRunbookPath}`);
  }
  const runbook = runtime.readTextFileSync(costRunbookPath);
  for (
    const expected of [
      'deploy/observability/grafana/takos-cost-attribution.json',
      'takos_cloud_spend_cents_total',
      'takos_billing_usage_cost_cents_total',
      'takos_app_usage_units_total',
      'takosumi/docs/reference/cost-attribution.md',
    ]
  ) {
    if (!runbook.includes(expected)) {
      fail(`${costRunbookPath} must mention ${expected}`);
    }
  }
  console.log(`Validated cost runbook: ${costRunbookPath}`);
}

console.log(`Validated ${dashboardFiles.length} observability dashboard(s)`);

function parseOptionalFlagValue(
  args: readonly string[],
  flag: string,
): string | undefined {
  let value: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === flag) {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) {
        fail(`${flag} requires a file path`);
      }
      value = next;
      i += 1;
      continue;
    }
    if (arg.startsWith(`${flag}=`)) {
      const next = arg.slice(flag.length + 1);
      if (!next) {
        fail(`${flag} requires a non-empty file path`);
      }
      value = next;
      continue;
    }
    fail(`unknown argument: ${arg}`);
  }
  return value;
}

function validateDashboard(path: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(runtime.readTextFileSync(path));
  } catch (error) {
    fail(
      `${path}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!isRecord(parsed)) fail(`${path}: dashboard must be a JSON object`);
  assertNonEmptyString(path, parsed, 'uid');
  assertNonEmptyString(path, parsed, 'title');

  const panels = parsed.panels;
  if (!Array.isArray(panels) || panels.length === 0) {
    fail(`${path}: dashboard must define at least one panel`);
  }

  const templating = parsed.templating;
  if (!isRecord(templating) || !Array.isArray(templating.list)) {
    fail(`${path}: dashboard must define templating.list`);
  }

  const hasPrometheusDatasource = templating.list.some((item) =>
    isRecord(item) && item.name === 'DS_PROMETHEUS' &&
    item.type === 'datasource' && item.query === 'prometheus'
  );
  if (!hasPrometheusDatasource) {
    fail(`${path}: dashboard must define DS_PROMETHEUS datasource variable`);
  }

  for (const panel of panels) {
    if (!isRecord(panel)) fail(`${path}: panel must be a JSON object`);
    assertNonEmptyString(path, panel, 'title');
    if (!Array.isArray(panel.targets) || panel.targets.length === 0) {
      fail(`${path}: panel "${panel.title}" must define targets`);
    }
    for (const target of panel.targets) {
      if (!isRecord(target)) {
        fail(`${path}: panel "${panel.title}" target must be an object`);
      }
      assertNonEmptyString(path, target, 'expr');
      assertNonEmptyString(path, target, 'refId');
    }
  }
}

function assertNonEmptyString(
  path: string,
  object: Record<string, unknown>,
  key: string,
): void {
  if (typeof object[key] !== 'string' || object[key].trim().length === 0) {
    fail(`${path}: ${key} must be a non-empty string`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exists(path: string): boolean {
  try {
    runtime.statSync(path);
    return true;
  } catch (error) {
    if (error instanceof runtime.errors.NotFound) return false;
    throw error;
  }
}

function fail(message: string): never {
  console.error(message);
  runtime.exit(1);
}
