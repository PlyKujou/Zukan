import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { inviteMembers, removeMember, setMemberRole } from "@/lib/social/collab";
import { arr, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// POST …/members { userIds } — invite (obeys each invitee's DM policy & teen floors).
export const POST = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor();
  const userIds = arr((await readJson(req)).userIds, "userIds", 20, (x, i) => uuid(x, `userIds[${i}]`));
  return inviteMembers(actor, uuid((await params).id, "id"), userIds);
});

// PATCH …/members { userId, role } (owner)
export const PATCH = route<Ctx>(async (req, { params }) => {
  const b = await readJson(req);
  await setMemberRole(await requireActor({ needsAge: false }), uuid((await params).id, "id"), uuid(b.userId, "userId"), b.role);
});

// DELETE …/members?userId= — remove a member, or leave when userId is me.
export const DELETE = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const userId = uuid(new URL(req.url).searchParams.get("userId") ?? actor.id, "userId");
  await removeMember(actor, uuid((await params).id, "id"), userId);
});
