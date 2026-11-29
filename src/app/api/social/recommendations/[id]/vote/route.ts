import { badRequest, must, notFound, route, readJson } from "@/lib/social/http";
import { rateLimit, requireActor } from "@/lib/social/pipeline";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

async function count(actor: Awaited<ReturnType<typeof requireActor>>, id: string) {
  const { data } = await actor.admin.from("recommendations").select("helpful_count").eq("id", id).single();
  return data?.helpful_count ?? 0;
}

// PUT /api/social/recommendations/:id/vote { value: 1 | -1 } — was this rec helpful?
export const PUT = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const id = uuid((await params).id, "id");
  const value = (await readJson(req)).value;
  if (value !== 1 && value !== -1) throw badRequest("value must be 1 or -1.");
  await rateLimit(actor, "vote");
  const { data: rec } = await actor.db.from("recommendations").select("id, user_id").eq("id", id).maybeSingle();
  if (!rec) throw notFound("That recommendation");
  if (rec.user_id === actor.id) throw badRequest("You can't vote on your own recommendation.");
  must(await actor.admin.from("rec_votes").upsert({ rec_id: id, user_id: actor.id, value }, { onConflict: "rec_id,user_id" }), "vote");
  return { helpful: await count(actor, id), viewerVote: value };
});

// DELETE /api/social/recommendations/:id/vote
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const id = uuid((await params).id, "id");
  must(await actor.admin.from("rec_votes").delete().eq("rec_id", id).eq("user_id", actor.id), "unvote");
  return { helpful: await count(actor, id), viewerVote: null };
});
