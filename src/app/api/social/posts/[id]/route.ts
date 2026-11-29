import { route, readJson } from "@/lib/social/http";
import { adminOrThrow, getViewer, requireActor } from "@/lib/social/pipeline";
import { deletePost, editPost, getThread, type ThreadSort } from "@/lib/social/posts";
import { oneOf, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/social/posts/:id?sort=top|new|oldest — the post's whole thread.
export const GET = route<Ctx>(async (req, { params }) => {
  const id = uuid((await params).id, "id");
  const sort = oneOf(new URL(req.url).searchParams.get("sort") ?? undefined, "sort", ["top", "new", "oldest"] as const, "top") as ThreadSort;
  const viewer = await getViewer();
  return getThread({ viewerId: viewer.id, db: viewer.db, admin: adminOrThrow() }, id, sort);
});

// PATCH /api/social/posts/:id — edit body / content warning (24h window, history kept).
export const PATCH = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor();
  return { post: await editPost(actor, uuid((await params).id, "id"), await readJson(req)) };
});

// DELETE /api/social/posts/:id — soft delete (replies keep their place).
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  await deletePost(actor, uuid((await params).id, "id"));
});
