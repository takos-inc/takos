import type { Env } from "../../../shared/types/index.ts";

const DEFAULT_TCS_STORE_ORIGINS = ["https://store.takosumi.com"] as const;
const MAX_STORE_ORIGINS = 4;
const MAX_LISTINGS_PER_PAGE = 100;
const MAX_PAGES_PER_STORE = 5;
const MAX_LISTINGS_PER_STORE = MAX_LISTINGS_PER_PAGE * MAX_PAGES_PER_STORE;
const MAX_TOTAL_LISTINGS = 500;
const MAX_CURSOR_LENGTH = 2_048;
const MAX_MODULE_PATH_LENGTH = 1_024;
const MAX_RESPONSE_BYTES = 256 * 1024;
const STORE_TIMEOUT_MS = 2_500;
const STORE_READ_ATTEMPTS = 2;

export interface TcsStoreListing {
  readonly id: string;
  readonly scope: string;
  readonly slug: string;
  readonly source: { readonly git: string; readonly path?: string };
  readonly suggestedName: string;
  readonly name: { readonly ja: string; readonly en: string };
  readonly description: { readonly ja: string; readonly en: string };
  readonly badge: { readonly ja: string; readonly en: string };
  readonly iconUrl?: string;
  readonly category?: string;
  readonly tags?: readonly string[];
  readonly badges?: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The catalog that supplied presentation metadata, never install authority. */
  readonly storeOrigin: string;
}

export interface TcsStoreDiscoveryResult {
  readonly items: readonly TcsStoreListing[];
  readonly warnings: readonly string[];
  /** The store page bound or malformed data may have hidden candidates. */
  readonly partial: boolean;
  /** More matching candidates exist after the requested result limit. */
  readonly hasMore: boolean;
}

export interface TcsStoreDiscoveryOptions {
  readonly query?: string;
  readonly category?: string;
  readonly limit: number;
  readonly certifiedOnly?: boolean;
}

type CapsuleStoreEnv = Pick<Env, "TAKOS_CAPSULE_STORE_URLS">;
type TcsStoreFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

interface TcsStorePage {
  readonly items: readonly TcsStoreListing[];
  readonly nextCursor?: string;
  readonly invalidListings: number;
  readonly invalidModulePaths: number;
}

interface TcsStoreOriginRead {
  readonly available: boolean;
  readonly items: readonly TcsStoreListing[];
  readonly warnings: readonly string[];
  readonly partial: boolean;
}

export async function listTcsStoreListings(
  env: CapsuleStoreEnv,
  options: TcsStoreDiscoveryOptions,
  fetchImpl: TcsStoreFetch = fetch,
): Promise<TcsStoreDiscoveryResult> {
  // TCS curation badges are server-local and are not a portable trust claim.
  if (options.certifiedOnly === true) {
    return { items: [], warnings: [], partial: false, hasMore: false };
  }
  const origins = parseStoreOrigins(env.TAKOS_CAPSULE_STORE_URLS);
  const query = options.query?.trim().toLowerCase();
  const category = options.category?.trim().toLowerCase();
  const limit = Number.isSafeInteger(options.limit) && options.limit > 0
    ? Math.min(options.limit, MAX_TOTAL_LISTINGS)
    : 1;
  const settled = await Promise.all(origins.map(async (origin) => ({
    origin,
    result: await readStorePages(origin, fetchImpl),
  })));

  const warnings: string[] = [];
  const bySourceAndModule = new Map<string, TcsStoreListing>();
  let partial = false;
  for (const result of settled) {
    warnings.push(...result.result.warnings);
    partial ||= result.result.partial;
    if (!result.result.available) continue;
    for (const item of result.result.items) {
      if (category && item.category?.toLowerCase() !== category) continue;
      if (query && !listingMatchesQuery(item, query)) continue;
      const sourceKey = canonicalGitModuleDiscoveryKey(
        item.source.git,
        item.source.path,
      );
      if (!sourceKey || bySourceAndModule.has(sourceKey)) continue;
      if (bySourceAndModule.size >= MAX_TOTAL_LISTINGS) {
        partial = true;
        warnings.push("capsule store results exceed the total listing limit");
        break;
      }
      bySourceAndModule.set(sourceKey, item);
    }
  }
  const candidates = [...bySourceAndModule.values()];
  const hasMore = candidates.length > limit || partial;
  return {
    items: candidates.slice(0, limit),
    warnings: [...new Set(warnings)],
    partial,
    hasMore,
  };
}

async function readStorePages(
  origin: string,
  fetchImpl: TcsStoreFetch,
): Promise<TcsStoreOriginRead> {
  const items: TcsStoreListing[] = [];
  const warnings: string[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let available = false;
  let partial = false;

  for (let pageIndex = 0; pageIndex < MAX_PAGES_PER_STORE; pageIndex += 1) {
    let page: TcsStorePage;
    try {
      page = await readStorePageWithRetry(origin, cursor, fetchImpl);
    } catch {
      warnings.push(
        available
          ? `capsule store results may be partial: ${origin}`
          : `capsule store unavailable: ${origin}`,
      );
      partial = true;
      break;
    }
    available = true;
    items.push(...page.items);
    if (page.invalidListings > 0) {
      warnings.push(`capsule store contained invalid listings: ${origin}`);
      partial = true;
    }
    if (page.invalidModulePaths > 0) {
      warnings.push(`capsule store contained invalid module paths: ${origin}`);
      partial = true;
    }

    if (!page.nextCursor) break;
    if (seenCursors.has(page.nextCursor)) {
      warnings.push(`capsule store pagination repeated a cursor: ${origin}`);
      partial = true;
      break;
    }
    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
    if (pageIndex + 1 === MAX_PAGES_PER_STORE) {
      warnings.push(`capsule store results truncated at the page limit: ${origin}`);
      partial = true;
    }
    if (items.length >= MAX_LISTINGS_PER_STORE) {
      partial = true;
      break;
    }
  }
  return { available, items, warnings, partial };
}

async function readStorePageWithRetry(
  origin: string,
  cursor: string | undefined,
  fetchImpl: TcsStoreFetch,
): Promise<TcsStorePage> {
  let lastError: unknown;
  for (let attempt = 0; attempt < STORE_READ_ATTEMPTS; attempt += 1) {
    try {
      return await readStorePage(origin, cursor, fetchImpl);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function parseStoreOrigins(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim() === "") return DEFAULT_TCS_STORE_ORIGINS;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("TAKOS_CAPSULE_STORE_URLS must be a JSON array");
  }
  if (!Array.isArray(value) || value.length > MAX_STORE_ORIGINS) {
    throw new Error(
      `TAKOS_CAPSULE_STORE_URLS must contain at most ${MAX_STORE_ORIGINS} origins`,
    );
  }
  const origins = value.map(normalizeStoreOrigin);
  if (new Set(origins).size !== origins.length) {
    throw new Error("TAKOS_CAPSULE_STORE_URLS contains duplicate origins");
  }
  return origins;
}

function normalizeStoreOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 2_048) {
    throw new Error("capsule store origin must be a bounded HTTPS URL");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("capsule store origin must be a valid HTTPS URL");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("capsule store origin must be a credential-free HTTPS URL");
  }
  url.pathname = url.pathname.replace(/\/+$/u, "");
  return url.toString().replace(/\/$/u, "");
}

async function readStorePage(
  origin: string,
  cursor: string | undefined,
  fetchImpl: TcsStoreFetch,
): Promise<TcsStorePage> {
  const url = new URL(`${origin}/tcs/v2/listings`);
  url.searchParams.set("limit", String(MAX_LISTINGS_PER_PAGE));
  url.searchParams.set("sort", "updated");
  url.searchParams.set("locale", "en");
  if (cursor) url.searchParams.set("cursor", cursor);
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`TCS read failed with ${response.status}`);
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    throw new Error("TCS response exceeds the byte limit");
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new Error("TCS response exceeds the byte limit");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("TCS response is not JSON");
  }
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("TCS response has an invalid page envelope");
  }
  if (value.items.length > MAX_LISTINGS_PER_PAGE) {
    throw new Error("TCS response exceeds the listing limit");
  }
  const nextCursor = parseNextCursor(value.nextCursor);
  const items: TcsStoreListing[] = [];
  let invalidListings = 0;
  let invalidModulePaths = 0;
  for (const item of value.items) {
    try {
      const parsed = parseListing(item, origin);
      if (parsed.invalidModulePath) {
        // Do not let an invalid explicit module hint become an implicit root
        // candidate downstream, or shadow a later valid root listing.
        invalidModulePaths += 1;
        continue;
      }
      items.push(parsed.item);
    } catch {
      invalidListings += 1;
    }
  }
  return { items, nextCursor, invalidListings, invalidModulePaths };
}

function parseNextCursor(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "string" ||
    !value ||
    value.length > MAX_CURSOR_LENGTH ||
    containsControlCharacters(value)
  ) {
    throw new Error("TCS response has an invalid nextCursor");
  }
  return value;
}

function parseListing(
  value: unknown,
  storeOrigin: string,
): { readonly item: TcsStoreListing; readonly invalidModulePath: boolean } {
  if (!isRecord(value) || !isRecord(value.source)) {
    throw new Error("TCS listing is not an object");
  }
  if (
    Object.keys(value.source).some((key) => key !== "git" && key !== "path")
  ) {
    throw new Error("TCS v2 source has fields outside its discovery contract");
  }
  const id = boundedString(value.id, 256);
  const scope = boundedString(value.scope, 128);
  const slug = boundedString(value.slug, 128);
  const suggestedName = boundedString(value.suggestedName, 128);
  const git = canonicalGitDiscoveryKey(value.source.git);
  const name = localizedText(value.name);
  const description = localizedText(value.description);
  const badge = localizedText(value.badge);
  const createdAt = boundedString(value.createdAt, 64);
  const updatedAt = boundedString(value.updatedAt, 64);
  if (
    !id ||
    !scope ||
    !slug ||
    scope.includes("/") ||
    slug.includes("/") ||
    id !== `${scope}/${slug}` ||
    !suggestedName ||
    !git ||
    !name ||
    !description ||
    !badge ||
    !createdAt ||
    !updatedAt
  ) {
    throw new Error("TCS listing has invalid required fields");
  }
  const pathWasProvided = Object.prototype.hasOwnProperty.call(
    value.source,
    "path",
  );
  const canonicalPath = pathWasProvided
    ? canonicalStoreModulePath(value.source.path)
    : undefined;
  const invalidModulePath = pathWasProvided && canonicalPath === undefined;
  const category = optionalBoundedString(value.category, 128);
  const iconUrl = optionalHttpsUrl(value.iconUrl);
  const tags = optionalStringArray(value.tags, 32, 64);
  const badges = optionalStringArray(value.badges, 16, 64);
  return {
    item: {
      id,
      scope,
      slug,
      source: {
        git,
        ...(canonicalPath && canonicalPath !== "."
          ? { path: canonicalPath }
          : {}),
      },
      suggestedName,
      name,
      description,
      badge,
      ...(iconUrl ? { iconUrl } : {}),
      ...(category ? { category } : {}),
      ...(tags ? { tags } : {}),
      ...(badges ? { badges } : {}),
      createdAt,
      updatedAt,
      storeOrigin,
    },
    invalidModulePath,
  };
}

/** Mirror the canonical repository-directory guard used by Store-link handoffs. */
export function canonicalStoreModulePath(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    !value ||
    value.trim() !== value ||
    value.length > MAX_MODULE_PATH_LENGTH ||
    value.startsWith("/") ||
    value.startsWith("./") ||
    value.endsWith("/") ||
    value.includes("\\") ||
    value.includes("?") ||
    value.includes("#") ||
    value.includes("\0") ||
    /^[A-Za-z]:/u.test(value) ||
    /\p{Cc}/u.test(value)
  ) {
    return undefined;
  }
  if (value === ".") return value;
  return value.split("/").some((segment) =>
    !segment || segment === "." || segment === ".."
  )
    ? undefined
    : value;
}

function listingMatchesQuery(item: TcsStoreListing, query: string): boolean {
  return [
    item.scope,
    item.slug,
    item.suggestedName,
    item.name.ja,
    item.name.en,
    item.description.ja,
    item.description.en,
    item.source.git,
    item.source.path ?? "",
    ...(item.tags ?? []),
  ].some((candidate) => candidate.toLowerCase().includes(query));
}

export function canonicalGitModuleDiscoveryKey(
  git: unknown,
  path: unknown,
): string | undefined {
  const sourceKey = canonicalGitDiscoveryKey(git);
  if (!sourceKey) return undefined;
  const modulePath = path === undefined || path === ""
    ? "."
    : canonicalStoreModulePath(path);
  return modulePath ? JSON.stringify([sourceKey, modulePath]) : undefined;
}

export function canonicalGitDiscoveryKey(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2_048) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return undefined;
  }
  const path = url.pathname.replace(/\/+$/u, "").replace(/\.git$/iu, "");
  if (!path || path === "/") return undefined;
  url.pathname = path;
  return url.toString().replace(/\/$/u, "");
}

function localizedText(
  value: unknown,
): { readonly ja: string; readonly en: string } | undefined {
  if (!isRecord(value)) return undefined;
  const ja = boundedString(value.ja, 512);
  const en = boundedString(value.en, 512);
  return ja && en ? { ja, en } : undefined;
}

function optionalHttpsUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const normalized = canonicalGitDiscoveryKey(value);
  if (normalized) return normalized;
  if (typeof value !== "string" || value.length > 2_048) return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function optionalStringArray(
  value: unknown,
  maxItems: number,
  maxLength: number,
): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maxItems) return undefined;
  const items = value.map((item) => boundedString(item, maxLength));
  return items.every((item): item is string => item !== undefined)
    ? items
    : undefined;
}

function optionalBoundedString(
  value: unknown,
  maxLength: number,
): string | undefined {
  return value === undefined ? undefined : boundedString(value, maxLength);
}

function boundedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (
    !normalized ||
    normalized.length > maxLength ||
    containsControlCharacters(normalized)
  ) {
    return undefined;
  }
  return normalized;
}

function containsControlCharacters(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
