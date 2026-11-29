import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { takeAction } from "@/lib/social/moderation";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/mod/cases/:id/actions { action, reasonCode, note?, durationHours? }
export const POST = route<Ctx>(async (req, { params }) =>
  takeAction(await requireActor({ needsAge: false }), uuid((await params).id, "id"), await readJson(req)));
