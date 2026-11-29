import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { addItem } from "@/lib/social/collab";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/social/collab-lists/:id/items { media: { mediaType, malId }, note? }
// Contributors' additions arrive as suggestions on curated / watch-party lists.
export const POST = route<Ctx>(async (req, { params }) =>
  addItem(await requireActor(), uuid((await params).id, "id"), await readJson(req)));
