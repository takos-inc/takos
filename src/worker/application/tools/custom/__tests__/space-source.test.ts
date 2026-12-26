import { afterEach, expect, test } from "bun:test";

import type { Env } from "../../../../shared/types/index.ts";
import { storeSearchHandler, workspaceSourceToolDeps } from "../space-source.ts";

const localized = (text: string) => ({ ja: text, en: text });

function tcsListing(
  index: number,
  path: string,
  git = `https://github.com/takos-inc/module-${index}`,
) {
  return {
    id: `tako/module-${index}`,
    scope: "tako",
    slug: `module-${index}`,
    source: { git, path },
    suggestedName: `module-${index}`,
    name: localized(`Module ${index}`),
    description: localized(`Module ${index} description`),
    badge: localized("Installable"),
    category: "developer",
    tags: ["source"],
    createdAt: "2026-08-21T00:00:00.000Z",
    updatedAt: "2026-08-21T00:00:00.000Z",
    storeOrigin: "https://store.takosumi.com",
  };
}

const originalList = workspaceSourceToolDeps.listCatalogItems;
const originalTcsList = workspaceSourceToolDeps.listTcsStoreListings;

afterEach(() => {
  workspaceSourceToolDeps.listCatalogItems = originalList;
  workspaceSourceToolDeps.listTcsStoreListings = originalTcsList;
});

test("store_search discovers a TCS Capsule without installing it", async () => {
  workspaceSourceToolDeps.listCatalogItems = async () => ({
    total: 0,
    has_more: false,
    items: [],
  });
  workspaceSourceToolDeps.listTcsStoreListings = async (_env, options) => {
    expect(options).toEqual({
      query: "takos git",
      category: undefined,
        limit: 20,
      certifiedOnly: false,
    });
    return {
      warnings: [],
        partial: false,
        hasMore: false,
      items: [
        {
            ...tcsListing(
              0,
              "deploy/takoform-edge-v2",
              "https://github.com/takos-inc/takos-git",
            ),
            id: "tako/takos-git",
            slug: "takos-git",
            suggestedName: "git",
            name: { ja: "Takos Git", en: "Takos Git" },
            description: { ja: "Git hosting", en: "Git hosting" },
          },
      ],
    };
  };

  const output = await storeSearchHandler(
    { query: "takos git", type: "deployable-app" },
    {
      spaceId: "space-1",
      threadId: "thread-1",
      runId: "run-1",
      userId: "user-1",
      capabilities: [],
      env: {} as Env,
      db: {} as never,
    },
  );

  expect(JSON.parse(output)).toEqual({
    total: 1,
    has_more: false,
    items: [
      {
        repo_id: "tcs:https://store.takosumi.com:tako/takos-git",
        repo_name: "Takos Git",
        owner: "tako",
        description: "Git hosting",
        stars: null,
        language: null,
        license: null,
        capsule: {
          app_id: "tako/takos-git",
          version: null,
          category: "developer",
          tags: ["source"],
          certified: false,
        },
        git_address: {
          url: "https://github.com/takos-inc/takos-git",
          path: "deploy/takoform-edge-v2",
        },
        install_defaults: {
          ref: "HEAD",
          path: "deploy/takoform-edge-v2",
          suggested_name: "git",
        },
        deployment_intent: {
          kind: "takosumi.git-install-plan@v1",
          source: {
            url: "https://github.com/takos-inc/takos-git",
            ref: "HEAD",
            path: "deploy/takoform-edge-v2",
          },
          capsule: { suggested_name: "git" },
          lifecycle_authority: "takosumi-api",
          review_required: true,
          source_snapshot_confirmation_required: true,
        },
        source_catalog: {
          protocol: "tcs.v2",
          origin: "https://store.takosumi.com",
          listing_id: "tako/takos-git",
        },
        installed_in_current_workspace: null,
      },
    ],
  });
});

test("store_search preserves TCS module paths and labels partial pages", async () => {
  workspaceSourceToolDeps.listCatalogItems = async () => ({
    total: 0,
    has_more: false,
    items: [],
  });
  const listings = Array.from({ length: 45 }, (_, index) =>
    tcsListing(
      index,
      index === 19 ? "examples/edge-starter" : "deploy/takoform-edge-v2",
    )
  );
  workspaceSourceToolDeps.listTcsStoreListings = async (_env, options) => {
    expect(options.limit).toBe(40);
    return {
      items: listings.slice(0, options.limit),
      warnings: ["capsule store results truncated at the page limit: https://store.takosumi.com"],
      partial: true,
      hasMore: true,
    };
  };

  const output = await storeSearchHandler(
    { limit: 20 },
    {
      spaceId: "space-1",
      threadId: "thread-1",
      runId: "run-1",
      userId: "user-1",
      capabilities: [],
      env: {} as Env,
      db: {} as never,
    },
  );
  const result = JSON.parse(output);

  expect(result.items).toHaveLength(20);
  expect(result.items.slice(0, 19).every((item: { git_address: { path: string } }) =>
    item.git_address.path === "deploy/takoform-edge-v2"
  )).toBe(true);
  expect(result.items[19].git_address.path).toBe("examples/edge-starter");
  expect(result.items[19].install_defaults.path).toBe("examples/edge-starter");
  expect(result.items[19].deployment_intent.source.path).toBe(
    "examples/edge-starter",
  );
  expect(result.items[19].deployment_intent.source_snapshot_confirmation_required).toBe(true);
  expect(result.has_more).toBe(true);
  expect(result.catalog_partial).toBe(true);
  expect(result.catalog_warnings).toEqual([
    "capsule store results truncated at the page limit: https://store.takosumi.com",
  ]);
});

test("store_search deduplicates the same Git module but keeps a different module", async () => {
  const git = "https://github.com/takos-inc/takos";
  workspaceSourceToolDeps.listCatalogItems = async () => ({
    total: 1,
    has_more: false,
    items: [{
      repo: { id: "repo-takos", name: "Takos", owner: { username: "takos-inc" }, description: "Takos" },
      package: { available: false },
      source: { repository_url: git },
      installable_app: { source_path: "deploy/takoform-edge-v2" },
      capsule: undefined,
    }] as never,
  });
  workspaceSourceToolDeps.listTcsStoreListings = async () => ({
    warnings: [],
    partial: false,
    hasMore: false,
    items: [
      tcsListing(0, "deploy/takoform-edge-v2", git),
      tcsListing(1, "examples/edge-starter", git),
    ],
  });

  const output = await storeSearchHandler(
    { limit: 10 },
    {
      spaceId: "space-1",
      threadId: "thread-1",
      runId: "run-1",
      userId: "user-1",
      capabilities: [],
      env: {} as Env,
      db: {} as never,
    },
  );
  const result = JSON.parse(output);

  expect(result.items).toHaveLength(2);
  expect(result.items[0].git_address.path).toBe("deploy/takoform-edge-v2");
  expect(result.items[1].repo_id).toBe("tcs:https://store.takosumi.com:tako/module-1");
  expect(result.items[1].git_address.url).toBe(git);
  expect(result.items[1].git_address.path).toBe("examples/edge-starter");
});
