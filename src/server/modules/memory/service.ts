import "server-only";
import type { MemoryItemDto, UpsertMemoryInput } from "@/contracts/notes";
import type { ActorType, MemoryCategory, MemoryItem } from "@/generated/prisma/client";
import type { DbOrTx } from "@/server/db/client";
import { notFound } from "@/server/http/errors";
import { audit } from "@/server/modules/audit/service";

/** Per-user cap so agent workflows can never grow memory without bound. */
export const MAX_MEMORY_ITEMS = 500;

export function toMemoryDto(m: MemoryItem): MemoryItemDto {
  return {
    id: m.id,
    category: m.category,
    key: m.key,
    value: m.value,
    source: m.source,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

export async function listMemory(
  db: DbOrTx,
  userId: string,
  category?: MemoryCategory,
): Promise<MemoryItemDto[]> {
  const rows = await db.memoryItem.findMany({
    where: { userId, ...(category ? { category } : {}) },
    orderBy: [{ category: "asc" }, { updatedAt: "desc" }],
    take: MAX_MEMORY_ITEMS,
  });
  return rows.map(toMemoryDto);
}

/**
 * Memory is explicit and user-visible: every item can be read, edited and deleted by the user.
 * Agents write only under their own keys; when the cap is reached the oldest AGENT_HISTORY items
 * are dropped first.
 */
export async function upsertMemory(
  db: DbOrTx,
  userId: string,
  input: UpsertMemoryInput,
  actor: ActorType = "USER",
): Promise<MemoryItemDto> {
  const existing = await db.memoryItem.findUnique({
    where: { userId_category_key: { userId, category: input.category, key: input.key } },
  });
  if (!existing) {
    const count = await db.memoryItem.count({ where: { userId } });
    if (count >= MAX_MEMORY_ITEMS) {
      const oldest = await db.memoryItem.findMany({
        where: { userId, category: "AGENT_HISTORY" },
        orderBy: { updatedAt: "asc" },
        take: count - MAX_MEMORY_ITEMS + 1,
        select: { id: true },
      });
      await db.memoryItem.deleteMany({ where: { id: { in: oldest.map((o) => o.id) } } });
    }
  }
  const m = await db.memoryItem.upsert({
    where: { userId_category_key: { userId, category: input.category, key: input.key } },
    create: { userId, category: input.category, key: input.key, value: input.value, source: actor },
    update: { value: input.value, source: actor },
  });
  await audit(db, {
    userId,
    actorType: actor,
    action: existing ? "memory.update" : "memory.create",
    resourceType: "MemoryItem",
    resourceId: m.id,
    metadata: { category: m.category },
  });
  return toMemoryDto(m);
}

export async function updateMemory(
  db: DbOrTx,
  userId: string,
  id: string,
  value: string,
): Promise<MemoryItemDto> {
  const { count } = await db.memoryItem.updateMany({
    where: { id, userId },
    data: { value, source: "USER" },
  });
  if (!count) throw notFound("Memory item");
  await audit(db, { userId, action: "memory.update", resourceType: "MemoryItem", resourceId: id });
  return toMemoryDto(await db.memoryItem.findUniqueOrThrow({ where: { id } }));
}

export async function deleteMemory(db: DbOrTx, userId: string, id: string): Promise<void> {
  const { count } = await db.memoryItem.deleteMany({ where: { id, userId } });
  if (!count) throw notFound("Memory item");
  await audit(db, { userId, action: "memory.delete", resourceType: "MemoryItem", resourceId: id });
}
