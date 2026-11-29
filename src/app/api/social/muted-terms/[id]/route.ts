import { must, route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// DELETE /api/social/muted-terms/:id
export const DELETE = route<Ctx>(async (_req, { params }) => {
  const actor = await requireActor({ needsAge: false });
  const id = uuid((await params).id, "id");
  must(await actor.admin.from("muted_terms").delete().eq("id", id).eq("user_id", actor.id), "unmute term");
});
