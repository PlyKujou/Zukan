import { route } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { caseDetail } from "@/lib/social/moderation";
import { uuid } from "@/lib/social/validate";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/mod/cases/:id — case, reports with snapshots, owner history, trust. Claims the case.
export const GET = route<Ctx>(async (_req, { params }) =>
  caseDetail(await requireActor({ needsAge: false }), uuid((await params).id, "id")));
