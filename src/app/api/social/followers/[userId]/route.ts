import { must, route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ userId: string }> };

// DELETE /api/social/followers/:userId — quietly remove someone who follows me.
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const follower = uuid((await params).userId, "userId");
  must(await actor.admin.from("follows").delete().eq("follower_id", follower).eq("following_id", actor.id), "remove follower");
});
