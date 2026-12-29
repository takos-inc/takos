import { expect, test } from "bun:test";

import {
  canonicalGitModuleDiscoveryKey,
  canonicalStoreModulePath,
  listTcsStoreListings,
} from "../tcs-store-client.ts";

const localized = (text: string) => ({ ja: text, en: text });

function listing(
  scope: string,
  slug: string,
  git: string,
  path?: string,
  extraSource: Record<string, unknown> = {},
) {
  return {
    id: `${scope}/${slug}`,
    scope,
    slug,
    source: { git, ...(path === undefined ? {} : { path }), ...extraSource },
    suggestedName: slug,
    name: localized(slug),
    description: localized(`description ${slug}`),
    badge: localized("Installable"),
    category: "developer",
    tags: ["source"],
    createdAt: "2026-08-21T00:00:00.000Z",
    updatedAt: "2026-08-21T00:00:00.000Z",
  };
}

function response(items: readonly unknown[], nextCursor?: string): Response {
  return Response.json({ items, ...(nextCursor ? { nextCursor } : {}) });
}

test("TCS v2 discovery uses the official read API and preserves a module hint separately", async () => {
  const requests: Request[] = [];
  const storage = listing(
    "tako",
    "takos-storage",
    "https://github.com/takos-inc/takos-storage.git",
    "deploy/takoform-edge-v2",
  );
  const result = await listTcsStoreListings(
    {},
    { query: "storage", category: "storage", limit: 10 },
    async (input, init) => {
      requests.push(new Request(input, init));
      return response([{ ...storage, category: "storage" }]);
    },
  );

  expect(requests).toHaveLength(1);
  expect(requests[0]?.url).toBe(
    "https://store.takosumi.com/tcs/v2/listings?limit=100&sort=updated&locale=en",
  );
  expect(requests[0]?.headers.get("authorization")).toBeNull();
  expect(result).toEqual({
    warnings: [],
    partial: false,
    hasMore: false,
    items: [{
      ...storage,
      source: {
        git: "https://github.com/takos-inc/takos-storage",
        path: "deploy/takoform-edge-v2",
      },
      storeOrigin: "https://store.takosumi.com",
      category: "storage",
    }],
  });
  expect(result.items[0]?.source.git).toBe(
    "https://github.com/takos-inc/takos-storage",
  );
  expect(result.items[0]?.source.path).toBe("deploy/takoform-edge-v2");
  expect(result.items[0]).not.toHaveProperty("ref");
  expect(result.items[0]).not.toHaveProperty("installConfigId");
});

test("TCS discovery follows nextCursor and preserves same-Git different-module candidates", async () => {
  const requests: Request[] = [];
  const git = "https://github.com/takos-inc/takos";
  const result = await listTcsStoreListings(
    {},
    { limit: 10 },
    async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      if (requests.length === 1) {
        return response([
          listing("takos", "edge-worker", git, "deploy/takoform-edge-v2"),
        ], "opaque+cursor/one");
      }
      return response([
        listing("takos", "edge-starter", git, "examples/edge-starter"),
      ]);
    },
  );

  expect(requests).toHaveLength(2);
  expect(new URL(requests[0]!.url).searchParams.get("cursor")).toBeNull();
  expect(new URL(requests[1]!.url).searchParams.get("cursor")).toBe(
    "opaque+cursor/one",
  );
  expect(result.items.map((item) => [item.source.git, item.source.path])).toEqual([
    [git, "deploy/takoform-edge-v2"],
    [git, "examples/edge-starter"],
  ]);
  expect(result.hasMore).toBe(false);
  expect(result.partial).toBe(false);
});

test("TCS discovery does not let an invalid module path shadow a later root listing", async () => {
  const requests: Request[] = [];
  const git = "https://github.com/takos-inc/takos";
  const result = await listTcsStoreListings(
    {},
    { limit: 10 },
    async (input, init) => {
      requests.push(new Request(input, init));
      if (requests.length === 1) {
        return response([
          listing("tako", "invalid-module", git, "../deploy"),
          listing("tako", "edge-worker", git, "deploy/takoform-edge-v2"),
        ], "root-candidate-page");
      }
      return response([listing("tako", "root-module", git, ".")]);
    },
  );

  expect(requests).toHaveLength(2);
  expect(result.items.map((item) => [item.slug, item.source.path])).toEqual([
    ["edge-worker", "deploy/takoform-edge-v2"],
    ["root-module", undefined],
  ]);
  expect(result.partial).toBe(true);
  expect(result.hasMore).toBe(true);
  expect(result.warnings).toContain(
    "capsule store contained invalid module paths: https://store.takosumi.com",
  );
});

test("TCS discovery continues beyond the first 100 updated entries", async () => {
  const requests: Request[] = [];
  const allPages = [
    Array.from({ length: 100 }, (_, index) =>
      listing(
        "tako",
        `first-${index}`,
        `https://github.com/takos-inc/first-${index}`,
      )
    ),
    Array.from({ length: 20 }, (_, index) =>
      listing(
        "tako",
        `next-${index}`,
        `https://github.com/takos-inc/next-${index}`,
      )
    ),
  ];
  const result = await listTcsStoreListings(
    {},
    { limit: 200 },
    async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      const pageIndex = requests.length - 1;
      return response(
        allPages[pageIndex] ?? [],
        pageIndex === 0 ? "opaque-boundary-cursor" : undefined,
      );
    },
  );

  expect(requests).toHaveLength(2);
  expect(new URL(requests[0]!.url).searchParams.get("limit")).toBe("100");
  expect(new URL(requests[1]!.url).searchParams.get("cursor")).toBe(
    "opaque-boundary-cursor",
  );
  expect(result.items).toHaveLength(120);
  expect(result.items[100]?.slug).toBe("next-0");
  expect(result.hasMore).toBe(false);
  expect(result.partial).toBe(false);
});

test("TCS discovery retains the verified 44 plus 1 non-root module paths", async () => {
  const entries = Array.from({ length: 45 }, (_, index) =>
    listing(
      "tako",
      `module-${index}`,
      `https://github.com/takos-inc/module-${index}`,
      index === 44 ? "examples/edge-starter" : "deploy/takoform-edge-v2",
    )
  );
  const result = await listTcsStoreListings(
    {},
    { limit: 50 },
    async () => response(entries),
  );

  expect(result.items).toHaveLength(45);
  expect(result.items.filter((item) =>
    item.source.path === "deploy/takoform-edge-v2"
  )).toHaveLength(44);
  expect(result.items.filter((item) =>
    item.source.path === "examples/edge-starter"
  )).toHaveLength(1);
  expect(result.hasMore).toBe(false);
  expect(result.partial).toBe(false);
});

test("TCS discovery limits pages and discloses truncated results", async () => {
  let requests = 0;
  const result = await listTcsStoreListings(
    {},
    { limit: 50 },
    async () => {
      requests += 1;
      return response([
        listing("tako", `module-${requests}`, `https://github.com/takos-inc/module-${requests}`),
      ], `opaque-cursor-${requests}`);
    },
  );

  expect(requests).toBe(5);
  expect(result.items).toHaveLength(5);
  expect(result.partial).toBe(true);
  expect(result.hasMore).toBe(true);
  expect(result.warnings).toContain(
    "capsule store results truncated at the page limit: https://store.takosumi.com",
  );
});

test("TCS discovery skips malformed scoped listings and drops unsafe module hints", async () => {
  const result = await listTcsStoreListings(
    {},
    { limit: 10 },
    async () => response([
      listing(
        "tako",
        "safe-module",
        "https://github.com/takos-inc/takos",
        "deploy/takoform-edge-v2",
      ),
      listing(
        "tako",
        "unsafe-module",
        "https://github.com/takos-inc/unsafe",
        "../secrets",
      ),
      listing("tako", "root-module", "https://github.com/takos-inc/root", "."),
      {
        ...listing("tako", "wrong-id", "https://github.com/takos-inc/wrong"),
        id: "other/wrong-id",
      },
      listing(
        "tako",
        "has-ref",
        "https://github.com/takos-inc/ref",
        "examples/edge-starter",
        { ref: "v2.0.0" },
      ),
    ]),
  );

  expect(result.items.map((item) => [item.slug, item.source.path])).toEqual([
    ["safe-module", "deploy/takoform-edge-v2"],
    ["root-module", undefined],
  ]);
  expect(result.items.some((item) => "ref" in item.source)).toBe(false);
  expect(result.partial).toBe(true);
  expect(result.hasMore).toBe(true);
  expect(result.warnings).toContain(
    "capsule store contained invalid listings: https://store.takosumi.com",
  );
  expect(result.warnings).toContain(
    "capsule store contained invalid module paths: https://store.takosumi.com",
  );
});

test("TCS discovery retains earlier pages and reports a later-page failure", async () => {
  let attempts = 0;
  const result = await listTcsStoreListings(
    {},
    { limit: 10 },
    async () => {
      attempts += 1;
      return attempts === 1
        ? response([
          listing("tako", "first", "https://github.com/takos-inc/first"),
        ], "cursor-two")
        : new Response(null, { status: 503 });
    },
  );

  expect(attempts).toBe(3);
  expect(result.items.map((item) => item.slug)).toEqual(["first"]);
  expect(result.partial).toBe(true);
  expect(result.hasMore).toBe(true);
  expect(result.warnings).toContain(
    "capsule store results may be partial: https://store.takosumi.com",
  );
});

test("TCS discovery bounds origins and retries one transient page read", async () => {
  let attempts = 0;
  const result = await listTcsStoreListings(
    {
      TAKOS_CAPSULE_STORE_URLS: JSON.stringify([
        "https://store-a.example.test",
        "https://store-b.example.test/catalog/",
      ]),
    },
    { query: "takos-storage", limit: 1 },
    async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "store-a.example.test") {
        return new Response(null, { status: 503 });
      }
      attempts += 1;
      return attempts === 1
        ? new Response(null, { status: 503 })
        : response([
          listing(
            "tako",
            "takos-storage",
            "https://github.com/takos-inc/takos-storage.git",
            "deploy/takoform-edge-v2",
          ),
        ]);
    },
  );

  expect(attempts).toBe(2);
  expect(result.warnings).toEqual([
    "capsule store unavailable: https://store-a.example.test",
  ]);
  expect(result.items.map((item) => item.slug)).toEqual(["takos-storage"]);
  expect(result.items[0]?.storeOrigin).toBe(
    "https://store-b.example.test/catalog",
  );
  expect(result.partial).toBe(true);
  expect(result.hasMore).toBe(true);
});

test("TCS module paths accept only canonical repository directories", () => {
  expect(canonicalStoreModulePath(".")).toBe(".");
  expect(canonicalStoreModulePath("deploy/takoform-edge-v2")).toBe(
    "deploy/takoform-edge-v2",
  );
  for (const value of [
    "",
    "./deploy/app",
    "deploy/app/",
    "../secret",
    "deploy/../secret",
    "/absolute/path",
    "C:/repo",
    "deploy\\app",
    "deploy//app",
    "deploy/./app",
    "deploy?app",
    "deploy#app",
    "deploy\u0000app",
  ]) {
    expect(canonicalStoreModulePath(value)).toBeUndefined();
  }
  expect(canonicalGitModuleDiscoveryKey(
    "https://github.com/takos-inc/takos.git",
    "deploy/takoform-edge-v2",
  )).not.toBe(canonicalGitModuleDiscoveryKey(
    "https://github.com/takos-inc/takos",
    "examples/edge-starter",
  ));
});

test("TCS discovery rejects credential-bearing operator origins", async () => {
  await expect(
    listTcsStoreListings(
      {
        TAKOS_CAPSULE_STORE_URLS: JSON.stringify([
          "https://user:secret@store.example.test",
        ]),
      },
      { limit: 10 },
      async () => response([]),
    ),
  ).rejects.toThrow("credential-free HTTPS URL");
});
