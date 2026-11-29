import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { listConversations, startConversation } from "@/lib/social/messages";
import { str, uuid } from "@/lib/social/validate";

// GET /api/social/conversations → { inbox, requests }
export const GET = route(async () => listConversations(await requireActor({ needsAge: false })));

// POST /api/social/conversations { toUserId, body } — open (or reuse) a 1:1 conversation and send.
// Requires a confirmed date of birth so under-18 protections can apply.
export const POST = route(async (req) => {
  const actor = await requireActor();
  const b = await readJson(req);
  return startConversation(actor, uuid(b.toUserId, "toUserId"), str(b.body, "body", { min: 1, max: 2000 }));
});
