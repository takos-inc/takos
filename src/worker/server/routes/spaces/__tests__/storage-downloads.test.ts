import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { strFromU8, unzipSync } from "fflate";
import { Hono } from "hono";
import type { AuthenticatedRouteEnv } from "../../route-auth.ts";
import storage from "../storage.ts";

const timestamp = "2026-07-01T00:00:00.000Z";
const downloadBase = "/api/spaces/sample-team/storage";
const fileContents = new Map([
  ["archive-a", "first file"],
  ["archive-b", "nested file"],
  ["different-folder", "outside the selected folder"],
  ["different-workspace", "outside the selected workspace"],
]);

const app = new Hono<AuthenticatedRouteEnv>();
app.use("*", async (c, next) => {
  c.set("user", {
    id: "owner",
    email: "owner@example.invalid",
    name: "Owner",
    username: "owner",
    bio: null,
    picture: null,
    trust_tier: "new",
    setup_completed: true,
    created_at: timestamp,
    updated_at: timestamp,
  });
  await next();
});
app.route("/api/spaces", storage);

function storageFixture(sqlite: Database) {
  sqlite.exec(`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL, name TEXT NOT NULL,
      slug TEXT NOT NULL, description TEXT, security_posture TEXT,
      owner_account_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE account_memberships (
      account_id TEXT NOT NULL, member_id TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL
    );
    CREATE TABLE account_storage_files (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, parent_id TEXT, name TEXT NOT NULL,
      path TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, mime_type TEXT,
      r2_key TEXT, sha256 TEXT, uploaded_by_account_id TEXT, created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO accounts
      (id, type, status, name, slug, owner_account_id, created_at, updated_at)
    VALUES ('owner', 'user', 'active', 'Owner', 'owner', NULL, '${timestamp}', '${timestamp}'),
      ('ws_a', 'team', 'active', 'Sample team', 'sample-team', 'owner', '${timestamp}', '${timestamp}');
    INSERT INTO account_memberships VALUES ('ws_a', 'owner', 'owner', 'active');
  `);
  const insertFile = sqlite.prepare(`
    INSERT INTO account_storage_files
      (id, account_id, name, path, type, size, mime_type, r2_key, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const [id, workspace, path, kind, mimeType, objectKey] of [
    ["folder", "ws_a", "/release_notes", "folder", null, null],
    ["nested", "ws_a", "/release_notes/nested", "folder", null, null],
    ["file_b", "ws_a", "/release_notes/nested/β.txt", "file", null, "archive-b"],
    ["file_a", "ws_a", "/release_notes/a.txt", "file", null, "archive-a"],
    ["pending", "ws_a", "/release_notes/pending.txt", "file", null, null],
    ["sibling", "ws_a", "/releaseXnotes/a.txt", "file", null, "different-folder"],
    ["other", "ws_b", "/release_notes/a.txt", "file", null, "different-workspace"],
    ["svg_file", "ws_a", "/uploads/poc.svg", "file", "image/svg+xml", "archive-a"],
    ["svg_upper", "ws_a", "/uploads/poc2.svg", "file", "IMAGE/SVG+XML; charset=utf-8", "archive-a"],
    ["png_file", "ws_a", "/uploads/logo.png", "file", "image/png", "archive-a"],
  ] as const) {
    const size = objectKey ? fileContents.get(objectKey)!.length : 0;
    insertFile.run(
      id,
      workspace,
      path.split("/").at(-1)!,
      path,
      kind,
      size,
      mimeType,
      objectKey,
      timestamp,
      timestamp,
    );
  }

  const reads: string[] = [];
  const env = {
    DB: drizzle(sqlite),
    GIT_OBJECTS: {
      async get(key: string) {
        reads.push(key);
        const contents = fileContents.get(key);
        if (contents === undefined) return null;
        return {
          body: new Response(contents).body,
          httpMetadata: { contentType: "text/plain" },
        };
      },
    },
  } as unknown as AuthenticatedRouteEnv["Bindings"];
  return { env, reads };
}

test("mounted ZIP download reads only the requested Workspace and literal folder", async () => {
  using sqlite = new Database(":memory:");
  const { env, reads } = storageFixture(sqlite);
  const response = await app.request(
    `${downloadBase}/download-zip?path=release_notes%2F`,
    {},
    env,
  );

  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("application/zip");
  expect(response.headers.get("Content-Disposition")).toBe(
    'attachment; filename="release_notes.zip"',
  );
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-Takos-Zip-Entries")).toBe("2");
  expect(response.headers.get("X-Takos-Zip-Truncated")).toBeNull();

  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  expect(Object.entries(files).map(([path, bytes]) => [path, strFromU8(bytes)]))
    .toEqual([["a.txt", "first file"], ["nested/β.txt", "nested file"]]);
  expect(reads).toEqual(["archive-a", "archive-b"]);
});

test("mounted file download reads the stored object and returns its download headers", async () => {
  using sqlite = new Database(":memory:");
  const { env, reads } = storageFixture(sqlite);
  const response = await app.request(`${downloadBase}/download/file_a`, {}, env);

  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("text/plain");
  expect(response.headers.get("Content-Length")).toBe("10");
  expect(response.headers.get("Content-Disposition")).toBe(
    "inline; filename*=UTF-8''a.txt",
  );
  expect(response.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; sandbox",
  );
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.text()).toBe("first file");
  expect(reads).toEqual(["archive-a"]);
});

test("mounted file download forces attachment and sandbox CSP for image/svg+xml while keeping raster images inline", async () => {
  using sqlite = new Database(":memory:");
  const { env } = storageFixture(sqlite);

  for (const fileId of ["svg_file", "svg_upper"]) {
    const svgResponse = await app.request(
      `${downloadBase}/download/${fileId}`,
      {},
      env,
    );
    expect(svgResponse.status).toBe(200);
    expect(svgResponse.headers.get("Content-Disposition")).toStartWith(
      "attachment; filename*=UTF-8''",
    );
    expect(svgResponse.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox",
    );
    expect(svgResponse.headers.get("X-Content-Type-Options")).toBe("nosniff");
  }

  const pngResponse = await app.request(
    `${downloadBase}/download/png_file`,
    {},
    env,
  );
  expect(pngResponse.status).toBe(200);
  expect(pngResponse.headers.get("Content-Type")).toBe("image/png");
  expect(pngResponse.headers.get("Content-Disposition")).toBe(
    "inline; filename*=UTF-8''logo.png",
  );
  expect(pngResponse.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; sandbox",
  );
  expect(pngResponse.headers.get("X-Content-Type-Options")).toBe("nosniff");
});
