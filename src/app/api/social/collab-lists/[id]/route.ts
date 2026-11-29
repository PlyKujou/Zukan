import { route, readJson } from "@/lib/social/http";
import { getViewer, requireActor } from "@/lib/social/pipeline";
import { deleteList, getList, updateList } from "@/lib/social/collab";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/social/collab-lists/:id — list, members, ordered items, watch-party progress.
export const GET = route<Ctx>(async (_req, { params }) => {
  const viewer = await getViewer();
  return getList(viewer, uuid((await params).id, "id"));
});

// PATCH /api/social/collab-lists/:id { title?, description?, visibility?, joinPolicy?, rotateInvite? } (owner)
export const PATCH = route<Ctx>(async (req, { params }) =>
  updateList(await requireActor({ needsAge: false }), uuid((await params).id, "id"), await readJson(req)));

// DELETE /api/social/collab-lists/:id (owner)
export const DELETE = route<Ctx>(async (_req, { params }) => {
  await deleteList(await requireActor({ needsAge: false }), uuid((await params).id, "id"));
});
