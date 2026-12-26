import type { SqlDatabaseBinding } from "../../../shared/types/bindings.ts";
import {
  getDb as realGetDb,
  resources as resourcesTable,
  services as servicesTable,
  shortcuts as shortcutsTable,
} from "../../../infra/db/index.ts";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { textDate } from "../../../shared/utils/db-guards.ts";
import { bytesToHex } from "../../../shared/utils/encoding-utils.ts";
import { selectInChunks } from "../../../shared/utils/in-clause.ts";
import { BadRequestError } from "@takos/worker-platform-utils/errors";

export const ALLOWED_SHORTCUT_RESOURCE_TYPES = [
  "service",
  "resource",
  "link",
] as const;
export const MAX_SHORTCUT_REORDER_IDS = 1_000;
export const MAX_SHORTCUT_REORDER_BYTES = 64 * 1024;
export type ShortcutResourceType =
  (typeof ALLOWED_SHORTCUT_RESOURCE_TYPES)[number];

export interface ShortcutInput {
  name: string;
  resourceType: ShortcutResourceType;
  resourceId: string;
  icon?: string;
}

export interface ShortcutUpdateInput {
  name?: string;
  icon?: string;
  position?: number;
}

export interface ShortcutResponse {
  id: string;
  user_id: string;
  space_id: string;
  resource_type: string;
  resource_id: string;
  name: string;
  icon: string | null;
  position: number;
  created_at: string;
  updated_at: string;
  // Joined fields
  service_hostname?: string | null;
  service_status?: string | null;
  resource_name?: string | null;
  resource_type_name?: string | null;
}

export function generateShortcutId(): string {
  // Fixed-length (16 hex chars / 64 bits) uniform encoding via bytesToHex,
  // matching the package convention (see domain-validation.ts, oidc-pkce.ts).
  // Per-byte toString(36) produced variable-length (8-16 char) IDs with a
  // skewed alphabet distribution; hex is fixed-width and uniform.
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export const shortcutDeps = {
  getDb: realGetDb,
  generateShortcutId,
};

export function isShortcutResourceType(
  value: string,
): value is ShortcutResourceType {
  return ALLOWED_SHORTCUT_RESOURCE_TYPES.includes(
    value as ShortcutResourceType,
  );
}

function toApiShortcut(s: {
  id?: string;
  userAccountId?: string;
  user_account_id?: string;
  accountId?: string;
  account_id?: string;
  resourceType?: string;
  resource_type?: string;
  resourceId?: string;
  resource_id?: string;
  name?: string;
  icon?: string | null;
  position?: number;
  createdAt?: string | Date;
  created_at?: string | Date;
  updatedAt?: string | Date;
  updated_at?: string | Date;
}, extra?: {
  serviceHostname?: string | null;
  serviceStatus?: string | null;
  resourceName?: string | null;
  resourceTypeName?: string | null;
}): ShortcutResponse {
  return {
    id: s.id ?? "",
    user_id: s.userAccountId ?? s.user_account_id ?? "",
    space_id: s.accountId ?? s.account_id ?? "",
    resource_type: s.resourceType ?? s.resource_type ?? "",
    resource_id: s.resourceId ?? s.resource_id ?? "",
    name: s.name ?? "",
    icon: s.icon ?? null,
    position: s.position ?? 0,
    created_at: textDate(s.createdAt ?? s.created_at ?? ""),
    updated_at: textDate(s.updatedAt ?? s.updated_at ?? ""),
    service_hostname: extra?.serviceHostname,
    service_status: extra?.serviceStatus,
    resource_name: extra?.resourceName,
    resource_type_name: extra?.resourceTypeName,
  };
}

export async function listShortcuts(
  db: SqlDatabaseBinding,
  userId: string,
  spaceId: string,
): Promise<ShortcutResponse[]> {
  const drizzle = shortcutDeps.getDb(db);

  const rows = await drizzle.select().from(shortcutsTable).where(
    and(
      eq(shortcutsTable.userAccountId, userId),
      eq(shortcutsTable.accountId, spaceId),
    ),
  ).orderBy(asc(shortcutsTable.position), asc(shortcutsTable.createdAt)).all();

  // Collect resource IDs for batch lookup
  const serviceIds: string[] = [];
  const resourceIds: string[] = [];

  for (const s of rows) {
    if (s.resourceType === "service" || s.resourceType === "worker") {
      serviceIds.push(s.resourceId);
    } else if (s.resourceType === "resource") {
      resourceIds.push(s.resourceId);
    }
  }

  // Batch fetch services. SECURITY (cross-tenant IDOR): scope the enrichment to
  // the current space — resourceId is stored verbatim from the create request and
  // is NOT validated against the tenant, so without this filter a shortcut whose
  // resourceId points at another tenant's service id would leak that service's
  // hostname/status to the requester.
  const services = await selectInChunks(serviceIds, (chunk) =>
    drizzle.select({
      id: servicesTable.id,
      hostname: servicesTable.hostname,
      status: servicesTable.status,
    }).from(servicesTable).where(
      and(
        inArray(servicesTable.id, chunk),
        eq(servicesTable.accountId, spaceId),
      ),
    ).all());
  const serviceMap = new Map(services.map((service) => [service.id, service]));

  // Batch fetch resources — same tenant-scoping requirement as services above.
  const resources = await selectInChunks(resourceIds, (chunk) =>
    drizzle.select({
      id: resourcesTable.id,
      name: resourcesTable.name,
      type: resourcesTable.type,
    }).from(resourcesTable).where(
      and(
        inArray(resourcesTable.id, chunk),
        or(
          eq(resourcesTable.ownerAccountId, spaceId),
          eq(resourcesTable.accountId, spaceId),
        ),
      ),
    ).all());
  const resourceMap = new Map(resources.map((r) => [r.id, r]));

  return rows.map((s) => {
    const extra: {
      serviceHostname?: string | null;
      serviceStatus?: string | null;
      resourceName?: string | null;
      resourceTypeName?: string | null;
    } = {};

    const resourceType = s.resourceType === "worker"
      ? "service"
      : s.resourceType;

    if (resourceType === "service") {
      const service = serviceMap.get(s.resourceId);
      if (service) {
        extra.serviceHostname = service.hostname;
        extra.serviceStatus = service.status;
      }
    } else if (s.resourceType === "resource") {
      const resource = resourceMap.get(s.resourceId);
      if (resource) {
        extra.resourceName = resource.name;
        extra.resourceTypeName = resource.type;
      }
    }

    return toApiShortcut({
      ...s,
      resourceType,
    }, extra);
  });
}

export async function createShortcut(
  db: SqlDatabaseBinding,
  userId: string,
  spaceId: string,
  input: ShortcutInput,
): Promise<ShortcutResponse> {
  if (!isShortcutResourceType(input.resourceType)) {
    throw new BadRequestError(
      `Invalid shortcut resource type: ${input.resourceType}`,
    );
  }

  const drizzle = shortcutDeps.getDb(db);
  const id = shortcutDeps.generateShortcutId();
  const timestamp = new Date().toISOString();

  await drizzle.insert(shortcutsTable).values({
    id,
    userAccountId: userId,
    accountId: spaceId,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    name: input.name,
    icon: input.icon || null,
    position: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  }).returning().get();
  const created = await drizzle.select().from(shortcutsTable).where(
    eq(shortcutsTable.id, id),
  ).get();
  if (!created) {
    throw new Error(
      `Failed to create shortcut ${id} (user=${userId}, space=${spaceId}, resource=${input.resourceType}:${input.resourceId}): insert returned no row`,
    );
  }

  return toApiShortcut(created);
}

export async function updateShortcut(
  db: SqlDatabaseBinding,
  userId: string,
  spaceId: string,
  id: string,
  updates: ShortcutUpdateInput,
): Promise<boolean> {
  const drizzle = shortcutDeps.getDb(db);

  const data: {
    name?: string;
    icon?: string;
    position?: number;
    updatedAt?: string;
  } = {};

  if (updates.name !== undefined) {
    data.name = updates.name;
  }
  if (updates.icon !== undefined) {
    data.icon = updates.icon;
  }
  if (updates.position !== undefined) {
    data.position = updates.position;
  }

  if (Object.keys(data).length === 0) {
    return false;
  }

  data.updatedAt = new Date().toISOString();

  await drizzle.update(shortcutsTable).set(data).where(
    and(
      eq(shortcutsTable.id, id),
      eq(shortcutsTable.userAccountId, userId),
      eq(shortcutsTable.accountId, spaceId),
    ),
  );

  return true;
}

export async function deleteShortcut(
  db: SqlDatabaseBinding,
  userId: string,
  spaceId: string,
  id: string,
): Promise<void> {
  const drizzle = shortcutDeps.getDb(db);

  await drizzle.delete(shortcutsTable).where(
    and(
      eq(shortcutsTable.id, id),
      eq(shortcutsTable.userAccountId, userId),
      eq(shortcutsTable.accountId, spaceId),
    ),
  );
}

export async function reorderShortcuts(
  db: SqlDatabaseBinding,
  userId: string,
  spaceId: string,
  orderedIds: string[],
): Promise<void> {
  if (orderedIds.length === 0) return;
  if (orderedIds.length > MAX_SHORTCUT_REORDER_IDS) {
    throw new BadRequestError(
      `Cannot reorder more than ${MAX_SHORTCUT_REORDER_IDS} shortcuts`,
    );
  }

  const orderedIdsJson = JSON.stringify(orderedIds);
  if (
    new TextEncoder().encode(orderedIdsJson).byteLength >
      MAX_SHORTCUT_REORDER_BYTES
  ) {
    throw new BadRequestError("Shortcut reorder request is too large");
  }

  // Keep the last position for duplicate IDs, matching the previous ordered
  // batch of UPDATE statements. A JSON object also works with SQLite's and
  // PostgreSQL's json_each implementations, unlike array expansion functions.
  const positions = new Map<string, number>();
  orderedIds.forEach((id, position) => positions.set(id, position));
  const positionsJson = JSON.stringify(Object.fromEntries(positions));
  if (
    new TextEncoder().encode(positionsJson).byteLength >
      MAX_SHORTCUT_REORDER_BYTES
  ) {
    throw new BadRequestError("Shortcut reorder request is too large");
  }

  const timestamp = new Date().toISOString();
  await db.prepare(`
    UPDATE shortcuts
    SET position = CAST(CAST(reorder.value AS TEXT) AS INTEGER), updated_at = ?
    FROM json_each(?) AS reorder
    WHERE shortcuts.id = reorder.key
      AND shortcuts.user_account_id = ?
      AND shortcuts.account_id = ?
  `).bind(timestamp, positionsJson, userId, spaceId).run();
}
