import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  buildMigrationSet,
  type MigrationSetEntry,
} from "./generate-runtime-migration-set.ts";

// Only the five reviewed source files may differ in the Edge bootstrap.
// No parsing, rewriting, or re-signing arbitrary third-party migrations.
const repairs = new Map<string, { digest: string; empty: string[] }>([
  [
    "0015_deployments_service_id.sql",
    {
      digest:
        "41b6b65c247fe09e9f46e389f620572fe33fc71457129c7ddc245c425caad2e3",
      empty: ["deployments"],
    },
  ],
  [
    "0016_workers_deployments_fk_repair.sql",
    {
      digest:
        "02577b612145fa205be6db2da16298a75d853f0fbe1a43aba3cd26c272844ce7",
      empty: ["workers"],
    },
  ],
  [
    "0017_deployment_events_deployments_fk_repair.sql",
    {
      digest:
        "c28905963f544200597d72769e2a5ab05ce7521d1fdfe52df70b6ef8369d9b79",
      empty: ["deployment_events"],
    },
  ],
  [
    "0019_service_side_columns.sql",
    {
      digest:
        "1a4d04bfdad951e0b39e69f2c1e2d84d80b6ef807ac145fa5859daa2cff3c0c3",
      empty: [
        "common_env_reconcile_jobs",
        "custom_domains",
        "managed_takos_tokens",
      ],
    },
  ],
  [
    "0055_repair_service_fk_rename_artifacts.sql",
    {
      digest:
        "1e908dd795c6c9b1e76308eff24d94e227a8d697b57880cbfd2bce645efcf833",
      empty: [
        "apps",
        "common_env_audit_logs",
        "mcp_servers",
        "service_runtime_settings",
        "service_mcp_endpoints",
        "service_runtime_flags",
        "service_runtime_limits",
      ],
    },
  ],
]);

const hash = (input: string) =>
  createHash("sha256").update(input).digest("hex");

function replaceOnce(
  sql: string,
  original: string,
  replacement: string,
): string {
  if (
    sql.indexOf(original) === -1 ||
    sql.indexOf(original) !== sql.lastIndexOf(original)
  )
    throw new Error("Edge bootstrap SQL does not match the reviewed statement");
  return sql.replace(original, replacement);
}

// Renaming the old parent first would retarget three child FKs to a table
// which is subsequently dropped. Swap the replacement into the original name.
function preserveSettingsParent(sql: string): string {
  const parent = '"service_runtime_settings"';
  const old = '"service_runtime_settings__old_service_fk_repair"';
  const next = '"__edge_new_service_runtime_settings"';
  for (const [from, to] of [
    ["DROP TABLE IF EXISTS " + old + ";", ""],
    ["ALTER TABLE " + parent + " RENAME TO " + old + ";", ""],
    ["CREATE TABLE " + parent + " (", "CREATE TABLE " + next + " ("],
    ["INSERT INTO " + parent + " (", "INSERT INTO " + next + " ("],
    ["FROM " + old + ";", "FROM " + parent + ";"],
    [
      "DROP TABLE " + old + ";",
      "DROP TABLE " +
        parent +
        ";\nALTER TABLE " +
        next +
        " RENAME TO " +
        parent +
        ";",
    ],
  ] as const)
    sql = replaceOnce(sql, from, to);
  return sql;
}

export function edgeBootstrapSql(entry: MigrationSetEntry): string {
  const repair = repairs.get(entry.name);
  if (!repair) return entry.sql;
  if (
    hash(entry.sql) !== repair.digest ||
    entry.sha256 !== "sha256:" + repair.digest
  )
    throw new Error("Unreviewed Edge migration " + entry.name);

  const guard = [
    "PRAGMA defer_foreign_keys = ON;",
    'CREATE TABLE "__edge_bootstrap_guard" (has_rows INTEGER NOT NULL CHECK (has_rows = 0));',
    'INSERT INTO "__edge_bootstrap_guard" SELECT ' +
      repair.empty
        .map((table) => 'EXISTS (SELECT 1 FROM "' + table + '")')
        .join(" OR ") +
      ";",
    'DROP TABLE "__edge_bootstrap_guard";',
  ].join("\n");
  let sql = replaceOnce(entry.sql, "PRAGMA foreign_keys=OFF;", guard);
  sql = replaceOnce(sql, "PRAGMA foreign_key_check;", "");
  sql = replaceOnce(sql, "PRAGMA foreign_keys=ON;", "");
  if (entry.name === "0055_repair_service_fk_rename_artifacts.sql")
    sql = preserveSettingsParent(sql);
  return sql.trimEnd() + "\n";
}

export async function buildEdgeBootstrap(baseUrl: string) {
  const base = new URL(baseUrl);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !base.pathname.endsWith("/") ||
    base.href !== baseUrl
  )
    throw new Error(
      "Expected a canonical HTTPS artifact directory ending in /",
    );
  const { entries } = await buildMigrationSet();
  const files = new Map<string, string>();
  for (const entry of entries) files.set(entry.name, edgeBootstrapSql(entry));
  for (const name of repairs.keys()) {
    if (!files.has(name)) throw new Error("Missing reviewed migration " + name);
  }
  const manifest =
    JSON.stringify(
      {
        files: Array.from(files, ([path, sql]) => ({
          path,
          url: new URL("migrations/" + path, base).href,
          sha256: hash(sql),
          mediaType: "application/sql",
        })),
      },
      null,
      2,
    ) + "\n";
  return { files, manifest, sha256: hash(manifest) };
}

export async function writeEdgeBootstrap(output: string, baseUrl: string) {
  if (!isAbsolute(output))
    throw new Error("Expected an absolute new directory");
  const candidate = await buildEdgeBootstrap(baseUrl);
  await mkdir(output, { recursive: false });
  const directory = join(output, "migrations");
  await mkdir(directory);
  for (const [name, sql] of candidate.files) {
    await writeFile(join(directory, name), sql, { flag: "wx" });
  }
  await writeFile(join(output, "schema-manifest.json"), candidate.manifest, {
    flag: "wx",
  });
  return { files: candidate.files.size, sha256: candidate.sha256 };
}

if (import.meta.main) {
  const [directory, base, ...extra] = process.argv.slice(2);
  if (!directory || !base || extra.length)
    throw new Error(
      "Usage: bun scripts/edge-bootstrap.ts <new-absolute-directory> <immutable-https-base/>",
    );
  console.log(JSON.stringify(await writeEdgeBootstrap(directory, base)));
}
