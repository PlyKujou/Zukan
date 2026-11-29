import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { removeItem, updateItem } from "@/lib/social/collab";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string; itemId: string }> };

// PATCH …/items/:itemId { afterItemId?, beforeItemId?, state?, note?, targetUnit?, targetDate? } (editor+)
export const PATCH = route<Ctx>(async (req, { params }) => {
  const p = await params;
  await updateItem(await requireActor({ needsAge: false }), uuid(p.id, "id"), uuid(p.itemId, "itemId"), await readJson(req));
});

// DELETE …/items/:itemId (editor+, or the contributor withdrawing their own suggestion)
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const p = await params;
  await removeItem(await requireActor({ needsAge: false }), uuid(p.id, "id"), uuid(p.itemId, "itemId"));
});
