import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { queue } from "@/lib/social/moderation";

// GET /api/mod/queue?status=open|closed — moderators only (checked server-side).
export const GET = route(async (req) =>
  queue(await requireActor({ needsAge: false }), new URL(req.url).searchParams.get("status")));
