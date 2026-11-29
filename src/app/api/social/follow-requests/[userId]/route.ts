import { must, notFound, route, readJson } from "@/lib/social/http";
import { notify, requireActor } from "@/lib/social/pipeline";
import { oneOf, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ userId: string }> };

// POST /api/social/follow-requests/:userId { action: "accept" | "decline" }
export const POST = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const requester = uuid((await params).userId, "userId");
  const action = oneOf((await readJson(req)).action, "action", ["accept", "decline"] as const);

  const { data: pending } = await actor.admin.from("follows").select("status")
    .eq("follower_id", requester).eq("following_id", actor.id).maybeSingle();
  if (!pending || pending.status !== "pending") throw notFound("That request");

  if (action === "decline") {
    must(await actor.admin.from("follows").delete().eq("follower_id", requester).eq("following_id", actor.id), "decline");
    return { status: "declined" };
  }
  must(await actor.admin.from("follows").update({ status: "accepted" }).eq("follower_id", requester).eq("following_id", actor.id), "accept");
  await notify(actor.admin, { recipient: requester, type: "follow_accepted", groupKey: `follow_accepted:${actor.id}`, actor: actor.id, subjectType: "profile", subjectId: actor.id });
  return { status: "accepted" };
});
