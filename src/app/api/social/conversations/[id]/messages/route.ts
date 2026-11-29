import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { sendMessage } from "@/lib/social/messages";
import { str, uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/social/conversations/:id/messages { body }
export const POST = route<Ctx>(async (req, { params }) => {
  const actor = await requireActor();
  return sendMessage(actor, uuid((await params).id, "id"), str((await readJson(req)).body, "body", { min: 1, max: 2000 }));
});
