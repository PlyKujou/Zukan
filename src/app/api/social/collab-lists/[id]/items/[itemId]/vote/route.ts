import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { voteItem } from "@/lib/social/collab";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string; itemId: string }> };

// PUT …/items/:itemId/vote { value: 1 | 0 | -1 } (contributor+) — drives ranked lists.
export const PUT = route<Ctx>(async (req, { params }) => {
  const p = await params;
  return voteItem(await requireActor({ needsAge: false }), uuid(p.id, "id"), uuid(p.itemId, "itemId"), (await readJson(req)).value);
});
