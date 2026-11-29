import { badRequest, must, mustRow, notFound, route } from "@/lib/social/http";
import { assertCapability, logActivity, notify, rateLimit, relationship, requireActor } from "@/lib/social/pipeline";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ userId: string }> };

// POST /api/social/follows/:userId → { status: "accepted" | "pending" }
// Private / approval-required accounts get a follow request instead.
export const POST = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const target = uuid((await params).userId, "userId");
  if (target === actor.id) throw badRequest("You can't follow yourself.");
  assertCapability(actor, "follow");
  await rateLimit(actor, "follow");

  const { data: profile } = await actor.admin.from("profiles").select("id, account_state").eq("id", target).maybeSingle();
  const rel = await relationship(actor.admin, actor.id, target);
  if (!profile || profile.account_state !== "active" || rel.blocked) throw notFound("That account");
  if (rel.aFollowsB) return { status: "accepted" };
  if (rel.aRequestedB) return { status: "pending" };

  // status is set by the follows_set_status trigger from the target's settings
  const row = mustRow(await actor.admin.from("follows").insert({ follower_id: actor.id, following_id: target })
    .select("status").single(), "follow");
  await notify(actor.admin, {
    recipient: target,
    type: row.status === "pending" ? "follow_request" : "follow",
    groupKey: row.status === "pending" ? "follow_request" : "follow",
    actor: actor.id,
    subjectType: "profile",
    subjectId: actor.id,
  });
  if (row.status === "accepted") await logActivity(actor.admin, { actor: actor.id, verb: "follow.created", objectType: "profile", objectId: target });
  return { status: row.status };
});

// DELETE /api/social/follows/:userId — unfollow or cancel a request.
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const target = uuid((await params).userId, "userId");
  must(await actor.admin.from("follows").delete().eq("follower_id", actor.id).eq("following_id", target), "unfollow");
  return { status: "none" };
});
