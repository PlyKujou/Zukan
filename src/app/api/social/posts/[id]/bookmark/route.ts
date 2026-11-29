import { badRequest, must, route, readJson } from "@/lib/social/http";
import { rateLimit, requireActor } from "@/lib/social/pipeline";
import { getPostRow } from "@/lib/social/posts";
import { str, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// PUT /api/social/posts/:id/bookmark { folderId?, note? } — private save.
export const PUT = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const id = uuid((await params).id, "id");
  const body = await readJson(req).catch(() => ({} as Record<string, unknown>));
  const folderId = uuid(body.folderId, "folderId", true);
  const note = str(body.note, "note", { max: 500, optional: true });
  await rateLimit(actor, "bookmark");
  await getPostRow(actor.db, id);
  if (folderId) {
    const { data: folder } = await actor.admin.from("bookmark_folders").select("id").eq("id", folderId).eq("user_id", actor.id).maybeSingle();
    if (!folder) throw badRequest("That folder doesn't exist.");
  }
  must(await actor.admin.from("bookmarks").upsert(
    { user_id: actor.id, post_id: id, folder_id: folderId ?? null, note: note ?? null },
    { onConflict: "user_id,post_id" },
  ), "bookmark");
  return { bookmarked: true };
});

// DELETE /api/social/posts/:id/bookmark
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const id = uuid((await params).id, "id");
  must(await actor.admin.from("bookmarks").delete().eq("user_id", actor.id).eq("post_id", id), "unbookmark");
  return { bookmarked: false };
});
