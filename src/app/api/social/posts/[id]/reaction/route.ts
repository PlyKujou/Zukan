import { forbidden, must, route, readJson } from "@/lib/social/http";
import { assertCapability, notify, rateLimit, requireActor } from "@/lib/social/pipeline";
import { getPostRow } from "@/lib/social/posts";
import { REACTIONS } from "@/lib/social/types";
import { oneOf, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

async function counts(admin: Awaited<ReturnType<typeof requireActor>>["admin"], id: string) {
  const { data } = await admin.from("posts").select("reaction_count, reaction_counts").eq("id", id).single();
  return { reactionTotal: data?.reaction_count ?? 0, reactions: data?.reaction_counts ?? {} };
}

// PUT /api/social/posts/:id/reaction { kind }
export const PUT = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor();
  assertCapability(actor, "react");
  const id = uuid((await params).id, "id");
  const kind = oneOf((await readJson(req)).kind, "kind", REACTIONS);
  await rateLimit(actor, "react");
  const post = await getPostRow(actor.db, id); // visibility + blocks via RLS
  if (post.state !== "published" && post.state !== "limited") throw forbidden("You can't react to this post.");

  const { data: existing } = await actor.admin.from("reactions").select("kind").eq("post_id", id).eq("user_id", actor.id).maybeSingle();
  if (existing?.kind !== kind) {
    must(await actor.admin.from("reactions").upsert({ post_id: id, user_id: actor.id, kind }, { onConflict: "post_id,user_id" }), "react");
  }
  if (!existing) {
    await notify(actor.admin, { recipient: post.author_id, type: "reaction", groupKey: `reaction:${id}`, actor: actor.id, subjectType: "post", subjectId: id });
  }
  return { viewerReaction: kind, ...(await counts(actor.admin, id)) };
});

// DELETE /api/social/posts/:id/reaction
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const id = uuid((await params).id, "id");
  must(await actor.admin.from("reactions").delete().eq("post_id", id).eq("user_id", actor.id), "unreact");
  return { viewerReaction: null, ...(await counts(actor.admin, id)) };
});
