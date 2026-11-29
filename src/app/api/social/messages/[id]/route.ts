import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { unsendMessage } from "@/lib/social/messages";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// DELETE /api/social/messages/:id — unsend my own message.
export const DELETE = route<Ctx>(async (_req, { params }) => {
  await unsendMessage(await requireActor({ needsAge: false }), uuid((await params).id, "id"));
});
