import { badRequest, must, route } from "@/lib/social/http";
import { logActivity, requireActor } from "@/lib/social/pipeline";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ userId: string }> };

// PUT /api/social/blocks/:userId — block. Follows both ways are removed by a DB
// trigger; the blocked person is not notified.
export const PUT = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const target = uuid((await params).userId, "userId");
  if (target === actor.id) throw badRequest("You can't block yourself.");
  must(await actor.admin.from("blocks").upsert({ blocker_id: actor.id, blocked_id: target }, { onConflict: "blocker_id,blocked_id", ignoreDuplicates: true }), "block");
  // Leave each other's collaborative lists the actor owns.
  const { data: owned } = await actor.admin.from("collab_lists").select("id").eq("owner_id", actor.id);
  if (owned?.length) await actor.admin.from("collab_list_members").delete().eq("user_id", target).in("list_id", owned.map((l) => l.id));
  await logActivity(actor.admin, { actor: actor.id, verb: "block.created", objectType: "profile", objectId: target });
  return { blocked: true };
});

// DELETE /api/social/blocks/:userId — unblock (does not restore follows).
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const target = uuid((await params).userId, "userId");
  must(await actor.admin.from("blocks").delete().eq("blocker_id", actor.id).eq("blocked_id", target), "unblock");
  return { blocked: false };
});
