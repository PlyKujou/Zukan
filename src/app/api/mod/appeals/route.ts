import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { decideAppeal, openAppeals } from "@/lib/social/moderation";
import { oneOf, uuid } from "@/lib/social/validate";

// GET /api/mod/appeals — open appeals.
export const GET = route(async () => openAppeals(await requireActor({ needsAge: false })));

// POST /api/mod/appeals { appealId, decision: "upheld" | "overturned" } — must be a different moderator.
export const POST = route(async (req) => {
  const b = await readJson(req);
  return decideAppeal(await requireActor({ needsAge: false }), uuid(b.appealId, "appealId"),
    oneOf(b.decision, "decision", ["upheld", "overturned"] as const));
});
