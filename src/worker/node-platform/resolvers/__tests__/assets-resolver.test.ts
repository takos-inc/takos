import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createStaticAssetsBinding,
  resolveStaticAssetsBinding,
} from "../assets-resolver.ts";

let tempRoot: string;
let assetsDir: string;
let outsideDir: string;
let savedAssetsDirEnv: string | undefined;

beforeEach(async () => {
  savedAssetsDirEnv = process.env.TAKOS_STATIC_ASSETS_DIR;
  tempRoot = await mkdtemp(join(tmpdir(), "takos-assets-resolver-"));
  assetsDir = join(tempRoot, "dist");
  outsideDir = join(tempRoot, "outside");
  await mkdir(join(assetsDir, "assets"), { recursive: true });
  await mkdir(outsideDir, { recursive: true });

  await writeFile(join(assetsDir, "index.html"), "<!doctype html><h1>Takos</h1>");
  await writeFile(join(assetsDir, "assets", "app.js"), "console.log('takos');\n");
  await writeFile(join(outsideDir, "secret.txt"), "top-secret-outside");
  await symlink(
    join(outsideDir, "secret.txt"),
    join(assetsDir, "escape-link.txt"),
  );
  await symlink(
    join(assetsDir, "assets", "app.js"),
    join(assetsDir, "inside-link.js"),
  );
  await symlink(
    join(assetsDir, "assets"),
    join(assetsDir, "dir-link"),
  );
});

afterEach(async () => {
  if (savedAssetsDirEnv === undefined) {
    delete process.env.TAKOS_STATIC_ASSETS_DIR;
  } else {
    process.env.TAKOS_STATIC_ASSETS_DIR = savedAssetsDirEnv;
  }
  await rm(tempRoot, { recursive: true, force: true });
});

test("serves valid GET and HEAD requests with MIME type, Content-Length, and nosniff", async () => {
  const assets = createStaticAssetsBinding(assetsDir);

  const rootRes = await assets.fetch(new Request("http://localhost:8787/"));
  expect(rootRes.status).toBe(200);
  expect(rootRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(rootRes.headers.get("x-content-type-options")).toBe("nosniff");
  const rootBody = await rootRes.text();
  expect(rootBody).toBe("<!doctype html><h1>Takos</h1>");
  expect(rootRes.headers.get("content-length")).toBe(
    String(Buffer.byteLength(rootBody)),
  );

  const jsGet = await assets.fetch("http://localhost:8787/assets/app.js");
  expect(jsGet.status).toBe(200);
  expect(jsGet.headers.get("content-type")).toBe(
    "application/javascript; charset=utf-8",
  );
  expect(jsGet.headers.get("x-content-type-options")).toBe("nosniff");
  const jsBody = await jsGet.text();
  expect(jsBody).toBe("console.log('takos');\n");
  expect(jsGet.headers.get("content-length")).toBe(
    String(Buffer.byteLength(jsBody)),
  );

  const jsHead = await assets.fetch(
    new Request("http://localhost:8787/assets/app.js", { method: "HEAD" }),
  );
  expect(jsHead.status).toBe(200);
  expect(jsHead.body).toBeNull();
  expect(await jsHead.text()).toBe("");
  expect(jsHead.headers.get("content-type")).toBe(
    "application/javascript; charset=utf-8",
  );
  expect(jsHead.headers.get("content-length")).toBe(
    String(Buffer.byteLength(jsBody)),
  );
  expect(jsHead.headers.get("x-content-type-options")).toBe("nosniff");

  const initHead = await assets.fetch("http://localhost:8787/", {
    method: "HEAD",
  });
  expect(initHead.status).toBe(200);
  expect(initHead.body).toBeNull();
  expect(initHead.headers.get("x-content-type-options")).toBe("nosniff");
});

test("handles directory paths safely without EISDIR errors", async () => {
  const assets = createStaticAssetsBinding(assetsDir);

  for (const path of ["/assets", "/assets/", "//", "/dir-link"]) {
    const res = await assets.fetch(`http://localhost:8787${path}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  }
});

test("enforces symlink and path traversal containment inside the assets root", async () => {
  const assets = createStaticAssetsBinding(assetsDir);

  const insideLink = await assets.fetch("http://localhost:8787/inside-link.js");
  expect(insideLink.status).toBe(200);
  expect(insideLink.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await insideLink.text()).toBe("console.log('takos');\n");

  const escapeLink = await assets.fetch("http://localhost:8787/escape-link.txt");
  expect(escapeLink.status).toBe(404);
  expect(escapeLink.headers.get("x-content-type-options")).toBe("nosniff");

  const traversal = await assets.fetch(
    "http://localhost:8787/%2e%2e/outside/secret.txt",
  );
  expect(traversal.status).toBe(404);
  expect(traversal.headers.get("x-content-type-options")).toBe("nosniff");
});

test("returns 400 Bad Request for malformed percent-encoding, NUL bytes, and invalid URLs", async () => {
  const assets = createStaticAssetsBinding(assetsDir);

  const badEncoding = await assets.fetch("http://localhost:8787/%ZZ");
  expect(badEncoding.status).toBe(400);
  expect(badEncoding.headers.get("x-content-type-options")).toBe("nosniff");

  const nulByte = await assets.fetch("http://localhost:8787/index.html%00.js");
  expect(nulByte.status).toBe(400);
  expect(nulByte.headers.get("x-content-type-options")).toBe("nosniff");

  const invalidUrl = await assets.fetch("not a valid url");
  expect(invalidUrl.status).toBe(400);
  expect(invalidUrl.headers.get("x-content-type-options")).toBe("nosniff");
});

test("rejects non-GET/HEAD methods with 405 Method Not Allowed and Allow: GET, HEAD", async () => {
  const assets = createStaticAssetsBinding(assetsDir);

  const postReq = await assets.fetch(
    new Request("http://localhost:8787/index.html", { method: "POST" }),
  );
  expect(postReq.status).toBe(405);
  expect(postReq.headers.get("allow")).toBe("GET, HEAD");
  expect(postReq.headers.get("x-content-type-options")).toBe("nosniff");

  const deleteInit = await assets.fetch("http://localhost:8787/assets/app.js", {
    method: "DELETE",
  });
  expect(deleteInit.status).toBe(405);
  expect(deleteInit.headers.get("allow")).toBe("GET, HEAD");
  expect(deleteInit.headers.get("x-content-type-options")).toBe("nosniff");
});

test("resolveStaticAssetsBinding loads directory configured by TAKOS_STATIC_ASSETS_DIR", async () => {
  process.env.TAKOS_STATIC_ASSETS_DIR = assetsDir;
  const binding = resolveStaticAssetsBinding();
  expect(binding).toBeDefined();
  const res = await binding!.fetch("http://localhost:8787/assets/app.js");
  expect(res.status).toBe(200);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
});
